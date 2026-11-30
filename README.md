# ollama-hub

Self-hosted PWA and gateway API to chat with and manage a local Ollama server and tool-using agents on Linux, built for low-VRAM hardware (2GB VRAM, single inference lane, queued jobs, small contexts).

## Workspace Structure

```text
ollama-hub/
  apps/gateway/        Hono HTTP gateway server
  packages/core/       Agent loop, queue, scheduler, ModelBackend interface
  packages/backends/   Model backend implementations (Ollama later)
  packages/tools/      Tool plugins (later)
  packages/shared/     Shared types and Zod schemas
  deploy/              Deployment manifests and scripts
  docs/                Documentation
```

## Prerequisites

- Node.js LTS (`>=22`)
- `pnpm`

## Setup

```bash
cp .env.example .env
pnpm install
```

## Scripts

- `pnpm dev` — Start the `@hub/gateway` dev server (`127.0.0.1:8787` by default)
- `pnpm build` — Build all workspace packages
- `pnpm typecheck` — Run TypeScript typechecking across all packages
- `pnpm lint` — Run ESLint across the repository
- `pnpm test` — Run all Vitest suites
- `pnpm format` — Format files with Prettier

## Verifying the Gateway

Start the gateway in development mode (or build and run it):

```bash
pnpm dev
```

In another terminal, query the health endpoint:

```bash
curl http://127.0.0.1:8787/health
```

Expected response:

```json
{ "status": "ok", "version": "0.1.0" }
```
