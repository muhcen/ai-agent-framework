import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import type { Express, NextFunction, Request, Response } from "express";
import { checkDbConnection } from "../db/client.js";
import { PostgresConversationStore } from "../db/postgresLangchainBridge.js";
import {
  createProject,
  getProjectById,
  getProjectByRootPath,
  listProjects,
} from "../db/projects.js";
import {
  executeTerminalCommand,
  getOrCreateTerminalSession,
  getTerminalOutput,
} from "../terminalSessions.js";
import { listModels, ModelError } from "../models.js";
import {
  assertProjectPathNotIgnored,
  readFileLimited,
  resolveInsideProject,
  writeProjectFileFn,
} from "../projectWorkspaceTools.js";
import { getProjectContext, readProjectTree, slugifyProjectId } from "./domainHelpers.js";
import { handleChatPost } from "./handlers/chatHandler.js";
import {
  conversationDiffParamsSchema,
  conversationMessagesQuerySchema,
  conversationParamsSchema,
  conversationsListQuerySchema,
  createConversationSchema,
  createProjectSchema,
  folderBrowseQuerySchema,
  projectFilesQuerySchema,
  projectFilePutBodySchema,
  projectFileQuerySchema,
  projectParamsSchema,
  terminalExecSchema,
  terminalOutputQuerySchema,
} from "./schemas.js";
import type { ProjectFileNode } from "./types.js";

export function registerRoutes(app: Express): void {
  app.get("/api/health", async (_req: Request, res: Response) => {
    const database = await checkDbConnection();
    res.json({ ok: true, database });
  });

  app.get("/api/models", (_req: Request, res: Response) => {
    res.json({ models: listModels() });
  });

  app.get("/api/projects", async (_req: Request, res: Response) => {
    const projects = await listProjects();
    res.json({
      projects: projects.map((p) => ({
        id: p.id,
        name: p.name,
        rootPath: p.rootPath,
      })),
    });
  });

  app.post("/api/projects", async (req: Request, res: Response) => {
    const parsed = createProjectSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }

    const rootPath = path.resolve(parsed.data.rootPath);
    try {
      const s = await stat(rootPath);
      if (!s.isDirectory()) {
        res.status(400).json({ error: "rootPath must be a directory" });
        return;
      }
    } catch {
      res.status(400).json({ error: "rootPath does not exist" });
      return;
    }

    const idBase = slugifyProjectId(parsed.data.name);
    const existing = await listProjects();
    let nextId = idBase;
    let suffix = 2;
    while (existing.some((p) => p.id === nextId)) {
      nextId = `${idBase}-${suffix++}`;
    }
    try {
      const created = await createProject({
        id: nextId,
        name: parsed.data.name,
        rootPath,
      });
      res.status(201).json({
        project: { id: created.id, name: created.name, rootPath: created.rootPath },
      });
    } catch (err) {
      const code = (err as { cause?: { code?: string } })?.cause?.code;
      if (code === "23505") {
        const existingByPath = await getProjectByRootPath(rootPath);
        if (existingByPath) {
          res.status(200).json({
            project: {
              id: existingByPath.id,
              name: existingByPath.name,
              rootPath: existingByPath.rootPath,
            },
            alreadyExists: true,
          });
          return;
        }
        res.status(409).json({ error: "Project with this path already exists" });
        return;
      }
      throw err;
    }
  });

  app.get("/api/folders", async (req: Request, res: Response) => {
    const parsed = folderBrowseQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const currentPath = path.resolve(parsed.data.path || os.homedir());
    try {
      const s = await stat(currentPath);
      if (!s.isDirectory()) {
        res.status(400).json({ error: "path must be a directory" });
        return;
      }
    } catch {
      res.status(400).json({ error: "path does not exist" });
      return;
    }

    const entries = await readdir(currentPath, { withFileTypes: true });
    const directories = entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => ({
        name: entry.name,
        path: path.join(currentPath, entry.name),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    res.json({
      currentPath,
      parentPath: path.dirname(currentPath) === currentPath ? null : path.dirname(currentPath),
      directories,
    });
  });

  app.post("/api/projects/:projectId/terminal/exec", async (req: Request, res: Response) => {
    const paramsParsed = projectParamsSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      res.status(400).json({ error: paramsParsed.error.flatten() });
      return;
    }
    const bodyParsed = terminalExecSchema.safeParse(req.body ?? {});
    if (!bodyParsed.success) {
      res.status(400).json({ error: bodyParsed.error.flatten() });
      return;
    }
    const project = await getProjectById(paramsParsed.data.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const command = bodyParsed.data.command;
    try {
      getOrCreateTerminalSession(project.id, project.rootPath);
      executeTerminalCommand(project.id, project.rootPath, command, {
        confirmRisky: bodyParsed.data.confirmRisky,
      });
      res.status(202).json({ accepted: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes("requires explicit confirmation")) {
        res.status(409).json({ error: message, requiresConfirmation: true });
        return;
      }
      res.status(409).json({ error: message });
    }
  });

  app.get("/api/projects/:projectId/terminal/output", async (req: Request, res: Response) => {
    const paramsParsed = projectParamsSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      res.status(400).json({ error: paramsParsed.error.flatten() });
      return;
    }
    const queryParsed = terminalOutputQuerySchema.safeParse(req.query);
    if (!queryParsed.success) {
      res.status(400).json({ error: queryParsed.error.flatten() });
      return;
    }
    const project = await getProjectById(paramsParsed.data.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const output = getTerminalOutput(project.id, queryParsed.data.offset ?? 0);
    res.json(output);
  });

  app.get("/api/projects/:projectId/files", async (req: Request, res: Response) => {
    const paramsParsed = projectParamsSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      res.status(400).json({ error: paramsParsed.error.flatten() });
      return;
    }
    const queryParsed = projectFilesQuerySchema.safeParse(req.query);
    if (!queryParsed.success) {
      res.status(400).json({ error: queryParsed.error.flatten() });
      return;
    }

    const project = await getProjectById(paramsParsed.data.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const maxDepth = queryParsed.data.depth ?? 3;
    try {
      const s = await stat(project.rootPath);
      if (!s.isDirectory()) {
        res.status(400).json({ error: "Project root path is not a directory" });
        return;
      }
      const children = await readProjectTree(project.rootPath, ".", 1, maxDepth);
      res.json({
        root: {
          name: path.basename(project.rootPath),
          kind: "folder",
          path: ".",
          children,
        } satisfies ProjectFileNode,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: `Failed to read project files: ${message}` });
    }
  });

  app.get("/api/projects/:projectId/file", async (req: Request, res: Response) => {
    const paramsParsed = projectParamsSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      res.status(400).json({ error: paramsParsed.error.flatten() });
      return;
    }
    const queryParsed = projectFileQuerySchema.safeParse(req.query);
    if (!queryParsed.success) {
      res.status(400).json({ error: queryParsed.error.flatten() });
      return;
    }

    const project = await getProjectById(paramsParsed.data.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }

    const relativePath = queryParsed.data.path;
    try {
      assertProjectPathNotIgnored(relativePath);
      const result = await readFileLimited(project.rootPath, relativePath);
      res.json({
        relativePath: result.relativePath,
        content: result.content,
        size: result.size,
        truncated: result.truncated,
        saveDisabled: result.truncated,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const lower = message.toLowerCase();
      const status =
        lower.includes("not a file") || lower.includes("enoent") ? 404 : lower.includes("escapes") ? 400 : 500;
      res.status(status).json({ error: message });
    }
  });

  app.put("/api/projects/:projectId/file", async (req: Request, res: Response) => {
    const paramsParsed = projectParamsSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      res.status(400).json({ error: paramsParsed.error.flatten() });
      return;
    }
    const queryParsed = projectFileQuerySchema.safeParse(req.query);
    if (!queryParsed.success) {
      res.status(400).json({ error: queryParsed.error.flatten() });
      return;
    }
    const bodyParsed = projectFilePutBodySchema.safeParse(req.body ?? {});
    if (!bodyParsed.success) {
      res.status(400).json({ error: bodyParsed.error.flatten() });
      return;
    }

    const project = await getProjectById(paramsParsed.data.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }

    const relativePath = queryParsed.data.path;
    try {
      assertProjectPathNotIgnored(relativePath);
      const out = await writeProjectFileFn(project.rootPath, relativePath, bodyParsed.data.content);
      res.json({
        relativePath: out.relativePath,
        bytesWritten: out.bytesWritten,
        created: out.created,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const lower = message.toLowerCase();
      const status =
        lower.includes("directory") || lower.includes("ignored") || lower.includes("escapes")
          ? 400
          : lower.includes("too large")
            ? 413
            : 500;
      res.status(status).json({ error: message });
    }
  });

  app.get("/api/projects/:projectId/context", async (req: Request, res: Response) => {
    const parsed = projectParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const context = await getProjectContext(parsed.data.projectId);
    if (!context) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    res.json({ context });
  });

  app.get("/api/projects/:projectId/conversations", async (req: Request, res: Response) => {
    const parsed = projectParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const queryParsed = conversationsListQuerySchema.safeParse(req.query);
    if (!queryParsed.success) {
      res.status(400).json({ error: queryParsed.error.flatten() });
      return;
    }
    const project = await getProjectById(parsed.data.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const { conversations, hasMore } = await PostgresConversationStore.listConversationsByProject(
      parsed.data.projectId,
      {
        limit: queryParsed.data.limit,
        offset: queryParsed.data.offset,
      },
    );
    res.json({ conversations, hasMore });
  });

  app.post("/api/projects/:projectId/conversations", async (req: Request, res: Response) => {
    const paramsParsed = projectParamsSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      res.status(400).json({ error: paramsParsed.error.flatten() });
      return;
    }
    const project = await getProjectById(paramsParsed.data.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }

    const bodyParsed = createConversationSchema.safeParse(req.body ?? {});
    if (!bodyParsed.success) {
      res.status(400).json({ error: bodyParsed.error.flatten() });
      return;
    }

    const sessionKey = bodyParsed.data.sessionKey ?? `sess_${randomUUID()}`;
    const title = bodyParsed.data.title ?? "New conversation";

    const conversation = await PostgresConversationStore.createConversation({
      projectId: paramsParsed.data.projectId,
      title,
      sessionKey,
    });

    res.status(201).json({ conversation });
  });

  app.get("/api/conversations/:conversationId/messages", async (req: Request, res: Response) => {
    const parsed = conversationParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const queryParsed = conversationMessagesQuerySchema.safeParse(req.query);
    if (!queryParsed.success) {
      res.status(400).json({ error: queryParsed.error.flatten() });
      return;
    }
    try {
      const { messages, hasMore } = await PostgresConversationStore.getConversationMessages(
        parsed.data.conversationId,
        {
          limit: queryParsed.data.limit,
          beforeMessageId: queryParsed.data.beforeMessageId,
        },
      );
      res.json({ messages, hasMore });
    } catch (err: unknown) {
      const code =
        err && typeof err === "object" && "code" in err
          ? (err as { code?: string }).code
          : undefined;
      if (code === "CURSOR_NOT_FOUND") {
        res.status(400).json({ error: "beforeMessageId does not belong to this conversation" });
        return;
      }
      throw err;
    }
  });

  app.get("/api/conversations/:conversationId/diffs", async (req: Request, res: Response) => {
    const parsed = conversationParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const diffs = await PostgresConversationStore.listLatestConversationFileDiffs(
      parsed.data.conversationId,
    );
    res.json({ diffs });
  });

  app.post(
    "/api/conversations/:conversationId/diffs/:diffId/keep",
    async (req: Request, res: Response) => {
      const parsed = conversationDiffParamsSchema.safeParse(req.params);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      const diff = await PostgresConversationStore.getConversationFileDiffById(
        parsed.data.conversationId,
        parsed.data.diffId,
      );
      if (!diff) {
        res.status(404).json({ error: "Diff not found" });
        return;
      }
      if (diff.status !== "pending") {
        res.status(409).json({
          error: "This change was already kept or undone. Refresh the diff list if the UI is out of date.",
        });
        return;
      }
      await PostgresConversationStore.markConversationFileDiffStatus(
        parsed.data.conversationId,
        parsed.data.diffId,
        "kept",
      );
      res.json({ ok: true });
    },
  );

  app.post(
    "/api/conversations/:conversationId/diffs/:diffId/undo",
    async (req: Request, res: Response) => {
      const parsed = conversationDiffParamsSchema.safeParse(req.params);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.flatten() });
        return;
      }
      const conversation = await PostgresConversationStore.getConversationById(
        parsed.data.conversationId,
      );
      if (!conversation) {
        res.status(404).json({ error: "Conversation not found" });
        return;
      }
      const project = await getProjectById(conversation.projectId);
      if (!project) {
        res.status(404).json({ error: "Project not found" });
        return;
      }
      const diff = await PostgresConversationStore.getConversationFileDiffById(
        parsed.data.conversationId,
        parsed.data.diffId,
      );
      if (!diff) {
        res.status(404).json({ error: "Diff not found" });
        return;
      }
      if (diff.status !== "pending") {
        res.status(409).json({
          error: "This change was already kept or undone. Refresh the diff list if the UI is out of date.",
        });
        return;
      }
      const resolved = await resolveInsideProject(project.rootPath, diff.relativePath);
      if (diff.previousContent === null) {
        // File was created by this diff; undo removes it.
        await rm(resolved.absolute, { force: true });
      } else {
        await mkdir(path.dirname(resolved.absolute), { recursive: true });
        await writeFile(resolved.absolute, diff.previousContent, "utf8");
      }
      await PostgresConversationStore.markConversationFileDiffStatus(
        parsed.data.conversationId,
        parsed.data.diffId,
        "undone",
      );
      res.json({ ok: true, relativePath: diff.relativePath });
    },
  );

  app.post("/api/chat", handleChatPost);

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ModelError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    console.error("[server] unexpected error:", err);
    const message = err instanceof Error ? err.message : "Internal server error";
    res.status(500).json({ error: message });
  });
}
