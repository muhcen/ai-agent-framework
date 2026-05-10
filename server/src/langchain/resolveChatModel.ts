import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { ChatAnthropic } from "@langchain/anthropic";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOpenAI } from "@langchain/openai";
import { getModelSpec, isConfiguredModelId, type ModelId } from "../modelRegistry.js";
import { ModelError } from "../models.js";

function assertProviderKey(id: ModelId): void {
  const spec = getModelSpec(id);
  if (!spec) {
    throw new ModelError(`Unknown model: ${id}`, 400);
  }
  if (!process.env[spec.envKey]) {
    throw new ModelError(
      `Missing ${spec.envKey}. Add it to .env to use this model with LangChain.`,
      400,
    );
  }
}

type BuildOpts = {
  maxOutputCap?: number;
};

export function chatModelFromSpec(
  spec: NonNullable<ReturnType<typeof getModelSpec>>,
  opts?: BuildOpts,
): BaseChatModel {
  const cap = opts?.maxOutputCap;
  switch (spec.provider) {
    case "openai":
      return new ChatOpenAI({
        model: spec.providerModelId,
        ...(cap != null ? { maxTokens: cap } : {}),
      });
    case "anthropic":
      return new ChatAnthropic({
        model: spec.providerModelId,
        ...(cap != null ? { maxTokens: cap } : {}),
      });
    case "google":
      return new ChatGoogleGenerativeAI({
        model: spec.providerModelId,
        apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY,
        ...(cap != null ? { maxOutputTokens: cap } : {}),
      });
    default: {
      const _e: never = spec.provider;
      return _e;
    }
  }
}

export function resolveChatModel(id: string): BaseChatModel {
  if (!isConfiguredModelId(id)) {
    throw new ModelError(`Unknown model: ${id}`, 400);
  }
  assertProviderKey(id);
  const spec = getModelSpec(id)!;
  return chatModelFromSpec(spec);
}
