import { and, asc, eq } from "drizzle-orm";
import { getDb } from "./client.js";
import {
  conversations,
  documentChunks,
  documents,
  messages,
  sessionMemories,
  supportTickets,
} from "./schema.js";

export type SessionMemoryState = {
  facts: string[];
  recentTopics: string[];
};

export async function getOrCreateConversation(sessionKey: string) {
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
  const created = await db
    .insert(conversations)
    .values({ sessionKey })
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
}

export async function createTicketDraft(
  conversationId: string,
  draft: {
    requestId: string;
    title: string;
    description: string;
    priority: "low" | "medium" | "high";
  },
): Promise<void> {
  const db = getDb();
  await db.insert(supportTickets).values({
    conversationId,
    requestId: draft.requestId,
    status: "draft",
    title: draft.title,
    description: draft.description,
    priority: draft.priority,
  });
}

export async function findDraftByRequestId(
  conversationId: string,
  requestId: string,
) {
  const db = getDb();
  const rows = await db
    .select()
    .from(supportTickets)
    .where(
      and(
        eq(supportTickets.requestId, requestId),
        eq(supportTickets.conversationId, conversationId),
        eq(supportTickets.status, "draft"),
      ),
    )
    .limit(1);
  return rows[0];
}

export async function confirmTicket(
  conversationId: string,
  requestId: string,
  ticketNumber: string,
): Promise<boolean> {
  const db = getDb();
  const draft = await findDraftByRequestId(conversationId, requestId);
  if (!draft) return false;
  await db
    .update(supportTickets)
    .set({
      status: "confirmed",
      ticketNumber,
      confirmedAt: new Date(),
    })
    .where(eq(supportTickets.requestId, requestId));
  return true;
}

export async function insertDocumentWithChunk(input: {
  slug: string;
  title: string;
  content: string;
  chunkContent: string;
  embedding: number[] | null;
}): Promise<void> {
  const db = getDb();
  const docRows = await db
    .insert(documents)
    .values({
      slug: input.slug,
      title: input.title,
      content: input.content,
    })
    .returning({ id: documents.id });
  const doc = docRows[0];
  if (!doc) return;
  if (input.embedding && input.embedding.length > 0) {
    await db.insert(documentChunks).values({
      documentId: doc.id,
      chunkIndex: 0,
      content: input.chunkContent,
      embedding: input.embedding,
    });
  } else {
    await db.insert(documentChunks).values({
      documentId: doc.id,
      chunkIndex: 0,
      content: input.chunkContent,
      embedding: null,
    });
  }
}

export async function countDocuments(): Promise<number> {
  const db = getDb();
  const rows = await db.select({ id: documents.id }).from(documents);
  return rows.length;
}
