import { z } from "zod";

export const chatBodySchema = z.object({
  id: z.string().optional(),
  trigger: z.enum(["submit-message", "regenerate-message"]).optional(),
  messageId: z.string().optional(),
  model: z.string().min(1),
  /** When set, chat history + file diffs attach to this row (must match projectId when project is selected). */
  conversationId: z.string().uuid().optional(),
  sessionId: z.string().min(1).optional(),
  projectId: z.string().trim().min(1).optional(),
  approveRiskyActions: z.boolean().optional(),
  mode: z.enum(["ask", "agent"]).optional().default("ask"),
  messages: z.array(z.record(z.unknown())).min(1),
  system: z.string().optional(),
});

export const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  sessionKey: z.string().trim().min(1).max(200).optional(),
});

export const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(120),
  rootPath: z.string().trim().min(1),
});

export const folderBrowseQuerySchema = z.object({
  path: z.string().trim().optional(),
});

export const projectFilesQuerySchema = z.object({
  depth: z.coerce.number().int().min(1).max(6).optional(),
});

/** Single-file read/write in project explorer UI (path relative to project root). */
export const projectFileQuerySchema = z.object({
  path: z.string().trim().min(1).max(2048),
});

const MAX_EXPLORER_FILE_BODY_BYTES = 512 * 1024;

export const projectFilePutBodySchema = z.object({
  content: z.string().max(MAX_EXPLORER_FILE_BODY_BYTES),
});

export const projectParamsSchema = z.object({
  projectId: z.string().trim().min(1),
});

export const conversationParamsSchema = z.object({
  conversationId: z.string().uuid(),
});

export const conversationDiffParamsSchema = z.object({
  conversationId: z.string().uuid(),
  diffId: z.string().uuid(),
});

export const terminalExecSchema = z.object({
  command: z.string().trim().min(1).max(500),
  confirmRisky: z.boolean().optional(),
});

export const terminalOutputQuerySchema = z.object({
  offset: z.coerce.number().int().min(0).optional(),
});

export const conversationsListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

export const conversationMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(250).optional(),
  beforeMessageId: z.string().uuid().optional(),
});
