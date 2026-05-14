import path from "node:path";
import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { pathExists, remove } from "fs-extra";
import { z } from "zod";
import { computeTextLineDiff, computeUnifiedDiff } from "./writeDiff.js";

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".turbo",
  ".cache",
  "coverage",
]);

const TEXT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".css",
  ".html",
  ".yml",
  ".yaml",
  ".toml",
  ".env",
  ".example",
  ".sh",
  ".sql",
  ".rs",
  ".go",
  ".py",
  ".txt",
]);

const MAX_READ_BYTES = 120_000;
const MAX_WRITE_BYTES = 512 * 1024;
const MAX_SEARCH_FILES = 400;
const MAX_SEARCH_DEPTH = 8;
const MAX_SEARCH_MATCHES = 40;
const MAX_LIST_ENTRIES = 200;

async function getRootReal(projectRoot: string): Promise<string> {
  return realpath(path.resolve(projectRoot));
}

/** Resolve a path relative to project root; ensure it stays inside root (after realpath). */
export async function resolveInsideProject(
  projectRoot: string,
  relativePath: string,
): Promise<{ absolute: string; rootReal: string }> {
  const rootReal = await getRootReal(projectRoot);
  const normalized = path.normalize(relativePath || ".").replace(/^(\.\.(\/|\\|$))+/, "");
  const absolute = path.resolve(rootReal, normalized);
  let absoluteReal: string;
  try {
    absoluteReal = await realpath(absolute);
  } catch {
    absoluteReal = absolute;
  }
  const prefix = rootReal.endsWith(path.sep) ? rootReal : `${rootReal}${path.sep}`;
  if (absoluteReal !== rootReal && !absoluteReal.startsWith(prefix)) {
    throw new Error("Path escapes project root");
  }
  return { absolute: absoluteReal, rootReal };
}

function toRelative(rootReal: string, absolute: string): string {
  const rel = path.relative(rootReal, absolute);
  return rel === "" ? "." : rel;
}

export function relativePathHasIgnoredSegment(relativePath: string): boolean {
  const parts = path.normalize(relativePath).split(path.sep).filter(Boolean);
  return parts.some((p) => IGNORED_DIRS.has(p));
}

/** Block reads/writes under e.g. node_modules, .git (same rules as agent file tools). */
export function assertProjectPathNotIgnored(relativePath: string): void {
  if (relativePathHasIgnoredSegment(relativePath)) {
    throw new Error("Cannot access paths under ignored directories (e.g. node_modules, .git).");
  }
}

export const writeProjectFileSchema = z.object({
  relativePath: z
    .string()
    .min(1)
    .describe("File path relative to project root (e.g. server/src/foo.ts)"),
  content: z.string().max(MAX_WRITE_BYTES).describe("Full new file contents (UTF-8)"),
});

export const deleteProjectPathSchema = z.object({
  relativePath: z
    .string()
    .min(1)
    .describe("File or folder path relative to project root (e.g. server/src/foo.ts)"),
  recursive: z
    .boolean()
    .optional()
    .describe("Required for deleting folders; also allows deleting non-empty folders."),
});

export async function writeProjectFileFn(
  projectRoot: string,
  relativePath: string,
  content: string,
): Promise<{
  relativePath: string;
  bytesWritten: number;
  created: boolean;
  previousContent: string | null;
  diff: {
    linesAdded: number;
    linesRemoved: number;
    changes: Array<{ type: "added" | "removed"; text: string }>;
    changesTruncated: boolean;
    unifiedDiff: string;
  };
}> {
  if (relativePathHasIgnoredSegment(relativePath)) {
    throw new Error("Cannot write under ignored paths (e.g. node_modules, .git).");
  }
  const byteLen = Buffer.byteLength(content, "utf8");
  if (byteLen > MAX_WRITE_BYTES) {
    throw new Error(`Content too large (max ${MAX_WRITE_BYTES} bytes).`);
  }

  const { absolute, rootReal } = await resolveInsideProject(projectRoot, relativePath);
  if (relativePathHasIgnoredSegment(toRelative(rootReal, absolute))) {
    throw new Error("Resolved path is under an ignored directory.");
  }

  let created = false;
  try {
    const st = await stat(absolute);
    if (st.isDirectory()) {
      throw new Error("Path is a directory, not a file.");
    }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code !== "ENOENT") throw e;
    created = true;
  }

  let previousText = "";
  let diffDetailUnavailable = false;
  if (!created) {
    try {
      const st = await stat(absolute);
      if (st.isFile()) {
        if (st.size > MAX_READ_BYTES) {
          diffDetailUnavailable = true;
        } else {
          previousText = await readFile(absolute, "utf8");
        }
      }
    } catch {
      previousText = "";
    }
  }

  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, content, "utf8");

  const finalRel = toRelative(rootReal, absolute);
  const diff = diffDetailUnavailable
    ? {
        linesAdded: content === "" ? 0 : content.split("\n").length,
        linesRemoved: 0,
        changes: [] as Array<{ type: "added" | "removed"; text: string }>,
        changesTruncated: true,
        unifiedDiff: computeUnifiedDiff(finalRel, "", content),
        detailUnavailable: true as const,
      }
    : {
        ...computeTextLineDiff(previousText, content),
        unifiedDiff: computeUnifiedDiff(finalRel, previousText, content),
        detailUnavailable: false as const,
      };

  return {
    relativePath: finalRel,
    bytesWritten: byteLen,
    created,
    previousContent: created ? null : previousText,
    diff,
  };
}

export async function deleteProjectPathFn(
  projectRoot: string,
  relativePath: string,
  recursive = false,
): Promise<{
  relativePath: string;
  deleted: boolean;
  kind: "file" | "folder" | "missing";
}> {
  if (relativePathHasIgnoredSegment(relativePath)) {
    throw new Error("Cannot delete under ignored paths (e.g. node_modules, .git).");
  }
  const { absolute, rootReal } = await resolveInsideProject(projectRoot, relativePath);
  const finalRel = toRelative(rootReal, absolute);
  if (relativePathHasIgnoredSegment(finalRel)) {
    throw new Error("Resolved path is under an ignored directory.");
  }

  let kind: "file" | "folder" = "file";
  try {
    const st = await stat(absolute);
    kind = st.isDirectory() ? "folder" : "file";
    if (kind === "folder" && !recursive) {
      throw new Error("Refusing to delete a folder without recursive=true.");
    }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") {
      return { relativePath: finalRel, deleted: false, kind: "missing" };
    }
    throw e;
  }

  await remove(absolute);
  const stillExists = await pathExists(absolute);
  if (stillExists) {
    throw new Error("Delete verification failed: path still exists after delete.");
  }

  return { relativePath: finalRel, deleted: true, kind };
}

export const listProjectDirectorySchema = z.object({
  relativePath: z
    .string()
    .optional()
    .describe("Directory relative to project root (e.g. '.' or 'server/src')"),
});

export const readProjectFileSchema = z.object({
  relativePath: z.string().min(1).describe("File path relative to project root"),
  maxBytes: z.number().int().min(1).max(MAX_READ_BYTES).optional(),
});

export const searchProjectFilesSchema = z.object({
  query: z.string().min(1).describe("Plain text to search for (substring match)"),
  relativePath: z
    .string()
    .optional()
    .describe("Subdirectory to search under (default: whole project)"),
  caseSensitive: z.boolean().optional(),
});

export async function listDir(
  projectRoot: string,
  relativePath?: string,
): Promise<{
  relativePath: string;
  entries: Array<{ name: string; kind: "file" | "folder"; relativePath: string }>;
}> {
  const { absolute, rootReal } = await resolveInsideProject(
    projectRoot,
    relativePath ?? ".",
  );
  const st = await stat(absolute);
  if (!st.isDirectory()) {
    throw new Error("Not a directory");
  }
  const entries = await readdir(absolute, { withFileTypes: true });
  const visible = entries
    .filter((e) => !IGNORED_DIRS.has(e.name))
    .filter((e) => !e.name.startsWith(".") || e.name === ".env.example")
    .slice(0, MAX_LIST_ENTRIES)
    .sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

  return {
    relativePath: toRelative(rootReal, absolute),
    entries: visible.map((e) => {
      const childAbs = path.join(absolute, e.name);
      return {
        name: e.name,
        kind: e.isDirectory() ? ("folder" as const) : ("file" as const),
        relativePath: toRelative(rootReal, childAbs),
      };
    }),
  };
}

export async function readFileLimited(
  projectRoot: string,
  relativePath: string,
  maxBytes = MAX_READ_BYTES,
): Promise<{ relativePath: string; content: string; truncated: boolean; size: number }> {
  const { absolute, rootReal } = await resolveInsideProject(projectRoot, relativePath);
  const st = await stat(absolute);
  if (!st.isFile()) {
    throw new Error("Not a file");
  }
  const size = st.size;
  if (size <= maxBytes) {
    const buf = await readFile(absolute);
    return {
      relativePath: toRelative(rootReal, absolute),
      content: buf.toString("utf8"),
      truncated: false,
      size,
    };
  }
  const stream = createReadStream(absolute, {
    encoding: "utf8",
    highWaterMark: 64 * 1024,
  });
  let acc = "";
  for await (const chunk of stream) {
    acc += chunk as string;
    if (acc.length >= maxBytes) {
      return {
        relativePath: toRelative(rootReal, absolute),
        content: acc.slice(0, maxBytes),
        truncated: true,
        size,
      };
    }
  }
  return {
    relativePath: toRelative(rootReal, absolute),
    content: acc,
    truncated: false,
    size,
  };
}

function isProbablyTextFile(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  if (TEXT_EXTENSIONS.has(ext)) return true;
  if (!ext && path.basename(filePath).startsWith(".")) return true;
  return false;
}

export async function searchFiles(
  projectRoot: string,
  query: string,
  scopeRelative?: string,
  caseSensitive = false,
): Promise<{
  matches: Array<{ relativePath: string; line: number; lineText: string }>;
  filesScanned: number;
  truncated: boolean;
}> {
  const { absolute: scopeAbs, rootReal } = await resolveInsideProject(
    projectRoot,
    scopeRelative ?? ".",
  );
  const st = await stat(scopeAbs);
  if (!st.isDirectory()) {
    throw new Error("Search scope is not a directory");
  }

  const needle = caseSensitive ? query : query.toLowerCase();
  const matches: Array<{ relativePath: string; line: number; lineText: string }> = [];
  let filesScanned = 0;
  let truncated = false;

  async function walk(dir: string, depth: number): Promise<void> {
    if (matches.length >= MAX_SEARCH_MATCHES || filesScanned >= MAX_SEARCH_FILES) {
      truncated = true;
      return;
    }
    if (depth > MAX_SEARCH_DEPTH) return;

    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (matches.length >= MAX_SEARCH_MATCHES || filesScanned >= MAX_SEARCH_FILES) {
        truncated = true;
        return;
      }
      if (IGNORED_DIRS.has(entry.name)) continue;
      if (entry.name.startsWith(".") && entry.name !== ".env.example") continue;

      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full, depth + 1);
        continue;
      }
      if (!isProbablyTextFile(full)) continue;
      try {
        const fst = await stat(full);
        if (!fst.isFile() || fst.size > 512 * 1024) continue;
      } catch {
        continue;
      }

      filesScanned += 1;
      const rel = toRelative(rootReal, full);
      let lineNum = 0;
      const stream = createReadStream(full, { encoding: "utf8" });
      const rl = createInterface({ input: stream, crlfDelay: Infinity });
      for await (const line of rl) {
        lineNum += 1;
        const hay = caseSensitive ? line : line.toLowerCase();
        if (hay.includes(needle)) {
          matches.push({
            relativePath: rel,
            line: lineNum,
            lineText: line.length > 500 ? `${line.slice(0, 500)}…` : line,
          });
          if (matches.length >= MAX_SEARCH_MATCHES) {
            truncated = true;
            rl.close();
            break;
          }
        }
      }
    }
  }

  await walk(scopeAbs, 0);
  return { matches, filesScanned, truncated };
}

