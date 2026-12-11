# Deployment audit

**Date:** Dec 12, 2026 (PKT)
**Code audited:** commit `45c0e74` (the Phase 3 head)
**Question:** what breaks, or becomes unsafe, when Planproof leaves a laptop and serves the public internet?

Each finding is marked **critical** (must be fixed before deploying), **high**, **medium** or **low**. The last column says how it was resolved; *"→ fixed in `297f19d`"* means the fix landed in that commit.

## 1. What was inspected

| Area | Where | Finding |
|---|---|---|
| Runtime | `package.json` (`engines.node >=24`) | TypeScript runs natively through Node type stripping, so there is **no build step**. Runtime dependencies: 4 packages. |
| HTTP server | `src/gateway/http.ts` | One `node:http` server serves `/mcp`, `/api/*`, `/.well-known/*`, `/healthz` and the console (an allowlist of files). |
| MCP server | `src/gateway/mcp.ts` | Streamable HTTP with stateful sessions. The **transport map is in memory**. |
| Static console | `console/` | No inline scripts; strict CSP. |
| Persistence | `src/gateway/store.ts` | `node:sqlite` file in WAL mode. Sessions use compare-and-swap revisions; apply locks are leases inside `BEGIN IMMEDIATE`; reviewer sessions and key-value data are stored too. |
| Approvals and execution | `engine.ts` | Approvals, step states, verification, ledger and proofs are all in the session JSON, which is saved on every change. |
| Signing key | `app.ts` `loadOrCreateSigner` | Taken from `PLANPROOF_SIGNING_KEY`, otherwise **generated and stored in the database**. |
| GitHub | `upstream.ts`, `config.ts` | Two MCP connections, one per token (read and write), opened at startup. |
| Anthropic | `ai.ts` | Optional; reviewer-triggered `explain` and `audit`. |
| Authentication | `auth.ts` | Agent keys `ppa_`, reviewer keys `ppr_`. Reviewer sessions: HttpOnly, SameSite=Strict cookie, CSRF token, Origin check, expiry. |
| Configuration | `config.ts` | Settings come from env and are validated at startup. |
| Docker | — | **None existed.** |
| CI | `.github/workflows/ci.yml` | Typecheck and tests on Node 24. |

## 2. Findings

| # | Severity | Risk in a cloud environment | Resolution |
|---|---|---|---|
| D1 | **Critical** | **Ephemeral filesystem.** On Cloud Run and similar platforms the SQLite file disappears on every restart or scale-to-zero. That loses approvals, ledgers, proofs and execution records, and with them the "never execute twice" guarantee. | The host must have a **real persistent disk**. A single VM was chosen; see [DEPLOYMENT_ARCHITECTURE.md](DEPLOYMENT_ARCHITECTURE.md). |
| D2 | **Critical** | **Locks across instances.** The apply lock is a lease row in the *local* SQLite file. Two instances, each with its own copy of the file, would not see each other's leases, so the same approved step could run twice. Google documents that Cloud Run can [briefly run more instances than `max-instances` after a deploy](https://docs.cloud.google.com/run/docs/configuring/max-instances-limits). | **Exactly one process on one disk.** No autoscaling and no overlapping revisions: a deploy stops the old container, then starts the new one. |
| D3 | **Critical** | **Signing identity.** Without `PLANPROOF_SIGNING_KEY`, a fresh host generates a new key, which silently changes the published fingerprint and breaks pinned verification of earlier proofs. | Production now **refuses to start without the key** (this check already existed). The key lives in Secret Manager. The fingerprint is checked after deploy (`d1abc2fe…1cea4f`, unchanged since the acceptance run). |
| D4 | **High** | **Secrets in env files or images.** A `.env` copied into an image, or a secret written to disk on the VM, could leak through image layers or backups. | Secrets are fetched from **Secret Manager by the app at startup** (`src/gateway/secrets.ts`) and held only in process memory. `.dockerignore` is an allowlist. → fixed in `297f19d` |
| D5 | **High** | **Rate limiting behind a proxy.** The login limiter keyed on the socket address. Behind a reverse proxy every client shares one address, so one attacker could lock everyone out, and limits per real client would be impossible. | `PLANPROOF_TRUST_PROXY=1` takes the *last* `X-Forwarded-For` entry. That entry is written by our own Caddy, which replaces any value the client sent. → fixed in `297f19d` |
| D6 | **High** | **Only login was rate limited.** Public `/api/verify` (CPU-heavy), the reviewer API, `/mcp` and the AI helpers (which cost money) had no limits. | Per-client limits on every bucket; AI capped at 20 per hour per reviewer. → fixed in `297f19d` |
| D7 | **High** | **Judge access.** Giving judges the reviewer credential would let any visitor approve real GitHub writes. | A new **read-only judge role** (`ppv_` keys). The server refuses every state-changing action with 403, and the judge key is refused on `/mcp`. → fixed in `297f19d` |
| D8 | **High** | **The demonstration data could be modified.** A reviewer (or a bug) could re-check drift on, retry, or otherwise alter the historical acceptance session shown to judges. | A **recorded demonstration** marker: HTTP returns 409, and an engine guard refuses any save and restores the stored record. → fixed in `297f19d` |
| D9 | **Medium** | **MCP transport sessions are in memory.** After a restart, an agent must send `initialize` again. | Accepted: Planproof's *plan* state is durable. Only the transport handle is lost, and the reviewer can still approve or apply the old plan. Documented in [PRODUCTION_SECURITY.md](PRODUCTION_SECURITY.md). |
| D10 | **Medium** | **Restart during execution.** A process killed mid-apply leaves `applying` steps. | This was already handled: at load, those steps become `outcome_unknown` and are reconciled against GitHub, never re-sent. A graceful SIGTERM now finishes within 8 s. → fixed in `297f19d` |
| D11 | **Medium** | **HTTPS.** Node serves plain HTTP. | Caddy terminates TLS with automatic certificates and redirects HTTP to HTTPS. Node listens on `127.0.0.1` only. |
| D12 | **Medium** | **Production configuration mistakes.** For example: an http origin, fault injection left on, or the read token equal to the write token. | Each is now a startup error in production. → fixed in `297f19d` |
| D13 | **Low** | **Security headers.** HSTS, COOP/CORP and `object-src 'none'` were missing. | Added. → fixed in `297f19d` |
| D14 | **Low** | **Container privileges.** | The image runs as non-root `node` (uid 1000) with a read-only root filesystem, `--cap-drop=ALL`, `no-new-privileges`, memory and process limits, and the port bound to localhost only. |
| D15 | **Low** | **Single VM = single point of failure.** | Accepted for a demo. Restarts are automatic (systemd + Docker healthcheck); deletion protection is on. See [ROLLBACK_GUIDE.md](ROLLBACK_GUIDE.md). |

## 3. What was already safe

- **No background jobs.** Polling is client-side, so a restart loses nothing in flight except the request currently running.
- **Durable before acknowledged.** Every engine mutation is a committed SQLite transaction before the HTTP response is sent.
- **Downloads are generated per request.** Proof bundles are built on demand from the ledger; no files are written.
- **No cross-session access.** Agents get a 404 for sessions they don't own; reviewer routes validate session ids.

## 4. Deployment plan (approved Dec 12, 2026)

1. Use one Compute Engine `e2-micro` VM (free tier, `us-central1-a`) with a 10 GB standard persistent disk.
2. Use a static IPv4 address, with HTTPS via Caddy on `<ip>.sslip.io`.
3. Store 7 Secret Manager secrets, readable only by a dedicated service account that has no other roles.
4. Run the Planproof container on the VM, managed by systemd. Data lives in `/var/lib/planproof` on the persistent disk.
5. Seed the real acceptance session as a **read-only recorded demonstration**.
6. Test the deployment:
   - the smoke checks against the public URL
   - one real harmless GitHub comment
   - restart and VM-reset persistence checks
   - log and asset secret scans

Costs: [COST_ESTIMATE.md](COST_ESTIMATE.md). Steps: [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md).
