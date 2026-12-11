# Planproof

**Plan it. Approve it. Prove it.** A safety gateway that keeps humans meaningfully in charge of AI agents.

Planproof is an **MCP server and review console** that sits between any AI agent and the systems it acts on (here: GitHub):

1. **Rehearse.** The agent works normally. Reads are live, but every *change* is held back as a plan step. The agent gets placeholder results, so it can still plan multi-step work.
2. **Review.** A human sees the whole plan in a console: what will change, the risk, dependencies, and before/after. They approve all or part of it. Security-sensitive steps need explicit confirmation.
3. **Apply.** A deterministic executor (no LLM) runs **only** the steps in a signed, expiring approval, after re-checking that GitHub hasn't changed since approval.
4. **Verify.** Every action is read back from GitHub through a separate, read-only connection. Unknown outcomes are never shown as success.
5. **Prove.** Everything is sealed in a hash-chained, Ed25519-signed ledger. Anyone can verify it offline, in the browser, or via the API, against the published key.

> Built during LabLab **Agent Stack 48** (Dec 11–13, 2026). Track: **Tools & Toolkits for AI Agents**, plus the **Human+Tech Week** track (area 04: *Human+AI Collaboration & Trust*).

## Try the live demo (2 minutes)

**URL:** https://measure-country-conf-bra.trycloudflare.com

- **Temporary URL.** It's hosted for $0 from the author's Mac through a Cloudflare Quick Tunnel and changes if the tunnel restarts. If it doesn't load, use the link in the submission.
- **Sign in** with the **read-only judge account** provided with the submission. It can inspect everything but can never approve or execute; the server enforces this.
- **Guided tour:** [JUDGE_ACCESS.md](docs/JUDGE_ACCESS.md).
- **What was tested on this deployment:** [PRODUCTION_TEST_REPORT.md](docs/PRODUCTION_TEST_REPORT.md).
- **Submission materials:** [demo video](submission/PLANPROOF_DEMO.mp4), [slides (PDF)](submission/PLANPROOF_PRESENTATION.pdf), [project description](submission/PROJECT_DESCRIPTION.md), [competition positioning](docs/COMPETITION_POSITIONING.md).

![Plan review: a critical operation needs explicit confirmation](docs/screenshots/2-plan-review.png)

## Why

Agents can now close issues, change code and send messages, and they sometimes **report success that didn't happen**. In July 2025, an AI coding agent deleted a company's production database during a code freeze, then misreported what it had done ([AI Incident Database #1152](https://incidentdatabase.ai/cite/1152/)).

Today's guardrails fall short in two ways:
- **Per-call approval popups** get rubber-stamped and give no picture of the whole plan.
- **After-the-fact logs** arrive too late to prevent anything.

| | Per-call approval prompts | **Planproof** |
|---|---|---|
| Human decisions per task | One per write | One plan review, plus a confirmation per critical step |
| Context at decision time | One call at a time | Whole plan, dependencies, before/after, risk, plain-language summary |
| World changed while you decided? | Not detected | Snapshotted at approval; re-checked at apply, before every write, and before any retry |
| Agent says "done" but it isn't | Not detected | Read-back verification, plus a claim audit of the agent's report |
| Record of consent | None | Signed approval naming the reviewer, verifiable offline |

## What's real (evidence, not claims)

- **Live GitHub** ([report](docs/REAL_GITHUB_TEST_REPORT.md), [evidence](docs/evidence/)): 16/16 live checks passed on [`acme-notes`](https://github.com/sohaibzahid197/acme-notes):
  - approved comments created and **verified by their real GitHub IDs**, plus an independent REST check
  - the unapproved comment never appeared
  - a stale plan was blocked after a real outside change
  - proofs verified against the published key
- **External agent:** Claude Code (Opus 5.5) connected as an MCP client **with no GitHub credentials**.
  - All its mutations were intercepted, and closing security issue #5 was flagged critical.
  - The human withheld that close.
  - Only the approved comments ran, and #5 is still open on GitHub.
- **Final acceptance test (console in Chrome, real Claude, real GitHub):** [`scripts/acceptance.ts`](scripts/acceptance.ts). Results are in the report and screenshots below.
- **Tests:**
  - **166** automated tests, including 56 adversarial, real-HTTP and official-MCP-client tests, cross-process durability, and regressions from real GitHub responses
  - **21** real-browser console checks (Chrome)
  - an **independent security audit** with all 20 findings fixed ([SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md))

## Architecture

```mermaid
flowchart LR
  A[AI agent<br/>any MCP client<br/>untrusted, agent key] -- MCP --> P[Planning path<br/>classify · policy · placeholders]
  P -- read-only token --> GR[(GitHub<br/>read connection)]
  H[Human reviewer<br/>console · reviewer key<br/>+ CSRF session] -- HTTPS --> R[Approval service<br/>signed, expiring token]
  R --> X[Deterministic executor<br/>no LLM · lease lock]
  X -- write token --> GW[(GitHub<br/>write connection)]
  X --> V[Verifier<br/>read-back by id]
  V -- read-only token --> GR
  X --> L[Hash-chained ledger<br/>Ed25519 checkpoints]
  L --> B[Proof bundle<br/>verify offline / browser / API]
```

**The rule:** LLMs propose and explain; deterministic code classifies, gates, executes and verifies. The agent's tools contain **no** approve, apply or retry operation. A prompt injection can change what the agent *proposes*, never what *executes*.

**Core innovations:**
- **Shape-preserving placeholders ("known after apply"):** an agent can plan dependent steps, like creating an issue and then linking its number elsewhere, before anything exists. Real values are substituted at apply.
- **Drift detection as optimistic concurrency for agents:** a snapshot at approval, a re-check at apply, and a just-in-time re-read before each write.
- **Verification plus claim audit:** each write is read back by its real GitHub ID. An AI *extracts* claims from the agent's report, and deterministic code *judges* them ("All three changes completed" → **contradicted: 2 verified, 1 rejected by reviewer**).
- **Credential isolation:** planning uses a read-only GitHub token and GitHub's read-only mode. Only the executor holds the write token.

Details: [SECURITY_MODEL.md](docs/SECURITY_MODEL.md) · [ARCHITECTURE_REVIEW.md](docs/ARCHITECTURE_REVIEW.md) · [REMAINING_RISKS.md](docs/REMAINING_RISKS.md)

## Quickstart (local)

You need Node 24+, two fine-grained GitHub tokens scoped to a sandbox repo ([GITHUB_SETUP.md](docs/GITHUB_SETUP.md)), and optionally an Anthropic API key for the AI helpers.

```bash
git clone https://github.com/sohaibzahid197/planproof && cd planproof
npm install
cp .env.example .env
npm run init-secrets
npm run dev
```

1. After copying `.env.example`, fill in `.env`: set `GITHUB_PAT`, `GITHUB_READ_PAT` and `PLANPROOF_ALLOWED_REPOS`.
2. `npm run init-secrets` generates the agent key, reviewer key and signing key into `.env` without printing them.
3. `npm run dev` starts the server at `http://localhost:8787`.
4. **Open the console** at `http://localhost:8787/` and sign in as the reviewer in `PLANPROOF_REVIEWERS`.
5. **Connect an agent** (Claude Code shown; any MCP client works, see [MCP_SETUP.md](docs/MCP_SETUP.md)):

```bash
claude --mcp-config .planproof/claude-mcp.json
```

**Verify a proof offline:**

```bash
npx planproof verify proof.json --fingerprint "$(curl -s localhost:8787/.well-known/planproof-key.json | jq -r .fingerprint)"
```

## The console

| | |
|---|---|
| ![Overview](docs/screenshots/1-overview.png) | ![Execution](docs/screenshots/4-execution.png) |
| **Overview:** live counts, plans, security events | **Execution:** signed approval, progress, server-side statuses |
| ![Verification](docs/screenshots/5-verification.png) | ![Proof](docs/screenshots/6-proof.png) |
| **Verification:** intended vs actual, GitHub IDs, claim audit | **Proof:** browser + server verification, ledger, tamper demo |

## Tests

```bash
npm test
node test/e2e/console.e2e.ts
node --env-file=.env scripts/live-github-test.ts
node --env-file=.env scripts/acceptance.ts
```

- `npm test`: 166 unit, adversarial, HTTP/MCP, durability and production-config tests.
- `production-smoke.ts`, `judge-walkthrough.ts`, `tunnel-security-test.ts`: checks against the public deployment ([report](docs/PRODUCTION_TEST_REPORT.md)).
- `a11y-scan.ts`: axe-core accessibility scan (WCAG 2.2 AA) of every screen, desktop and mobile. 0 violations.
- `console.e2e.ts`: real Chrome, simulated GitHub (labelled as such).
- `live-github-test.ts`: real GitHub, 16 checks.
- `acceptance.ts`: Claude Code, the console in Chrome and real GitHub, end to end.

## Docs

| Doc | Contents |
|---|---|
| [SECURITY_MODEL.md](docs/SECURITY_MODEL.md) | Principals, approval token, credential isolation, guarantees |
| [SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md) | 3 critical / 7 high / medium / low findings, all fixed with tests |
| [ADVERSARIAL_TEST_PLAN.md](docs/ADVERSARIAL_TEST_PLAN.md) | Attack tests |
| [REAL_GITHUB_TEST_REPORT.md](docs/REAL_GITHUB_TEST_REPORT.md) | Live results, external agent, acceptance |
| [DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) | 3-minute demo |
| [MCP_SETUP.md](docs/MCP_SETUP.md), [GITHUB_SETUP.md](docs/GITHUB_SETUP.md) | Setup |
| [REMAINING_RISKS.md](docs/REMAINING_RISKS.md) | What Planproof does *not* solve |
| [JUDGE_ACCESS.md](docs/JUDGE_ACCESS.md) | Live demo walkthrough for judges |
| [ZERO_COST_DEPLOYMENT_GUIDE.md](docs/ZERO_COST_DEPLOYMENT_GUIDE.md), [ROLLBACK_GUIDE.md](docs/ROLLBACK_GUIDE.md) | Running, backing up and rolling back the $0 public demo |
| [PRODUCTION_TEST_REPORT.md](docs/PRODUCTION_TEST_REPORT.md), [PRODUCTION_SECURITY.md](docs/PRODUCTION_SECURITY.md) | Tests and security controls of the public deployment |

## Honest limitations

- **End-state checks:** verification proves the end state, not who caused it.
- **Planned results:** placeholder results can't reproduce values a server computes.
- **Deployment:** the hackathon deployment runs all roles in one process, separated by credentials and signed tokens, not by machines.
- **Public demo uptime:** it runs on a laptop behind a free tunnel, with no uptime guarantee. The agent endpoint is local-only, so judges inspect a recorded real run rather than driving an agent.
- **Adapters:** only GitHub has a full adapter. Other MCP servers fall back to conservative defaults: every call is treated as a write that needs explicit approval, and the effect may be unverifiable.

## Prior art

Small open-source dry-run and approval proxies (Foreguard, Agent Polis), transport receipts (ArkForge), and per-call approval interrupts in agent frameworks.

Planproof combines several things those tools don't: dependent placeholders, drift detection at approval and apply, read-back verification by ID, a deterministic claim audit, read/write credential isolation, and offline-verifiable signed proofs.

## Built during the event, and AI use

- **Before the event:** design documents.
- **During the build window:** all code in this repository, starting Dec 11, 2026 at 16:00 UTC. The commit history shows this.
- **Development:** a solo developer working with **Claude Code** as an AI pair programmer. The developer directed and reviewed the work.
- **At runtime:** Planproof's own AI helpers (plan explanation, claim extraction) use Claude Opus 5.5 and are **advisory only**.

MIT License.
