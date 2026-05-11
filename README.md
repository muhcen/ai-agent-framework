# AI Chat Demo

A minimal multi-model AI chat demo built with the Vercel AI SDK, Express, React, and Tailwind.

## Stack

- **Backend:** Express + TypeScript + [Vercel AI SDK](https://sdk.vercel.ai/) (`ai`, `@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`)
- **Frontend:** Vite + React + TypeScript + Tailwind CSS, using `useChat` from `@ai-sdk/react`
- **Streaming:** Server-Sent Events through the Vercel AI SDK data stream protocol

## Project structure

```text
.
├── server/         # Express backend (streamText + multi-provider)
│   └── src/
│       ├── index.ts
│       └── models.ts
├── web/            # Vite + React frontend
│   └── src/
│       ├── App.tsx
│       ├── components/
│       └── lib/
├── .env.example    # provider API keys
└── package.json    # root scripts
```

## Prerequisites

- Node.js >= 20
- pnpm >= 9 (`npm i -g pnpm`)
- At least one provider API key (OpenAI, Anthropic, or Google)

## Setup

```bash
# 1. Install dependencies
pnpm install

# 2. Configure env
cp .env.example .env
# Then edit .env and add at least one provider key:
#   OPENAI_API_KEY=...
#   ANTHROPIC_API_KEY=...
#   GOOGLE_GENERATIVE_AI_API_KEY=...

# 3. Run dev (starts server on :4000 and web on :5173)
pnpm dev
```

Open http://localhost:5173 in your browser.

The model dropdown only shows models whose provider has a key configured. Models without a key are disabled.

## Available models

| Model | Provider | Env key |
|---|---|---|
| `gpt-4o` | OpenAI | `OPENAI_API_KEY` |
| `gpt-5.5` | OpenAI | `OPENAI_API_KEY` |
| `gpt-4o-mini` | OpenAI | `OPENAI_API_KEY` |
| `claude-3-5-sonnet` | Anthropic | `ANTHROPIC_API_KEY` |
| `claude-3-5-haiku` | Anthropic | `ANTHROPIC_API_KEY` |
| `gemini-1.5-pro` | Google | `GOOGLE_GENERATIVE_AI_API_KEY` |
| `gemini-1.5-flash` | Google | `GOOGLE_GENERATIVE_AI_API_KEY` |

To add or change models, edit [`server/src/models.ts`](server/src/models.ts).

## API

The backend exposes two endpoints:

- `GET /api/models` — list all configured models with availability flags
- `POST /api/chat` — chat completion via Vercel AI SDK data stream
  - Body: `{ model: string, messages: { role, content }[], system?: string }`

## Production build

```bash
pnpm build         # builds server and web
pnpm --filter server start
# Serve web/dist with any static host (nginx, caddy, vercel, etc.)
```

The web frontend talks to the server via `/api/*`. In production, configure your reverse proxy to forward `/api` to the Node server.

## Notes

- The frontend uses `useChat` from `@ai-sdk/react` which speaks the AI SDK data stream protocol natively.
- Multi-user / auth / rate-limiting / persistence are intentionally out of scope for this demo. Add them at the Express layer when you wire this into your real backend.
