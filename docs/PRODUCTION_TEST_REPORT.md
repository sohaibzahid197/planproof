# Production test report: zero-cost public demo

**Date:** Dec 12, 2026 (PKT)

**Deployment:**
- The production Docker container (`NODE_ENV=production`) runs on the author's Mac.
- It is published through a Cloudflare Quick Tunnel. See [ZERO_COST_DEPLOYMENT_GUIDE.md](ZERO_COST_DEPLOYMENT_GUIDE.md).

**Public URL tested:**
- `https://measure-country-conf-bra.trycloudflare.com`: final build `f66fd8c`.
- `https://moreover-reply-headquarters-carefully.trycloudflare.com`: earlier tunnel, build `f78912b`.

Unless a row says "local", every check below was sent to the **public HTTPS URL through Cloudflare**, not to localhost. Where a check ran against the earlier URL or build, the row says so.

## Summary

| Area | Result |
|---|---|
| Automated test suite (`vitest`) | **152/152 passed**, typecheck clean |
| Console browser E2E (local, Chrome) | **21/21 passed** |
| Production smoke through the public URL | **41/41 passed** (final build) |
| Judge walkthrough, Chrome desktop + mobile, public URL | **17/17 passed**, twice in a row (final build) |
| Live-plan security test through the public URL | **13/13 passed** (build `f78912b`) |
| Restart and persistence | **8/8 passed** (build `f78912b`) |
| Single writer, backup, secrets, container hardening | passed, with one documented limitation (host-side SQLite writes) |
| Rollback to the previous image and back | passed |
| Accessibility (axe-core, WCAG 2.2 A/AA + best practice), 8 screens × desktop and mobile, public URL | **0 violations** after fixes |
| Request from a machine outside this Mac and network | **partial**; see "External reachability" |
| Hosting cost | **$0**; see "Cost" |

## Production smoke: 41 checks (`scripts/production-smoke.ts`)

Read-only checks. They cover:

- **Transport and headers:** HTTPS, HTTP→HTTPS redirect, HSTS, CSP, COOP/CORP, and that no stack traces appear in errors.
- **Published key:** `/.well-known/planproof-key.json` is served and matches the pinned fingerprint `d1abc2fe…1cea4f`.
- **Judge login:** the judge account logs in with the read-only role and is refused on approve, apply, AI and audit calls (403).
- **Recorded demonstration:** it is labelled as recorded, its proof bundle verifies on the server and offline, and a tampered bundle is rejected.
- **Unauthenticated access:** APIs return 401.
- **Private files:** `.env`, the database, `src/`, `package-lock.json` and `docs/evidence/` are not served (404). A path-traversal attempt is refused: Cloudflare returns 400 at its edge before the request reaches the app.
- **Agent endpoint:** `/mcp` returns **404 through the public URL**, even with a valid agent key.
- **Secrets:** no secret value from `.env` or `production.env` appears in any response.
- **Login rate limit:** the limit engages (429).

## Judge walkthrough: 17 checks × desktop and mobile (`scripts/judge-walkthrough.ts`)

Real Chrome (headless) against the public URL, signed in as the judge account. It checks that:

- the login page explains the product;
- the overview shows "Recorded demo · real GitHub";
- the session page shows the **"Recorded demonstration (not live)"** banner;
- **no approve, reject, execute or AI controls are offered**;
- the verification tab shows the real outcome: 2 of 2 approved operations verified, and the security issue close not executed;
- the proof verifies in the browser (WebCrypto) and on the server;
- there are no console errors.

Screenshots are in [screenshots/judge](screenshots/judge/).

**Bug found and fixed during this test:**
- **Symptom:** the first runs through the tunnel failed intermittently at sign-in on mobile.
- **Cause:** the console rendered the login page twice on load. The module script called `route()` immediately and again on `DOMContentLoaded`. On a slow link, the second render wiped what had already been typed.
- **Fix:** commit `aeb13e2`.
- **Result:** after the fix, two consecutive full runs passed 17/17.

## Live-plan security test: 13 checks (`scripts/tunnel-security-test.ts`)

Setup:
- An agent on the Mac (the only place `/mcp` is reachable) proposed a live plan on the sandbox repository `sohaibzahid197/acme-notes`: a comment on #14 plus **closing security issue #5**.
- All of the following were then sent through the public URL.

| Check | Result |
|---|---|
| Closing #5 classified **critical** | ✓ |
| Approving without the separate critical confirmation is refused **by the server** | ✓ HTTP 400 |
| Judge cannot approve | ✓ 403 |
| Agent cannot approve its own plan | ✓ 403 |
| Anonymous visitor cannot execute | ✓ 401 |
| Reviewer cookie is `Secure; HttpOnly; SameSite=Strict` | ✓ |
| Cookie request without the CSRF token is refused | ✓ 403 |
| Request from another `*.trycloudflare.com` origin is refused (exact-origin check) | ✓ 403 |
| Reviewer can reject the plan (same origin + CSRF) | ✓ 200 |
| A rejected plan can never be approved or executed | ✓ 409 / 409 |
| Forged `X-Forwarded-For` cannot dodge rate limits | ✓ |
| GitHub unchanged, checked independently with the read-only token: #5 still open, no new comment on #14 | ✓ |

**No GitHub write was made during Phase 5.** The plan was rejected, so nothing in it ever ran. It stays visible in the console as an example of a refused plan.

## Restart and persistence: 8 checks

Method:
1. Exported every proof bundle.
2. Ran `docker restart planproof-demo`.
3. Compared the state through the public URL.

| Check | Result |
|---|---|
| Graceful SIGTERM shutdown | ✓ healthy again in 6.3 s |
| Signing identity unchanged | ✓ `d1abc2fe…` |
| Reviewer login session survived the restart | ✓ |
| Every session's status, event count, signed checkpoints and approval identical | ✓ (recorded: applied, 26 events, 5 checkpoints; live test: rejected, 7 events) |
| Recorded demonstration still present and labelled | ✓ |
| Proofs exported **before** the restart verify **after** it (both sessions) | ✓ |
| Recorded session cannot be re-executed (no duplicate execution) | ✓ 409 |

The tunnel was also stopped and restarted with the scripts. After the stop, the old URL returned **530**: it stopped working immediately. The new URL served the same data and the same signing key.

## Single writer, backup and secrets

**Single writer:** a second container that tried to write to the live database while the app ran got `database is locked`. The exclusive lock works.

**Limitation found:** SQLite's lock does **not** stop a write from a program on the macOS host, because file locks don't cross the Docker Desktop VM boundary. A host-side test write succeeded. The test row was removed with the app stopped, and `integrity_check` returned `ok`. The guide now says never to open the live database from the host; `backup-demo.sh` stops the app first.

**Backup:** `scripts/backup-demo.sh` produced a backup with integrity `ok`, containing all sessions. The app came back healthy afterwards.

**Secret handling:**
- **Logs:** 316 lines of app, tunnel and startup logs were scanned. 0 secret values and 0 token patterns were found.
- **`docker inspect`:** shows only variable *names* and non-secret settings. Secrets come from a read-only bind-mounted file.
- **Staged commits:** scanned before each commit; 0 secret values.

**Container hardening:** the container runs as user `node`, with a read-only root filesystem and all capabilities dropped, and it binds only `127.0.0.1:8787`.

## Accessibility (`scripts/a11y-scan.ts`)

The scan runs axe-core 4.14 on every console screen, desktop and mobile, signed in as the judge, through the public URL:

- login
- overview
- agent activity
- verify a proof
- plan review
- execution
- verification
- proof

The axe script is loaded through the test browser's own evaluation, so the site's Content Security Policy (no inline scripts) stays fully enforced.

**First run:** 7 rules violated on 124 elements:

| Rule | Fix |
|---|---|
| Grey text contrast 3.9:1 | Raised to 5.2:1 or more |
| Rejected steps faded with opacity (2.2:1) | Now marked by background and status instead |
| No `main` landmark | Added |
| No level-one heading on the login page | Added |
| Unlabelled proof-file picker | Labelled |
| Skipped heading level | Fixed |
| Links distinguished only by colour | Now underlined |
| Empty table header | Given screen-reader text |

**After the fixes:** **0 violations** on all 16 screen/viewport combinations. The judge walkthrough (17/17) and the console E2E (21/21) still pass.

## Rollback

| Step | Result |
|---|---|
| `docker tag planproof:aeb13e2 planproof:demo && scripts/start-demo.sh` | Container recreated on the old image; public health ok; same fingerprint; old console text served |
| Roll forward to `f66fd8c` | New image; health ok; same fingerprint |
| Data during rollback and roll-forward | Retained throughout |

## External reachability

**Requests from outside this Mac.** An automated fetcher running on Anthropic's infrastructure, not on this Mac or its network, fetched the following through the public URL:

| Path | Response |
|---|---|
| `/.well-known/planproof-key.json` | **200**, correct fingerprint |
| `/.well-known/planproof-key.pem` | **200**, public key only, no private material |

**Paths the fetcher could not get.** Cloudflare's edge answered that fetcher with **403** for `/` and `/healthz`. The app's logs show no 403 for those paths: those requests never reached Planproof. This is Cloudflare's own bot filtering of automated clients.

**Real browsers.** Headless Chrome reached the same URL normally through Cloudflare: the walkthrough above, from this Mac but over the public internet, not localhost.

**Not yet done:** opening the URL on a different device and network, for example a phone on mobile data. This takes one minute and should be done before submitting.

## Cloudflare issue found and fixed

**Symptom:** on this network, Cloudflare's tunnel-registration API often timed out: `failed to request quick Tunnel … context deadline exceeded`.

**Diagnosis:**
- One of Cloudflare's two IPv4 addresses was unreachable from this connection.
- IPv6 connected in 0.02 s.
- `cloudflared` was using the macOS resolver and kept picking the dead address.

**Fix:**
- `scripts/start-demo.sh` runs `cloudflared` with `GODEBUG=netdns=go`, so it resolves IPv4 and IPv6 itself and falls back between them.
- The script also retries up to 5 times.

Nothing about Cloudflare's or Planproof's security was changed.

## Cost

- **Hosting:** $0.
- **Cloudflare:** a free Quick Tunnel, with no Cloudflare account.
- **Google Cloud:** project `planproof-demo` was checked on Dec 12, 2026 with `billingEnabled: False` and no Compute API enabled. No resources were created. The gcloud default account and project were not touched.
- **Purchases:** no domain, subscription or credit card was used.

## Known limitations

- **Temporary URL:** it changes whenever the tunnel restarts; give judges the current one.
- **Uptime:** availability depends on this Mac being on, awake and online. Cloudflare gives no uptime guarantee for Quick Tunnels, which are meant for testing and allow at most 200 concurrent requests.
- **Automated fetchers:** Cloudflare may answer some automated clients with 403. Real browsers work.
- **Host-side SQLite writes:** the single-writer lock doesn't cover programs on the macOS host (see above).
- **Agent access:** the agent endpoint is local-only by design, so judges inspect the recorded run and the refused live plan; they can't drive an agent themselves.
