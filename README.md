# AI Agent Framework Demo

A multi-model AI chat and agent demo: **LangChain** agents with tools, **Vercel AI SDK** streaming to the UI, **Express**, **React**, **Tailwind**, and **PostgreSQL** (conversations and project metadata via **Drizzle ORM**).

## Stack

- **Backend:** Express (TypeScript), LangChain chat models + agent tools, AI SDK bridge for UI message streams
- **Frontend:** Vite + React + TypeScript + Tailwind, `@ai-sdk/react` (`useChat`)
- **Data:** PostgreSQL + Drizzle (`pnpm db:push` applies schema)
- **Optional:** [Tavily](https://tavily.com) web search when `TAVILY_API_KEY` is set

## Project structure

```text
.
├── server/
│   ├── src/
│   │   ├── index.ts              # entry, env, DB bootstrap
│   │   ├── modelRegistry.ts      # model ids, labels, provider model names
│   │   ├── models.ts             # listModels() / availability from env keys
│   │   ├── db/                   # Drizzle schema, pool, conversation bridge
│   │   ├── http/                 # Express app, routes, chat handler
│   │   └── langchain/            # tools, model resolution
│   └── drizzle.config.ts
├── web/                          # Vite + React SPA
├── .env.example
├── pnpm-workspace.yaml
└── package.json                  # root scripts (dev, build, start)
```

## Prerequisites

- **Node.js** >= 20
- **pnpm** >= 9 (`npm i -g pnpm`)
- **PostgreSQL** running locally or remotely (the server requires `DATABASE_URL` at startup)
- At least one **LLM provider** API key (OpenAI, Anthropic, or Google)

## Setup

### 1. Install dependencies

```bash
pnpm install
```

### 2. Create a database

Create an empty database (name can match what you put in `DATABASE_URL`). Example:

```bash
psql "postgresql://postgres:postgres@localhost:5432/postgres" -c "CREATE DATABASE ai_agent_demo;"
```

### 3. Configure environment

```bash
cp .env.example .env
```

Edit `.env`:

- Set **`DATABASE_URL`** (required). Example: `postgresql://postgres:postgres@localhost:5432/ai_agent_demo`
- Set at least one of: **`OPENAI_API_KEY`**, **`ANTHROPIC_API_KEY`**, **`GOOGLE_GENERATIVE_AI_API_KEY`**
- Optional: **`TAVILY_API_KEY`** for live web search in the agent
- Optional: **`PORT`** for the API (default `4000`). The Vite dev server proxies `/api` to this port; override the proxy target with **`SERVER_PORT`** if the API listens elsewhere.

### 4. Apply database schema

From the repo root:

```bash
cd server && pnpm db:push
```

(Optional) Open Drizzle Studio:

```bash
cd server && pnpm db:studio
```

### 5. Run development servers

From the repo root:

```bash
pnpm dev
```

This starts the API (default **http://localhost:4000**) and the web app (**http://localhost:5173**). Open the web URL in your browser.

The model dropdown only lists models whose provider key is set; others stay disabled.

## Environment variables

| Variable | Required | Purpose |
|----------|----------|---------|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `OPENAI_API_KEY` | No* | OpenAI models |
| `ANTHROPIC_API_KEY` | No* | Anthropic models |
| `GOOGLE_GENERATIVE_AI_API_KEY` | No* | Google Gemini models |
| `TAVILY_API_KEY` | No | Web search tool for the agent |
| `PORT` | No | API listen port (default `4000`) |

\*At least one provider key is needed to chat; the server still starts if none are set (with a warning).

## Scripts (root)

| Command | Description |
|---------|-------------|
| `pnpm dev` | Run API + Vite dev with hot reload |
| `pnpm build` | Build server (`tsc`) and web (`vite build`) |
| `pnpm start` | Run compiled server (`node dist/index.js` in `server/`) |

**Server-only** (from `server/`): `pnpm typecheck`, `pnpm db:push`, `pnpm db:studio`.

**Web-only** (from `web/`): `pnpm typecheck`, `pnpm preview` (after `pnpm build`).

## Available models

| Model id | Provider | Env key |
|----------|----------|---------|
| `gpt-4o`, `gpt-5.5`, `gpt-4o-mini` | OpenAI | `OPENAI_API_KEY` |
| `claude-3-5-sonnet`, `claude-3-5-haiku` | Anthropic | `ANTHROPIC_API_KEY` |
| `gemini-1.5-pro`, `gemini-1.5-flash` | Google | `GOOGLE_GENERATIVE_AI_API_KEY` |

To add or change models, edit [`server/src/modelRegistry.ts`](server/src/modelRegistry.ts).

## API overview

All routes are under `/api`. The Vite dev config proxies `/api` to the backend.

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/health` | Liveness + database check |
| `GET` | `/api/models` | List models and availability |
| `GET` / `POST` | `/api/projects` | List / create workspace projects |
| `GET` | `/api/folders` | Browse folders (query params) |
| `GET` | `/api/projects/:projectId/files` | Project file tree |
| `GET` | `/api/projects/:projectId/context` | Project context for the UI |
| `GET` / `POST` | `/api/projects/:projectId/conversations` | List / create conversations |
| `GET` | `/api/conversations/:conversationId/messages` | Messages for a conversation |
| `GET` | `/api/conversations/:conversationId/diffs` | Stored diffs |
| `POST` | `/api/conversations/:conversationId/diffs/:diffId/keep` | Accept a pending file diff |
| `POST` | `/api/conversations/:conversationId/diffs/:diffId/undo` | Revert a pending file diff |
| `POST` | `/api/projects/:projectId/terminal/exec` | Run terminal command (sandboxed session) |
| `GET` | `/api/projects/:projectId/terminal/output` | Terminal output stream |
| `POST` | `/api/chat` | Agent/chat stream (AI SDK UI protocol) |

`POST /api/chat` accepts JSON validated by the server (see [`server/src/http/schemas.ts`](server/src/http/schemas.ts)): fields include `model`, `messages`, optional `projectId`, `conversationId`, `mode` (`ask` | `agent`), `system`, and others used by the UI.

## Production build

```bash
pnpm build
pnpm start
```

Serve `web/dist` as static files and reverse-proxy `/api` to the Node process (same origin is simplest). Ensure `DATABASE_URL` and provider keys are set in the production environment.

## Troubleshooting

- **Server exits on startup with `DATABASE_URL is required`:** Add a valid PostgreSQL URL to `.env` at the **repo root** (the server loads `../../.env` from `server/dist`).
- **`database ... does not exist`:** Create the database with `psql`, then run `pnpm db:push` from `server/`.
- **Web cannot reach API in dev:** Confirm the API port matches Vite’s proxy (`PORT` / `SERVER_PORT` in [`web/vite.config.ts`](web/vite.config.ts)).

## Notes

- Persistence (conversations, projects) is **real** (PostgreSQL), but this remains a **demo**: review auth, rate limits, and sandboxing before production use.
- Without `TAVILY_API_KEY`, web search is disabled; the agent can still explain how to enable it.
