# Phase 2 Implementation Plan: MCP server, HTTP API, real GitHub

**Starting point:** commit `cdea1d2`, 82 tests green. Inspected Dec 11 at 22:30 PKT.

## What exists

| Piece | Status |
|---|---|
| **Engine** (`src/gateway/engine.ts`) | Plan mode, signed approval tokens, drift, reconciliation, verification, bundles. The executor already accepts separate read and write upstreams. Locking is in-memory only |
| **Store** (`src/gateway/store.ts`) | One JSON blob per session; no revisions, no locks |
| **Upstream client** (`src/gateway/upstream.ts`) | Streamable HTTP or stdio client, with cached tool definitions and hashes |
| **Not built** | MCP server face, HTTP API, authentication, configuration, CLI, real GitHub wiring |
| **Config check** (values not printed) | `ANTHROPIC_API_KEY` and `GEMINI_API_KEY` are set. **`GITHUB_PAT` is empty**, so the live GitHub steps wait for it. Claude Code 2.1.337 is installed: that's the external MCP client |

## Design

### Identities (C3)
- **Agents** authenticate to `/mcp` with `Authorization: Bearer ppa_…`. Keys come from `PLANPROOF_AGENT_KEYS` as `name:key` pairs, compared as SHA-256 hashes in constant time.
- **Reviewers** authenticate to `/api/*` in one of two ways:
  - Log in with `PLANPROOF_REVIEWERS` `name:ppr_…`. This creates a server-side session (random 256-bit id, hashed in the database, 8 h lifetime), an `HttpOnly; SameSite=Strict` cookie, and a per-session CSRF token. Every state-changing request needs a matching `X-CSRF-Token` and, if the browser sends an Origin header, a same-origin Origin.
  - Or send `Authorization: Bearer ppr_…` (CLI and tests; no cookie, so no CSRF risk).
- **Separate key spaces:** an agent key is rejected on every reviewer endpoint (403), and a reviewer key is rejected on `/mcp`.
- **Approver identity** always comes from the authenticated credential, never from the request body.
- **Approval token** now also binds `repos` (every repo the approved steps touch) and `approver`. It's signed, carries an expiry, and is used once: apply moves the status from `approved` to `applying` atomically.

### MCP server
- Standard `Server` from `@modelcontextprotocol/sdk` 1.32.2 (protocol 2025-11-25), with stateful Streamable HTTP and DNS-rebinding protection.
- Each MCP session becomes one Planproof session, **owned by the agent identity** that initialized it. Another agent using that session id gets a 404.
- **Agent-facing tools:**
  - GitHub read tools (inspect repo, list/read issues, labels, comments, PRs, files)
  - GitHub write tools, staged and never executed
  - `planproof_status` (plan plus risk assessment), `planproof_submit_plan`, `planproof_review_status`, `planproof_get_results` (execution and verification), `planproof_submit_report`, and **`planproof_proof`** (new: proof reference)
  - **No approve, apply, retry or chaos tool exists.**
- **Input validation:**
  - arguments must be a JSON object, checked against the tool's `required` and `type` fields
  - request body capped at 1 MB
  - malformed JSON gets a JSON-RPC error
  - unknown tools return `isError`

### HTTP API (reviewer)

All endpoints use the reviewer auth above. Responses never include secrets.

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/login`, `/api/auth/logout` | Sign in / out; `GET /api/me` shows the current reviewer |
| GET | `/api/sessions`, `/api/sessions/:id` | Plans, steps, risk, dependencies, submitted plan hash, drift, timeline |
| POST | `/api/sessions/:id/approve` | `{stepIds, expectedPlanHash}`: partial or complete approval |
| POST | `/api/sessions/:id/reject` | `{feedback}`: rejection, back to the agent |
| POST | `/api/sessions/:id/apply` | Start execution. 409 if already started or not approved |
| GET | `/api/sessions/:id/status` | Execution status and verification results |
| POST | `/api/sessions/:id/retry/:stepId` | Retry a step whose effect is proven absent |
| GET | `/api/sessions/:id/bundle` | Proof export |
| POST | `/api/verify` | **Public** independent proof verification, pinned to this server's key |
| GET | `/.well-known/planproof-key.json` | **Public** signing-key fingerprint |

**Request hygiene:**
- 1 MB body limit (413), JSON-only (415), malformed JSON (400)
- per-IP rate limit on login
- security headers: CSP, `nosniff`, `frame-ancestors 'none'`, no-referrer

### GitHub credential isolation
- **Read connection:** `GITHUB_READ_PAT` (fine-grained, read-only) plus `X-MCP-Readonly: true` and an `X-MCP-Tools` allowlist. It serves planning reads, policy enrichment, drift checks and verification probes.
- **Write connection:** `GITHUB_PAT` (fine-grained, sandbox repo only), used **only** by the executor.
- **Tool definitions** shown to the agent come from the write server's list, but every planning call goes to the read connection. A classification bug therefore can't write: GitHub's read-only mode rejects it.
- **Startup validation:**
  - the write token is required
  - the read token is strongly recommended; without it there's a loud warning and the write token runs with GitHub's server-side read-only header
  - the allowlist must be non-empty
  - production requires `PLANPROOF_SIGNING_KEY`

### Durability and concurrency
- Every session save is a **compare-and-swap** on a `rev` column, so concurrent writers can't silently overwrite each other.
- Every mutating engine operation **reloads** from the database first, so several processes can share the store.
- **Cross-process lock:** a `locks` table with lease expiry, acquired inside `BEGIN IMMEDIATE`.
- The **signing key persists** in the database (dev) or env (production), so approvals and bundles verify after a restart.
- **Restart recovery:** a session left in `applying` has its outcomes marked unknown and is never re-sent (existing behaviour, now exercised through the HTTP layer).

### Tests (`test/http.test.ts`, `test/durability.test.ts`)
- Run against a **real HTTP server on a random port**, with the **official MCP SDK client over the network**.
- The upstream is the in-memory fake, clearly labelled. Real GitHub runs in `scripts/live-github-test.ts` and is reported separately.
- Covers every item in Phase 7.

### Real GitHub (once the tokens are in `.env`)
`scripts/live-github-test.ts` runs against `acme-notes`:
- reads: repo, issues, labels, comments, PRs
- one harmless comment through the full approve, apply and verify-by-ID flow
- an unapproved mutation is rejected
- a stale plan is blocked
- proof export and verification

The results go into `docs/REAL_GITHUB_TEST_REPORT.md`, with the raw outputs saved.

### External agent
Claude Code (`claude -p`) connects to `/mcp` with an agent key through `--mcp-config`. The transcript and results go into the report.
