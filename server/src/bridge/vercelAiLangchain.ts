/**
 * Single boundary for Vercel AI SDK UI types ↔ LangChain agent streaming.
 * Keeps `ai` / `@ai-sdk/langchain` imports out of route handlers.
 */
import type { Response } from "express";
import { pipeUIMessageStreamToResponse, type UIMessage } from "ai";
import { toBaseMessages, toUIMessageStream } from "@ai-sdk/langchain";

export type { UIMessage };

export function textFromUiMessage(m: UIMessage): string {
  return m.parts
    .filter((p): p is { type: "text"; text: string } => p.type === "text")
    .map((p) => p.text)
    .join("\n");
}

export async function uiMessagesToLangchainMessages(uiMessages: UIMessage[]) {
  return toBaseMessages(uiMessages);
}

type AgentStream = Parameters<typeof toUIMessageStream>[0];
type UIMessageStreamOptions = NonNullable<Parameters<typeof toUIMessageStream>[1]>;

export function agentStreamToUiMessageStream(
  agentStream: AgentStream,
  options: UIMessageStreamOptions,
) {
  return toUIMessageStream(agentStream, options);
}

export function pipeUiMessageStreamToExpress(
  res: Response,
  stream: ReturnType<typeof toUIMessageStream>,
) {
  pipeUIMessageStreamToResponse({ response: res, stream });
}
