import type { StructuredToolInterface } from "@langchain/core/tools";
import { tool } from "langchain";
import { z } from "zod";

const TAVILY_SEARCH_URL = "https://api.tavily.com/search";

const searchWebSchema = z.object({
  query: z
    .string()
    .min(1)
    .describe("Natural-language search query for the public web."),
  maxResults: z
    .number()
    .int()
    .min(1)
    .max(10)
    .optional()
    .describe("Number of results to return (1–10). Default 5."),
});

export function isWebSearchConfigured(): boolean {
  return Boolean(process.env.TAVILY_API_KEY?.trim());
}

type TavilyResult = {
  title?: string;
  url?: string;
  content?: string;
};

type TavilyResponse = {
  answer?: string;
  results?: TavilyResult[];
  error?: string;
};

export function createWebSearchTools(): StructuredToolInterface[] {
  return [
    tool(
      async (input: z.infer<typeof searchWebSchema>) => {
        if (!isWebSearchConfigured()) {
          return (
            "Web search is not configured on this server. The operator must set TAVILY_API_KEY in the .env file at the repository root (see .env.example), restart the server, then try again."
          );
        }

        const apiKey = process.env.TAVILY_API_KEY!.trim();
        const maxResults = input.maxResults ?? 5;

        let res: Response;
        try {
          res = await fetch(TAVILY_SEARCH_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              api_key: apiKey,
              query: input.query,
              search_depth: "basic",
              include_answer: true,
              max_results: maxResults,
            }),
            signal: AbortSignal.timeout(45_000),
          });
        } catch (e) {
          const msg = e instanceof Error ? e.message : "Request failed";
          return JSON.stringify({ error: `Web search request failed: ${msg}` });
        }

        const raw = (await res.json()) as TavilyResponse;
        if (!res.ok) {
          const err =
            typeof raw.error === "string"
              ? raw.error
              : `HTTP ${res.status}`;
          return JSON.stringify({ error: `Web search failed: ${err}` });
        }

        const lines: string[] = [];
        if (raw.answer) lines.push(`Summary: ${raw.answer}`);
        const results = raw.results ?? [];
        for (let i = 0; i < results.length; i++) {
          const r = results[i]!;
          const title = r.title ?? "(no title)";
          const url = r.url ?? "";
          const snippet = (r.content ?? "").replace(/\s+/g, " ").trim();
          lines.push(`${i + 1}. ${title}${url ? ` — ${url}` : ""}`);
          if (snippet) lines.push(`   ${snippet}`);
        }
        return lines.length > 0 ? lines.join("\n") : "No results returned.";
      },
      {
        name: "searchWeb",
        description:
          "Live web search (Tavily). Use for official product/docs sites, release notes, package registries, current APIs, or anything outside the local repo. Call this whenever the user asks to check a website or documentation online—do not refuse by claiming you cannot browse.",
        schema: searchWebSchema,
      },
    ),
  ];
}
