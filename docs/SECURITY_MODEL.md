# Planproof: Security Model

## Principals and what each can do

| Principal | Credential | Can | Can never |
|---|---|---|---|
| **AI agent** (untrusted) | `ppa_…` agent key → `Authorization: Bearer` on `/mcp` | Read through the read-only GitHub connection; stage writes as plan steps; submit a plan; read its own session's status, results and proof reference | Approve, apply, retry or inject faults; reach any `/api/*` reviewer endpoint (403); use another agent's session (404); touch the GitHub write connection |
| **Human reviewer** | `ppr_…` reviewer key, used either as **bearer** or via **login**, which creates a server-side session: HttpOnly, SameSite=Strict cookie, CSRF token, 8 h expiry | View plans, risks, dependencies and drift; approve all or part (bound to the plan hash they saw); reject with feedback; apply; retry steps proven absent; export proofs | Use the MCP endpoint (401); approve under another name (the identity comes from the credential, not the request body) |
| **Executor** (trusted code, no LLM) | Holds the GitHub **write** token | Run exactly the steps in a valid signed approval token | Run anything without a valid, unexpired, matching token; run stale steps |
| **Anyone** | none | `GET /.well-known/planproof-key.json`; `POST /api/verify` (pinned to the published key); offline `planproof verify --fingerprint` | Anything else |

## The approval token (what a human authorizes)

It's signed with Ed25519 over the RFC 8785 canonical JSON of:

```
{ sessionId, planVersion, stepIds[], planHash, snapshotHash, repos[], approver, approvedAt, expiresAt, keyId }
```

**Before running anything, the executor checks all of the following:**
1. the signature, with the server key
2. `keyId`
3. session and plan version
4. **expiry** (default 30 min)
5. that every listed step exists
6. that the stored decisions equal the token
7. the recomputed plan hash: exact tools and arguments
8. the snapshot hash
9. the repos: equal to the plan's, and inside the allowlist

Any mismatch means it refuses and writes an `apply.refused` ledger event.

**Replay:**
- Approve only works on `submitted` plans.
- Apply moves `approved` to `applying` once, under a per-session cross-process lease lock.
- A second approve or apply returns 409.

## GitHub credential isolation

| Connection | Token | Server-side mode | Used by |
|---|---|---|---|
| Read | `GITHUB_READ_PAT` (fine-grained, read-only) | `X-MCP-Readonly: true`, `X-MCP-Tools` allowlist | Planning reads, label lookup, drift checks, verification probes |
| Write | `GITHUB_PAT` (fine-grained, `acme-notes` only) | `X-MCP-Tools` allowlist | **The executor only** |

**What the agent sees:** tool *definitions* from the write server, so it can stage writes. Every planning call still goes to the read connection, so a classification bug can't write.

**Where tokens live:** only in env. They're never in session state, API responses, ledger or bundles. Log lines are scrubbed of token values, and a test scans every response and log line for the token strings.

**Startup validation:**
- refuses to start without the write token, the allowlist, agent keys and reviewers
- production requires a fixed signing key
- warns loudly when no separate read token is set

## Execution guarantees (each has an automated test against a simulated GitHub; real-GitHub evidence covers comments, a stale-plan block and a withheld critical step)

| Guarantee | Mechanism |
|---|---|
| Nothing executes without human approval | Writes are staged; only the executor writes, and only from a valid token |
| The world didn't change since approval | Canonical snapshot at approval; mandatory drift check at apply; just-in-time re-check before each step and before any retry |
| No false success | Contract read-back: by GitHub id for comments, explicit not-found for deletes, full content for files. The status reflects verification |
| No duplicates | `outcome_unknown` triggers a probe first; an effect that is already there is reconciled, never re-sent. Creates, comments and reactions are re-sent by retry **only** when the signed ledger shows the write never reached GitHub (a fault-injection drop); a failed check, an error response or an unknown outcome is not treated as proof of absence, so retry refuses and asks for a manual check. Other writes (update, close, reopen) are re-sent only after the drift check. Cross-process lease lock |
| Retries are as strict as apply | A retry re-validates the signed approval (signature, plan hash, expiry, repositories, allowlist), re-derives the call from the signed plan instead of trusting stored arguments, and runs the just-in-time drift check |
| Restart-safe | Compare-and-swap revisions; persisted key; a session left in `applying` becomes `outcome_unknown` and is never re-sent |
| Tamper-evident record | Per-session hash chain; Ed25519 checkpoints at approve, apply, audit and export. The verifier pins the published fingerprint, rejects any event not covered by a signature, and shows only signed content |

## HTTP hardening

- **Request limits:** 1 MB body limit (413), JSON only (415), malformed JSON (400).
- **Security headers:** strict CSP, `frame-ancestors 'none'`, `nosniff`, `no-referrer`, `no-store`.
- **Cookie sessions:** CSRF token plus a same-origin Origin check on state-changing requests.
- **Login:** rate limit of 10 attempts per 5 minutes per IP.
- **MCP:** DNS-rebinding protection with allowed hosts; arguments validated against each tool's JSON schema.

## Known limits

See [REMAINING_RISKS.md](REMAINING_RISKS.md). Most importantly:
- verification shows the *end state*, not who caused it
- the signing key is only as safe as the server
- the hackathon deployment runs every role in one process, separated by credentials and signed tokens, not by separate machines
