import "./cryptoPolyfill.js";
import { config as loadEnv } from "dotenv";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnv({ path: path.resolve(__dirname, "../../.env") });

const WORKSPACE_ROOT = path.resolve(__dirname, "../..");
const WORKSPACE_PROJECT_ID = path.basename(WORKSPACE_ROOT);

import { getPool } from "./db/client.js";
import { ensureProject } from "./db/projects.js";
import { createApp } from "./http/createApp.js";
import { isWebSearchConfigured } from "./langchain/tools/webSearchTools.js";
import { listModels } from "./models.js";

const PORT = Number(process.env.PORT ?? 4000);
const app = createApp();

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("[server] DATABASE_URL is required (PostgreSQL).");
    process.exit(1);
  }

  getPool();
  await ensureProject({
    id: WORKSPACE_PROJECT_ID,
    name: WORKSPACE_PROJECT_ID,
    rootPath: WORKSPACE_ROOT,
  });

  app.listen(PORT, () => {
    const available = listModels().filter((m) => m.available);
    console.log(`[server] listening on http://localhost:${PORT}`);
    if (available.length === 0) {
      console.warn(
        "[server] no provider keys found. Set OPENAI_API_KEY / ANTHROPIC_API_KEY / GOOGLE_GENERATIVE_AI_API_KEY in .env",
      );
    } else {
      console.log(
        `[server] available models: ${available.map((m) => m.id).join(", ")}`,
      );
    }
    if (isWebSearchConfigured()) {
      console.log("[server] web search (Tavily): enabled");
    } else {
      console.warn(
        "[server] web search: TAVILY_API_KEY not set — searchWeb will tell users how to enable it",
      );
    }
  });
}

function isMissingPostgresDatabase(err: unknown): boolean {
  const code = (err as { cause?: { code?: string } })?.cause?.code;
  if (code === "3D000") return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /database .* does not exist/i.test(msg);
}

main().catch((err) => {
  if (isMissingPostgresDatabase(err)) {
    const url = process.env.DATABASE_URL ?? "";
    const nameMatch = url.match(/\/([^/?]+)(?:\?|$)/);
    const dbName = nameMatch?.[1] ?? "your_database";
    console.error(
      "[server] PostgreSQL database does not exist yet (see cause in DATABASE_URL).\n" +
        `  Create it, then apply the schema:\n` +
        `  psql "postgresql://postgres:postgres@localhost:5432/postgres" -c "CREATE DATABASE ${dbName};"\n` +
        `  cd server && pnpm db:push\n` +
        `(Adjust user/host if yours differ from the example.)`,
    );
  } else {
    console.error("[server] failed to start:", err);
  }
  process.exit(1);
});
