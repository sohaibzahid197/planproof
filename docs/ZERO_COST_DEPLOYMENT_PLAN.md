# Zero-cost deployment plan (Mac + Cloudflare Quick Tunnel)

**Decision date:** Dec 12, 2026, made by the project owner.

**Hard requirement:** hosting costs **$0**. No payment method, no billing account, no trial, no paid service.

This plan replaces the Google Cloud VM plan, which was never provisioned:
- The `planproof-demo` GCP project has no billing and no resources (its Compute API is disabled).
- It stays unused.
- The GCP-specific code (the Secret Manager loader) is inactive unless `PLANPROOF_GCP_SECRETS` is set, and it isn't set here.

## 1. Audit of what exists (commits `297f19d`, `f8891cf`)

| Item | Finding |
|---|---|
| Startup | `node src/cli/main.ts serve` (the image `CMD`). It listens on `PORT` (8787). `NODE_ENV=production` binds `0.0.0.0` *inside* the container. |
| Production image | `Dockerfile`: Node 24.23 slim, non-root `node` (uid 1000), production dependencies only, healthcheck on `/healthz`. `.dockerignore` is an allowlist, so the image holds no `.env`, data or evidence. Tested: 88 MB, 0 dev packages, no `.env` or `.db` inside. |
| Production checks at startup | Requires `https://` `PLANPROOF_PUBLIC_ORIGIN`, a signing key, a read token distinct from the write token, and no fault injection. |
| SQLite | `node:sqlite`, `journal_mode=WAL`, `busy_timeout=5000`. Sessions are saved with compare-and-swap revisions, and apply locks are lease rows. Every change is committed before the HTTP response. |
| Signing identity | `PLANPROOF_SIGNING_KEY` from env (published fingerprint `d1abc2fe…1cea4f`). Production **refuses to start** without it, so a restart can never silently generate a new identity. |
| Reviewer and judge sessions | Stored hashed in SQLite with role and expiry, so they survive restarts. |
| Credentials | `PLANPROOF_AGENT_KEYS` (`ppa_`), `PLANPROOF_REVIEWERS` (`ppr_`), `PLANPROOF_VIEWERS` (`ppv_`, read-only judges). Fresh production values are in git-ignored `.planproof/production.env`. |
| Recorded demo | `planproof import-recorded` copies a fully signed session and marks it read-only: HTTP 409, plus an engine guard that discards in-memory changes. |
| GCP assumptions | Only the optional `loadGcpSecrets` (no-op when unset) and the `deploy/` VM scripts and docs. Nothing else assumes GCP. |
| Tests | 150 automated tests; `scripts/production-smoke.ts` (39 checks); `scripts/judge-walkthrough.ts` (Chrome); `scripts/production-github-test.ts`. |

## 2. Architecture

```
Judge browser ──HTTPS──▶ Cloudflare edge (*.trycloudflare.com)
                              │  outbound-only tunnel, opened by cloudflared on the Mac
                              ▼
                 cloudflared ──▶ http://localhost:8787   (the ONLY local service it can reach)
                                        │  Docker publishes 127.0.0.1:8787 only
                                        ▼
                  Planproof production container (exactly one; non-root; read-only rootfs)
                                        │
                     bind mounts (git-ignored):
                       .planproof/demo/data/     → /data       SQLite, the single writer
                       .planproof/demo/secrets.env → /run/planproof/secrets.env (read-only)
```

- `cloudflared tunnel --url http://localhost:8787` forwards exactly one origin. SSH, the Docker socket, files and other ports are not reachable through it.
- No Cloudflare account is needed, and Quick Tunnels are free.

## 3. Changes needed (and why)

1. **Secrets from a local file, not env flags or images.**
   - The container gets one read-only bind-mounted file, `.planproof/demo/secrets.env` (mode 0600, git-ignored). It's assembled locally from `.env` (GitHub tokens, signing key, Anthropic key) and `.planproof/production.env` (agent, reviewer and judge keys).
   - The app loads it with Node's `process.loadEnvFile` when `PLANPROOF_SECRETS_FILE` is set.
   - So secrets never appear in `docker inspect`, the image, command lines or logs.
2. **Single writer enforced by SQLite.** `PLANPROOF_SQLITE_EXCLUSIVE=1` sets `locking_mode=EXCLUSIVE`. A second process or container can't write to the database while the app runs. In WAL mode this also avoids the shared-memory file, which is safest on Docker Desktop's file-shared bind mounts.
3. **No public agent endpoint.**
   - With `PLANPROOF_MCP_LOCAL_ONLY=1`, `/mcp` answers only requests addressed to `localhost:8787` or `127.0.0.1:8787` that carry no Cloudflare headers.
   - Through the tunnel, `/mcp` is a 404.
   - A local agent (Claude Code on the Mac) can still propose plans for the reviewer.
4. **The exact tunnel origin.**
   - `PLANPROOF_PUBLIC_ORIGIN` must equal the `https://….trycloudflare.com` URL. That keeps the CSRF Origin check and the Host allowlist strict; trusting `*.trycloudflare.com` would let any other tunnel count as same-origin.
   - The URL is unknown until the tunnel starts, so `start-demo.sh` starts the tunnel, reads the URL, then starts (or restarts) the container with that origin.
5. **The real client IP for rate limits.** `PLANPROOF_TRUST_PROXY=1`: the last `X-Forwarded-For` entry is appended by Cloudflare's edge, so a client can't choose its own rate-limit bucket. To be verified externally.
6. **Scripts:**
   - `scripts/start-demo.sh`: build or reuse the image, start the tunnel, start the container, health check, print the URL.
   - `scripts/stop-demo.sh`: stops the tunnel; with `--all`, also stops the container. It never deletes data.
   - `scripts/demo-status.sh`: health, URL, container, tunnel, data and key fingerprint.
   - `caffeinate` keeps the Mac awake while the tunnel runs.

## 4. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| **The URL is temporary.** It changes every time the tunnel restarts. | Judges with an old link get an error. | Restart only when needed; `demo-status.sh` prints the current URL; docs and submission say it's temporary. |
| **The Mac sleeps, shuts down or goes offline.** | The demo is unreachable. | `caffeinate -dimsu` while the tunnel runs; keep the Mac on power with the lid open. The container uses `--restart unless-stopped`; restarting the tunnel produces a **new URL**. |
| **Quick Tunnel limits** ([Cloudflare docs](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/)): 200 in-flight requests, no SSE, no uptime guarantee, meant for testing. | Rare 429s under load; SSE streams don't work. | The console uses JSON polling (no SSE). MCP isn't exposed publicly anyway. |
| **Anyone with the URL reaches the login page.** | Brute force; scanning. | Rate limits (login 10 per 5 min per real client), 256-bit keys, judge role read-only, no public `/mcp`, all security headers kept. |
| **The judge credential leaks.** | Read-only viewing only. | By design, a judge account can't approve, execute or call the AI. |
| **The reviewer credential leaks.** | Real (sandbox-only) GitHub writes become possible. | Never shared or printed. The write token is limited to `acme-notes`; critical steps need explicit confirmation; the kill switch is `stop-demo.sh --all` or revoking the token. |
| **Database corruption** (bind mount on Docker Desktop). | Lost state. | One writer, enforced by the exclusive lock; graceful SIGTERM; `PRAGMA integrity_check` in restart tests; backups taken with the app stopped. |
| **Losing the signing key.** | New proofs can't be pinned to the published fingerprint. | The key lives in `.env` (source of truth) and is copied into `secrets.env`. The backup procedure covers both. Production refuses to start without it. |
| **Cloudflare sees the traffic** (TLS terminates at its edge). | A third party can see request contents. | The demo data is public sandbox data. Reviewer and judge secrets travel only in login bodies, and the reviewer should log in on the Mac (`http://localhost:8787`) instead of through the tunnel where practical. |
| **Port 8787 conflicts** with `npm run dev`. | The demo fails to start. | The start script checks the port and reports it. |

## 5. Cost

| Item | Cost |
|---|---|
| Mac (existing) | $0 |
| Docker Desktop (existing install) | $0 |
| Cloudflare Quick Tunnel (no account) | $0 |
| Domain | none (`trycloudflare.com`) |
| Google Cloud | not used |
| **Total** | **$0** |

The Anthropic API is not hosting. It is only used if the *reviewer* clicks an AI helper; judges can't trigger it.
