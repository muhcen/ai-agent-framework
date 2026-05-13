import { and, asc, desc, eq, exists, lt, or, sql } from "drizzle-orm";
import { getDb } from "./client.js";
import { conversationFileDiffs, conversations, messages, sessionMemories } from "./schema.js";

export type SessionMemoryState = {
  facts: string[];
  recentTopics: string[];
};

export async function getOrCreateConversation(
  sessionKey: string,
  options?: { projectId?: string; title?: string },
) {
  const db = getDb();
  const existing = await db
    .select()
    .from(conversations)
    .where(eq(conversations.sessionKey, sessionKey))
    .limit(1);
  const row = existing[0];
  if (row) {
    await db
      .update(conversations)
      .set({ updatedAt: new Date() })
      .where(eq(conversations.id, row.id));
    return row;
  }
  const projectId = options?.projectId?.trim() || "default";
  const title = options?.title?.trim() || "New conversation";
  const created = await db
    .insert(conversations)
    .values({ sessionKey, projectId, title })
    .returning();
  const conv = created[0];
  if (!conv) throw new Error("Failed to create conversation");
  await db.insert(sessionMemories).values({
    conversationId: conv.id,
    facts: [],
    recentTopics: [],
  });
  return conv;
}

export async function loadSessionMemory(
  conversationId: string,
): Promise<SessionMemoryState> {
  const db = getDb();
  const rows = await db
    .select()
    .from(sessionMemories)
    .where(eq(sessionMemories.conversationId, conversationId))
    .limit(1);
  const row = rows[0];
  if (!row) {
    await db.insert(sessionMemories).values({
      conversationId,
      facts: [],
      recentTopics: [],
    });
    return { facts: [], recentTopics: [] };
  }
  return {
    facts: row.facts ?? [],
    recentTopics: row.recentTopics ?? [],
  };
}

export async function saveSessionMemory(
  conversationId: string,
  memory: SessionMemoryState,
): Promise<void> {
  const db = getDb();
  await db
    .update(sessionMemories)
    .set({
      facts: memory.facts,
      recentTopics: memory.recentTopics,
    })
    .where(eq(sessionMemories.conversationId, conversationId));
}

export async function listMessageRows(conversationId: string) {
  const db = getDb();
  return db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(asc(messages.createdAt));
}

const DEFAULT_CONVERSATION_PAGE_SIZE = 50;
const MAX_CONVERSATION_PAGE_SIZE = 200;

export async function listConversationsByProject(
  projectId: string,
  options?: { limit?: number; offset?: number },
) {
  const db = getDb();
  const limit = Math.min(
    Math.max(options?.limit ?? DEFAULT_CONVERSATION_PAGE_SIZE, 1),
    MAX_CONVERSATION_PAGE_SIZE,
  );
  const offset = Math.max(options?.offset ?? 0, 0);
  const fetchCount = limit + 1;
  const lastMessageAt = sql<Date>`(
    select max(${messages.createdAt})
    from ${messages}
    where ${messages.conversationId} = ${conversations.id}
  )`;
  const rows = await db
    .select({
      id: conversations.id,
      projectId: conversations.projectId,
      title: conversations.title,
      sessionKey: conversations.sessionKey,
      createdAt: conversations.createdAt,
      updatedAt: conversations.updatedAt,
    })
    .from(conversations)
    .where(
      and(
        eq(conversations.projectId, projectId),
        exists(
          db
            .select({ one: sql`1` })
            .from(messages)
            .where(eq(messages.conversationId, conversations.id)),
        ),
      ),
    )
    .orderBy(desc(lastMessageAt))
    .offset(offset)
    .limit(fetchCount);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return { conversations: page, hasMore };
}

export async function createConversation(input: {
  projectId: string;
  title: string;
  sessionKey: string;
}) {
  const db = getDb();
  const created = await db
    .insert(conversations)
    .values({
      projectId: input.projectId,
      title: input.title,
      sessionKey: input.sessionKey,
    })
    .returning();
  const conv = created[0];
  if (!conv) {
    throw new Error("Failed to create conversation");
  }
  await db.insert(sessionMemories).values({
    conversationId: conv.id,
    facts: [],
    recentTopics: [],
  });
  return conv;
}

const DEFAULT_MESSAGE_PAGE_SIZE = 100;
const MAX_MESSAGE_PAGE_SIZE = 250;

export async function getConversationMessages(
  conversationId: string,
  options?: { limit?: number; beforeMessageId?: string },
) {
  const db = getDb();
  const limit = Math.min(
    Math.max(options?.limit ?? DEFAULT_MESSAGE_PAGE_SIZE, 1),
    MAX_MESSAGE_PAGE_SIZE,
  );
  const fetchCount = limit + 1;

  const baseFilter = eq(messages.conversationId, conversationId);

  let whereClause = baseFilter;
  if (options?.beforeMessageId) {
    const cursorRows = await db
      .select({ createdAt: messages.createdAt, id: messages.id })
      .from(messages)
      .where(and(eq(messages.id, options.beforeMessageId), baseFilter))
      .limit(1);
    const cursor = cursorRows[0];
    if (!cursor) {
      const err = new Error("Cursor message not found for this conversation") as Error & {
        code?: string;
      };
      err.code = "CURSOR_NOT_FOUND";
      throw err;
    }
    whereClause = and(
      baseFilter,
      or(
        lt(messages.createdAt, cursor.createdAt),
        and(eq(messages.createdAt, cursor.createdAt), lt(messages.id, cursor.id)),
      ),
    )!;
  }

  const rows = await db
    .select({
      id: messages.id,
      role: messages.role,
      content: messages.content,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(whereClause)
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(fetchCount);

  const hasMore = rows.length > limit;
  const slice = hasMore ? rows.slice(0, limit) : rows;
  slice.reverse();

  return { messages: slice, hasMore };
}

export async function updateConversationTitleIfDefault(
  conversationId: string,
  nextTitle: string,
): Promise<void> {
  const db = getDb();
  await db
    .update(conversations)
    .set({
      title: nextTitle,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.title, "New conversation"),
      ),
    );
}

export async function appendMessages(
  conversationId: string,
  rows: Array<{ role: "system" | "user" | "assistant"; content: string }>,
): Promise<void> {
  if (rows.length === 0) return;
  const db = getDb();
  await db.insert(messages).values(
    rows.map((r) => ({
      conversationId,
      role: r.role,
      content: r.content,
    })),
  );
  await db
    .update(conversations)
    .set({ updatedAt: new Date() })
    .where(eq(conversations.id, conversationId));
}

export async function appendConversationFileDiff(
  conversationId: string,
  row: {
    relativePath: string;
    linesAdded: number;
    linesRemoved: number;
    unifiedDiff: string;
    previousContent: string | null;
  },
): Promise<string> {
  const db = getDb();
  const inserted = await db
    .insert(conversationFileDiffs)
    .values({
      conversationId,
      relativePath: row.relativePath,
      linesAdded: row.linesAdded,
      linesRemoved: row.linesRemoved,
      unifiedDiff: row.unifiedDiff,
      previousContent: row.previousContent,
      status: "pending",
    })
    .returning({ id: conversationFileDiffs.id });
  const id = inserted[0]?.id;
  if (!id) {
    throw new Error("Failed to insert conversation file diff");
  }
  await db
    .update(conversations)
    .set({ updatedAt: new Date() })
    .where(eq(conversations.id, conversationId));
  return id;
}

export async function listLatestConversationFileDiffs(conversationId: string): Promise<
  Array<{
    id: string;
    relativePath: string;
    linesAdded: number;
    linesRemoved: number;
    unifiedDiff: string;
    status: "pending" | "kept" | "undone";
    canUndo: boolean;
    createdAt: Date;
  }>
> {
  const db = getDb();
  const rows = await db
    .select({
      id: conversationFileDiffs.id,
      relativePath: conversationFileDiffs.relativePath,
      linesAdded: conversationFileDiffs.linesAdded,
      linesRemoved: conversationFileDiffs.linesRemoved,
      unifiedDiff: conversationFileDiffs.unifiedDiff,
      previousContent: conversationFileDiffs.previousContent,
      status: conversationFileDiffs.status,
      createdAt: conversationFileDiffs.createdAt,
    })
    .from(conversationFileDiffs)
    .where(eq(conversationFileDiffs.conversationId, conversationId))
    .orderBy(desc(conversationFileDiffs.createdAt));

  const latestByPath = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    if (row.status !== "pending") continue;
    if (!latestByPath.has(row.relativePath)) {
      latestByPath.set(row.relativePath, row);
    }
  }
  return Array.from(latestByPath.values())
    .map((row) => ({
      id: row.id,
      relativePath: row.relativePath,
      linesAdded: row.linesAdded,
      linesRemoved: row.linesRemoved,
      unifiedDiff: row.unifiedDiff,
      status: row.status,
      canUndo: true,
      createdAt: row.createdAt,
    }))
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

export async function getConversationById(conversationId: string) {
  const db = getDb();
  const rows = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  return rows[0] ?? null;
}

export async function getConversationFileDiffById(conversationId: string, diffId: string) {
  const db = getDb();
  const rows = await db
    .select()
    .from(conversationFileDiffs)
    .where(and(eq(conversationFileDiffs.id, diffId), eq(conversationFileDiffs.conversationId, conversationId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function markConversationFileDiffStatus(
  conversationId: string,
  diffId: string,
  status: "kept" | "undone",
): Promise<void> {
  const db = getDb();
  await db
    .update(conversationFileDiffs)
    .set({ status })
    .where(and(eq(conversationFileDiffs.id, diffId), eq(conversationFileDiffs.conversationId, conversationId)));
  await db
    .update(conversations)
    .set({ updatedAt: new Date() })
    .where(eq(conversations.id, conversationId));
}
