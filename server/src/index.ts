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

const PORT = Number(process.env.PORT ?? 4000);

const app = express();

app.use(cors({ origin: true }));
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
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

const DEMO_DOCS = [
  {
    id: "pricing",
    title: "Pricing",
    content: "The product has Free, Pro, and Enterprise plans.",
  },
  {
    id: "refund",
    title: "Refund Policy",
    content: "Refunds are accepted up to 7 days after purchase.",
  },
  {
    id: "support",
    title: "Support",
    content: "Support is available 24/7 through chat and email.",
  },
];

type SessionMemory = {
  facts: string[];
  recentTopics: string[];
};

type PendingTicket = {
  requestId: string;
  title: string;
  description: string;
  priority: "low" | "medium" | "high";
  createdAt: string;
};

type FinalTicket = PendingTicket & {
  ticketId: string;
  confirmedAt: string;
};

const sessionMemory = new Map<string, SessionMemory>();
const pendingTickets = new Map<string, PendingTicket[]>();
const createdTickets = new Map<string, FinalTicket[]>();

function getOrCreateMemory(sessionId: string): SessionMemory {
  const existing = sessionMemory.get(sessionId);
  if (existing) return existing;
  const fresh: SessionMemory = { facts: [], recentTopics: [] };
  sessionMemory.set(sessionId, fresh);
  return fresh;
}

function rememberFromUserMessage(memory: SessionMemory, text: string) {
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
    const sessionId = parsed.data.sessionId ?? "anonymous";
    const languageModel = resolveModel(model);
    const memory = getOrCreateMemory(sessionId);

    const lastUserMessage =
      [...messages].reverse().find((msg) => msg.role === "user")?.content ?? "";
    rememberFromUserMessage(memory, lastUserMessage);

    const memorySystem = [
      "You are a helpful AI assistant with tool access.",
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
            // Demo-only evaluator. Use a dedicated parser for production.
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
          description: "Search internal policy docs for support answers",
          parameters: searchDocsParamsSchema,
          execute: async ({ query }) => {
            const q = query.toLowerCase().trim();
            const hits = DEMO_DOCS.filter(
              (doc) =>
                doc.title.toLowerCase().includes(q) ||
                doc.content.toLowerCase().includes(q),
            );
            return {
              query,
              count: hits.length,
              hits,
            };
          },
        }),
        createTicketDraft: tool({
          description:
            "Create a pending support ticket draft. This does not finalize the ticket and requires explicit user confirmation.",
          parameters: createTicketParamsSchema,
          execute: async ({ title, description, priority }) => {
            const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            const draft: PendingTicket = {
              requestId,
              title,
              description,
              priority,
              createdAt: new Date().toISOString(),
            };
            const drafts = pendingTickets.get(sessionId) ?? [];
            drafts.push(draft);
            pendingTickets.set(sessionId, drafts);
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

            const drafts = pendingTickets.get(sessionId) ?? [];
            const index = drafts.findIndex((d) => d.requestId === requestId);
            if (index < 0) {
              return {
                status: "not_found",
                message: "Draft ticket not found for this session.",
                requestId,
              };
            }

            const draft = drafts[index];
            if (!draft) {
              return {
                status: "not_found",
                message: "Draft ticket not found for this session.",
                requestId,
              };
            }
            drafts.splice(index, 1);
            pendingTickets.set(sessionId, drafts);

            const ticket: FinalTicket = {
              ...draft,
              ticketId: `TICKET-${Math.floor(100000 + Math.random() * 900000)}`,
              confirmedAt: new Date().toISOString(),
            };

            const existing = createdTickets.get(sessionId) ?? [];
            existing.push(ticket);
            createdTickets.set(sessionId, existing);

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

app.listen(PORT, () => {
  const available = listModels().filter((m) => m.available);
  console.log(`[server] listening on http://localhost:${PORT}`);
  if (available.length === 0) {
    console.warn(
      "[server] no provider keys found. Set OPENROUTER_API_KEY / ANTHROPIC_API_KEY / GOOGLE_GENERATIVE_AI_API_KEY in .env",
    );
  } else {
    console.log(
      `[server] available models: ${available.map((m) => m.id).join(", ")}`,
    );
  }
});
