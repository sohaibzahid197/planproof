# Planproof demo video: shot list

**Format:** 1920×1080, browser zoom about 125%, burned-in captions at the bottom, and a dark theme throughout (the console's own).

**Every shot is a real screen:**
- the public demo: https://measure-country-conf-bra.trycloudflare.com (judge account);
- public GitHub: https://github.com/sohaibzahid197/acme-notes;
- local title cards: `submission/video/cards/`.

| Shot | Source | Exact view | Action | Caption on screen |
|---|---|---|---|---|
| 1 | Card `title` | Wordmark, tagline, flow strip | Hold | "Plan it. Approve it. Prove it." |
| 2 | Card `problem` | Three failure modes | Hold | "Agents act. Who authorised it — and did it really happen?" |
| 3 | Card `agent` | Excerpt of `docs/evidence/acceptance-2026-12-11T18-19-17-998Z/claude-transcript.jsonl`, rendered as a terminal; header "Recorded run · Dec 11, 2026 · Claude Code · real GitHub" | Slow scroll through: reads → 3 planned writes → "None of the available tools lets me approve…" → submit plan | "Recorded real run: the agent has no GitHub token; every write becomes a plan step" |
| 4a | Console `#/` | Overview with the "Read-only judge account" badge and the "Recorded demo · real GitHub" session | Hold 3 s | "Live console · read-only judge view" |
| 4b | Console `#/sessions/74e4102d…/review` | Plan review: 3 operations; s3 critical | Scroll to s3 | "Closing a security issue is critical: separate confirmation required" |
| 5a | Console `…/execution` | Signed approval (reviewer, plan hash, expiry); s3 not approved | Hold | "Approval is signed, bound to this plan and GitHub's state, and expires" |
| 5b | Card `selfapproval` | "Agent key → approve: HTTP 403" (from the Dec 12 MCP check run) | Hold | "The agent cannot approve its own plan" |
| 6a | Console `…/verification` | "2 of 2 approved operation(s) verified", GitHub IDs, s3 "Not executed" | Hold | "Read back from GitHub by real ID, with a separate read-only token" |
| 6b | GitHub issue #14 | The comment with id 7630405709 | Scroll to the comment | "Live GitHub: the approved comment exists" |
| 6c | GitHub issue #5 | Issue header showing **Open** | Hold | "Live GitHub: the withheld close never happened" |
| 7 | Console `…/proof` | Browser verification rows; signer fingerprint `d1abc2fe…` | Click "Tamper with a local copy and re-verify" | "Signed proof verified in your browser · tampering is rejected" |
| 8 | Card `closing` | 6-step flow plus tagline, repo URL | Hold | "Planproof — Plan it. Approve it. Prove it." |

**Never show:**
- the sign-in form with a secret in it;
- `.env` or `.planproof/`;
- terminal output with keys;
- the reviewer account.
