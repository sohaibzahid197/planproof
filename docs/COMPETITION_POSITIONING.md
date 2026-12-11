# Competition positioning: Planproof at LabLab Agent Stack 48

**Last checked:** Sat Dec 12, 2026, PKT.

**Sources:**
- the official event page and live dashboard on lablab.build (read today);
- the LabLab rule book and submission guide (read Dec 12);
- the public submission pages of two competing projects (read today).

**Not checked:** the submission dashboard. It needs the author's sign-in.

## 1. Recommended track

| Choice | Recommendation | Why |
|---|---|---|
| **Primary track** | **Tools & Toolkits for AI Agents** (Track 02) | Planproof is infrastructure that other agents use: an MCP server plus a review console. Track 02 asks entrants to "demonstrate how your solution can be used by an AI agent or integrated into an agentic workflow". Our strongest evidence is exactly that: a real Claude Code run through Planproof against real GitHub. |
| **Second track** | **Human+Tech Week**, if the form allows two | Its theme area 04 is *Human+AI Collaboration & Trust*. Human approval is the centre of Planproof, and the dashboard counts more track entries than submissions, so dual selection appears to be possible. Confirm in the form. |
| Specialized AI Agents | **Not recommended** | Planproof is not an agent itself. |

## 2. Sponsor prizes: what we can and cannot claim

| Prize (as listed on Dec 1) | Planproof status | Claim it? |
|---|---|---|
| **Wellknown**: "Best use of Wellknown technology" | **Not integrated.** There is no Wellknown code in the repository. | **No.** Building an integration now would add risk and could not be properly tested. |
| **Sandcovery**: "Best use of Sandcovery technology" | **Not integrated** (it needs a paid or own sandbox-provider account). | **No.** |
| **Human+Tech Week** prize: "Best build that expands human potential" | Fits through the second track | **Yes**, through the track selection only |

**Prize visibility:** the event page no longer shows prize text (checked Dec 12), so there is nothing new to check against.

**A competitor that does use the sponsor tools:** preflight-mcp. That makes it the natural candidate for the sponsor prizes. Planproof should compete on the main criteria and on Human+Tech instead.

## 3. Judging criteria

- **LabLab rule book:** Presentation, Business value, Application of technology and Originality, each scored 1–5. No weights are published.
- **Event page wording:** "technical execution, innovation, practical utility, and demonstrated functionality".

## 4. The competitive field

The two submissions closest to Planproof. Both are described from their public submission pages and README, read Dec 12. **We have not run either of them.**

| | **Countercheck** | **preflight-mcp** | **Planproof** |
|---|---|---|---|
| When it acts | **After** the action: checks the agent's claim of "done" | **Before** each call: a firewall on individual tool calls | **Before and after**: the whole plan is approved before anything runs, then each action is verified once it has run |
| What a human approves | Only proposed compensations | One call at a time, when it is flagged critical ("Airlock") | The **whole multi-step plan**, with dependencies, before/after views and risk; critical steps need separate confirmation |
| Who executes | The agent | The agent's tool call continues if allowed | **Planproof's own deterministic executor**, using a write token the agent never has |
| Is the approval bound to anything? | — | Not described | **Ed25519-signed**, bound to the exact plan hash, a snapshot of the state, the approved steps, the repositories, the reviewer and an expiry time |
| Stale-state protection | Consistency point on the sources | Tool-schema drift detection (via Wellknown) | **Repository-state drift**: snapshotted at approval; re-checked at apply, before every write and before any retry |
| Verification | Reads several independent sources (simulated scenarios plus an adapter contract) | Dry run in a sandbox (Sandcovery) | Reads each result back from **real GitHub** through a separate read-only token, matching it by its real GitHub ID |
| Evidence record | SHA-256 hash chain | SHA-256 hash chain | SHA-256 hash chain **plus Ed25519 signatures** over it, verifiable offline against a published key (command line, browser and API) |
| Real external system in the demo | Simulated sources | A sandbox VM | **Real GitHub** (`sohaibzahid197/acme-notes`) with a real Claude Code agent |

**Fair-play notes:**
- Countercheck's handling of uncertain retries is careful: a retry is allowed only after a proven absence. Planproof applies the same principle to its retry path. We should not claim to be better at that one point.
- preflight-mcp analyses payloads for shell, SQL and data-exfiltration patterns and uses both sponsor tools. Planproof does neither.

## 5. What Planproof adds, in plain words

1. **Approval is for a specific plan, not a blank cheque.** The reviewer signs "these steps, of this exact plan, as GitHub looked at this moment, for 30 minutes". If anything changes, the approval no longer works.
2. **The agent never holds the keys.** It can read GitHub, but every change it makes becomes a proposal. Only Planproof's executor holds the write token, and it runs only what the signed approval allows.
3. **Nothing runs on a stale picture.** If someone changes the issue after you approve, Planproof stops and shows what changed.
4. **"Maybe it happened" is never "it happened".** After a timeout or a lost response, Planproof checks GitHub before doing anything else. A new comment or issue is never sent a second time unless the record proves the first attempt never reached GitHub.
5. **Anyone can check the receipt.** The full history is signed. A judge can download the proof and verify it in the browser, from the command line or through the API, and tampering is detected.

## 6. Strongest evidence

| Evidence | Where | When |
|---|---|---|
| A real Claude Code agent, through Planproof, on real GitHub. Claude proposed 2 comments and closing security issue #5. The human withheld the close; only the 2 comments ran, each verified by its real GitHub ID; **#5 is still open**. **14/14 acceptance steps** passed. | `docs/evidence/acceptance-2026-12-11T18-19-17-998Z/`, `docs/REAL_GITHUB_TEST_REPORT.md`; viewable live as the "Recorded demo" | Dec 11, inside the build window |
| Scripted live GitHub test, 16/16, including a stale plan blocked after a real outside change | `docs/evidence/live-2026-12-11T17-43-20-216Z/` | Dec 11 |
| The comments still exist and #5 is still open | GitHub, checked read-only | Re-checked Dec 12 |
| 166 automated tests (56 adversarial) and 21 browser checks; CI green | `npm test`, GitHub Actions | Dec 12, commit `037ab24` |
| Public deployment: 41/41 smoke checks, 17/17 judge walkthrough, 0 accessibility violations, judge refused all 18 privileged actions | `scripts/production-smoke.ts`, `judge-walkthrough.ts`, `a11y-scan.ts` | Dec 12 |
| Two independent audits; every critical or high finding fixed with regression tests | `docs/SECURITY_AUDIT.md`, `docs/FINAL_HACKATHON_AUDIT.md` | Dec 11–12 |

## 7. Likely judge objections and our answers

| Objection | Answer | Where the submission shows it |
|---|---|---|
| "Isn't this just an approval dashboard?" | No. The dashboard is only the interface. The enforcement happens on the server: signed approvals bound to the plan and to GitHub's state, an executor that holds the only write token, read-back verification and signed proofs. The agent gets a 403 if it tries to approve. | Video 0:40–1:30; slide 3; MCP check "agent cannot approve its own plan → 403" |
| "Countercheck / preflight-mcp already do this." | They cover different moments. Countercheck checks claims **after** an action; preflight-mcp filters **individual calls**. Planproof governs the **whole plan from proposal to proof**, executes with separated permissions, and signs the record. | Slide 4 comparison; §4 above |
| "Human approval slows agents down." | One review per plan instead of one popup per call. Low-risk steps can be approved together; only critical steps need extra confirmation. | Video 1:05–1:30 |
| "It only works with GitHub." | The gateway is a generic MCP proxy; GitHub is the first adapter, with its own verification rules. Other systems need an adapter, which we have not built. | Limitations section in the description |
| "The demo is recorded, not live." | It's a real past run. It is labelled "Recorded demonstration (not live)" and the server refuses any change to it. The signed proof can be verified live, and the GitHub results are public. | Demo URL; GitHub issues #14, #16, #5 |
| "Can I trust your tests?" | Two independent audits are in the repository, including the defects they found and how they were fixed. Tests that use a simulated GitHub are labelled as such; the live tests are separate and dated. | `docs/FINAL_HACKATHON_AUDIT.md` |
| "The demo URL is temporary." | It's hosted for $0 from the author's Mac. If it changes, the submission and README are updated. | README |

## 8. Claims we deliberately do not make

- "First" or "only".
- "Unhackable", "zero risk", "fully autonomous security".
- "Production-proven".
- Customer, user or adoption numbers.
- Support for systems other than GitHub.
- Any Wellknown or Sandcovery integration.
