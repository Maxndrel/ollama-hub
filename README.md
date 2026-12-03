# ollama-hub

A self-hosted web app and gateway for chatting with a local Ollama server and running tool-using agents on Linux. It is built for low-VRAM hardware (about 2 GB): one inference lane, queued jobs and small contexts. It is laptop-only by design: the gateway listens on `127.0.0.1`.

## What it does

- **Chat** with local models, with conversation history.
- **Models**: see installed and running models, pull new ones, and check whether a model fits your GPU.
- **Agents**: named agents with a model, instructions and a set of tools.
- **Runs**: start an agent on a task, watch it live, and review every step afterwards.
- **Tools**: current time, read a file, fetch a URL and write a note. Files are limited to a sandbox folder.
- **Approvals**: write tools pause the run until you approve or deny. No answer counts as a denial.
- **Notifications**: browser notifications when a run needs approval, finishes or fails.
- **Status banner**: a warning in the app when the gateway is unreachable or degraded.
- **Installable PWA** with a responsive layout.

## Layout

```text
ollama-hub/
  apps/gateway/        Hono HTTP gateway (API, run control, serves the web app)
  apps/web/            React web app (Vite, Tailwind, React Query)
  packages/core/       Agent loop, job queue, ModelBackend interface
  packages/backends/   Ollama backend
  packages/db/         SQLite storage and migrations (Drizzle)
  packages/tools/      Tool implementations
  packages/shared/     Shared types and Zod schemas
  deploy/              Backup and restore scripts, systemd units
  docs/                Configuration and operations reference
```

## Requirements

- Node.js 22 or newer
- pnpm
- Ollama running locally
- `sqlite3` (for backups)

## Setup

```bash
cp .env.example .env
# set AUTH_TOKEN: openssl rand -hex 32
pnpm install
```

## Development

```bash
pnpm dev
```

This starts the gateway on `http://127.0.0.1:8787` and the web app on `http://127.0.0.1:5173`. Open the web app address and log in with your `AUTH_TOKEN`. If the systemd service is running, stop it first, because both use port 8787: `systemctl --user stop ollama-hub`.

## Scripts

- `pnpm dev`: gateway and web app with reloading
- `pnpm build`: build all packages
- `pnpm typecheck`: TypeScript checks
- `pnpm lint`: ESLint
- `pnpm test`: all Vitest suites
- `pnpm format`: Prettier
- `pnpm db:generate`, `pnpm db:migrate`: database migrations

## Running it day to day

The hub runs as a systemd user service that serves both the API and the built web app on `http://127.0.0.1:8787`. A daily timer backs up the database. See [docs/configuration.md](docs/configuration.md) for every setting, service commands, backups, restore and troubleshooting.

To deploy a change:

```bash
pnpm --filter @hub/web build
systemctl --user restart ollama-hub
```

## Checking the gateway

```bash
curl http://127.0.0.1:8787/health
```

Returns `{"status":"ok", ...}` when the database and Ollama are both reachable. It returns `degraded` when Ollama is down and a 503 when the database is down.
