import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import path from "node:path";
import type { SessionMemoryState } from "../db/conversation.js";
import { getProjectById } from "../db/projects.js";
import type { ProjectContext, ProjectFileNode } from "./types.js";

const execFileAsync = promisify(execFile);

export function rememberFromUserMessage(memory: SessionMemoryState, text: string) {
  const normalized = text.trim();
  if (!normalized) return;

  const nameMatch = normalized.match(
    /\b(?:my name is|i am|call me)\s+([a-zA-Z][a-zA-Z\s'-]{1,30})/i,
  );
  if (nameMatch?.[1]) {
    const fact = `User name is ${nameMatch[1].trim()}`;
    if (!memory.facts.includes(fact)) memory.facts.push(fact);
  }

  const topic = normalized.slice(0, 80);
  memory.recentTopics.push(topic);
  if (memory.recentTopics.length > 6) {
    memory.recentTopics.shift();
  }
}

export function slugifyProjectId(input: string): string {
  const value = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return value || `project-${Date.now()}`;
}

export async function runGitInRoot(rootPath: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("git", ["-C", rootPath, ...args]);
    return stdout.trim();
  } catch {
    return null;
  }
}

export async function getProjectContext(projectId: string): Promise<ProjectContext | null> {
  const project = await getProjectById(projectId);
  if (!project) return null;
  const branch = await runGitInRoot(project.rootPath, ["branch", "--show-current"]);
  const isGitRepo = branch !== null;
  const statusOut = isGitRepo
    ? await runGitInRoot(project.rootPath, ["status", "--porcelain"])
    : null;
  const workspaceStatus: ProjectContext["workspaceStatus"] =
    statusOut === null ? "unknown" : statusOut.length > 0 ? "dirty" : "clean";
  const lastUpdatedAtRaw = isGitRepo
    ? await runGitInRoot(project.rootPath, ["log", "-1", "--format=%cI"])
    : null;
  return {
    projectId: project.id,
    name: project.name,
    rootPath: project.rootPath,
    branch: branch || null,
    isGitRepo,
    workspaceStatus,
    lastUpdatedAt: lastUpdatedAtRaw || null,
  };
}

const IGNORED_FOLDERS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".turbo",
  ".cache",
]);

export async function readProjectTree(
  absolutePath: string,
  relativePath: string,
  depth: number,
  maxDepth: number,
): Promise<ProjectFileNode[]> {
  if (depth > maxDepth) return [];
  const entries = await readdir(absolutePath, { withFileTypes: true });
  const visible = entries
    .filter((entry) => !entry.name.startsWith(".") || entry.name === ".env.example")
    .filter(
      (entry) => !(entry.isDirectory() && IGNORED_FOLDERS.has(entry.name)),
    )
    .slice(0, 200)
    .sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) {
        return a.isDirectory() ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });

  const nodes: ProjectFileNode[] = [];
  for (const entry of visible) {
    const nextAbs = path.join(absolutePath, entry.name);
    const nextRel = path.join(relativePath, entry.name);
    if (entry.isDirectory()) {
      const children =
        depth < maxDepth
          ? await readProjectTree(nextAbs, nextRel, depth + 1, maxDepth)
          : [];
      nodes.push({
        name: entry.name,
        kind: "folder",
        path: nextRel,
        children,
      });
    } else {
      nodes.push({
        name: entry.name,
        kind: "file",
        path: nextRel,
      });
    }
  }
  return nodes;
}

export function deriveConversationTitleFromText(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return "New conversation";
  }
  return normalized.slice(0, 60);
}
