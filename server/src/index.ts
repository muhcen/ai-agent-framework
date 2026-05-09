import { config as loadEnv } from "dotenv";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { readdir } from "node:fs/promises";
import os from "node:os";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnv({ path: path.resolve(__dirname, "../../.env") });
const execFileAsync = promisify(execFile);
const WORKSPACE_ROOT = path.resolve(__dirname, "../..");
const WORKSPACE_PROJECT_ID = path.basename(WORKSPACE_ROOT);

import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import { streamText, tool, type CoreMessage } from "ai";
import { z } from "zod";
import { listModels, resolveModel, ModelError } from "./models.js";
import { checkDbConnection, getPool } from "./db/client.js";
import {
  appendMessages,
  confirmTicket,
  createConversation,
  createTicketDraft,
  findDraftByRequestId,
  getConversationMessages,
  getOrCreateConversation,
  listConversationsByProject,
  listMessageRows,
  loadSessionMemory,
  saveSessionMemory,
  type SessionMemoryState,
  updateConversationTitleIfDefault,
} from "./db/conversation.js";
import { searchDocs, seedDemoKnowledgeBase } from "./db/rag.js";
import { runAnalystSpecialist, runKnowledgeSpecialist } from "./specialists.js";
import {
  createProject,
  ensureProject,
  getProjectById,
  getProjectByRootPath,
  listProjects,
} from "./db/projects.js";
import {
  executeTerminalCommand,
  getOrCreateTerminalSession,
  getTerminalOutput,
} from "./terminalSessions.js";
import { createProjectWorkspaceTools } from "./projectWorkspaceTools.js";

const PORT = Number(process.env.PORT ?? 4000);

const app = express();

app.use(cors({ origin: true }));
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", async (_req, res) => {
  const database = await checkDbConnection();
  res.json({ ok: true, database });
});

app.get("/api/models", (_req, res) => {
  res.json({ models: listModels() });
});

const chatBodySchema = z.object({
  model: z.string().min(1),
  sessionId: z.string().min(1).optional(),
  /** When set, enables read-only project file tools scoped to this project's rootPath */
  projectId: z.string().trim().min(1).optional(),
  /** ask = read-only exploration; agent = may write files via writeProjectFile */
  mode: z.enum(["ask", "agent"]).optional().default("ask"),
  messages: z
    .array(
      z.object({
        role: z.enum(["system", "user", "assistant"]),
        content: z.string(),
      }),
    )
    .min(1),
  system: z.string().optional(),
});

const weatherParamsSchema = z.object({
  city: z.string().min(1, "city is required"),
});

const calculateParamsSchema = z.object({
  expression: z.string().min(1, "expression is required"),
});

const searchDocsParamsSchema = z.object({
  query: z.string().min(1, "query is required"),
});

const createTicketParamsSchema = z.object({
  title: z.string().min(3, "title is required"),
  description: z.string().min(5, "description is required"),
  priority: z.enum(["low", "medium", "high"]).default("medium"),
});

const confirmTicketParamsSchema = z.object({
  requestId: z.string().min(1, "requestId is required"),
});

const consultKnowledgeSpecialistSchema = z.object({
  question: z.string().min(1, "question is required"),
});

const consultAnalystSpecialistSchema = z.object({
  task: z.string().min(1, "task is required"),
  context: z.string().optional(),
});

const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  sessionKey: z.string().trim().min(1).max(200).optional(),
});

const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(120),
  rootPath: z.string().trim().min(1),
});

const folderBrowseQuerySchema = z.object({
  path: z.string().trim().optional(),
});

const projectFilesQuerySchema = z.object({
  depth: z.coerce.number().int().min(1).max(6).optional(),
});

const projectParamsSchema = z.object({
  projectId: z.string().trim().min(1),
});

const conversationParamsSchema = z.object({
  conversationId: z.string().uuid(),
});

const terminalExecSchema = z.object({
  command: z.string().trim().min(1).max(500),
});

const terminalOutputQuerySchema = z.object({
  offset: z.coerce.number().int().min(0).optional(),
});

type ProjectContext = {
  projectId: string;
  name: string;
  rootPath: string;
  branch: string | null;
  isGitRepo: boolean;
  workspaceStatus: "clean" | "dirty" | "unknown";
  lastUpdatedAt: string | null;
};

type ProjectFileNode = {
  name: string;
  kind: "file" | "folder";
  path: string;
  children?: ProjectFileNode[];
};

function rememberFromUserMessage(memory: SessionMemoryState, text: string) {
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

function hasUserConfirmation(text: string): boolean {
  const lowered = text.toLowerCase();
  return (
    lowered.includes("confirm") ||
    lowered.includes("approved") ||
    lowered.includes("yes, create") ||
    lowered.includes("yes create") ||
    lowered.includes("ok create") ||
    lowered.includes("تایید") ||
    lowered.includes("اوکی بساز") ||
    lowered.includes("ثبت کن")
  );
}

function slugifyProjectId(input: string): string {
  const value = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return value || `project-${Date.now()}`;
}

async function runGitInRoot(rootPath: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("git", ["-C", rootPath, ...args]);
    return stdout.trim();
  } catch {
    return null;
  }
}

async function getProjectContext(projectId: string): Promise<ProjectContext | null> {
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
  const lowered = command.toLowerCase();
  if (lowered.includes("rm -rf /") || lowered.includes("mkfs")) {
    res.status(400).json({ error: "Command is blocked for safety." });
    return;
  }
  try {
    getOrCreateTerminalSession(project.id, project.rootPath);
    executeTerminalCommand(project.id, project.rootPath, command);
    res.status(202).json({ accepted: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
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

const IGNORED_FOLDERS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".turbo",
  ".cache",
]);

async function readProjectTree(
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

app.get(
  "/api/projects/:projectId/context",
  async (req: Request, res: Response) => {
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
  },
);

function deriveConversationTitleFromText(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return "New conversation";
  }
  return normalized.slice(0, 60);
}

app.get(
  "/api/projects/:projectId/conversations",
  async (req: Request, res: Response) => {
    const parsed = projectParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const project = await getProjectById(parsed.data.projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const rows = await listConversationsByProject(parsed.data.projectId);
    res.json({ conversations: rows });
  },
);

app.post(
  "/api/projects/:projectId/conversations",
  async (req: Request, res: Response) => {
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

    const conversation = await createConversation({
      projectId: paramsParsed.data.projectId,
      title,
      sessionKey,
    });

    res.status(201).json({ conversation });
  },
);

app.get(
  "/api/conversations/:conversationId/messages",
  async (req: Request, res: Response) => {
    const parsed = conversationParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const messages = await getConversationMessages(parsed.data.conversationId);
    res.json({ messages });
  },
);

app.post("/api/chat", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = chatBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }

    const { model, messages, system } = parsed.data;
    const sessionKey = parsed.data.sessionId ?? "anonymous";
    const languageModel = resolveModel(model);

    let workspaceProject:
      | { id: string; name: string; rootPath: string }
      | null = null;
    if (parsed.data.projectId) {
      const proj = await getProjectById(parsed.data.projectId);
      if (!proj) {
        res.status(400).json({ error: "Unknown projectId" });
        return;
      }
      workspaceProject = {
        id: proj.id,
        name: proj.name,
        rootPath: proj.rootPath,
      };
    }
    const chatMode = parsed.data.mode ?? "ask";
    const workspaceTools = workspaceProject
      ? createProjectWorkspaceTools(workspaceProject.rootPath, {
          allowWrites: chatMode === "agent",
        })
      : null;

    const conversation = await getOrCreateConversation(sessionKey);
    const conversationId = conversation.id;

    let memory = await loadSessionMemory(conversationId);

    const lastUserMessage =
      [...messages].reverse().find((msg) => msg.role === "user")?.content ?? "";
    if (lastUserMessage.trim()) {
      const nextTitle = deriveConversationTitleFromText(lastUserMessage);
      await updateConversationTitleIfDefault(conversationId, nextTitle);
    }
    rememberFromUserMessage(memory, lastUserMessage);
    await saveSessionMemory(conversationId, memory);

    const existingRows = await listMessageRows(conversationId);
    const newSlices = messages.slice(existingRows.length);
    if (newSlices.length > 0) {
      await appendMessages(conversationId, newSlices);
    }

    const memorySystem = [
      "You are the lead orchestrator: you talk to the user and may delegate to tools.",
      workspaceProject
        ? [
            `The user has a local project open: "${workspaceProject.name}" (id: ${workspaceProject.id}).`,
            `All project file paths in tools are relative to the project root on disk: ${workspaceProject.rootPath}.`,
            chatMode === "ask"
              ? [
                  "MODE: ASK (read-only). The writeProjectFile tool is not available in this session—you cannot create, overwrite, or delete files on disk.",
                  "Whenever the user asks you to create a new file, add or change a function, implement a feature, fix bugs in the repo, refactor, delete files, or apply any on-disk change, you MUST do all of the following in your reply (before anything else substantive):",
                  "  (1) State clearly that they are in Ask mode and you cannot write to their project from here.",
                  "  (2) Tell them to switch to Agent mode using the Mode control next to the chat/send area if they want you to apply changes automatically.",
                  "  (3) Only after that, you may read/explain the codebase with tools and optionally show proposed code in markdown code fences for manual copy-paste—make clear that is not saved until they switch mode or paste it themselves.",
                  "Never imply that you already created or saved files on disk in Ask mode. Do not pretend a write happened.",
                  "For exploration and explanation only, use listProjectDirectory, readProjectFile, and searchProjectFiles.",
                ].join("\n")
              : [
                  "MODE: AGENT (can edit files).",
                  "You may create or update source files using writeProjectFile when the user requests implementation changes.",
                  "Prefer small, focused edits; read files first when unsure. Do not write under ignored paths (e.g. node_modules, .git).",
                ].join(" "),
            "For questions about this codebase: use list/read/search tools. Do not guess file contents—read them when needed.",
          ].join("\n")
        : "",
      "Multi-agent: For internal policy / pricing / refund / support-process questions, prefer consultKnowledgeSpecialist (document search + specialist model summary).",
      "For structured reasoning, tradeoff analysis, or planning-style work, use consultAnalystSpecialist (separate analyst model).",
      "You may still use searchDocs for raw snippet lists, getWeather, calculate, and ticketing.",
      "For ticket creation: first call createTicketDraft, then ask user confirmation, and only after explicit confirmation call confirmTicketDraft.",
      memory.facts.length > 0 ? `Known facts: ${memory.facts.join(" | ")}` : "",
      memory.recentTopics.length > 0
        ? `Recent topics: ${memory.recentTopics.join(" || ")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");

    const result = streamText({
      model: languageModel,
      system: system ? `${memorySystem}\n\n${system}` : memorySystem,
      messages: messages as CoreMessage[],
      maxSteps: workspaceTools ? 10 : 5,
      onFinish: async (event) => {
        let fullText = event.text;
        if (!fullText?.trim() && event.steps?.length) {
          fullText = event.steps.map((s) => s.text).join("");
        }
        if (fullText?.trim()) {
          await appendMessages(conversationId, [
            { role: "assistant", content: fullText },
          ]);
        }
      },
      tools: {
        ...(workspaceTools ?? {}),
        getWeather: tool({
          description: "Get current weather for a city",
          parameters: weatherParamsSchema,
          execute: async ({ city }) => {
            const weatherRes = await fetch(
              `https://wttr.in/${encodeURIComponent(city)}?format=j1`,
            );
            if (!weatherRes.ok) {
              throw new Error(`Weather lookup failed with ${weatherRes.status}`);
            }
            const data = (await weatherRes.json()) as {
              current_condition?: Array<{
                temp_C?: string;
                humidity?: string;
                weatherDesc?: Array<{ value?: string }>;
              }>;
            };
            const current = data.current_condition?.[0];
            return {
              city,
              temperatureC: current?.temp_C ?? null,
              humidity: current?.humidity ?? null,
              condition: current?.weatherDesc?.[0]?.value ?? null,
            };
          },
        }),
        calculate: tool({
          description: "Evaluate a safe math expression",
          parameters: calculateParamsSchema,
          execute: async ({ expression }) => {
            if (!/^[0-9+\-*/().\s]+$/.test(expression)) {
              throw new Error("Only basic math operators are allowed.");
            }
            const result = Function(
              `"use strict"; return (${expression});`,
            )() as number;
            if (typeof result !== "number" || Number.isNaN(result)) {
              throw new Error("Expression did not produce a valid number.");
            }
            return { expression, result };
          },
        }),
        searchDocs: tool({
          description:
            "Search internal policy docs (raw hits). Prefer consultKnowledgeSpecialist for user-facing grounded answers.",
          parameters: searchDocsParamsSchema,
          execute: async ({ query }) => searchDocs(query),
        }),
        consultKnowledgeSpecialist: tool({
          description:
            "Knowledge specialist: runs document search then a secondary model to produce a grounded answer. Use for policy, pricing, refunds, support.",
          parameters: consultKnowledgeSpecialistSchema,
          execute: async ({ question }) => {
            const { hits } = await searchDocs(question);
            const ragContext = hits
              .map((h) => `### ${h.title} (${h.slug})\n${h.content}`)
              .join("\n\n");
            return runKnowledgeSpecialist({
              leadModelId: model,
              question,
              ragContext,
            });
          },
        }),
        consultAnalystSpecialist: tool({
          description:
            "Analyst specialist: secondary model for structured reasoning, comparisons, and planning (no doc search).",
          parameters: consultAnalystSpecialistSchema,
          execute: async ({ task, context }) =>
            runAnalystSpecialist({ leadModelId: model, task, context }),
        }),
        createTicketDraft: tool({
          description:
            "Create a pending support ticket draft. This does not finalize the ticket and requires explicit user confirmation.",
          parameters: createTicketParamsSchema,
          execute: async ({ title, description, priority }) => {
            const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            try {
              await createTicketDraft(conversationId, {
                requestId,
                title,
                description,
                priority,
              });
            } catch (e) {
              const msg = e instanceof Error ? e.message : String(e);
              return {
                status: "error",
                message: msg.includes("unique")
                  ? "A draft with this flow already exists; use a new request."
                  : msg,
              };
            }
            const draft = {
              requestId,
              title,
              description,
              priority,
              createdAt: new Date().toISOString(),
            };
            return {
              status: "pending_confirmation",
              message:
                "Draft ticket created. Ask user to confirm before final creation.",
              draft,
            };
          },
        }),
        confirmTicketDraft: tool({
          description:
            "Finalize a previously drafted ticket only when user has explicitly confirmed in the latest message.",
          parameters: confirmTicketParamsSchema,
          execute: async ({ requestId }) => {
            if (!hasUserConfirmation(lastUserMessage)) {
              return {
                status: "confirmation_required",
                message:
                  "User has not explicitly confirmed yet. Ask for confirmation first.",
                requestId,
              };
            }

            const draft = await findDraftByRequestId(conversationId, requestId);
            if (!draft) {
              return {
                status: "not_found",
                message: "Draft ticket not found for this session.",
                requestId,
              };
            }

            const ticketId = `TICKET-${Math.floor(100000 + Math.random() * 900000)}`;
            const ok = await confirmTicket(
              conversationId,
              requestId,
              ticketId,
            );
            if (!ok) {
              return {
                status: "not_found",
                message: "Draft ticket not found for this session.",
                requestId,
              };
            }

            const ticket = {
              requestId: draft.requestId,
              title: draft.title,
              description: draft.description,
              priority: draft.priority,
              createdAt: draft.createdAt.toISOString(),
              ticketId,
              confirmedAt: new Date().toISOString(),
            };

            return {
              status: "created",
              message: "Ticket created successfully.",
              ticket,
            };
          },
        }),
      },
    });

    result.pipeDataStreamToResponse(res, {
      getErrorMessage: (error) => {
        console.error("[chat] stream error:", error);
        if (error instanceof Error) return error.message;
        return "Stream error";
      },
    });
  } catch (err) {
    next(err);
  }
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ModelError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  console.error("[server] unexpected error:", err);
  const message = err instanceof Error ? err.message : "Internal server error";
  res.status(500).json({ error: message });
});

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("[server] DATABASE_URL is required (PostgreSQL).");
    process.exit(1);
  }

  getPool();
  await ensureProject({
    id: WORKSPACE_PROJECT_ID,
    name: WORKSPACE_PROJECT_ID,
    rootPath: WORKSPACE_ROOT,
  });
  await seedDemoKnowledgeBase();

  app.listen(PORT, () => {
    const available = listModels().filter((m) => m.available);
    console.log(`[server] listening on http://localhost:${PORT}`);
    if (available.length === 0) {
      console.warn(
        "[server] no provider keys found. Set OPENAI_API_KEY / ANTHROPIC_API_KEY / GOOGLE_GENERATIVE_AI_API_KEY in .env",
      );
    } else {
      console.log(
        `[server] available models: ${available.map((m) => m.id).join(", ")}`,
      );
    }
  });
}

function isMissingPostgresDatabase(err: unknown): boolean {
  const code = (err as { cause?: { code?: string } })?.cause?.code;
  if (code === "3D000") return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /database .* does not exist/i.test(msg);
}

main().catch((err) => {
  if (isMissingPostgresDatabase(err)) {
    const url = process.env.DATABASE_URL ?? "";
    const nameMatch = url.match(/\/([^/?]+)(?:\?|$)/);
    const dbName = nameMatch?.[1] ?? "your_database";
    console.error(
      "[server] PostgreSQL database does not exist yet (see cause in DATABASE_URL).\n" +
        `  Create it, then apply the schema:\n` +
        `  psql "postgresql://postgres:postgres@localhost:5432/postgres" -c "CREATE DATABASE ${dbName};"\n` +
        `  cd server && pnpm db:push\n` +
        `(Adjust user/host if yours differ from the example.)`,
    );
  } else {
    console.error("[server] failed to start:", err);
  }
  process.exit(1);
});
