import { embed } from "ai";
import { openai } from "@ai-sdk/openai";
import { eq, ilike, isNotNull, or } from "drizzle-orm";
import { similarity } from "ml-distance";
import { getDb } from "./client.js";
import { documentChunks, documents } from "./schema.js";
import { countDocuments, insertDocumentWithChunk } from "./conversation.js";

const DEMO_DOCS = [
  {
    slug: "pricing",
    title: "Pricing",
    content: "The product has Free, Pro, and Enterprise plans.",
  },
  {
    slug: "refund",
    title: "Refund Policy",
    content: "Refunds are accepted up to 7 days after purchase.",
  },
  {
    slug: "support",
    title: "Support",
    content: "Support is available 24/7 through chat and email.",
  },
] as const;

export type RagHit = {
  id: string;
  title: string;
  slug: string;
  content: string;
  score?: number;
};

async function embedText(text: string): Promise<number[] | null> {
  if (!process.env.OPENAI_API_KEY) return null;
  try {
    const { embedding } = await embed({
      model: openai.embedding("text-embedding-3-small"),
      value: text.slice(0, 8000),
    });
    return embedding;
  } catch (err) {
    console.warn("[rag] embedding failed:", err);
    return null;
  }
}

export async function seedDemoKnowledgeBase(): Promise<void> {
  if ((await countDocuments()) > 0) return;
  for (const doc of DEMO_DOCS) {
    const embedding = await embedText(`${doc.title}\n\n${doc.content}`);
    await insertDocumentWithChunk({
      slug: doc.slug,
      title: doc.title,
      content: doc.content,
      chunkContent: doc.content,
      embedding,
    });
  }
  console.log("[db] seeded demo documents for RAG");
}

export async function searchDocs(query: string): Promise<{
  query: string;
  count: number;
  hits: RagHit[];
}> {
  const q = query.trim();
  if (!q) {
    return { query, count: 0, hits: [] };
  }

  const db = getDb();
  const queryEmbedding = await embedText(q);

  if (queryEmbedding && queryEmbedding.length > 0) {
    const withEmb = await db
      .select({
        content: documentChunks.content,
        title: documents.title,
        slug: documents.slug,
        embedding: documentChunks.embedding,
      })
      .from(documentChunks)
      .innerJoin(documents, eq(documentChunks.documentId, documents.id))
      .where(isNotNull(documentChunks.embedding));

    const scored: RagHit[] = [];
    for (const row of withEmb) {
      const emb = row.embedding;
      if (!Array.isArray(emb) || emb.length !== queryEmbedding.length) continue;
      const score = similarity.cosine(queryEmbedding, emb as number[]);
      if (Number.isNaN(score)) continue;
      scored.push({
        id: row.slug,
        title: row.title,
        slug: row.slug,
        content: row.content,
        score,
      });
    }
    scored.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    const top = scored.slice(0, 8);

    if (top.length > 0) {
      return { query, count: top.length, hits: top };
    }
  }

  const pattern = `%${q}%`;
  const keywordChunks = await db
    .select({
      chunkId: documentChunks.id,
      content: documentChunks.content,
      title: documents.title,
      slug: documents.slug,
    })
    .from(documentChunks)
    .innerJoin(documents, eq(documentChunks.documentId, documents.id))
    .where(
      or(
        ilike(documentChunks.content, pattern),
        ilike(documents.title, pattern),
        ilike(documents.content, pattern),
      ),
    )
    .limit(8);

  const hits: RagHit[] = keywordChunks.map((r) => ({
    id: r.slug,
    title: r.title,
    slug: r.slug,
    content: r.content,
  }));

  return { query, count: hits.length, hits };
}
