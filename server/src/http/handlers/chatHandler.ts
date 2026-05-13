import type { NextFunction, Request, Response } from "express";
import { createAgent } from "langchain";
import type { UIMessage } from "../../bridge/vercelAiLangchain.js";
import {
  agentStreamToUiMessageStream,
  pipeUiMessageStreamToExpress,
  textFromUiMessage,
  uiMessagesToLangchainMessages,
} from "../../bridge/vercelAiLangchain.js";
import { createChatLangchainTools } from "../../langchain/chatTools.js";
import { resolveChatModel } from "../../langchain/resolveChatModel.js";
import { buildLeadOrchestratorSystemPrompt } from "../../prompts/leadOrchestratorPrompt.js";
import { PostgresConversationStore } from "../../db/postgresLangchainBridge.js";
import { getProjectById } from "../../db/projects.js";
import { chatBodySchema } from "../schemas.js";
import {
  deriveConversationTitleFromText,
  rememberFromUserMessage,
} from "../domainHelpers.js";

export async function handleChatPost(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const parsed = chatBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }

    const uiMessages = parsed.data.messages as unknown as UIMessage[];
    const { model, system } = parsed.data;
    const lcModel = resolveChatModel(model);

    let workspaceProject: { id: string; name: string; rootPath: string } | null = null;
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
    const hasWorkspaceTools = Boolean(workspaceProject);

    let conversation;
    if (parsed.data.conversationId) {
      conversation = await PostgresConversationStore.getConversationById(parsed.data.conversationId);
      if (!conversation) {
        res.status(400).json({ error: "Unknown conversationId" });
        return;
      }
      if (
        parsed.data.projectId &&
        conversation.projectId !== parsed.data.projectId
      ) {
        res.status(400).json({ error: "conversationId does not belong to this project" });
        return;
      }
    } else {
      const sessionKey = parsed.data.sessionId ?? "anonymous";
      conversation = await PostgresConversationStore.getOrCreateConversation(sessionKey, {
        projectId: parsed.data.projectId,
      });
    }
    const conversationId = conversation.id;

    let memory = await PostgresConversationStore.loadSessionMemory(conversationId);

    const lastUserUi = [...uiMessages].reverse().find((m) => m.role === "user");
    const lastUserMessage = lastUserUi ? textFromUiMessage(lastUserUi) : "";
    if (lastUserMessage.trim()) {
      const nextTitle = deriveConversationTitleFromText(lastUserMessage);
      await PostgresConversationStore.updateConversationTitleIfDefault(conversationId, nextTitle);
    }
    rememberFromUserMessage(memory, lastUserMessage);
    await PostgresConversationStore.saveSessionMemory(conversationId, memory);

    const existingRows = await PostgresConversationStore.listMessageRows(conversationId);
    const newSlices = uiMessages.slice(existingRows.length);
    if (newSlices.length > 0) {
      const rows = newSlices
        .map((m) => {
          if (m.role !== "user" && m.role !== "assistant") return null;
          const content = textFromUiMessage(m);
          if (!content.trim()) return null;
          return { role: m.role, content };
        })
        .filter((r): r is { role: "user" | "assistant"; content: string } => r != null);
      if (rows.length > 0) {
        await PostgresConversationStore.appendMessages(conversationId, rows);
      }
    }

    const memorySystem = buildLeadOrchestratorSystemPrompt({
      workspaceProject,
      chatMode,
      memory,
    });

    const systemPrompt = system ? `${memorySystem}\n\n${system}` : memorySystem;
    const langchainMessages = await uiMessagesToLangchainMessages(uiMessages);

    const tools = createChatLangchainTools({
      projectId: workspaceProject?.id ?? null,
      projectRoot: workspaceProject?.rootPath ?? null,
      allowWrites: chatMode === "agent",
      approveRiskyActions: parsed.data.approveRiskyActions === true,
      onWriteProjectFile: async (payload) => {
        try {
          return await PostgresConversationStore.appendConversationFileDiff(conversationId, payload);
        } catch (e) {
          console.error("[chat] persist file diff:", e);
          return undefined;
        }
      },
    });

    const agent = createAgent({
      model: lcModel,
      tools,
      systemPrompt,
    });

    const agentStream = await agent.stream(
      { messages: langchainMessages },
      {
        streamMode: ["values", "messages"] as const,
        recursionLimit: hasWorkspaceTools ? 50 : 30,
      },
    );

    const uiStream = agentStreamToUiMessageStream(agentStream, {
      onFinal: async (completion) => {
        if (!completion?.trim()) return;
        try {
          await PostgresConversationStore.appendMessages(conversationId, [
            { role: "assistant", content: completion },
          ]);
        } catch (e) {
          console.error("[chat] persist assistant message:", e);
        }
      },
    });

    pipeUiMessageStreamToExpress(res, uiStream);
  } catch (err) {
    next(err);
  }
}
