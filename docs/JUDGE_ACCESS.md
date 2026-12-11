# Judge access

**Public demo:** the URL given in the submission, of the form `https://<random-words>.trycloudflare.com`.

The URL is **temporary**: it is served from the author's Mac through a free Cloudflare Quick Tunnel and changes if the tunnel restarts. If the link doesn't load, the current one is in the submission or can be requested from the author.

**Sign-in:**
- Use the **read-only judge account** (name and secret) provided privately with the submission.
- It is not published in this repository.
- No GitHub or AI credentials are needed, and there's nothing to install.

## What Planproof is (30 seconds)

An AI agent works on GitHub *through* Planproof:

1. Every change it tries to make is intercepted and turned into a **plan**.
2. A human reviewer approves exactly which operations may run. Security-sensitive ones need a separate, explicit confirmation.
3. Planproof executes only those, **verifies each result by reading GitHub back**, and seals everything in a **signed, hash-chained proof** that anyone can verify independently.

## 2-minute walkthrough

1. **Overview.** The plan marked **"Recorded demo · real GitHub"** is a real run from Dec 11, 2026. Claude Code proposed 3 operations on the sandbox repository `sohaibzahid197/acme-notes`:
   - comment on #14
   - comment on #16
   - **close security issue #5**
2. **Plan review.** Each operation shows:
   - its risk
   - before/after (what the agent read vs what it wants to change)
   - dependencies
   - the exact call the executor would send
   
   Closing #5 is **CRITICAL** and was **rejected** by the human.
3. **Execution.** It shows the signed approval (who, when, expiry) and that only the 2 approved comments ran.
4. **Verification.**
   - **Intended vs actual:** the real GitHub comment IDs (7630405709, 7630407719), with links.
   - **Not executed (by human decision):** the close of #5. Issue #5 is still open on GitHub.
   - **Agent claims vs evidence:** the agent's own report, checked claim by claim.
5. **Proof.**
   - Download the signed proof.
   - Watch it verify **in your browser** (WebCrypto: hash chain and Ed25519 signatures, pinned to the published key) and on the server.
   - Try the tamper demo.

**Also listed:** a live plan from Dec 12, 2026 ("security test"). It was proposed through the deployed system, refused at the critical step, then rejected by the reviewer. Nothing in it ran.

**The recorded demo is historical, not live.** Every screen of it says **"Recorded demonstration (not live)"**. The server refuses any attempt to approve, execute or modify it (HTTP 409), even from the reviewer account.

## What a judge account can and cannot do

| Can | Cannot (enforced by the server, not just hidden in the UI) |
|---|---|
| See every plan, operation, risk flag, approval, execution and verification record | Approve, reject or send back a plan (403) |
| See the agent's claims and how each was checked | Execute or retry anything (403) |
| Download proofs and the public key; verify proofs in the browser and via `/api/verify` | Run the AI helpers (403) |
| Sign out | Use the agent endpoint `/mcp` (not reachable through the public URL) |

## Verify the proof yourself (offline)

The published signing key fingerprint is `d1abc2fe18699a85c934a98df882a8ce09fca169dd393c6effef09539b1cea4f` (also served at `/.well-known/planproof-key.json`).

```bash
git clone https://github.com/sohaibzahid197/planproof && cd planproof && npm ci
npx planproof verify planproof-74e4102d.bundle.json --fingerprint d1abc2fe18699a85c934a98df882a8ce09fca169dd393c6effef09539b1cea4f
```

Expected result:
- `✓ hash chain intact`
- `✓ … signed checkpoint(s); every event is covered by a signature`
- `✓ signer matches the pinned key`
- the outcome of each operation, read from the signed events

Changing any event or signature makes verification fail, and so does adding or removing events at the end.

The bundle's `summary` field is only a convenience copy that no signature covers. The verifier never displays it; everything it shows comes from the signed events.

## Evidence

- Raw evidence of the real run (transcript, server log, proof, CLI output): [docs/evidence/acceptance-2026-12-11T18-19-17-998Z](evidence/acceptance-2026-12-11T18-19-17-998Z/)
- Test results for this deployment: [PRODUCTION_TEST_REPORT.md](PRODUCTION_TEST_REPORT.md)
