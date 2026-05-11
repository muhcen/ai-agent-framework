export type ModelId =
  | "gpt-4o"
  | "gpt-5.5"
  | "gpt-4o-mini"
  | "claude-3-5-sonnet"
  | "claude-3-5-haiku"
  | "gemini-1.5-pro"
  | "gemini-1.5-flash";

export type Provider = "openai" | "anthropic" | "google";

export interface ModelSpec {
  id: ModelId;
  label: string;
  provider: Provider;
  envKey: string;
  /** Provider-native model id for LangChain chat models */
  providerModelId: string;
}

export const MODEL_SPECS: readonly ModelSpec[] = [
  {
    id: "gpt-4o",
    label: "GPT-4o",
    provider: "openai",
    envKey: "OPENAI_API_KEY",
    providerModelId: "gpt-4o",
  },
  {
    id: "gpt-5.5",
    label: "GPT-5.5",
    provider: "openai",
    envKey: "OPENAI_API_KEY",
    providerModelId: "gpt-5.5",
  },
  {
    id: "gpt-4o-mini",
    label: "GPT-4o mini",
    provider: "openai",
    envKey: "OPENAI_API_KEY",
    providerModelId: "gpt-4o-mini",
  },
  {
    id: "claude-3-5-sonnet",
    label: "Claude 3.5 Sonnet",
    provider: "anthropic",
    envKey: "ANTHROPIC_API_KEY",
    providerModelId: "claude-3-5-sonnet-20241022",
  },
  {
    id: "claude-3-5-haiku",
    label: "Claude 3.5 Haiku",
    provider: "anthropic",
    envKey: "ANTHROPIC_API_KEY",
    providerModelId: "claude-3-5-haiku-20241022",
  },
  {
    id: "gemini-1.5-pro",
    label: "Gemini 1.5 Pro",
    provider: "google",
    envKey: "GOOGLE_GENERATIVE_AI_API_KEY",
    providerModelId: "gemini-1.5-pro-latest",
  },
  {
    id: "gemini-1.5-flash",
    label: "Gemini 1.5 Flash",
    provider: "google",
    envKey: "GOOGLE_GENERATIVE_AI_API_KEY",
    providerModelId: "gemini-1.5-flash-latest",
  },
] as const;

const SPEC_BY_ID = new Map(MODEL_SPECS.map((s) => [s.id, s]));

export function getModelSpec(id: string): ModelSpec | undefined {
  return SPEC_BY_ID.get(id as ModelId);
}

export function isConfiguredModelId(id: string): id is ModelId {
  return SPEC_BY_ID.has(id as ModelId);
}
