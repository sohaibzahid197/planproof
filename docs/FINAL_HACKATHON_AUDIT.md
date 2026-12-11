# Final hackathon audit: Planproof at LabLab Agent Stack 48

**Second full pass:** Sat Dec 12, 2026, ~02:55–03:35 PKT.
**What was audited:**
- commit `ebdfff5` (pushed, CI green), which includes the fixes for C1–C3 from the first pass (~02:40 PKT)
- the live deployment at `https://measure-country-conf-bra.trycloudflare.com`

**How:** every result below was produced in this pass unless it is labelled **historical**. A separate reviewer with no involvement in the code re-examined it adversarially. Its findings were re-checked in the code, as marked.

**Status labels:**

| Label | Meaning |
|---|---|
| PASS | Independently verified |
| PARTIAL | Implemented, but not fully verified |
| FAIL | Missing or broken |
| NOT VERIFIED | Evidence not available |
| N/A | Not applicable |

---

> **Update, Sat Dec 12, ~04:00 PKT: N1, N2, N3 and N6 are FIXED, tested and redeployed** (see §7 and §13).
> - **Rule:** retry never re-sends a create, comment or reaction unless the signed ledger proves the write never reached GitHub.
> - **Tests:** 6 new tests (5 engine, 1 HTTP); 4 of them fail on the old engine, as expected. Total **166/166**; console E2E 21/21.
> - **Also fixed:** a refused retry now returns 409 instead of 500; the expected-state baseline moves only after a verified write.
> - **Remaining blockers:** the video, slides PDF, cover image and form.

## 1. Executive verdict

**D: technically complete, but the submission is incomplete.**

**What works:**
- End to end with a real agent and real GitHub.
- Deployed publicly for $0.
- Passes every automated, live, external-network, accessibility and persistence check run in this pass.

**What blocks submission:**
1. **There is no demo video, no slides PDF and no cover image.** The video and slides are "required by default" under LabLab's rule book. The submission form needs your sign-in and was not checked.
2. ~~**Retry can still duplicate a create or a comment (N1, N2, N6; fresh review, confirmed in code).**~~ **Fixed** (see the update above). This contradicts the "No duplicates" guarantee in `SECURITY_MODEL.md`.
   - It needs a reviewer to click "Reconcile / retry" after a verification problem, so it can't be reached from the public demo.
   - The smallest safe fix is about 20 minutes (§13).

**Fixed since the first pass and re-verified:** the three defects C1–C3 (proof tampering, retry skipping approval checks, unverifiable re-send).

## 2. Official rules and sources

| Source | Status in this pass | What it established |
|---|---|---|
| `lablab.ai/event/agent-stack-48` | Redirects (301 to starfieldlabs.ai) | LabLab now runs on lablab.build; the redirect target was not followed |
| [Event page](https://lablab.build/ai-hackathons/agent-stack-48-ai-agents-hackathon) (browser) | Read | "Submission deadline Dec 13, 8:00 PM PST", where PST is Pakistan Standard Time. The page now lists submissions and teams; tracks, prizes and judging text are no longer displayed |
| [Live dashboard](https://lablab.build/ai-hackathons/agent-stack-48-ai-agents-hackathon/live) (browser, 03:0x PKT) | Read | "LIVE · SUBMISSIONS OPEN"; ends in 1 d 16 h 58 m, i.e. **Sun Dec 13, 20:00 PKT**. Tracks: Tools & Toolkits for AI Agents (6), Human+Tech Week (2), Specialized AI Agents (1); **7 submissions** |
| [Submission guidelines](https://lablab.build/delivering-your-hackathon-solution), [rule book](https://lablab.build/hackathon-rules), [guidelines article](https://lablab.build/ai-articles/hackathon-guidelines) | Read in the first pass today | Fields, limits and judging criteria below. The event form takes priority over these pages |
| `planning/rules.md` (official event page, read **Dec 11**) | **Historical** | Build window Dec 11 21:00 → Dec 13 20:00 PKT; Track 02 must "demonstrate how your solution can be used by an AI agent"; partner prizes (Wellknown, Sandcovery, Human+Tech); built within the 48 h; Pakistan eligible |
| Submission dashboard / form | **NOT VERIFIED** | Needs your sign-in |

**Inference:** 9 track entries for 7 submissions means some submissions sit in two tracks. Picking both Tools & Toolkits and Human+Tech is therefore probably allowed; confirm in the form.

## 3. Mandatory requirement compliance matrix

| Requirement | Source | Status | Needed |
|---|---|---|---|
| Built inside the 48 h window | Event page (Dec 11) | PASS | First commit after Dec 11 16:00 UTC; 22 commits; pre-event design docs disclosed in the README |
| Title (5–50 characters) | Guide | NOT VERIFIED | Enter "Planproof" |
| Short description (50–255 characters) | Guide | FAIL | Write and paste |
| Long description (600–2000 characters; article says ≥100 words) | Guide | FAIL | Write and paste: architecture, how it works, use case, integrations |
| Tags / technologies | Guide | FAIL | Select in the form |
| Track | Live page | FAIL | Tools & Toolkits (+ Human+Tech if the form allows) |
| **Video** (MP4/MOV, ≤300 MB, <5 min recommended) | Guide, rule book | **FAIL** | No file exists |
| **Slides** (PDF) | Rule book | **FAIL** | No file exists |
| Cover image (16:9) | Guide ("optional") | FAIL (optional) | No file exists |
| Public GitHub repository | Rule book | PASS | `sohaibzahid197/planproof` is public, MIT. Loaded from outside this Mac in this pass |
| App URL for interactive evaluation | Rule book | PASS (caveat) | Verified below. Temporary, served from your Mac |
| Track 02: usable by an AI agent | Event page (Dec 11) | PASS | §6 |
| Eligibility (Pakistan, 18+) | Terms (Dec 11) | PASS (historical) | — |

## 4. Feature implementation and evidence matrix

**Column key:**
- **Impl:** implemented
- **Auto-tested:** automated test exists and passes in this pass
- **Real ext.:** exercised against real external services
- **Judge sees it:** demonstrable on the live demo
- **Docs:** documented accurately

| Feature | Impl | Auto-tested | Real ext. | Judge sees it | Docs |
|---|---|---|---|---|---|
| Rehearsal (writes staged, placeholder results) | PASS | PASS | PASS: this pass (temp server, real GitHub reads); Claude Code Dec 11 (historical) | PASS | PASS |
| Dependencies | PASS | PASS | PARTIAL (simulated only) | PASS | PASS |
| Risk (closing a security issue is critical) | PASS | PASS | PASS (this pass) | PASS | PASS |
| Human approval enforced on the server | PASS | PASS | PASS (this pass) | PASS | PASS |
| Signed, expiring, plan-hash-bound approval (apply) | PASS | PASS | PASS: modified hash 409 in this pass | PARTIAL | PASS |
| Retry re-validates the approval (C2) | PASS | PASS (L-01…L-04) | N/A | N/A | PASS |
| No duplicates on retry | PASS: C3, N1, N2, N6 fixed | PASS (N-01…N-05, L-05, T-H1-b/c) | NOT VERIFIED (real GitHub) | N/A | PASS (SECURITY_MODEL updated) |
| Drift detection | PARTIAL: approval snapshots; apply and each write compare; an agent re-read can reset the baseline (L1); the expected-state update can absorb an outside change (N3) | PASS | PASS: stale block on real GitHub (historical) | PARTIAL | PASS |
| Crash recovery | PARTIAL (M4) | PASS | NOT VERIFIED | N/A | PARTIAL |
| Read/write token separation | PASS | PASS | PASS: no token in any tool output (this pass) | N/A | PASS |
| MCP server (23 tools) | PASS | PASS | PASS: 20/20 (§6) | N/A (local-only by design) | PASS |
| HTTP API, roles | PASS | PASS | PASS (public URL) | PASS | PASS |
| Review console | PASS | PASS (E2E 21/21, simulated GitHub) | PASS (public URL) | PASS | PASS |
| Read-only judge mode | PASS | PASS | PASS: 18/18 privileged calls refused | PASS | PASS |
| Recorded demo (labelled, read-only) | PASS | PASS | PASS (409 for the reviewer) | PASS | PASS |
| AI explain / claim extraction | PASS (advisory) | PARTIAL (stub extractor) | NOT VERIFIED today | judges can't run it (by design) | PARTIAL (M1) |
| Signed proof + verification (C1 fixed) | PASS | PASS | PASS: public proofs verify with the fixed CLI | PASS | PASS |
| SQLite persistence, single writer | PASS | PASS | PASS (§8) | N/A | PASS |
| Authentication, CSRF, cookies | PASS | PASS | PASS (public URL) | N/A | PASS |
| Rate limiting (per client behind cloudflared) | PASS | PASS | **PASS, newly settled (L3)**: through a real tunnel, the last `X-Forwarded-For` entry equalled the client's real IP, and a forged entry stayed in front | N/A | PASS |
| Production Docker | PASS | PASS | PASS: image = HEAD | N/A | PASS |
| Cloudflare Quick Tunnel | PASS | PASS | PASS | PASS | PASS |
| Accessibility | PASS | PASS | PASS (public URL) | PASS | PASS |

## 5. Live demo test report (this pass)

**Request origin:** these ran from this Mac over the public internet through Cloudflare, not localhost, except the last two rows.

| Check | Command | Result |
|---|---|---|
| Production smoke | `scripts/production-smoke.ts <URL> 74e4102d… d1abc2fe…` | **41/41 PASS**. Covers:<br>• HTTPS, HTTP→HTTPS 301, HSTS, CSP, X-Frame-Options<br>• published key `d1abc2fe…1cea4f`<br>• judge login read-only; judge approve/execute 403<br>• recorded demo labelled, 409 even for the reviewer<br>• proof verifies on server and offline (26 events, 5 checkpoints); tampered proof rejected<br>• `.env`, database, `src/`, `docs/evidence/`, lock file all 404; traversal 400<br>• `/mcp` 404 even with a valid agent key<br>• no secret values in responses; login 429 |
| Judge walkthrough, Chrome desktop + mobile | `scripts/judge-walkthrough.ts` | **17/17 PASS**. Covers:<br>• read-only badge, recorded banner<br>• 0 action controls<br>• real outcome; browser and server proof checks<br>• no console errors, no mobile overflow |
| Judge privileged calls: `explain`, `audit`, `approve`, `apply`, `reject-plan`, `reject`, `check-drift`, `retry/s1`, `chaos` × 2 sessions | direct HTTP | **18/18 refused (403) PASS** |
| Accessibility | `scripts/a11y-scan.ts` | **0 violations PASS** (8 screens × desktop and mobile) |
| Request from Anthropic's infrastructure (outside this Mac and network) | web fetcher | **PARTIAL**:<br>• `planproof-key.json` 200 with the correct fingerprint<br>• `.pem` 200 (public key only)<br>• public repo page loads and shows "Try the live demo"<br>• `/`, `/healthz` and `/.env` got **403 from Cloudflare's bot filter**; the app logged no such requests |
| Your own Chrome (this Mac's network, public URL) | you, ~02:20 PKT | PASS (historical): judge signed in; overview, both plans and the chip all shown |
| Phone on mobile data | — | **NOT VERIFIED**: not reported yet |

## 6. MCP and external-agent verification

**This pass, on a temporary local server:** same commit, throwaway database, so the demo data was untouched. **20/20 PASS.**

- **Who can connect:**
  - With no key, a wrong key, or the **reviewer** key: 401.
  - With the agent key: initializes over Streamable HTTP.
- **Tools:** 23, each with an object input schema and a description. None approves, applies, retries, executes or injects faults.
- **Reads:** the agent read live issue #5 as structured JSON (`#5 open`).
- **Writes:**
  - `add_issue_comment` returned "[PLANNED — not executed …]".
  - `planproof_status` returns the staged plan.
  - After submission, the agent **cannot add steps**.
  - No secret appeared in any tool output.
- **Refusals:**
  - agent self-approval: 403
  - apply without approval: 409
  - retry without approval: refused (HTTP 500 "Internal error"; it should be 409, cosmetic, §14)
  - modified plan hash: 409
  - critical step without confirmation: 400
- **Outcome:** the reviewer rejected the plan. Its proof verified (8 events). **GitHub unchanged** (#14 still 3 comments, #5 open), checked by independent REST.

**Historical, Dec 11:** the full workflow ran with a **real external agent**: Claude Code (Opus 5.5) → Planproof → human review in Chrome → approval (close of #5 withheld) → execution → read-back verification → signed proof.
- Evidence: `docs/evidence/acceptance-2026-12-11T18-19-17-998Z/`.
- Re-checked read-only on GitHub today: comments 7630405709 and 7630407719 exist; #5 is open.
- **Not re-run:** it would make real GitHub writes, and the evidence already establishes it.

## 7. Security and adversarial audit

**Tests:** 160 automated tests in this pass, including 51 adversarial.

**Fresh independent review:** run against the in-repo fake GitHub, with proof-of-concept scripts.

**Held under attack:**
- the C1 fix: out-of-range, duplicate or string checkpoint numbers; reordered or appended events; non-array events (both Node and browser verifiers)
- agent self-approval; forged tokens; expiry and replay on apply
- cross-session access; CSRF; session fixation; path traversal; XSS
- secrets in responses and bundles; browser-only authorization (none)
- MCP tool authorization; SQLite concurrency; `/mcp` local-only
- rate limiting behind the real tunnel (L3, settled in this pass)

**Brute force:** infeasible (192-bit secrets plus limits).

**Findings:**

| ID | Severity | Finding | Verified here |
|---|---|---|---|
| C1, C2, C3 | — | Proof tampering; retry skipping approval checks; unverifiable re-send | **Fixed** (`ebdfff5`); tests L-01…L-07 plus a browser test; the fresh review found no bypass |
| **N1**, **FIXED** | **Medium** (High against the stated guarantee) | Retrying a **create** whose verification "failed" re-creates it, with no limit. For creates, "failed" means the issue **exists** but its title or labels differ (`github.ts:270-281`). Creates have no resource keys, so the drift check doesn't run. Example: GitHub silently drops a label, and each retry makes another issue | **Confirmed in code** |
| **N2**, **FIXED** | Medium | Comment verification reads only page 1 (`perPage: 100`, `github.ts:319`). On issues with more than 100 comments the new comment isn't seen, verification "fails", and retry posts it again | **Confirmed in code** |
| **N6**, **FIXED** | Low–Medium | A create that **returned an error** but actually landed (no URL, so no contract) has state `failed`. The C3 guard covers only `outcome_unknown`, so retry re-sends | **Confirmed in code** |
| N3, **FIXED** | Low–Medium | After a write, the expected state is re-read after verification, including a 1.5 s wait on failure. An outside change in that window is absorbed as "our own write", and a later retry's drift check misses it | Reviewer PoC |
| N4 | Low | Retry rebuilds dependency values from stored, unsigned `realResult`. Someone with **write access to the database** can redirect a retried dependent call | Reviewer PoC. Needs store compromise |
| N5 | Low | `signedOutcome` ignores some event types: it shows "not run" for a reconciled `outcome_unknown` and keeps the status line unchanged after a retry. These understate; they never forge. The CLI also prints the outcome for **unpinned** bundles (with a warning) | Reviewer |
| M1 | Medium | The claim-audit verdict relies on fields the AI extracts | First pass |
| M2 | Medium | `approve()` takes no session lock, so an approve/reject race is possible | First pass, code |
| M3 | Medium | `check-drift` is allowed after apply | First pass, code |
| M4 | Medium (liveness only) | Crash recovery is skipped while a dead process's lease is still valid | First pass, reviewer |
| L1, L2 | Low | Agent re-reads can reset the drift baseline; key rotation breaks old proofs | First pass |
| Nit, **FIXED** | — | Retry refused for "No approval" returns HTTP 500 ("Internal error", nothing leaked) instead of 409 | **This pass** |

**Smallest safe fix for N1, N2 and N6 (one rule, ~20 min with tests):** in `retryStep`, never re-send a non-idempotent effect (`create`, `comment`, `react`). Retry may only reconcile it: if verification proves it landed, mark it applied; otherwise refuse with "cannot prove it did not happen; re-plan". Idempotent effects (update, close, reopen, labels, file update with sha) keep today's checked re-send.

**Optional one-liners:**
- **N3:** move the expected state forward only when the step is `verified`.
- **Nit:** add `Retry refused` to the 409 mapping in `http.ts`.

## 8. Zero-cost deployment verification (this pass)

| Check | Status | Evidence |
|---|---|---|
| Production image = HEAD | PASS | Running image id = `planproof:ebdfff5` |
| One app container, one writer | PASS | 1 container; a second container's write was refused with `database is locked` |
| Persistent SQLite (bind mount) | PASS | `.planproof/demo/data → /data` |
| Restart persistence | PASS | `docker restart`: public healthy in 6.5 s; fingerprint unchanged; both sessions identical (`applied/26ev`, `rejected/7ev`); proofs exported before the restart verify after; graceful SIGTERM |
| No credentials exposed | PASS | 0 secret values in 137 tracked files and all 22 commits; 0 token-shaped strings; no `.env`, `.db` or `.planproof` tracked |
| Start / stop scripts | PARTIAL | `start-demo.sh --rebuild` used repeatedly tonight. The stop→start cycle was verified earlier (old URL 530) and not repeated, to keep the URL stable |
| $0 | PASS | No paid service. `planproof-demo` billing **False**, Compute API **not enabled** (read-only checks; no prompts answered) |
| Limitations | — | Uptime depends on your Mac. The URL changes if the tunnel restarts. Cloudflare's bot filter returns 403 to some automated clients |

## 9. Automated test results (this pass, `ebdfff5`)

| Gate | Command | Result |
|---|---|---|
| Type check | `npm run typecheck` | PASS |
| Unit, integration, adversarial, HTTP/MCP, durability, production | `npx vitest run` | **160/160 PASS**: adversarial 51, http 37, core 36, production 16, console-lib 7, engine 5, durability 4, real-shapes 4. All against a **simulated** GitHub; `real-shapes` uses captured real responses |
| Console E2E (Chrome, simulated GitHub) | `node test/e2e/console.e2e.ts` | **21/21 PASS** |
| Public smoke, judge walkthrough, accessibility | §5 | 41/41, 17/17, 0 violations |
| MCP / agent | §6 | 20/20 |
| Restart / persistence / single writer | §8 | PASS |
| Dependency audit | `npm audit --omit=dev` | 0 vulnerabilities |
| Secret scan, tree + history | node script | 0 |
| Docker build | `scripts/start-demo.sh --rebuild` | PASS (`ebdfff5`) |
| CI | GitHub Actions `ci` | **success** on `ebdfff5` |
| Lint | — | **NOT VERIFIED**: no linter configured; strict `tsc` is the static gate |
| Real-GitHub live test | `scripts/live-github-test.ts` | Not re-run (real writes). Historical: 16/16 on Dec 11 |
| Skipped / `.only` / todo tests | grep | 0 |

## 10. Accessibility results

**Tool:** axe-core 4.14, WCAG 2.0/2.1/2.2 A+AA plus best practice.

**Scope:** 8 screens × desktop and mobile, through the public URL as the judge.

**Result:** **0 violations.**

**Not covered:** an axe scan of the reviewer's approval dialog with a pending plan, and a manual screen-reader test.

## 11. Submission material checklist

| Item | Status | Notes |
|---|---|---|
| README | PASS | Live-demo section, architecture, quickstart, tests (160), docs, limitations, prior art, AI disclosure |
| Links | PASS | 69 relative links, 0 broken; external links 200 |
| Architecture docs | PASS | `ARCHITECTURE_REVIEW.md`, `SECURITY_MODEL.md` |
| Demo script | PARTIAL | `docs/DEMO_SCRIPT.md` (543 words); not checked against the final UI or recorded |
| Project description | FAIL | Not finalized (drafts in `planning/06-pitch-and-submission.md`) |
| Track selection | FAIL | Form |
| GitHub public | PASS | — |
| Demo URL | PASS | Temporary |
| **Video** | **FAIL** | Missing |
| **Slides PDF** | **FAIL** | Missing |
| Cover image | FAIL (optional) | Missing |
| Evidence and test reports | PASS | `docs/evidence/`, `REAL_GITHUB_TEST_REPORT.md`, `PRODUCTION_TEST_REPORT.md` (dated; counts there are from before this pass) |
| Docs match the code | PASS | The "No duplicates" row in `SECURITY_MODEL.md` now describes the reconcile-only retry rule |

## 12. Judging criteria assessment

**Criteria used:**
- **Official, rule book:** Presentation (PDF and video), Business value, Application of technology, Originality. Each is scored 1–5; no weights are published.
- **Event page (Dec 11):** "technical execution, innovation, practical utility, and demonstrated functionality".

**My assessment** (not an official score):

| Criterion | Now | With materials + N-fix |
|---|---|---|
| Presentation | **1/5**: nothing to score yet | 4/5 |
| Business value | 3.5/5 | 4/5 with a clear "who uses this" slide |
| Application of technology | 4/5 | 4.5/5 |
| Originality | 3.5/5: "Countercheck — no agent gets to say done" (submitted) overlaps on outcome verification | 3.5–4/5 if the pitch stresses what Planproof adds: approval *before* execution, drift checks, signed and offline-verifiable proof |

**Hard questions:**

1. **Different from an approval dashboard?**
   - Yes: writes are intercepted at the MCP layer, and the agent keeps planning with placeholder results.
   - The approval is a signed, hash-bound, expiring token; execution is deterministic and drift-checked; results are read back with a separate token; everything is sealed in a verifiable ledger.
2. **Deterministic gate credible?** Yes for apply, and for retry's authorization since C2. Retry's duplicate protection still has gaps (N1/N2/N6).
3. **Genuine agent workflow?** Yes: a real Claude Code run (historical, re-checked on GitHub) and 20/20 MCP checks in this pass.
4. **Approval essential and enforced on the server?** Yes. Agent 403, judge 403, unapproved 409, critical without confirmation 400; all verified in this pass.
5. **Does the proof give meaningful trust?** Yes. Every event must be signed, the outcome shown comes only from signed events, and the signer is pinned. Remaining caveat: the CLI prints an outcome even for unpinned bundles, with a warning.
6. **Understandable in two minutes?** The console is. Without a video, judges must find their own way.
7. **Polished enough for prizes?** The product is. The submission isn't yet.
8. **Three biggest risks:**
   - (1) No video or slides, so Presentation is about 1.
   - (2) Overlap with Countercheck and existing approval proxies if the difference isn't stated.
   - (3) A code-reading judge finds the retry duplicate gap that contradicts "No duplicates".
9. **Strongest evidence:** the Dec 11 real run.
   - A real agent proposed closing a security issue; the human withheld it; only the 2 approved comments ran.
   - Both were verified by GitHub ID, and #5 is still open.
   - All of it is in a signed proof that verifies against the published key, re-verified in this pass from the public URL.
10. **Overstated claims still present:**
    - `SECURITY_MODEL.md` "No duplicates" (N1/N2/N6).
    - "Each guarantee has an automated test" is qualified, but all such tests use a simulated GitHub.
    - The claim audit ("code decides") is weaker than it reads (M1).

## 13. Critical defects

| # | Defect | Smallest safe fix | Effort |
|---|---|---|---|
| S1 | No video, slides PDF or cover image | Record a ≤3-minute video from `DEMO_SCRIPT.md`; make a 6–10-slide PDF and a 16:9 cover | 3–4 h |
| S2 | Submission form not filled | Title, short and long descriptions, tags, track(s), repo and demo links, video, slides | ~30 min |
| N1/N2/N6 ✅ fixed | Retry can duplicate creates and comments, contradicting "No duplicates" | Retry never re-sends a create, comment or react; reconcile-or-refuse only. Add 3 regression tests | ~20 min |

## 14. Important improvements (if time permits)

1. ~~**N3:** advance the expected state only when the step is verified~~ (done).
2. ~~**Nit:** map "Retry refused" to 409~~ (done).
3. **M2:** lock `approve`, `reject` and `request-changes`; re-check the status after awaits.
4. **M3:** allow `check-drift` only before execution.
5. **N5:** map the missing event types in `signedOutcome`; suppress the outcome for unpinned bundles.
6. **M1:** deterministic guards on extracted claims.
7. **M4:** clear stale leases at boot in single-writer mode.
8. **External check:** try a phone on mobile data; after submitting, check the submission page from a fresh browser profile.

## 15. Final go/no-go recommendation

**NO-GO right now. GO after:**
1. ~~N1/N2/N6 fixed with tests and redeployed~~ (done);
2. video, slides PDF and cover produced;
3. every form field filled and submitted by the Sun 13:00 PKT target (deadline Sun 20:00 PKT).

**Done, no rework needed:**
- the core apply path, approval enforcement, judge mode and recorded demo
- proof verification (C1)
- deployment, persistence, $0 hosting, accessibility and CI
