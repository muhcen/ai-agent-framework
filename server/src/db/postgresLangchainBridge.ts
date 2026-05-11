import { AIMessage, HumanMessage, type BaseMessage } from "@langchain/core/messages";
import * as conv from "./conversation.js";

/**
 * Maps persisted chat rows to LangChain messages (user/assistant only).
 * Use with {@link RunnableWithMessageHistory} or custom chains when you want DB-backed history in LC form.
 */
export async function conversationHistoryAsBaseMessages(
  conversationId: string,
): Promise<BaseMessage[]> {
  const rows = await conv.listMessageRows(conversationId);
  const out: BaseMessage[] = [];
  for (const r of rows) {
    if (r.role === "user") out.push(new HumanMessage(r.content));
    else if (r.role === "assistant") out.push(new AIMessage(r.content));
  }
  return out;
}

/**
 * Drizzle/Postgres-backed conversation + session memory — grouped entry points for app and LangChain-style call sites.
 */
export const PostgresConversationStore = {
  getOrCreateConversation: conv.getOrCreateConversation,
  createConversation: conv.createConversation,
  listMessageRows: conv.listMessageRows,
  appendMessages: conv.appendMessages,
  getConversationMessages: conv.getConversationMessages,
  listConversationsByProject: conv.listConversationsByProject,
  appendConversationFileDiff: conv.appendConversationFileDiff,
  getConversationById: conv.getConversationById,
  getConversationFileDiffById: conv.getConversationFileDiffById,
  listLatestConversationFileDiffs: conv.listLatestConversationFileDiffs,
  markConversationFileDiffStatus: conv.markConversationFileDiffStatus,
  loadSessionMemory: conv.loadSessionMemory,
  saveSessionMemory: conv.saveSessionMemory,
  updateConversationTitleIfDefault: conv.updateConversationTitleIfDefault,
};
