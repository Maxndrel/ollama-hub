---
trigger: always_on
---

# ollama-hub Project Rules

## Project Overview

- **Project**: Self-hosted PWA + gateway API to chat with and manage a local Ollama server and tool-using agents. Runs on Linux.
- **Hardware constraint**: The GPU has only 2GB VRAM. Design for ONE inference lane, tiny models (`qwen3:1.7b`, `llama3.2:1b`), small contexts (`4096`), and queue everything.

## Tech Stack

- **Language & Tooling**: TypeScript (`strict`), `pnpm` workspaces, Node LTS, ESLint + Prettier, Vitest.
- **Gateway**: Hono (`apps/gateway`).
- **Persistence**: Drizzle ORM + `better-sqlite3` (SQLite, WAL mode) in `packages/db` (`@hub/db`).
- **Validation**: Zod.
- **Web App**: React + Vite + Tailwind (added in a later step in `apps/web`).

## Architecture Rules

- All model access goes through a `ModelBackend` interface in `packages/core`; no direct Ollama calls anywhere else.
- Infrastructure sits behind interfaces (`JobQueue`, `Storage`, repository interfaces) in `packages/core` so SQLite/in-process can later be swapped for Postgres/Redis.
- Database schema, migrations, and SQLite repository implementations live in `packages/db` (`@hub/db`).
- Agents are data (DB records), not code.
- Tools are plugins in `packages/tools`, each with a JSON-schema definition and a permission level (`read` | `write` | `dangerous`).
- Ollama must only ever be reached on `localhost` (`127.0.0.1` / `localhost`).

## Code Rules

- Small, focused files.
- Named exports (avoid default exports).
- Zod validation at every boundary (env, HTTP inputs, tool args, DB/external payloads).
- No `any`.
- Typed errors.
- Unit tests for core logic.
- Conventional commit messages (e.g., `chore:`, `feat:`, `fix:`, `test:`, `docs:`).

## Workflow Rule

- After each task, run `typecheck` + `lint` + `test`, then summarize what changed and exactly how the user can verify it.
