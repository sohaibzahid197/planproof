# Zero-cost deployment guide (Mac + Cloudflare Quick Tunnel)

**Hosting cost:** $0.

- Your Mac runs the production Docker container.
- Cloudflare's free, account-less Quick Tunnel gives it a temporary public HTTPS URL.
- No cloud account, billing, domain or subscription is involved.

The design and its risks are in [ZERO_COST_DEPLOYMENT_PLAN.md](ZERO_COST_DEPLOYMENT_PLAN.md).

> **The public URL is temporary.** It looks like `https://<random-words>.trycloudflare.com` and **changes every time the tunnel restarts**. After a restart, give judges the new URL.

## Requirements (already present on this Mac)

- Docker Desktop (running)
- `cloudflared`; install it with `brew install cloudflared` if missing
- Node 24
- The git-ignored files `.env` and `.planproof/production.env`. The scripts never print their contents.

## Start

```bash
scripts/start-demo.sh
```

The script:
1. Builds the production image if it's missing. Add `--rebuild` after pulling new code.
2. Seeds the read-only recorded demonstration once.
3. Starts the tunnel and reads its URL. It retries if Cloudflare is slow; on some networks one Cloudflare address is unreachable, and the script makes `cloudflared` fall back to IPv6 automatically.
4. Starts **exactly one** app container, bound to `127.0.0.1:8787` and configured with that exact public origin.
5. Checks health locally and through the public URL.
6. Keeps the Mac awake (`caffeinate`) while the tunnel runs.
7. Prints:

```
Public URL (temporary): https://….trycloudflare.com   [reachable]
Local reviewer URL:     http://localhost:8787
```

Processes keep running after you close the terminal: `nohup`, and the container uses `--restart unless-stopped`.

## Find the current public URL

```bash
scripts/demo-status.sh
```

This shows the container state and health, whether the tunnel is running, the URL, local and public health, the signing-key fingerprint and the data size. You can also read the URL directly with `cat .planproof/demo/public-url`.

## Stop

```bash
scripts/stop-demo.sh          # stop the public tunnel only (the URL dies; the app keeps running locally)
scripts/stop-demo.sh --all    # also stop the app container gracefully (SIGTERM)
```

Neither command ever deletes data.

## Restart

| What | Command | URL changes? |
|---|---|---|
| App only (after a crash or config change) | `docker restart planproof-demo` | No |
| App with new code | `git pull && scripts/start-demo.sh --rebuild` | No (if the tunnel is up) |
| Tunnel | `scripts/stop-demo.sh && scripts/start-demo.sh` | **Yes** |
| Everything after a reboot | Start Docker Desktop, then `scripts/start-demo.sh` | **Yes** |

## When the Mac sleeps, shuts down or goes offline

- **Sleep:**
  - `caffeinate` prevents idle sleep while the tunnel runs.
  - Closing the lid on battery still sleeps the Mac, so keep it on power with the lid open, or use clamshell mode with an external display.
  - While asleep, the URL returns a Cloudflare error. On wake, `cloudflared` usually reconnects with the **same** URL; if `demo-status.sh` shows the public URL unreachable, run `scripts/stop-demo.sh && scripts/start-demo.sh`, which gives a new URL.
- **Shutdown or reboot:**
  - The demo is offline. Data is safe on disk.
  - After boot, start Docker Desktop and run `scripts/start-demo.sh`; you get a new URL.
- **Network loss:** the URL is unreachable until the network returns. `cloudflared` reconnects by itself.

## Data, keys and backups

| What | Where (all git-ignored) |
|---|---|
| SQLite database (sessions, approvals, ledgers, reviewer and judge logins, recorded demo) | `.planproof/demo/data/planproof.db` (+ `-wal`) |
| Secrets used by the container (GitHub tokens, signing key, agent, reviewer and judge keys, Anthropic key) | `.planproof/demo/secrets.env` (0600), mounted **read-only**. Built from `.env` + `.planproof/production.env` by `scripts/demo-init.ts`. |
| Source of the signing identity | `PLANPROOF_SIGNING_KEY` in `.env` (fingerprint `d1abc2fe…1cea4f`) |
| Backups | `.planproof/backups/<time>/` |

**Back up:**

```bash
scripts/backup-demo.sh
```

This pauses the app for about 5 seconds, which is required because the app holds SQLite's exclusive lock. It then copies the database and `secrets.env` and restarts the app. Keep backups private: they contain secrets. To also keep the signing key safe off this Mac, store `.env` in your password manager.

> **Never open or edit the live database from macOS while the app runs.** SQLite's lock stops a second container from writing, because writers inside Docker's VM share a lock manager. It does *not* stop programs on the Mac host, because file locks don't cross the Docker Desktop VM boundary. A host-side write during testing showed this. Use `backup-demo.sh`, which stops the app first.

**Restore:**

```bash
scripts/stop-demo.sh --all
cp .planproof/backups/<time>/planproof.db* .planproof/demo/data/
scripts/start-demo.sh
```

## What is exposed

| Reachable through the public URL | Not reachable |
|---|---|
| Console (static allowlist), `/healthz`, `/.well-known/planproof-key.{json,pem}`, `/api/verify`, `/api/auth/login`, reviewer and judge APIs (authenticated) | `/mcp` (404 through the tunnel; local agents only), SSH, Docker, files, `.env`, the database, any other port |

## Local reviewer and agent

**Reviewer:** sign in at `http://localhost:8787` on the Mac, with the `sohaib` entry from `.planproof/production.env`. That's preferred over the public URL, so the reviewer secret never crosses Cloudflare.

**A live agent** (e.g. Claude Code on this Mac) connects to `http://localhost:8787/mcp` with the production agent key:

```bash
node -e 'const k=require("fs").readFileSync(".planproof/production.env","utf8").match(/PLANPROOF_AGENT_KEYS=claude:(\S+)/)[1];require("fs").writeFileSync(".planproof/claude-mcp.demo.json",JSON.stringify({mcpServers:{planproof:{type:"http",url:"http://localhost:8787/mcp",headers:{Authorization:"Bearer "+k}}}},null,2),{mode:0o600})'
claude --mcp-config .planproof/claude-mcp.demo.json
```

The agent's plans then appear for review in the console, with the same approval rules as always.
