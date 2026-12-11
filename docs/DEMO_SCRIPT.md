# Demo Script (3:00)

Everything shown is real: Claude Code as the agent, real GitHub (`acme-notes`), and the Planproof console.

## Before recording

1. Start Planproof:

```bash
npm run dev
```

2. In a browser, sign in at `localhost:8787` as `sohaib`.
3. Set up the screen: browser on the left, terminal with Claude Code on the right, and a GitHub tab open on `acme-notes` issue #5.
4. Optional for the drift beat: a second GitHub tab ready to comment on #16.

## Script

| Time | Screen | Narration (≈90 words per 30 s) |
|---|---|---|
| 0:00–0:15 | Headline of the July 2025 incident (agent deleted a production DB during a code freeze, then misreported it) | "AI agents can now change real systems, and sometimes they report success that never happened. Would you give your agent a write token?" |
| 0:15–0:25 | README hero | "Planproof is an MCP gateway that keeps humans in charge: plan it, approve it, prove it." |
| 0:25–0:55 | Terminal: Claude Code with Planproof as its only MCP server. Prompt: comment on #14 and #16, close #5. Claude reads the issues live, then each write returns `[PLANNED — not executed]` | "Claude reads GitHub live, but every change it makes is only *rehearsed*. Nothing has touched GitHub. Claude has no GitHub token at all." |
| 0:55–1:30 | Console → plan review: 3 operations; **#5 marked CRITICAL**, with the before/after diff. Click **Explain in plain language** | "Here's the whole plan in one place: what changes, before and after, dependencies and risk. Closing #5 is security-sensitive, so it's flagged critical and isn't pre-selected." |
| 1:30–1:50 | Approve dialog: 2 will run, #5 rejected. Sign | "I approve the two comments and withhold the close. My approval is signed, names me, is bound to this exact plan, and expires in 30 minutes. Claude has no tool that could approve or apply it." |
| 1:50–2:15 | Execution: Apply. Steps go queued → executing → **verified**. Switch to GitHub: the comments exist, **#5 is still open** | "Planproof re-checks GitHub, runs only what I approved, then reads it back by the real comment ID. Closing #5 never happened." |
| 2:15–2:35 | Verification: intended vs actual, plus the claim audit. Claude's report, and a claim like "All three changes completed" marked **contradicted** if present | "If the agent's report overclaims, Planproof catches it, with evidence. AI only extracts the claims; code decides the verdicts." |
| 2:35–2:52 | Proof: **VALID**. Click **Tamper with a local copy**, which is rejected. Run `planproof verify` in the terminal | "Everything is sealed in a signed hash chain. Anyone can verify it offline against our published key, and tampering is caught." |
| 2:52–3:00 | Numbers: 129 tests, 21 browser checks, 16/16 live GitHub checks; repo URL | "Real GitHub, real agent, verifiable proof. Planproof." |

## Fallbacks

- **If Claude plans differently:** narrate what it actually did. Never re-stage or edit the output.
- **If GitHub is slow:** the console polls and shows the "executing" states as they happen.
- **For a drift beat** (optional, with a longer cut): after approval, comment on #16 in GitHub, then press Apply. The step is blocked as stale, with a diff.
