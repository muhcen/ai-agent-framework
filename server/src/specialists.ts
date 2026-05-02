import { generateText } from "ai";
import { resolveSpecialistModel } from "./models.js";

export async function runKnowledgeSpecialist(options: {
  leadModelId: string;
  question: string;
  ragContext: string;
}) {
  const model = resolveSpecialistModel(options.leadModelId);
  const { text } = await generateText({
    model,
    system: `You are a Knowledge specialist (a separate model invoked by the lead orchestrator). 
Answer using ONLY the CONTEXT snippets below. If CONTEXT is empty, say no matching internal documents were found.
Cite document titles when you use them. Be concise and helpful.`,
    prompt: `QUESTION:\n${options.question}\n\nCONTEXT:\n${options.ragContext || "(none)"}`,
    maxTokens: 1024,
  });
  return {
    specialist: "knowledge" as const,
    answer: text,
  };
}

export async function runAnalystSpecialist(options: {
  leadModelId: string;
  task: string;
  context?: string;
}) {
  const model = resolveSpecialistModel(options.leadModelId);
  const { text } = await generateText({
    model,
    system: `You are an Analyst specialist (a separate model invoked by the lead orchestrator).
Give structured reasoning: bullet key points, tradeoffs if relevant, then a brief conclusion.
Do not claim you ran tools or searched docs unless the user task explicitly included that data.`,
    prompt: options.context
      ? `TASK:\n${options.task}\n\nADDITIONAL CONTEXT:\n${options.context}`
      : `TASK:\n${options.task}`,
    maxTokens: 1024,
  });
  return {
    specialist: "analyst" as const,
    analysis: text,
  };
}
