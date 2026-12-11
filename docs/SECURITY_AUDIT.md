# Planproof: Security Audit

| | |
|---|---|
| **Scope** | Commit `8cb5a58` (all of `src/`, `test/`, `scripts/`, `policies/`), dependencies, and the design docs |
| **Date** | Dec 11, 2026, ~21:45 PKT (first hour of the build window) |
| **Method** | Line-by-line review, then an adversarial test for each finding (`test/adversarial.test.ts`). Every finding marked *Confirmed* has a test that asserts the **secure** behaviour and currently **fails on that assertion**: we ran each one as a normal test and checked that it fails on the security check, not on a setup error |
| **Dependencies** | `npm audit --omit=dev`: 0 known vulnerabilities. Seven direct packages (MCP SDK 1.32.2, Anthropic SDK 1.20.0, canonicalize, yaml; dev: typescript, vitest, @types/node). No database or HTTP framework dependency |

## Fix status (Dec 11, ~22:15 PKT)

- **Fixed and verified by tests:** 19 of the 20 confirmed findings, plus M5, M8 and L1.
  - Each former `it.fails` test now passes as a normal test.
  - 11 follow-up attack tests were added (group K in the suite).
- **Totals:** 82 tests pass (44 adversarial), with no expected-fail tests left.
- **Still open:**
  - **C3** (reviewer authentication) and the **H7 wiring** belong to the HTTP/MCP layer, built next with these tests.
  - **M10** (verify through REST) and **L2–L5**.
- **Still not proven on real GitHub:** everything above was tested against the in-memory fake.

## Honesty notes

- **No real GitHub yet.** All functional evidence so far comes from an in-memory fake GitHub (`test/fake-github.ts`). It proves the logic, **not** real GitHub behaviour. Real-GitHub verification is blocked until the sandbox token exists. The exact response shapes of the GitHub MCP server (spike S1) are unverified, and several findings depend on them (H3c).
- **Not built yet:** the MCP server endpoint, the HTTP API and the console. Findings about those layers (C3, H7) are design requirements for code not yet written.
- **Test counts do not equal production readiness.** The 38 earlier tests mostly cover the success path. The adversarial suite adds 13 guarantees that hold and 20 confirmed weaknesses.

## Summary

| ID | Severity | Title | Status | Test |
|---|---|---|---|---|
| C1 | **Critical** | Execution does not enforce the signed approval | ✅ **Fixed** | B-02, B-03, T-C1-a, T-C1-b |
| C2 | **Critical** | Proof bundles are self-certifying (key not pinned; key ephemeral) | ✅ **Fixed** (verifier pinning + keyId); key persistence lands with the CLI | H-02, T-C2-a |
| C3 | **Critical** | Approval channel has no authentication or authorization (design) | ✅ Fixed (Phase 2: separate agent and reviewer credentials, CSRF, sessions) | test/http.test.ts |
| H1 | High | Ambiguous outcomes are treated as failures, and retry can duplicate writes | ✅ Fixed | C-03, T-H1-b, T-H1-c |
| H2 | High | Verification false positives (label delete; matching comment by body) | ✅ Fixed | D-02, D-03 |
| H3 | High | Drift: apply never re-checks; unread resources unchecked; field intersection can hide changes | ✅ Fixed (a, b, d); (c) mitigated by canonical snapshots; to re-test on real GitHub shapes | E-02, E-03, T-H3-d |
| H4 | High | Security policy only fires if the agent happened to read the issue | ✅ Fixed (fail-closed) | F-02, T-H4-b |
| H5 | High | Step ids reused across plan versions, so old placeholders resolve to new steps | ✅ Fixed | G-03 |
| H6 | High | Final status says "applied" even when verification failed | ✅ Fixed | D-04 |
| H7 | High | One write-capable upstream connection is used for planning reads (no defense in depth) | ✅ Fixed (read and write connections; read-only mode; separate tokens when `GITHUB_READ_PAT` is set) | T-H7, test/http.test.ts |
| M1 | Medium | Approvals never expire | ✅ Fixed (30 min default) | B-05 |
| M2 | Medium | Approval not bound to the plan hash the reviewer saw | ✅ Fixed | B-04 |
| M3 | Medium | Generic placeholder token `⟨pp:sN⟩` can be sent literally | ✅ Fixed | G-04 |
| M4 | Medium | Placeholder values are predictable and identical across sessions | ✅ Fixed (random 7-digit base per session) | G-05 |
| M5 | Medium | Tool-definition pinning compares against a cached tool list | ✅ Fixed | T-M5 |
| M6 | Medium | Claim matcher: "#1" matches evidence about #10–#19 | ✅ Fixed | I-01 |
| M7 | Medium | Bundles can end with an unsigned tail | ✅ Fixed | H-03, T-C2-a |
| M8 | Medium | Crash during apply leaves the session stuck in `applying`, with no reconciliation | ✅ Fixed (marked outcome_unknown, never re-sent) | T-M8 |
| M9 | Medium | No limits on plan size (or, later, request rates) | ✅ Plan size fixed; rate limits with HTTP layer | J-01 |
| M10 | Medium | Verification reuses the same MCP server and credential as the write | Design | — |
| M11 | Medium | File verification compares only the first 200 characters | ✅ Fixed | D-05 |
| L1 | Low | Approving zero steps leads to "applied" | ✅ Fixed | B-06 |
| L2 | Low | Fault injection must be impossible in the public deployment | Config | T-L2 (to add) |
| L3 | Low | Reads aren't allowlisted (relies on PAT scope) | Code review | — |
| L4 | Low | Ledger timestamps are self-asserted | Design | — |
| L5 | Low | Seed script uses the developer's broad `gh` token locally | Code review | — |

---

## Critical

### C1: Execution does not enforce the signed approval
- **Evidence:**
  - `engine.ts:568` picks steps to run with `steps.filter(x => x.decision === 'approved')`, a mutable field.
  - `engine.ts:545` only compares a recomputed hash with `approval.planHash`, which is stored next to it in the same mutable state.
  - The Ed25519 signature created at `engine.ts:484` is **never verified**.
  - The approved set used for the hash (`approval.stepIds`) isn't the set that gets executed.
- **Consequence:** anyone who can modify session state (the database file, a future API bug, a deserialization flaw) can run steps the human rejected (B-02). They can also rewrite approved arguments and recompute the plan hash (B-03). In practice the signature is decorative, and that breaks Planproof's central promise: only what the human approved runs.
- **Fix:**
  - Issue an **approval token**: a signed payload `{sessionId, planVersion, stepIds[], planHash, approver, approvedAt, expiresAt, keyId}`.
  - `apply()` must verify the signature with the **public** key, check the expiry, recompute the hash from the steps listed in the token, and run **exactly** the token's `stepIds` in plan order.
  - It must refuse if any step's stored decision disagrees, or if any listed step is missing.
- **Tests:** B-02 and B-03 go green. Add: a token with an extra id is refused; a token from another session is refused.

### C2: Proof bundles are self-certifying
- **Evidence:**
  - `ledger.ts:136` verifies signatures with `bundle.publicKeyPem`, the key carried *inside* the bundle.
  - `Signer()` with no key generates a fresh random key on every start (`ledger.ts:44`), and the CLI doesn't persist one yet.
- **Consequence:** anyone can fabricate a bundle (events, hashes, signatures) with their own key, and `verifyBundle` reports `ok` (H-02). "Independently verifiable evidence" is not true until the verifier checks against a **published, pinned** key. With an ephemeral key, yesterday's bundles can't even be tied to today's server.
- **Fix:**
  - Persist one Ed25519 key, from `PLANPROOF_SIGNING_KEY` or generated once into the data directory.
  - Publish its fingerprint (SHA-256 of the SPKI) in the README and at `/.well-known/planproof-key.json`.
  - `verifyBundle(bundle, { expectedPublicKeyPem | expectedFingerprint })`. The CLI `planproof verify` **requires** a pinned key and clearly prints "UNPINNED: proves internal consistency only" otherwise.
  - Add a `keyId` (fingerprint) to every checkpoint.
- **Tests:** H-02 goes green. Add: a bundle verified against the wrong fingerprint fails.

### C3: Approval channel has no authentication or authorization (design requirement)
- **Evidence:** `engine.approve(sessionId, ticked, approver)` accepts any caller and a free-text approver. The HTTP layer isn't written yet.
- **Consequence:** if the same credential (or none) reaches both the agent's MCP endpoint and the approval API, the agent can approve its own plan. That defeats meaningful human oversight entirely.
- **Fix (must be in the first version of the HTTP layer):**
  - The agent endpoint `/mcp/s/:key` and the reviewer API use **different secrets**.
  - Review endpoints require a reviewer token (`PLANPROOF_REVIEWER_TOKEN`, or a per-session review link with a random 128-bit token) that's never shown to the agent.
  - The approver identity comes from that credential, not from the request body.
  - The public demo uses a per-session review link that only the visitor's browser holds.
- **Test (T-HTTP-01):** calling `/api/plans/:id/approve` with the agent's session key, or with no token, returns 401/403 and the status stays `submitted`.

## High

### H1: Ambiguous outcomes; duplicate execution via retry
- **Evidence:**
  - `engine.ts:621–623`: an exception from `upstream.call` (timeout, connection reset) marks the step `failed` and skips the rest.
  - No per-call timeout is configured.
  - `retryStep` re-sends a non-idempotent write when the step is `failed` or verification `failed`/`probe_error`, without first checking reality.
  - There's no lock, so two retries can run at once.
- **Consequence:** a timeout *after* GitHub applied the write is reported as "failed". Retry then creates a **duplicate** (C-03: two identical comments). The claim audit would also wrongly call a real action "not done".
- **Fix:**
  - New step state `outcome_unknown` for exceptions after sending.
  - Always run the verification probe to **reconcile**: found → `applied`/verified; not found → `not_applied`.
  - `retryStep` is allowed only when reconciliation proves the effect is absent.
  - Add a per-session mutex for apply and retry.
  - Per-call timeout (e.g. 30 s) via an `AbortSignal`.
- **Test:** C-03 goes green. Add: two concurrent retries produce exactly one write.

### H2: Verification false positives
- **Evidence:**
  - `github.ts:308`: a label delete counts as verified when the probe returns *any* error (`p.isError || p.value === null`), including auth failures and rate limits.
  - `github.ts:295`: a comment counts as verified if *any* comment has the same body.
- **Consequence:** dropped or failed writes are reported as **verified** (D-02, D-03). That's the opposite of what verification is for.
- **Fix:**
  - A delete is verified only on an explicit not-found (an error text match or HTTP 404 semantics, confirmed against the real server in spike S1). Anything else is `probe_error`.
  - A comment is verified only by the **returned id**. If the write returned no id, require a comment that wasn't in the pre-apply comment snapshot.
  - Record the pre-apply comment id set during the drift check.
- **Tests:** D-02 and D-03 go green.

### H3: Drift detection gaps
- **Evidence:**
  - (a) `apply()` never runs a drift check; it only respects `stale` flags from an *earlier, optional* `checkDrift()` call (E-02).
  - (b) Only resources the agent **read** have a baseline. A step on an unread issue is never checked (E-03).
  - (c) `commonHash` (`engine.ts:168`) compares only fields present in both snapshots. If the baseline came from `list_issues` and the real list shape lacks `comments`/`updated_at`, a new comment is **invisible**. Unverified until real GitHub shapes are captured.
  - (d) There's a gap between the drift check and each individual write (time-of-check to time-of-use).
- **Consequence:** the headline "world changed between approval and execution" guarantee is only conditional. The demo's drift beat could silently fail on real GitHub.
- **Fix:**
  - **Snapshot at approval:** when the human approves, Planproof re-reads every resource the approved steps touch, using the adapter's canonical `issue_read get` (not list shapes). That is "the state you approved against".
  - **Mandatory check in `apply()`** against that snapshot, plus a **just-in-time re-read** of each step's resource right before its write. Stale steps and their dependents are blocked.
  - Generic servers fall back to re-running every recorded read.
- **Tests:** E-02 and E-03 go green. Add one that uses real-shape fixtures captured in spike S1.

### H4: Security policy depends on what the agent chose to read
- **Evidence:** `labelsOf` (`engine.ts:325`) reads labels only from the read set. If the agent closes #4 without reading it, `resourceLabel: security` never matches (F-02).
- **Consequence:** a critical action is presented as medium risk and gets no explicit-approval gate. Policy can be bypassed simply by not reading, which also happens naturally.
- **Fix:**
  - **Policy enrichment:** before classifying a write on a resource with unknown labels, Planproof itself fetches it through the read-only path.
  - If that fetch fails, **fail closed**: `requiresExplicitApproval = true`, with the reason "could not determine labels".
- **Test:** F-02 goes green. Add: the enrichment fetch errors, so the step is flagged.

### H5: Step ids reused across plan versions
- **Evidence:**
  - `engine.ts:343` makes ids from `steps.length + 1`.
  - `requestChanges` empties `steps`, so v2 reuses `s1`, `s2`, ….
  - The placeholder registry keeps v1 entries keyed by `s1`.
- **Consequence:** a v1 placeholder used in v2 resolves to the result of a **different** v2 step, so the action targets the wrong issue (G-03).
- **Fix:**
  - Monotonic step ids per session (`s1…sN`, never reused).
  - Mark registry entries of superseded steps as dead.
  - A plan that references a dead placeholder blocks that step at staging time, with a clear error to the agent.
- **Test:** G-03 goes green.

### H6: Final status ignores verification
- **Evidence:** `engine.ts:632` derives status from execution only. A plan whose writes "succeeded" but failed verification ends as `applied` (D-04).
- **Consequence:** the UI, the agent and the summary would show success after a silent failure: a false success report from the tool whose job is preventing them.
- **Fix:**
  - Final status `verified` only when every approved, executed step is verified.
  - Otherwise `needs_attention`, with counts of failed, unverifiable and outcome-unknown steps.
  - `resultsForAgent` leads with that status.
- **Test:** D-04 goes green.

### H7: One write-capable upstream for planning reads (no defense in depth)
- **Evidence:** the same upstream client and PAT serve planning reads and executor writes. Whether a call is a "read" depends only on classification (an adapter list, plus trusted annotations).
- **Consequence:** one classification mistake (a mis-listed tool, or a trusted server lying in `readOnlyHint`) means an **unapproved write executes immediately**. That's the worst possible failure mode.
- **Fix:**
  - Two upstream connections.
  - The **planning path** uses a read-only connection: for GitHub, `X-MCP-Readonly: true` plus an explicit `X-MCP-Tools` list. It physically can't write.
  - Only the **executor** gets the write-capable connection.
  - Limit the exposed tools with `X-MCP-Tools`.
- **Test (T-ARCH-01):** the planning-path upstream is constructed with the read-only header, and the executor is the only holder of the write client.

## Medium

| ID | Evidence | Consequence | Fix | Test |
|---|---|---|---|---|
| M1 | Approval has no expiry | A days-old approval can still execute | `expiresAt` in the signed token (default 30 min); `apply` refuses after it | B-05 |
| M2 | `approve()` doesn't take the hash the reviewer saw | Reviewer approves a different version than displayed (race with a re-plan) | `approve(..., {expectedPlanHash, planVersion})`; refuse on mismatch | B-04 |
| M3 | The generic simulated result emits `⟨pp:sN⟩`, which is not registered | The literal token is written to GitHub | Register the generic token as an unresolvable placeholder; dependents of a step without resolvable outputs are blocked at apply | G-04 |
| M4 | Virtual numbers always start at 990001 | Collides with real text such as "error 990001"; predictable | Random per-session base in a high range; document the residual risk | G-05 |
| M5 | `upstream.tools` is cached at connect; pinning compares against the cache | A runtime tool-definition change (rug-pull) goes undetected | Call `refreshTools()` immediately before apply | T-M5 |
| M6 | `claims.ts:59` substring match (`#issue:1` ⊂ `#issue:10`) | Wrong verdicts | Exact resource-key match | I-01 |
| M7 | Checkpoints only at approve/apply/audit | Events after the last checkpoint can be truncated or edited | Always checkpoint at bundle export; verifier reports `signedThrough` | H-03 |
| M8 | Crash mid-apply leaves `applying` | Session stuck; can't recover safely | On startup, sessions in `applying` move to reconciliation (probe each `attempting` step); no automatic re-send | T-M8 |
| M9 | No caps | Resource abuse on the public demo | Cap of 30 steps per plan; request rate limits in the HTTP layer | J-01 |
| M10 | Probe uses the same MCP server and PAT | A compromised or buggy upstream could fake both the write result and the probe | For GitHub, verify through the REST API directly (a separate code path); document the limit for generic servers | — |
| M11 | `github.ts:325` checks `content.slice(0,200)` | A truncated or corrupted file verifies | Compare the full content (normalised line endings) or blob SHA | D-05 |

## Low

| ID | Note | Fix |
|---|---|---|
| L1 | `approve(sid, [])` is accepted and the plan ends as `applied` (B-06) | Refuse empty approvals; use "reject plan" instead |
| L2 | `CHAOS_ENABLED` must be off on the public demo | Enabled only with an explicit env flag plus an admin token; banner and ledger event already exist |
| L3 | Reads aren't checked against the allowlist | Acceptable: the PAT is scoped to the sandbox; add read allowlisting for production |
| L4 | Ledger timestamps come from the server clock | Document; an optional RFC 3161 timestamp is future work |
| L5 | `scripts/seed-sandbox.ts` falls back to `gh auth token` (broad scope, local only) | Prefer `GITHUB_SEED_TOKEN`; the token is never printed (already masked) |

## What already holds (13 adversarial tests, green)

- The agent's MCP surface has no approve, apply or retry capability (A-01, A-02).
- **No write of any kind reaches the upstream while planning**, including unknown tools (A-03).
- The plan freezes on submit (A-04).
- Tampering with approved arguments is refused (B-01).
- A concurrent second apply is rejected; each write runs once (C-01).
- Replaying a finished plan is refused (C-02).
- A silently dropped close is caught (D-01).
- Drift on a resource that was read is caught (E-01).
- A security close is flagged when the issue was read (F-01).
- No placeholder ever reaches GitHub on the normal path (G-01).
- Rejecting a producer step excludes its dependents (G-02).
- An edited bundle event is detected (H-01).
