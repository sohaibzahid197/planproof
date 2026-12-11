# Planproof demo video: script

- **Target length:** about 2:30. **Recorded cut: 2:01** (`submission/PLANPROOF_DEMO.mp4`; each scene lasts exactly as long as its narration).
- **Hard limit:** under 5 minutes, per LabLab's submission guide (MP4 or MOV, at most 300 MB). We aim for under 3:00.
- **Recording:** `submission/video/record-demo.ts` records the real product screens and burns in captions; `submission/video/build-video.sh` adds the narration track. `submission/video/record-voice.sh` records your own voice scene by scene and rebuilds the video around it (see `VIDEO_RECORDING_CHECKLIST.md` §B).

**Narration:** the exact narration and captions used in the recorded cut are in `submission/video/record-demo.ts` (`scenes[].say`, `scenes[].caption`). The table below is the script they were derived from, so the wording differs slightly in places.

**Integrity:**
- Every product screen is the live public deployment, viewed with the read-only judge account.
- The agent run shown is the **recorded** real run from Dec 11 (Claude Code on real GitHub), and it is labelled as recorded on screen.
- GitHub pages are shown live and unedited.
- Nothing is simulated and presented as live.
- No credentials appear: sign-in happens before recording starts.

| # | Time | On screen | Narration |
|---|---|---|---|
| 1 | 0:00–0:12 | Title card: Planproof, *Plan it. Approve it. Prove it.* | "An AI agent can read your repository and propose changes in seconds. But should it be allowed to carry out every change on its own authority?" |
| 2 | 0:12–0:27 | Problem card: per-call popups, agents with write tokens, unsigned logs | "Today, agents either hold a write token, or a human clicks 'allow' on one call at a time. Nothing checks that the world didn't change after the click, and logs can be edited. Planproof draws a hard line between what an agent intends and what is authorised." |
| 3 | 0:27–0:55 | The real Claude Code transcript from Dec 11, labelled **"Recorded run"**: reads go live, and each write returns `[PLANNED — not executed]` | "Here is a real run. Claude Code is connected only to Planproof and holds no GitHub token. It reads the issues live. When it tries to comment on two issues and close security issue number five, nothing is sent. Each change becomes a plan step. Claude itself notes that no tool lets it approve its own changes." |
| 4 | 0:55–1:20 | Live console, judge view: overview, then the plan review of the recorded session. Three operations; closing #5 is **critical** | "The reviewer sees the whole plan in one place: every operation, its risk and its before and after. Closing number five touches a security issue, so policy marks it critical. It isn't pre-selected and needs its own confirmation." |
| 5 | 1:20–1:42 | Execution tab: signed approval with reviewer, plan hash and expiry; s1 and s2 approved; s3 **not approved**. Then a card: "Agent tries to approve → 403" | "The reviewer approved the two comments and withheld the close. The approval is signed, names the reviewer, is bound to this exact plan and to GitHub's state, and expires in thirty minutes. The agent has no way to approve anything: the server refuses it." |
| 6 | 1:42–2:02 | Verification tab: 2 of 2 verified by real GitHub IDs; s3 not executed. Then live GitHub: the comment on #14 exists, and **#5 is still open** | "Planproof's own executor ran only the approved steps, then read each one back from GitHub through a separate read-only token. On GitHub you can see the comment, and issue number five is still open." |
| 7 | 2:02–2:20 | Proof tab: verified in the browser, signer fingerprint matches the published key. Click "Tamper with a local copy": **rejected** | "Everything is sealed in a hash chain with signatures. Anyone can verify it in the browser, from the command line, or through the API, against the published key. Change a single event, and verification fails." |
| 8 | 2:20–2:32 | Closing card: Agent proposes → Planproof checks → Human approves → Deterministic execution → Independent verification → Signed proof | "AI agents should be able to act. But real-world actions must remain authorised, verifiable and accountable. Planproof: plan it, approve it, prove it." |

**Words:** about 330, or roughly 2:25 at a calm pace.
