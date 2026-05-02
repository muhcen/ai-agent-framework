import { config as loadEnv } from "dotenv";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnv({ path: path.resolve(__dirname, "../../.env") });

import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import { streamText, tool, type CoreMessage } from "ai";
import { z } from "zod";
import { listModels, resolveModel, ModelError } from "./models.js";
import { checkDbConnection, getPool } from "./db/client.js";
import {
  appendMessages,
  confirmTicket,
  createTicketDraft,
  findDraftByRequestId,
  getOrCreateConversation,
  listMessageRows,
  loadSessionMemory,
  saveSessionMemory,
  type SessionMemoryState,
} from "./db/conversation.js";
import { searchDocs, seedDemoKnowledgeBase } from "./db/rag.js";
import { runAnalystSpecialist, runKnowledgeSpecialist } from "./specialists.js";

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

    const conversation = await getOrCreateConversation(sessionKey);
    const conversationId = conversation.id;

    let memory = await loadSessionMemory(conversationId);

    const lastUserMessage =
      [...messages].reverse().find((msg) => msg.role === "user")?.content ?? "";
    rememberFromUserMessage(memory, lastUserMessage);
    await saveSessionMemory(conversationId, memory);

    const existingRows = await listMessageRows(conversationId);
    const newSlices = messages.slice(existingRows.length);
    if (newSlices.length > 0) {
      await appendMessages(conversationId, newSlices);
    }

    const memorySystem = [
      "You are the lead orchestrator: you talk to the user and may delegate to tools.",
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
      maxSteps: 5,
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
