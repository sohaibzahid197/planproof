# Planproof

**Plan it. Approve it. Prove it.**

Planproof lets an AI agent propose changes to GitHub without being able to make them on its own authority. A human approves the exact plan, Planproof carries out only what was approved, checks the real result on GitHub, and seals everything in a signed record that anyone can verify.

---

## The problem

AI agents can now close issues, change code and post messages. Two things go wrong in practice:

1. **They act without a meaningful check.** Either the agent holds a write token and acts directly, or a human clicks "allow" on a stream of one-call popups without ever seeing the whole plan.
2. **They report success that didn't happen.** A timeout, a dropped request or an over-confident summary turns into "done". In July 2025 an AI coding agent deleted a company's production database during a code freeze and then misreported what it had done ([AI Incident Database #1152](https://incidentdatabase.ai/cite/1152/)).

## Why common approaches fall short

- **Agent with a token:** nothing stops a prompt injection or a mistaken step.
- **Per-call approval prompts:** the human sees one call at a time, has no view of dependencies, and approves quickly out of fatigue. Nothing checks whether the world changed after the click.
- **After-the-fact logs:** useful for blame, too late for prevention, and usually unsigned, so they can be edited.

## The solution

Planproof is an **MCP server plus a review console** that sits between any MCP-capable agent and GitHub. It draws a hard line between what an agent **intends** and what is **authorised** to happen:

1. **The agent proposes.** Reads go to GitHub live. Every change becomes a plan step instead of being sent. The agent receives a placeholder result, so it can keep planning steps that depend on each other.
2. **Planproof evaluates.** Each step is classified by risk under a policy file. For example, closing an issue labelled `security` is *critical* and needs separate confirmation.
3. **A human reviews the whole plan:** before/after, dependencies, risk and a plain-language explanation. They approve all of it, part of it, or none.
4. **The approval is bound to the plan.** It is signed with Ed25519 and covers the exact plan hash, a snapshot of GitHub's state, the steps, the repositories, the reviewer's name and a 30-minute expiry.
5. **A deterministic executor acts.** It is plain code with no AI involved. It re-checks that the approval is valid and that GitHub hasn't changed, then runs only the approved steps, using a write token the agent never sees.
6. **Independent verification.** Each result is read back from GitHub through a separate read-only token and matched by its real GitHub ID. An uncertain outcome is never reported as success.
7. **Signed proof.** Every event goes into a hash chain with Ed25519 signatures. Anyone can verify it offline against the published key, in the browser, from the command line or through the API.

## How it works (architecture)

```
AI agent (any MCP client, agent key) ──MCP──▶ Planproof planning path ──read-only token──▶ GitHub
                                                │ plan steps + placeholders
Human reviewer (console, reviewer login + CSRF) ──▶ signed, expiring approval
                                                ▼
                                   deterministic executor ──write token──▶ GitHub
                                                ▼
                                   verifier (read-back by GitHub ID) ──read-only token──▶ GitHub
                                                ▼
                                   hash-chained ledger + Ed25519 checkpoints ──▶ proof bundle
```

**The rule:** AI proposes and explains; deterministic code classifies, authorises, executes and verifies.

- **Stack:** TypeScript on Node 24, the official MCP SDK (Streamable HTTP), SQLite, Ed25519 (Node `crypto`), and a dependency-free web console.
- **GitHub access:** the official GitHub MCP server.
- **Optional AI helpers:** Claude for plain-language explanations and for extracting claims from the agent's report. These are advisory and never decide anything.

## MCP integration

- **Tools:** Planproof exposes 23 tools. These are GitHub's tools as proxied by the gateway, plus six of its own: `planproof_status`, `planproof_submit_plan`, `planproof_review_status`, `planproof_get_results`, `planproof_proof` and `planproof_submit_report`.
- **No way around the reviewer:** no tool can approve, execute or retry. Those actions are reachable only through the reviewer's HTTP API.
- **Separate credentials:** agent and reviewer use different credentials. An agent key used on the reviewer API gets 403; a reviewer key used on MCP gets 401.

## Human approval

- **One review per plan, not one popup per call.**
- **Critical steps** are not pre-selected and need an explicit confirmation that the server checks.
- **Rejection is final:** a rejected plan, or a rejected step, can never execute. The agent is told what was decided.

## Security model (what is enforced, and where)

| Guarantee | Enforced by |
|---|---|
| The agent cannot approve or execute | No such MCP tool; reviewer-only API (agent key → 403) |
| Only approved steps run | The executor checks the signed approval against the plan hash and the step list |
| Approvals expire and cannot be replayed | Expiry and plan version are inside the signature; a second apply is refused |
| No action on a stale view | Drift check at apply, before every write and before any retry |
| No duplicate writes after uncertainty | Reconcile first; creates and comments are re-sent only if the signed record proves they never reached GitHub |
| Agent never holds the write token | Separate read and write tokens; only the executor uses the write token |
| Tamper-evident history | Hash chain plus Ed25519 signatures; unsigned or edited events are rejected by every verifier |
| Read-only judge access | A viewer role, enforced on the server (all 18 privileged actions refused in testing) |

## Real-world applications

- **Software teams** letting coding agents triage issues and pull requests.
- **DevOps and platform teams** that want change approval and an audit trail for agent-made changes.
- **Regulated or sensitive workflows** that must show who authorised an action, and prove what actually happened.

The pattern (propose, approve a bound plan, execute deterministically, verify, sign) applies to any MCP-reachable system. Only GitHub is implemented today.

## What was built during the hackathon (Dec 11–13, 2026)

Everything in the repository was written during the build window (first commit Dec 11, 21:19 PKT). The design notes written before the event are disclosed in the README.

- **The core and the gateway:** the deterministic core, the MCP gateway and the plan/approve/apply/verify engine.
- **Interfaces:** the HTTP API, the review console, read-only judge mode and the recorded-demo mode.
- **Proofs:** the signed ledger and three independent verifiers (command line, browser and API).
- **Deployment and quality:** production Docker setup, $0 public deployment, CI, and two security audits with fixes.

## Verified technical results

| Result | Date |
|---|---|
| **Real agent, real GitHub:** Claude Code (Opus 5.5), connected only to Planproof and holding no GitHub token, proposed 2 comments and closing security issue #5. The human withheld the close. Only the 2 comments ran, each verified by its real GitHub ID, and **#5 is still open**. 14/14 acceptance steps passed. | Dec 11 (re-checked on GitHub Dec 12) |
| **Live GitHub test, 16/16:** approved comments verified by ID; an unapproved comment never appeared; a stale plan was blocked after a real outside change. | Dec 11 |
| **166 automated tests** (56 adversarial) and 21 browser checks; CI green | Dec 12 |
| **Public deployment:** 41/41 smoke checks, 17/17 judge walkthrough, 0 accessibility violations (WCAG 2.2 AA) | Dec 12 |
| **MCP agent checks, 20/20:** no self-approval, no execution without approval, modified plan refused, GitHub unchanged | Dec 12 |

## Limitations (stated plainly)

- **GitHub only.** Other systems need a new adapter with its own verification rules.
- **Simulated GitHub in most tests.** The automated suite uses a simulated GitHub; real-GitHub behaviour is covered by the separate, dated live tests.
- **Temporary demo hosting.** The public demo runs from the author's Mac through a free Cloudflare Quick Tunnel, so the URL is temporary and uptime depends on that machine.
- **AI claim audit is advisory.** An AI extracts claims from the agent's report, and its extraction could miss or misstate a claim.
- **Open audit items.** Some medium-severity items are documented as open in `docs/FINAL_HACKATHON_AUDIT.md`, including an approve/reject race and the crash-recovery lease.
- **Not production-proven.** Planproof is a hackathon build: it has not been used in production, and nothing here claims otherwise.
