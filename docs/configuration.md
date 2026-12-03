# Configuration and operations

The gateway reads settings from environment variables. It loads `<repo>/.env` at startup,
and variables already set in the environment win over the file. Invalid values stop the
gateway at startup with a `Configuration error:` message that names the setting.

## Settings

| Variable | Default | Allowed values | Purpose |
|---|---|---|---|
| `AUTH_TOKEN` | none (required) | 16+ characters | Bearer token for every `/api/*` route and the login. Generate with `openssl rand -hex 32`. The gateway will not start without it. |
| `GATEWAY_PORT` | `8787` | 1-65535 | Port the gateway listens on. It always binds to `127.0.0.1`. |
| `DB_PATH` | `./data/hub.db` | any path | SQLite database file. Relative paths resolve from the working directory. |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | a localhost URL | Where Ollama listens. |
| `OLLAMA_TIMEOUT_MS` | `15000` | 1000-600000 | Timeout for Ollama requests that are not model replies. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` | Log detail. `/health` requests log only at `debug`. |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | comma-separated URLs | Browser origins allowed to call `/api`. Only needed when the page is served from another address, such as the Vite dev server. |
| `WEB_DIST_DIR` | unset | a folder path | Built web app (`apps/web/dist`). When set, the gateway serves the web app itself. The service sets it. |
| `DEFAULT_MODEL` | `qwen3:1.7b` | any model name | Model used when a request names none. |
| `NUM_CTX` | `4096` | 512-131072 | Context length. Keep equal to Ollama's `OLLAMA_CONTEXT_LENGTH`: changing it forces a model reload. |
| `REPLY_RESERVE` | `1024` | 0 up to below `NUM_CTX` | Tokens kept free for the reply. |
| `QUEUE_MAX` | `16` | 0-1000 | Jobs allowed to wait behind the single running one. |
| `JOB_TIMEOUT_MS` | `300000` | 1000-3600000 | Longest a single job may run. |
| `APPROVAL_TIMEOUT_MS` | `120000` | 5000-900000 | How long a write tool waits for you. No answer counts as a denial. |
| `MAX_BODY_BYTES` | `65536` | 1024-10000000 | Largest request body accepted. |
| `CHAT_RATE_BURST` | `20` | 1-1000 | Chat requests allowed in a burst. |
| `CHAT_RATE_PER_MINUTE` | `30` | 1-100000 | Sustained chat request rate. |
| `TOOLS_SANDBOX_DIR` | `./data/sandbox` | any path | The only folder the file tools can read and write. |
| `HUB_TIME_ZONE` | the machine's zone | IANA name, e.g. `Africa/Lagos` | Time zone stated in the agent's system prompt. |

## Running the hub

The hub runs as a systemd user service. Unit files live in `deploy/systemd/` and are
copied to `~/.config/systemd/user/`. Linger is enabled, so it starts at boot and keeps
running after you log out.

| Task | Command |
|---|---|
| Status | `systemctl --user status ollama-hub` |
| Follow logs | `journalctl --user -u ollama-hub -f` |
| Restart | `systemctl --user restart ollama-hub` |
| Stop / start | `systemctl --user stop ollama-hub` / `systemctl --user start ollama-hub` |
| Health check | `curl -s http://127.0.0.1:8787/health` |

The gateway reads `.env` and `index.html` once at startup. After changing `.env` or
rebuilding the web app, restart the service.

### Deploying a change

```bash
cd ~/Projects/ollama-hub
pnpm install
pnpm --filter @hub/web build
systemctl --user restart ollama-hub
curl -s http://127.0.0.1:8787/health
```

Database migrations are applied by the gateway at startup.

### Developing

`pnpm dev` and the service both use port 8787. Run `systemctl --user stop ollama-hub`
before `pnpm dev`, and `systemctl --user start ollama-hub` afterwards. The dev web app is
on `http://127.0.0.1:5173`. The service serves it on `http://127.0.0.1:8787`.

### If the service will not start

Run `journalctl --user -u ollama-hub -n 30 --no-pager`. Common causes:

- `Configuration error:` names a bad or missing setting in `.env`.
- `No such file` for the node path: the unit hard-codes the mise Node path. Update
  `ExecStart` in `deploy/systemd/ollama-hub.service`, copy it to
  `~/.config/systemd/user/`, then run `systemctl --user daemon-reload` and restart.
- `WEB_DIST_DIR is set but ... does not exist`: run `pnpm --filter @hub/web build`.
- `EADDRINUSE`: another process holds the port, often a leftover `pnpm dev`.

## Backups

`deploy/backup.sh` makes a consistent copy of the database with SQLite's own backup
command. It is safe while the gateway runs, checks the copy with `PRAGMA integrity_check`,
and keeps the newest 14 files. A systemd timer runs it daily at about 03:30 and catches up
after a missed run (`Persistent=true`).

| Setting | Default | Purpose |
|---|---|---|
| `BACKUP_DIR` | `~/ollama-hub-backups` | Where backups are written (mode 700, files mode 600). |
| `KEEP` | `14` | How many backups to keep. |
| `DB_PATH` | `<repo>/data/hub.db` | Database to back up. |

Manual backup: `deploy/backup.sh`. Timer status: `systemctl --user list-timers ollama-hub-backup.timer`.

Backups stay on the same disk as the database. They protect against mistakes and a
corrupted database, but not against losing the machine. Copy `~/ollama-hub-backups` to
another disk or machine now and then.

### Restoring

```bash
systemctl --user stop ollama-hub
deploy/restore.sh ~/ollama-hub-backups/hub-YYYYMMDD-HHMMSS.db
systemctl --user start ollama-hub
```

The restore script refuses damaged backups, refuses to run while the gateway is up, and
keeps the old database next to the new one as `hub.db.before-restore-<time>`.
