import { openai } from "@ai-sdk/openai";
import { anthropic } from "@ai-sdk/anthropic";
import { google } from "@ai-sdk/google";
import type { LanguageModel } from "ai";

export type ModelId =
  | "gpt-4o"
  | "gpt-4o-mini"
  | "claude-3-5-sonnet"
  | "claude-3-5-haiku"
  | "gemini-1.5-pro"
  | "gemini-1.5-flash";

export type Provider = "openai" | "anthropic" | "google";

interface ModelDef {
  id: ModelId;
  label: string;
  provider: Provider;
  envKey: string;
  build: () => LanguageModel;
}

const MODELS: ModelDef[] = [
  {
    id: "gpt-4o",
    label: "GPT-4o",
    provider: "openai",
    envKey: "OPENAI_API_KEY",
    build: () => openai("gpt-4o"),
  },
  {
    id: "gpt-4o-mini",
    label: "GPT-4o mini",
    provider: "openai",
    envKey: "OPENAI_API_KEY",
    build: () => openai("gpt-4o-mini"),
  },
  {
    id: "claude-3-5-sonnet",
    label: "Claude 3.5 Sonnet",
    provider: "anthropic",
    envKey: "ANTHROPIC_API_KEY",
    build: () => anthropic("claude-3-5-sonnet-20241022"),
  },
  {
    id: "claude-3-5-haiku",
    label: "Claude 3.5 Haiku",
    provider: "anthropic",
    envKey: "ANTHROPIC_API_KEY",
    build: () => anthropic("claude-3-5-haiku-20241022"),
  },
  {
    id: "gemini-1.5-pro",
    label: "Gemini 1.5 Pro",
    provider: "google",
    envKey: "GOOGLE_GENERATIVE_AI_API_KEY",
    build: () => google("gemini-1.5-pro-latest"),
  },
  {
    id: "gemini-1.5-flash",
    label: "Gemini 1.5 Flash",
    provider: "google",
    envKey: "GOOGLE_GENERATIVE_AI_API_KEY",
    build: () => google("gemini-1.5-flash-latest"),
  },
];

export interface AvailableModel {
  id: ModelId;
  label: string;
  provider: Provider;
  available: boolean;
}

export function listModels(): AvailableModel[] {
  return MODELS.map((m) => ({
    id: m.id,
    label: m.label,
    provider: m.provider,
    available: Boolean(process.env[m.envKey]),
  }));
}

export function resolveModel(id: string): LanguageModel {
  const def = MODELS.find((m) => m.id === id);
  if (!def) {
    throw new ModelError(`Unknown model: ${id}`, 400);
  }
  if (!process.env[def.envKey]) {
    throw new ModelError(
      `Missing ${def.envKey}. Add it to .env to enable ${def.label}.`,
      400,
    );
  }
  return def.build();
}

/**
 * Secondary model for specialist tool calls. Override with SPECIALIST_MODEL_ID (any configured ModelId).
 * Otherwise prefers a smaller model from the first available provider.
 */
export function resolveSpecialistModel(leadModelId: string): LanguageModel {
  const envId = process.env.SPECIALIST_MODEL_ID?.trim();
  if (envId) {
    return resolveModel(envId);
  }
  if (process.env.OPENAI_API_KEY) {
    return openai("gpt-4o-mini");
  }
  if (process.env.ANTHROPIC_API_KEY) {
    return anthropic("claude-3-5-haiku-20241022");
  }
  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return google("gemini-1.5-flash-latest");
  }
  return resolveModel(leadModelId);
}

export class ModelError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ModelError";
  }
}
