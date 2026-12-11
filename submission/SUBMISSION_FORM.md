# Submission form: ready-to-paste content

Prepared Sat Dec 12, 2026. **Nothing has been submitted.** You sign in and submit yourself.

**Field limits** come from LabLab's submission guide: title 5–50 characters, short description 50–255, long description 600–2000. The character counts below were checked by script (`submission/tools/check-form.py`). The real form may differ; if it does, follow the form.

**Legend:**
- ✅ ready to paste
- ✍️ needs your input
- 🔒 needs your sign-in or confirmation

---

### Project title ✅
<!-- field:title -->
Planproof: Plan it. Approve it. Prove it.
<!-- /field -->

### Short description ✅
<!-- field:short -->
An MCP gateway that lets AI agents propose GitHub changes without the power to make them: a human approves the exact plan, a deterministic executor runs only that, verifies it on GitHub and seals it in a signed, independently verifiable proof.
<!-- /field -->

### Long description ✅
<!-- field:long -->
AI agents can now change real systems, but they either hold a write token or a human approves one call at a time, and "done" is often unverified. Planproof is an MCP server and review console between any MCP agent and GitHub.

How it works: the agent reads GitHub live, but every change it makes becomes a plan step; it gets placeholder results so it can keep planning. A human reviews the whole plan (before/after, dependencies, risk; closing a security issue is flagged critical) and approves all, part or none. The approval is Ed25519-signed and bound to the exact plan hash, GitHub's state, the reviewer and a 30-minute expiry. A deterministic executor (no LLM), holding the only write token, re-checks for drift and runs only approved steps. Each result is read back from GitHub by its real ID through a separate read-only token. Everything is sealed in a hash chain with signatures, verifiable in the browser, CLI or API. The agent has no approve, apply or retry tool (agent key on the reviewer API: 403), and after a timeout Planproof checks GitHub before anything else, never re-sending a create or comment it cannot prove absent.

Real run: Claude Code, with no GitHub token, proposed two comments and closing security issue #5. The human withheld the close; only the comments ran, verified by ID; #5 is still open (14/14 acceptance steps).

Built with TypeScript, Node 24, the official MCP SDK and GitHub MCP server, SQLite and Ed25519; 166 automated tests. GitHub only for now.
<!-- /field -->

### Track ✍️🔒
- **Primary:** Tools & Toolkits for AI Agents.
- **Second:** Human+Tech Week, if the form allows a second track.

### Technologies / tags ✍️
Pick from the form's lists whatever matches:
- MCP / Model Context Protocol
- TypeScript, Node.js
- GitHub
- Anthropic Claude (Claude Code as the agent; optional Claude helpers)
- SQLite
- Security, Developer Tools

**Do not** select Wellknown or Sandcovery: they are not integrated.

### Problem statement (if the form asks) ✅
AI agents can change real systems faster than humans can supervise them. Today they either hold write tokens, or humans approve one call at a time without seeing the whole plan, and the agent's "done" is rarely checked against what actually happened.

### Solution (if the form asks) ✅
Planproof separates intent from authorised action. Agents propose through MCP; a human approves the exact plan with a signed, expiring approval bound to GitHub's state; a deterministic executor runs only what was approved, verifies every result on GitHub by its real ID, and produces a signed proof anyone can verify.

### Technical architecture (if the form asks) ✅
MCP gateway (Streamable HTTP, official MCP SDK) → planning path with a read-only GitHub token and a policy file → reviewer console and API (separate credentials, CSRF-protected sessions) → Ed25519-signed approval bound to the plan hash, state snapshot and expiry → deterministic executor holding the only write token → read-back verifier → hash-chained, signed ledger exported as a proof bundle (verifiable by CLI, browser or API). SQLite persistence; production Docker; free Cloudflare Quick Tunnel hosting.

### Links

| Field | Value | Status |
|---|---|---|
| GitHub repository | https://github.com/sohaibzahid197/planproof | ✅ public |
| Demo / app URL | https://measure-country-conf-bra.trycloudflare.com | ✅ live now. 🔒 Before submitting, check it still matches `.planproof/demo/public-url`; it changes if the tunnel restarts |
| Judge access | Username `judge`, plus the key. Copy the key with `grep PLANPROOF_VIEWERS .planproof/production.env \| cut -d: -f2 \| pbcopy` | 🔒 Paste the key only into a private "notes for judges" field if the form has one. **Never** put it in public text, the README or the video |
| Video | `submission/PLANPROOF_DEMO.mp4` (2:01, 1920×1080, 8.9 MB) | 🔒 Upload it in the form, or upload to YouTube as Unlisted and paste the link. Re-voice it first: either scene by scene with `record-voice.sh` (§B), or in an editor using `submission/PLANPROOF_DEMO_NO_VOICE.mp4` (2:40, silent) and `submission/video/VOICEOVER_TIMINGS.md` (§B2) |
| Slides (PDF) | `submission/PLANPROOF_PRESENTATION.pdf` (10 slides) | 🔒 Upload |
| Cover image | `submission/PLANPROOF_COVER.png` (1920×1080, 16:9) | 🔒 Upload |

### Team ✍️
- **Team / author:** fill in your own name as it appears on LabLab. This file does not include personal details.
- **Team size:** solo.

### AI-assistance disclosure (if asked) ✅
Built with AI coding assistance (Claude Code). All code, tests and evidence are in the public repository; the design notes written before the event are disclosed in the README.

### Sponsor integrations ✅
None. We don't claim Wellknown or Sandcovery prizes.
