# Planproof: Architecture Review

## 1. The six roles and where each lives today

| # | Role | Trusted? | Today (commit `8cb5a58`) | Verdict |
|---|---|---|---|---|
| 1 | **AI agent** | ❌ untrusted | Talks only through `Engine.handleCall` (MCP server not built yet). No approve, apply or retry capability on its surface (tests A-01, A-02) | ✅ Correct boundary at the API level |
| 2 | **Rehearsal & planning** | Partly (classifies untrusted input) | `Engine.handleCall`, classifier, adapter, virtual registry. **Uses the same write-capable upstream as the executor** | ⚠️ Needs a read-only upstream (H7) and policy enrichment (H4) |
| 3 | **Human approval** | ✅ trusted human | `Engine.approve` (no authentication yet; HTTP layer not built). Produces a signature that nothing checks | ❌ Needs authenticated reviewer channel (C3) and a binding approval token (C1, M1, M2) |
| 4 | **Deterministic executor** | ✅ trusted code, no LLM | `Engine.apply`: no LLM in the path ✅. But it trusts mutable `decision` flags and stored hash fields | ❌ Must execute *only* what a verified approval token lists (C1) and re-check drift itself (H3) |
| 5 | **Independent verification** | ✅ trusted code | Contracts in the GitHub adapter, run after each write, with probe retry | ⚠️ False positives (H2, M11); same channel as the write (M10); status ignores results (H6) |
| 6 | **Signed evidence** | ✅ trusted code + key | Per-session hash chain + Ed25519 checkpoints + bundle + verifier | ❌ Key not pinned or persisted (C2); unsigned tail (M7) |

**Rule check:** *"The AI agent must never decide whether an action is authorized during execution."*
- **Holds:** `apply`, `retryStep` and `checkDrift` contain no LLM call and take no agent input. Authorization comes from `approve()`.
- **But** authorization isn't yet *cryptographically* enforced at execution time (C1).

## 2. Target architecture (fixes C1, C2, C3, H3, H7 without rewriting modules)

```
                 untrusted                         trusted (Planproof process)
┌───────────────────────────┐   MCP (agent key)   ┌──────────────────────────────────────────────┐
│ AI agent (any MCP client) │ ──────────────────► │ Planning path                                │
└───────────────────────────┘                     │  classify → policy (+enrichment, fail-closed)│
                                                  │  reads ──► READ-ONLY upstream (X-MCP-Readonly)│
                                                  │  writes ─► plan steps + virtual results      │
┌───────────────────────────┐ HTTPS (reviewer     │                                              │
│ Human reviewer (console)  │ ──────────────────► │ Approval service                             │
└───────────────────────────┘  token / link)      │  snapshot touched resources (canonical read)  │
                                                  │  issue signed ApprovalToken {stepIds, hash,   │
                                                  │   version, approver, expiresAt, keyId}        │
                                                  │                                              │
                                                  │ Executor (no LLM, per-session mutex)          │
                                                  │  verify token sig + expiry + hash            │
                                                  │  refresh tool defs (pinning)                 │
                                                  │  drift check vs approval snapshot            │
                                                  │  per step: JIT re-read → write ─► WRITE upstream│
                                                  │  timeout → outcome_unknown → reconcile       │
                                                  │                                              │
                                                  │ Verifier: contract probe (REST for GitHub)    │
                                                  │ Evidence: hash chain, persisted key,         │
                                                  │  checkpoint at export, published fingerprint │
                                                  └──────────────────────────────────────────────┘
```

**Changes are additive, in the existing files:**
- `ledger.ts`: pinned verify, `keyId`, export checkpoint.
- `engine.ts`:
  - approval token, mandatory drift, reconciliation, monotonic ids, verified status
  - `upstreams` becomes `{ read, write }` per server
- `github.ts`: stricter contracts, a canonical re-read helper.
- `claims.ts`: exact matching.
- `virtual.ts`: random per-session base.

No module gets rewritten.

## 3. Does it qualify as a reusable agent toolkit (Track 02 + Human+Tech area 04)?

| Requirement | Status | Gap |
|---|---|---|
| Functional MCP server | ❌ Not built (engine is ready behind it) | Build `src/gateway/mcp.ts` + HTTP after the core fixes |
| Real external agent integration | ❌ | Reference agent (Claude Opus 5.5) + a Claude Desktop/Cursor connection test |
| Actual GitHub interaction | ❌ Blocked on the sandbox PAT | Spike S1 against `acme-notes`; capture real response shapes as fixtures |
| Meaningful human oversight | ⚠️ Logic exists; no authenticated reviewer channel or UI yet | C3 + console review screen |
| Demonstrable safety guarantees | ⚠️ 13 hold, 20 open (this audit) | Fix the blockers below |
| Independently verifiable evidence | ❌ Until key pinning (C2) | C2 + M7 + published fingerprint |
| Reusable beyond GitHub | ✅ Adapter interface + fail-closed defaults for unknown servers | Demonstrate one generic server (P2) |

## 4. What is sound and should not change

- Per-call classification (GitHub tools are multiplexed by `method`), with conservative fail-closed defaults.
- Shape-preserving virtual values plus dependency closure: the core innovation, and its tests hold on the normal path.
- No LLM in the apply, verify or drift paths.
- Per-session hash chain with RFC 8785 canonical JSON.
- Built-in SQLite and minimal dependencies (a small attack surface).

## 5. Phase 2 status (Dec 11, evening)

| Role | Now |
|---|---|
| 1. Agent | Authenticated MCP client (`ppa_` key). Its session is owned by its identity. It has no approve, apply or retry tool. Its key is refused on reviewer endpoints |
| 2. Planning | Read-only GitHub connection (`X-MCP-Readonly`, separate read token). Policy label lookup is fail-closed |
| 3. Human approval | Authenticated reviewer (`ppr_` key or login session with CSRF). The approval token binds the approver, repos, plan hash, snapshot and expiry |
| 4. Executor | Only holder of the write connection. Validates the token, takes a cross-process lease lock, compare-and-swap state |
| 5. Verification | Contract probes through the read connection, plus independent REST checks in the live test |
| 6. Evidence | Persisted signing key, published fingerprint (`/.well-known/planproof-key.json`), pinned verification (`/api/verify`, CLI) |

**Still open:**
- the live GitHub run (blocked on tokens)
- the external Claude client run
- the reviewer console UI

## 6. Phase 3: human review console (Dec 11, night)

The console is static: `console/index.html`, `styles.css`, `lib.js` and `app.js`. It has no framework and no build step, and the HTTP server serves it from a fixed allowlist of files under the existing strict CSP (`default-src 'self'`).

| Concern | Design |
|---|---|
| **Authority** | All authority stays on the server. The console only *asks*; the server authenticates, authorizes, enforces critical confirmation (`confirmCritical`), validates plan hashes and dependencies, executes and verifies |
| **Untrusted text** | Agent and GitHub text is rendered with `textContent` only; the browser test checks that injected `<img onerror>` and `<script>` don't execute |
| **Status integrity** | Step statuses come from the server's `stepStatus()`; an unknown or unverified outcome can't be displayed as success (unit-tested) |
| **Proof** | Verified twice: in the browser (WebCrypto Ed25519, SHA-256, canonical JSON, pinned to the published fingerprint) and on the server (`/api/verify`) |
| **New endpoints** | `/api/overview`, `/api/activity`, `reject-plan`, `check-drift`, `explain` and `audit` (advisory AI), `/.well-known/planproof-key.pem` |
| **AI helpers** (`src/gateway/ai.ts`) | Explain plans and extract claims with Claude Opus 5.5 (structured output, refusal fallback). They never approve or verify; claim verdicts come from `core/claims.ts` |
