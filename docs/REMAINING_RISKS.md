# Planproof: Remaining Risks

These risks remain even after every finding in `SECURITY_AUDIT.md` is fixed. They're stated openly in the README and the pitch.

| # | Risk | Why it remains | Mitigation / disclosure |
|---|---|---|---|
| R1 | **Simulation fidelity**: placeholder results can't reproduce values a server computes | Planning without executing is inherently approximate | Agent is told results are `[PLANNED]`; reviewer sees the exact calls; dependent steps resolve only from real results |
| R2 | **End-state verification, not causal proof**: if someone else made the same change, the probe still says "verified" | Read-back checks state, not who caused it | Claim audit shows "verified end state"; per-id checks where ids exist (comments, created issues) |
| R3 | **Verification depends on upstream honesty** | Even through REST, GitHub is the source of truth | Separate code path for GitHub (M10 fix); documented for generic servers |
| R4 | **Server-side key compromise** | Whoever holds the signing key can sign anything | Key only in env or secret manager; fingerprint published; rotation documented; bundles show `keyId` |
| R5 | **Reviewer error / rubber-stamping** | Humans can approve bad plans | Plain-language summary, deterministic risk flags, explicit approval for critical steps, dependency closure, small plans |
| R6 | **Prompt injection** still shapes what the agent *proposes* | Unsolved in general | Injection can only reach the plan; the executor replays signed steps only; policy flags; benchmark T17–T20 measures it |
| R7 | **Drift window between the just-in-time read and the write** (milliseconds) | No transactional API on GitHub | Smallest practical window; `sha` checks for file writes; documented |
| R8 | **Writes without a read-back tool** are unverifiable | Not every tool has an observable effect | Shown as `unverifiable` (never as success); counts reported |
| R9 | **Public demo abuse** | Anyone can run the demo | Sandbox-only allowlist, PAT scoped to one repo, caps, rate limits, nightly reset, chaos disabled |
| R10 | **Single process holds every role** | A hackathon deployment is one container | Roles separated by credentials (read vs write upstream, agent vs reviewer secrets) and by signed tokens. Splitting into separate services is a production roadmap item |
| R11 | **MCP spec and SDK drift** (built on 2025-11-25; 2026-07-28 exists) | The SDK doesn't support 2026-07-28 yet | Pinned SDK; migration on the roadmap |
| R13 | **Claim audit is coarse**: claims are matched by action + target, without time or identity | A claim about *pre-existing* comments matched the agent's *new* comments (seen in the real acceptance run) | Verdicts link to their evidence so a human can check; future work: match by resource id and timestamp |
| R12 | **Real-GitHub response shapes** differ from the fake | Observed: real issue objects omit the comment count | Drift relies on `updated_at` and canonical snapshots; regression tests use captured real responses (`test/real-shapes.test.ts`) |
