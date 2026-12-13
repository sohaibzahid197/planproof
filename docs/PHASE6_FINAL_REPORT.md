# Phase 6 final report: submission readiness

**Date:** Sat Dec 12, 2026, ~03:00–04:10 PKT.

**What was checked:** code commit `037ab24` (CI green) plus the submission assets in this commit. The public demo runs the `037ab24` image. The new commit adds only docs and assets; no product code changed in this phase.

**Deadline:** Sun Dec 13, 20:00 PKT. Our target for the first full submission: Sun 13:00 PKT.

**Status labels:**

| Label | Meaning |
|---|---|
| COMPLETE AND VERIFIED | Produced and checked |
| CREATED BUT NOT VERIFIED | Produced, but not fully checked |
| REQUIRES MY ACTION | Needs Sohaib |
| BLOCKED | Cannot proceed |

## 1. Official track and prize positioning

- **Primary track:** **Tools & Toolkits for AI Agents.** Second track: **Human+Tech Week**, if the form allows two.
- **Sponsor prizes:** Wellknown and Sandcovery are **not claimed**, because neither is integrated. A competitor (preflight-mcp) uses both.
- **Details:** [COMPETITION_POSITIONING.md](COMPETITION_POSITIONING.md).
- **Status:** COMPLETE AND VERIFIED against the event page and live dashboard (read Dec 12). The submission dashboard itself is **REQUIRES MY ACTION** (sign-in).

## 2. Project differentiation

| Compared with | Planproof adds |
|---|---|
| **Countercheck** | Countercheck checks an agent's claim *after* it acts, using simulated sources. Planproof **approves the plan before anything runs**, executes with permissions the agent never holds, and verifies against **real GitHub**. |
| **preflight-mcp** | preflight-mcp filters *individual calls*, with a per-call approve/deny step. Planproof gives **one review of the whole plan**, with a **signed** approval bound to the plan hash, GitHub's state and an expiry. It also adds **drift checks before every write**, **safe retries**, and **Ed25519-signed** proofs, not just a hash chain. |

We do not claim to be the first or the only project doing this.

**Status:** COMPLETE AND VERIFIED, based on their public submission pages and README. We have not run either tool.

## 3. Final project description

- **Files:** [submission/PROJECT_DESCRIPTION.md](../submission/PROJECT_DESCRIPTION.md) and the form text in [submission/SUBMISSION_FORM.md](../submission/SUBMISSION_FORM.md).
- **Character counts** (checked by `submission/tools/check-form.py`): title 41, short description 243, long description 1,488. All are within LabLab's limits (5–50, 50–255, 600–2000).
- **Claims:** every claim maps to evidence in the repository. Limitations are stated, and no "unhackable", "first" or "production-proven" claims are made.
- **Status:** COMPLETE AND VERIFIED.

## 4. Video

| Item | Result |
|---|---|
| File | `submission/PLANPROOF_DEMO.mp4` |
| Length and format | **1:59**, 1920×1080, 30 fps, H.264 + AAC, 9.1 MB. Within the official limits (MP4, ≤300 MB, under 5 min recommended). |
| How it was made | `submission/video/build-video.sh`. Headless Chrome recorded the **live public demo** as the read-only judge, live public GitHub, and title cards. The agent segment shows the **real Dec 11 Claude Code transcript**, labelled "Recorded real run". |
| Credentials | The judge signs in through the API before recording starts, so no credential appears on screen. |
| Narration | **Sohaib's own voice** (12 voice notes, Dec 13), fitted scene by scene with `submission/video/assemble.ts`: silence at each end cut (never inside speech), loudness evened out. Where a voice note runs longer than its screen, the last frame is held; where it is much shorter, the screen plays slightly faster (at most 1.21× here). The synthetic-voice cut stays in git history. |
| What was checked | Frames from every scene inspected: the cover opening, captions readable, right screens, and the tamper rejection visible as the line ends. Every trimmed clip starts and ends quietly (no words cut). Video and audio streams are both 118.7 s long. No silent gap of 2 s or more. Audio levels are normal (mean −17 dB, peak −1.3 dB). |
| Not checked | Nobody has watched it end to end with sound yet. |

**Status:** CREATED BUT NOT VERIFIED (playback with sound). **REQUIRES MY ACTION:**
1. Watch it once.
2. Recommended: re-record the narration in your own voice (`bash submission/video/record-voice.sh`, scene by scene; `VIDEO_RECORDING_CHECKLIST.md` §B, about 15–20 min).
3. Upload it.

## 5. Presentation

| Item | Result |
|---|---|
| PDF | `submission/PLANPROOF_PRESENTATION.pdf`, 10 pages, 1920×1080, 2.0 MB, rendered by Chrome |
| PPTX | `submission/PLANPROOF_PRESENTATION.pptx`, 10 slides with speaker notes |
| Editable source | `submission/source/slides.html` and `brand.css`, re-rendered with `submission/tools/render-assets.ts`. The PPTX slides are images of the rendered design, so edit the HTML, not the PPTX. |
| Screenshots | All from the live judge view or the real Dec 11 run |
| Numbers | Every number is dated and comes from a test run |
| What was checked | Every slide image inspected (contact sheet): no overflow or overlap. The PDF and PPTX both open in macOS Quick Look. The PPTX ZIP is intact and has 10 slides and 10 notes. |
| Not checked | The PowerPoint/Office schema validator could not run, because its Python dependency is missing. |

**Status:** COMPLETE AND VERIFIED (PDF). The PPTX is CREATED BUT NOT VERIFIED in PowerPoint itself.

## 6. Cover image

- **File:** `submission/PLANPROOF_COVER.png`, **1920×1080 (16:9)**, as the guide asks.
- **Content:** the logo, the wordmark and the tagline, plus an illustration: an agent proposes plan cards, a human stamps approval, one card is rejected (red ✗), and the approved work goes into a fingerprint-sealed block. No metrics or third-party logos; the only text is "Planproof" and the tagline, both spelled correctly.
- **Source:** designed by Sohaib with ChatGPT image generation (Dec 12). The original (1672×941, 16:9) is `submission/source/cover-designed-original.png`, scaled to 1920×1080. The earlier HTML cover is kept as `submission/assets/cover-generated.png`.
- **In the slides:** slide 1 of the PDF and PPTX is this cover, with the event line, a one-sentence summary and the repository link added.
- **In the videos:** both demo videos open on this cover (fade in from black) in place of the HTML title card. Their lengths are unchanged.
- **Status:** COMPLETE AND VERIFIED (inspected, and checked in the video frames).

## 7. Submission form readiness

[submission/SUBMISSION_FORM.md](../submission/SUBMISSION_FORM.md) marks every field: ✅ ready, ✍️ needs your input, 🔒 needs sign-in or confirmation.

**Status:** REQUIRES MY ACTION. You still need to:
- sign in and enter the fields;
- choose the track(s) and tags;
- enter your name;
- upload the video, PDF and cover;
- confirm the demo URL;
- give the judge key privately;
- submit.

## 8. Public demo (checked Dec 12, ~03:55 PKT)

| Check | Result |
|---|---|
| URL | https://measure-country-conf-bra.trycloudflare.com: reachable, and the image matches the latest code commit (`037ab24`) |
| Judge walkthrough (Chrome, desktop + mobile, public URL) | **17/17** |
| Accessibility (axe, WCAG 2.2 AA, 8 screens × 2 viewports) | **0 violations** |
| Production smoke | **41/41** (HTTPS, headers, published key, read-only judge, recorded demo immutable, proof verifies, tampered proof rejected, private files 404, MCP not public, login rate limit) |
| Proof verification | Browser, server and CLI checks all pass. The signer fingerprint `d1abc2fe…1cea4f` matches the published key. |
| Recorded demo | Works, and is labelled "Recorded demonstration (not live)" |

**Status:** COMPLETE AND VERIFIED.

**Caveat:** the URL is temporary. If the Mac sleeps or the tunnel restarts, the URL changes; `scripts/start-demo.sh` prints the new one.

## 9. Automated tests (this phase, commit `037ab24`)

| Check | Result |
|---|---|
| Type check (`npm run typecheck`) | pass |
| `npx vitest run` | **166/166** (8 files) |
| `node test/e2e/console.e2e.ts` | **21/21** |
| `npm audit --omit=dev` | 0 vulnerabilities |
| CI on `037ab24` | success. The new docs-only commit is checked after the push; see §12. |
| Lint | No linter configured; strict `tsc` is the static check |
| Secret scan of the new commit (text **and** binary files) | §12 |

## 10. Remaining risks and limitations

- **Temporary hosting:** the demo URL and its uptime depend on the Mac. Keep it awake (`caffeinate`) and check the URL before submitting.
- **Synthetic narration:** a human voice would score better on Presentation.
- **Competition:** preflight-mcp overlaps strongly and uses the sponsor tools. Our edge is the end-to-end, signed, plan-level control on a real system.
- **Open audit items:** the medium-severity items in `FINAL_HACKATHON_AUDIT.md` (approve/reject race, check-drift after apply, crash-recovery lease, AI-extracted claims) are documented but not fixed.
- **Simulated GitHub in most tests:** most automated tests use a simulated GitHub. The real-GitHub evidence is from Dec 11 and is dated.

## 11. Manual actions for you, in order

1. **Watch** `submission/PLANPROOF_DEMO.mp4` once with sound. Re-voice it: with `bash submission/video/record-voice.sh` (§B of the checklist), or in an editor from the voice-free cut `submission/PLANPROOF_DEMO_NO_VOICE.mp4` (2:40) with `submission/video/VOICEOVER_TIMINGS.md` (§B2). Then watch the new file.
2. **Sign in** to lablab.build and open the submission form.
3. **Paste the fields** from `SUBMISSION_FORM.md`. Choose Tools & Toolkits, plus Human+Tech if the form allows a second track.
4. **Upload** the video (or an Unlisted YouTube link), the PDF and the cover.
5. **Demo URL:** confirm it with `cat .planproof/demo/public-url`, then paste it.
6. **Judge key:** give it only in a private judges-only field. Copy it with `grep PLANPROOF_VIEWERS .planproof/production.env | cut -d: -f2 | pbcopy`.
7. **Submit** by the Sun 13:00 PKT target. You can still edit until 20:00 PKT.
8. **Afterwards:** keep the Mac awake and the tunnel running until judging ends.

## 12. Final checklist

| Item | Status |
|---|---|
| Code fixes from the audits, with tests | COMPLETE AND VERIFIED (`037ab24`) |
| Public demo serves the latest code | COMPLETE AND VERIFIED |
| Positioning document | COMPLETE AND VERIFIED |
| Project description and form text within limits | COMPLETE AND VERIFIED |
| Video file | CREATED BUT NOT VERIFIED (full playback with sound); upload is REQUIRES MY ACTION |
| Slides PDF | COMPLETE AND VERIFIED; upload is REQUIRES MY ACTION |
| PPTX | CREATED BUT NOT VERIFIED (in PowerPoint) |
| Cover image 16:9 | COMPLETE AND VERIFIED; upload is REQUIRES MY ACTION |
| Submission dashboard and form | REQUIRES MY ACTION |
| Judge-experience changes | None needed. The live console already explains the product on the login page, badges the judge as read-only, labels the recorded run and offers the tamper demo. No code changed in this phase. |
| Secret scan, commit, push, CI | See the commit notes for this phase |
