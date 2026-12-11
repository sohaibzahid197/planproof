# Final hackathon audit: Planproof at LabLab Agent Stack 48

**When:** Sat Dec 12, 2026, ~02:40–03:40 PKT.
**What was audited:**
- commit `684212a` (pushed; CI green)
- the live deployment at `https://measure-country-conf-bra.trycloudflare.com`

**How:**
- Tests run in this session.
- An independent code review by a separate reviewer that had no involvement in writing the code. Its key findings were re-checked here, as marked.
- Official pages read today.

**Status labels:**

| Label | Meaning |
|---|---|
| PASS | Verified in this audit |
| PARTIAL | Implemented, but not fully verified |
| FAIL | Missing or broken |
| NOT VERIFIED | Evidence not available |
| N/A | Not applicable |

Historical results (earlier phases) are labelled **historical** and are never counted as current.

---

> **Update, Sat Dec 12 ~04:10 PKT: C1, C2 and C3 are FIXED and redeployed.**
> - **Tests:** 8 regression tests added. On the old code, 7 of them fail and the 8th ("no regression") passes, as expected.
> - **Totals now:** 160/160 automated tests; console E2E 21/21; public smoke 41/41; judge walkthrough 17/17.
> - **Public proofs:** both proofs downloaded from the public URL verify with the new CLI, which shows only signed content.
> - **Docs:** the overstated lines are corrected.
> - **Remaining blockers:** submission materials only (video, slides, cover, form). The verdict below is updated.

## 1. Executive verdict

**D: technically complete, but the submission is incomplete.** The three product defects found by this audit (C1–C3) have since been fixed; see the update above.

**What works:**
- The product works end to end with a real agent (Claude Code) and real GitHub.
- It is deployed publicly for $0.
- It passes every automated, live and accessibility check that was run.

**What blocks submission:**
1. **There is no demo video, no slides PDF and no cover image.** The video and slides are required by default under LabLab's rules. The submission form has not been checked; it needs your sign-in.
2. **Three real defects in the core trust claims** (§13):
   - **(a)** A proof file whose unsigned summary has been edited still passes `planproof verify`. The docs say "change any byte and verification fails".
   - **(b)** The "Reconcile / retry" path re-sends a write without re-checking the approval's expiry, scope or drift.
   - **(c)** That retry can duplicate a write whose outcome couldn't be verified.

   None of these is reachable through the public demo, where judges are read-only and the recorded session refuses all changes. A judge who reads the code or tampers with a downloaded proof can find them.

**Fit:** all are small, local fixes; none needs an architectural change. About 41 hours remain before the deadline (Sun Dec 13, 20:00 PKT), which is enough.

## 2. Official rules and sources

| Source | Status | What it established |
|---|---|---|
| `lablab.ai/event/agent-stack-48` | **Redirects** (301 to starfieldlabs.ai) | Not used. LabLab's site is now lablab.build |
| [Event page](https://lablab.build/ai-hackathons/agent-stack-48-ai-agents-hackathon) (browser, today) | Read | Deadline **"Dec 13, 8:00 PM PST"**; PST here is Pakistan Standard Time, i.e. 20:00 PKT, matching the live countdown. The page now shows only submissions and teams; tracks, prizes and judging text are no longer displayed |
| [Live dashboard](https://lablab.build/ai-hackathons/agent-stack-48-ai-agents-hackathon/live) (browser, today) | Read | Event: "build specialized AI agents or the tools that power them — including APIs, MCP servers, SDKs…". Tracks: **Tools & Toolkits for AI Agents**, **Human+Tech Week**, **Specialized AI Agents**. 7 submissions so far |
| [Submission guidelines](https://lablab.build/delivering-your-hackathon-solution) (today) | Read | Fields and limits in §3 |
| [Rule book](https://lablab.build/hackathon-rules) (today) | Read | Video and slides "Required by default"; app URL "Required for interactive evaluation"; public repo; judging criteria (§12); 5-minute grace period |
| [Guidelines article](https://lablab.build/ai-articles/hackathon-guidelines) (Feb 2026) | Read | Conflicts with the guide on two points (100-word long description; video "link") |
| `planning/rules.md` (read on the official event page **Dec 11**, historical) | Historical | Build window Dec 11 21:00 → Dec 13 20:00 PKT; Track 02 must "demonstrate how your solution can be used by an AI agent"; partner prizes (Wellknown, Sandcovery, Human+Tech); work must be done inside the 48 h; Pakistan eligible |
| Submission dashboard / form | **NOT VERIFIED** | Needs your LabLab sign-in. The guide says the event form takes priority over these pages |

## 3. Mandatory requirement compliance matrix

| Requirement | Source | Status | Evidence / what's needed |
|---|---|---|---|
| Built during the 48-hour window | Event page (Dec 11) | PASS | First commit after 16:00 UTC Dec 11; 21 commits; README discloses the design docs written before the event |
| Project title (5–50 characters) | Guide | NOT VERIFIED | "Planproof" fits. Enter it in the form |
| Short description (50–255 characters) | Guide | FAIL (not entered) | Draft and paste |
| Long description (600–2000 characters, or ≥100 words) | Guide, article | FAIL (not entered) | Draft and paste. Must cover the architecture, how it works, the use case and integrations |
| Technologies and category tags | Guide | FAIL (not entered) | Select in the form: Anthropic Claude, Claude Code, MCP, … |
| Track | Live page | FAIL (not selected) | Tools & Toolkits for AI Agents. Whether Human+Tech can be selected as well can only be checked in the form |
| Video (MP4/MOV, ≤300 MB, under 5 min recommended) | Guide, rule book | **FAIL** | No video file exists. Script: `docs/DEMO_SCRIPT.md` |
| Slides (PDF) | Rule book ("required by default") | **FAIL** | No slides exist |
| Cover image (16:9) | Guide ("optional") | FAIL (optional) | No cover image exists. Strongly recommended, because it is the card judges see |
| Public GitHub repository | Rule book | PASS | `sohaibzahid197/planproof` is PUBLIC, MIT licensed. The sandbox `acme-notes` is PUBLIC |
| Demo platform + app URL for interactive evaluation | Rule book | PASS (with caveat) | Live URL verified in this audit (§5). Caveat: temporary, hosted on your Mac (§8) |
| Track 02: usable by an AI agent | Event page (Dec 11) | PASS | MCP server with 23 tools; real Claude Code run (§6) |
| Pakistan eligibility, age 18+ | Terms (Dec 11) | PASS (historical) | Pakistan is not sanctioned. You confirm your own age |
| Everything public, checked in a fresh profile | Your playbook | PARTIAL | Repo and README links return 200 (§11). A fresh-profile check of the final submission page is still to do |

## 4. Feature implementation and evidence matrix

**Column key:**
- **Impl:** implemented
- **Tested:** automated test exists and passes now
- **Real ext.:** exercised against real external services
- **Demo:** a judge can see it on the live demo
- **Doc:** documented accurately

| Feature | Impl | Tested | Real ext. | Demo | Doc |
|---|---|---|---|---|---|
| Plan rehearsal (writes staged, placeholder results) | PASS | PASS | PASS: Claude Code Dec 11 (historical) + this audit's temp server | PASS | PASS |
| Dependencies between steps | PASS | PASS | PARTIAL (only the fake GitHub) | PASS | PASS |
| Risk classification (closing a security issue is critical) | PASS | PASS | PASS (this audit) | PASS | PASS |
| Human approval enforced on the server | PASS | PASS | PASS (this audit) | PASS (judge sees it, can't use it) | PASS |
| Signed, expiring approval checked on **apply** | PASS | PASS | PASS (historical) | PARTIAL | PASS |
| Same checks on **retry** | PASS (fixed: C2) | PASS (L-01…L-04) | — | N/A | PASS (SECURITY_MODEL updated) |
| Drift detection | PARTIAL: compared at apply and before each write; at approval it only takes a snapshot; agent re-reads can reset the baseline (L1) | PASS | PASS: stale block on real GitHub (historical) | PARTIAL | PARTIAL ("re-checked at approval" is overstated) |
| Replay prevention / plan-hash binding | PASS | PASS | PASS (this audit: wrong hash returns 409) | N/A | PASS |
| Idempotency / no duplicates | PASS (fixed: C3) | PASS (T-H1-b/c, L-05) | NOT VERIFIED | N/A | PASS |
| Crash recovery to `outcome_unknown` | PARTIAL: skipped while the dead process's 15-min lease is alive (M4) | PASS (without a leftover lease) | NOT VERIFIED | N/A | PARTIAL |
| Read/write token separation | PASS | PASS | PASS: server logs `readTokenSeparate:true`; no token in any tool output (this audit) | N/A | PASS |
| MCP server, 23 tools | PASS | PASS | PASS (this audit, §6) | N/A (local-only by design) | PASS |
| HTTP API, reviewer and agent separation | PASS | PASS | PASS (public URL, this audit) | PASS | PASS |
| Review console | PASS | PASS (21/21 E2E, simulated GitHub) | PASS (public URL) | PASS | PASS |
| Read-only judge mode | PASS | PASS | PASS: 12/12 privileged calls refused through the public URL | PASS | PASS |
| Recorded demo (read-only, labelled) | PASS | PASS | PASS: reviewer gets 409 through the public URL | PASS | PASS |
| AI explanation and claim extraction | PASS (advisory) | PARTIAL (stub extractor only) | NOT VERIFIED today | judges can't run it (by design) | PARTIAL: the AI's fields can decide a verdict (M1) |
| Signed proof + independent verification | PASS (fixed: C1) | PASS (L-06, L-07, browser test) | PASS: both public proofs verify with the fixed CLI | PASS | PASS (JUDGE_ACCESS updated) |
| SQLite persistence, single writer | PASS | PASS | PASS: restart + second container refused (this audit) | N/A | PASS |
| Authentication, CSRF, session cookies | PASS | PASS | PASS (public URL) | N/A | PASS (logout invalidation has code but no test) |
| Rate limiting | PASS | PASS | PARTIAL: per-client behaviour behind the real tunnel unproven (L3) | N/A | PASS |
| Production Docker | PASS | PASS | PASS: image = HEAD; user `node`; read-only root; caps dropped; bound to 127.0.0.1 | N/A | PASS |
| Cloudflare Quick Tunnel | PASS | PASS (start/stop cycle, historical) | PASS | PASS | PASS |
| Accessibility | PASS | PASS (axe, 0 violations) | PASS (public URL) | PASS | PASS |

## 5. Live demo test report (public URL, run in this audit)

**Request origin:** these requests came from this Mac but over the public internet through Cloudflare, not localhost. The fully external check (a different device and network) is in the last row.

| Check | Command | Result |
|---|---|---|
| Production smoke | `scripts/production-smoke.ts <URL> …` | **41/41 PASS**. Covers:<br>• HTTPS, HTTP→HTTPS 301, HSTS, CSP, X-Frame-Options<br>• published key = `d1abc2fe…1cea4f`<br>• judge login works and is read-only<br>• recorded demo labelled, 409 even for the reviewer<br>• proof verifies (26 events, 5 checkpoints) on server and offline; tampered proof rejected<br>• `.env`, database, `src/`, `docs/evidence/`, lock file all 404; traversal 400<br>• `/mcp` 404 even with a valid agent key<br>• no secret values in responses; login rate limit 429 |
| Judge walkthrough, Chrome desktop + mobile | `scripts/judge-walkthrough.ts` | **17/17 PASS**. Covers:<br>• read-only badge shown<br>• recorded banner shown<br>• 0 action controls offered<br>• verification shows the real outcome<br>• browser and server proof checks agree<br>• no console errors<br>• no horizontal overflow on mobile |
| Judge privileged calls (`explain`, `audit`, `approve`, `apply`, `reject-plan`, `retry` × 2 sessions) | direct HTTP | **12/12 refused (403) PASS** |
| Both plans visible | console | PASS (recorded applied plan + live rejected security-test plan) |
| Accessibility | `scripts/a11y-scan.ts` | **0 violations PASS** (16 screen/viewport combinations) |
| From another network or device | web fetcher on Anthropic infrastructure (**historical, ~01:00 PKT**) | **PARTIAL**: public key JSON and PEM 200; `/` and `/healthz` got **403 from Cloudflare's bot filter** (never reached the app). Your own Chrome loaded and signed in fine. **A phone on mobile data has not been reported yet** |

## 6. MCP and external-agent verification

**Run in this audit, on a temporary local server:** same code, throwaway database, so the judges' demo data was untouched. **15/15 PASS.**

The two assertions my script flagged were the script's own pattern mistakes; checked by hand, the server returned HTTP 401 with a JSON-RPC error, and the proof had `ok:true`.

- MCP without a key, or with a wrong key: 401.
- With the agent key: initializes over Streamable HTTP.
- **23 tools**, all with an object input schema and a description:
  - 11 reads
  - 6 staged writes
  - 6 `planproof_*` control tools
  - **none** can approve, apply, retry or reveal a token
- The agent read live issue #5 through Planproof.
- `add_issue_comment` returned `[PLANNED — not executed …]`; nothing was posted.
- The plan was submitted for review. No secret appeared in any tool output.
- Refusals:
  - agent approving its own plan: 403
  - apply without approval: 409
  - approval against a modified plan hash: 409
  - critical step without separate confirmation: 400
- The reviewer rejected the plan, and its proof verified.
- **GitHub unchanged**, checked by independent REST: #14 still has 3 comments, #5 still open.

**Historical, Dec 11:** the full workflow ran with a **real external agent**: Claude Code (Opus 5.5) → Planproof → human review in Chrome → approval (close of #5 withheld) → execution → read-back verification → signed proof.
- Evidence: `docs/evidence/acceptance-2026-12-11T18-19-17-998Z/` (transcript, server log, proof, CLI verify).
- **Re-checked today, read-only:** comments [7630405709](https://github.com/sohaibzahid197/acme-notes/issues/14#issuecomment-7630405709) and [7630407719](https://github.com/sohaibzahid197/acme-notes/issues/16#issuecomment-7630407719) exist; #5 is still open.
- **Not re-run:** a new end-to-end execution would make a real GitHub write, and the existing evidence already establishes it.

## 7. Security and adversarial audit

**Method:**
- Ran 152 tests, including 44 adversarial ones.
- An independent reviewer read the code and confirmed several findings with proof-of-concept scripts against the in-repo fake GitHub.
- Re-checks in this audit are marked **[re-checked]**.

**No real weakness found in:**
- agent self-approval
- forged approval tokens
- expiry and replay on apply
- cross-session access
- CSRF
- session fixation (server-generated 256-bit ids, stored hashed)
- path traversal
- XSS (text-only rendering; strict CSP)
- secrets in responses or bundles
- browser-only authorization (all roles are enforced on the server)
- MCP tool authorization
- SQLite concurrency
- `/mcp` local-only logic

**Brute force** is infeasible: 192-bit secrets plus rate limiting.

**Findings:**

| ID | Severity | Finding | Verified |
|---|---|---|---|
| **C1** (H3), **FIXED** | **Critical for the product's claims** | `planproof verify` (CLI) prints the bundle's **unsigned `summary`** after "✓ signer matches". Editing it to show the rejected close of #5 as "applied" still printed all ✓ and **exit 0**. Also, a bundle with an **unsigned trailing section** returns `ok:true` with only a warning, in the CLI, `/api/verify` and the browser | **[re-checked]** summary tamper reproduced; unsigned tail confirmed in code (`ledger.ts:209`, `main.ts:87`, `app.js:1132`) |
| **C2** (H2), **FIXED** | **High** | `retryStep` (`engine.ts:1072`) never runs `validateApproval`. It doesn't check approval expiry, the plan hash, the repository allowlist or drift. It re-sends the stored `resolvedArgs`, which are not signed | **[re-checked]** in code |
| **C3** (H1), **FIXED** | **High** | On retry, a step whose verification is `unverifiable` (no contract: e.g. issue create with no returned URL, branch create) falls through to **re-send**, so it can create a duplicate. The UI says retry happens "only if provably did not happen" | **[re-checked]** in code; duplicate reproduced by the reviewer's PoC |
| M1 | Medium | The claim audit's verdict depends on fields the AI extracts (action, targets); the only deterministic guard is "claim text appears in the report". A misleading extraction can turn a false claim into "verified" | Reviewer PoC |
| M2 | Medium | Approve/reject race: `approve()` checks the status, then awaits GitHub snapshots, then saves without the lock or a re-check. A concurrent reject can be overwritten by an approval | **[re-checked]** in code (`engine.ts:721-771`) |
| M3 | Medium | "Re-check against live GitHub" (`check-drift`) is allowed in any status. After apply, it can flip executed steps to `stale` | **[re-checked]** in code (`http.ts:409`) |
| M4 | Medium (liveness only, fails safe) | Crash recovery skips sessions whose dead process's 15-minute lease is still valid, so a session can stay `applying` | Reviewer PoC |
| L1 | Low | After submission, an agent re-read updates the drift baseline and can hide a change made before approval | Reviewer PoC |
| L2 | Low | Rotating the signing key breaks verification of older proofs | Reviewer, code |
| L3 | Low | Whether the per-client login limit behind cloudflared is truly per client, or global, is unproven | **NOT VERIFIED**. Test: exhaust login from one public IP, then try from another |
| Info | — | A judge's GET `/bundle` writes a signed checkpoint. Logout with a stale cookie returns 401. Log redaction covers GitHub tokens only (no other key reaches the logs). `/api/verify` returns 500 on a malformed `events` field | Reviewer |

**Smallest safe fixes:**

| Finding | Fix | Effort |
|---|---|---|
| **C1** | Stop printing the unsigned summary in the CLI, or rebuild it from signed events. Treat `unsignedTail > 0` as **not ok** in all three verifiers; exports already sign through the last event, so the recorded proofs stay valid. Add tamper tests | ~30 min |
| **C2** | In `retryStep`: call `validateApproval` (allowing the post-apply status), refuse after expiry, re-derive arguments from the signed args, check the allowlist, run the just-in-time drift check. Add tests | ~45 min |
| **C3** | Re-send only when verification is `failed`; treat `unverifiable` like `probe_error` and refuse. Add a test | ~10 min |
| M2 | Run approve, reject and request-changes under the session lock and re-check the status after awaits | — |
| M3 | Allow `check-drift` only in `submitted` / `approved` | — |
| M1 | Require extracted targets to appear literally in the claim text | — |

## 8. Zero-cost deployment verification (this audit)

| Check | Status | Evidence |
|---|---|---|
| Production image = HEAD | PASS | Running image id = `planproof:684212a` |
| One app container, one database writer | PASS | Only `planproof-demo` exists; `PLANPROOF_SQLITE_EXCLUSIVE=1`; a second container's write was refused with `database is locked` |
| Persistent SQLite (bind mount) | PASS | `.planproof/demo/data → /data` (rw); secrets file mounted read-only |
| Restart persistence | PASS | `docker restart`: public URL healthy again in 6.0 s; fingerprint unchanged; both sessions identical; proofs exported **before** the restart verify after it; graceful SIGTERM logged |
| No credentials exposed | PASS | `docker inspect` shows variable names only; 0 secret values in tracked files or **any of 21 commits**; no `.env`, `.db` or `.planproof` tracked |
| Container hardening | PASS | User `node`, read-only root, all capabilities dropped, published on 127.0.0.1:8787 only |
| Tunnel | PASS | `cloudflared tunnel --url http://localhost:8787` running; `caffeinate` holding the Mac awake |
| Start/stop scripts | PARTIAL | Start (with rebuild) used several times tonight. The stop→start cycle was verified earlier (old URL returned 530) and **not re-run now**, because it would change the URL |
| $0 cost | PASS | No paid service is used. `planproof-demo` billing is **False** and the Compute API is not enabled. A `gcloud compute instances list` stopped at "enable the API? (y/N)"; it was stopped **without answering**, so nothing was enabled |
| Limitation | — | Uptime depends on your Mac being awake and online. The URL changes if the tunnel restarts. Cloudflare's bot filter returns 403 to some automated clients |

## 9. Automated test results (all run in this audit, commit `684212a`)

| Gate | Command | Result |
|---|---|---|
| Type check | `npm run typecheck` | PASS |
| Unit, integration, adversarial, HTTP/MCP, durability, production | `npx vitest run` | **160/160 PASS after the fixes** (adversarial 51). At audit time: 152/152 (8 files: adversarial 44, http 37, core 36, production 16, console-lib 6, engine 5, durability 4, real-shapes 4). Run against a **simulated** GitHub; `real-shapes` replays captured real responses |
| Console E2E (Chrome, simulated GitHub) | `node test/e2e/console.e2e.ts` | **21/21 PASS** |
| Public smoke | see §5 | **41/41 PASS** |
| Judge walkthrough | see §5 | **17/17 PASS** |
| Accessibility | see §5 | **0 violations** |
| MCP/agent checks | see §6 | **15/15 PASS** |
| Restart and persistence | see §8 | PASS |
| Dependency audit | `npm audit --omit=dev` | **0 vulnerabilities** |
| Secret scan (tree + history) | node script over `git grep` and `git log -p --all` | **0** real values |
| Docker build | `scripts/start-demo.sh --rebuild` | PASS (image `684212a`) |
| CI | GitHub Actions `ci` | **success** on `684212a` |
| Lint | — | **NOT VERIFIED**: no linter is configured; strict `tsc` is the only static gate |
| Real-GitHub live test | `scripts/live-github-test.ts` | **Not re-run** (makes real writes). Historical: 16/16 on Dec 11 |
| Skipped/only tests, TODO/FIXME | grep | 0 |

## 10. Accessibility results

**Tool:** axe-core 4.14 with WCAG 2.0/2.1/2.2 A+AA and best-practice rules.

**Scope:** 8 screens × desktop and mobile, through the public URL, signed in as the judge.

**Result:** **0 violations.**

**Limits:**
- Reviewer-only controls (the approval dialog) are covered by the console E2E, but no axe scan was run with a pending plan.
- No manual screen-reader test was done.

## 11. Submission material checklist

| Item | Status | Notes |
|---|---|---|
| README | PASS | Problem, why, live demo, architecture, quickstart, tests, docs, limitations, prior art, AI disclosure. 69 relative links in tracked Markdown: 0 broken. External links: 200. **Fix two overstated claims** (§13) |
| Architecture docs | PASS | `ARCHITECTURE_REVIEW.md`, `SECURITY_MODEL.md`, README diagram |
| Demo script | PARTIAL | `docs/DEMO_SCRIPT.md` exists; not checked against the final UI |
| Project description text | FAIL | Not written yet in final form (drafts in `planning/06-pitch-and-submission.md`) |
| Track selection | FAIL | Not done (form) |
| GitHub public | PASS | — |
| Demo URL | PASS | Temporary; keep the Mac awake until judging ends |
| **Video** | **FAIL** | Does not exist |
| **Slides PDF** | **FAIL** | Do not exist |
| Cover image | FAIL (optional) | Does not exist |
| Evidence and test reports | PASS | `docs/evidence/`, `REAL_GITHUB_TEST_REPORT.md`, `PRODUCTION_TEST_REPORT.md` |
| Docs agree with the implementation | **PASS after fixes**; the overstated lines below were corrected on Dec 12 | Wrong or overstated today:<br>• JUDGE_ACCESS "change any byte … fails" (C1)<br>• README "re-checked at approval" (only snapshotted)<br>• SECURITY_MODEL retry and no-duplicate guarantees (C2, C3)<br>• PRODUCTION_SECURITY row "secrets never on disk" (the demo mounts a secrets file) |

## 12. Judging criteria assessment

**Criteria used:**
- **Official, rule book:** Presentation (PDF and video), Business value, Application of technology, Originality. Each is scored 1–5; no weights are published.
- **Event page (Dec 11):** "technical execution, innovation, practical utility, and demonstrated functionality".

**My assessment** (not an official score):

| Criterion | Now | After the fixes and materials |
|---|---|---|
| Presentation | **1/5**: no video or slides, and that criterion explicitly scores the PDF and video | 4/5 |
| Business value | 3.5/5: a real problem (agents misreporting actions, the cited incident) and a usable gateway; the buyer story isn't written down | 4/5 with a clear "who uses it" slide |
| Application of technology | 4/5: real MCP gateway, real Claude Code, real GitHub, signed proofs, deployed, heavily tested | 4.5/5 once C1–C3 are fixed |
| Originality | 3.5/5: plan/approve/apply for agents with placeholder results and offline-verifiable proofs is distinctive. But **"Countercheck — no agent gets to say done"** (already submitted) overlaps on verifying claimed outcomes, and dry-run/approval proxies exist (README's prior art) | 3.5–4/5 if the video stresses what Countercheck lacks: approval before execution, drift checks, the signed proof |

**Hard questions:**

1. **Different from an approval dashboard?**
   - Yes: writes are intercepted at the MCP layer, the agent keeps planning with placeholder results, and the approval is a signed, plan-hash-bound, expiring token.
   - Execution is deterministic and checked against the live state; results are read back with a separate token; everything is sealed in a verifiable ledger.
2. **Deterministic gate credible?**
   - Yes on the main path (apply).
   - No on the retry path until C2 and C3 are fixed.
3. **Genuine AI-agent workflow?** Yes: a real Claude Code run with no GitHub credentials, plus today's MCP checks.
4. **Approval essential and enforced on the server?** Yes. Verified over HTTP and MCP:
   - the agent is refused (403)
   - the judge is refused (403)
   - unapproved apply is refused (409)
   - a critical step without confirmation is refused (400)
5. **Does proof verification give meaningful trust?**
   - The hash chain and signatures do.
   - The **unsigned summary display and the acceptance of an unsigned tail undercut it** until C1 is fixed.
6. **Understandable in two minutes?**
   - The console is: banner, three operations, critical close rejected, two verified IDs, proof ✓.
   - Without a video, though, judges must discover it themselves.
7. **Polished enough for prizes?** The product is. The submission isn't yet.
8. **Three biggest reasons for a low score:**
   - (1) No video or slides, so the Presentation score is near zero.
   - (2) A judge tampers with a downloaded proof's summary and it "verifies".
   - (3) Overlap with Countercheck and existing approval proxies if the pitch doesn't state the difference.
9. **Strongest evidence:** the Dec 11 run.
   - A real agent proposed closing a security issue; the human withheld it.
   - Only the 2 approved comments ran; they were verified by their GitHub IDs; #5 is still open.
   - All of it is in a signed proof that anyone can verify against the published key.
10. **Overstated claims:**
    - "Change any byte … fails" (JUDGE_ACCESS).
    - "Re-checked at approval" (README table).
    - "Retry only when provably not applied" (UI tooltip, SECURITY_MODEL).
    - "Each guarantee has an automated test", true only against the simulated GitHub.
    - The README's "AI only extracts; code decides" wording around the claim audit (M1).

## 13. Critical defects

| # | Defect | Smallest safe fix | Effort |
|---|---|---|---|
| C1 ✅ fixed | Proof verification accepts a tampered unsigned summary and unsigned tails | CLI: don't print `summary`, or derive it from signed events. All verifiers: `unsignedTail > 0` means not ok. Tests | ~30 min |
| C2 ✅ fixed | Retry bypasses the approval validity, scope and drift checks | Validate the approval (expiry, hash, allowlist) and run the just-in-time drift check in `retryStep`. Tests | ~45 min |
| C3 ✅ fixed | Retry can duplicate unverifiable writes | Re-send only on verification `failed`; refuse when `unverifiable`. Test | ~10 min |
| S1 | No video, slides or cover image | Record a ≤3-minute video; make a 6–10-slide PDF and a 16:9 cover | 3–4 h (yours + mine) |
| S2 | Form not filled | Title, short and long descriptions, tags, track, links | ~30 min |

## 14. Important improvements (if time permits)

1. **M2:** lock approve, reject and request-changes, and re-check the status after awaits.
2. **M3:** restrict `check-drift` to before execution.
3. **M1:** add deterministic guards on extracted claims.
4. **Docs:** correct the overstated lines listed in §11 and §12.10.
5. **L3:** prove per-client login limiting behind cloudflared, or document the limitation.
6. **M4:** clear stale execution leases at boot in single-writer mode.
7. **External check:** test from a phone on mobile data; after submitting, check the submission page from a fresh profile.

## 15. Final go/no-go recommendation

**NO-GO right now. GO after:**
1. ~~fixing C1–C3 with regression tests and redeploying~~ (done);
2. ~~correcting the overstated doc lines~~ (done);
3. producing the video, slides PDF and cover;
4. filling every form field and submitting by the Sun 13:00 PKT target.

The product core, the deployment and the evidence are strong and need no rework.
