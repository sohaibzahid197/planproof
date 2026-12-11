# Production security

> **Deployed configuration:** the zero-cost demo (Mac + Cloudflare Quick Tunnel, [ZERO_COST_DEPLOYMENT_GUIDE.md](ZERO_COST_DEPLOYMENT_GUIDE.md)). Caddy, the VM, Secret Manager and IAP below describe the Google Cloud design, which was **never provisioned**. In the deployed setup, Cloudflare terminates TLS, secrets come from a read-only bind-mounted file, and `/mcp` is local-only. Every application-level control in the tables applies unchanged.

What protects the public deployment, and how each control is tested. It builds on [SECURITY_MODEL.md](SECURITY_MODEL.md) and [SECURITY_AUDIT.md](SECURITY_AUDIT.md).

> **A public website never means public GitHub write authority.** The write token is held by the executor only. It runs only steps a human **reviewer** approved with a signed, expiring, plan-bound approval, and only against `sohaibzahid197/acme-notes`.

## Identities

| Identity | Key prefix | Accepted on | Can | Cannot |
|---|---|---|---|---|
| Agent | `ppa_` | `/mcp` only | read GitHub (read token), propose changes, read its own results | approve, apply, use `/api`, see other agents' sessions |
| Reviewer (human) | `ppr_` | `/api` (bearer, or login cookie + CSRF) | approve or reject (critical steps need a separate confirmation), execute, retry or reconcile, AI helpers | use `/mcp`; modify a recorded demonstration |
| Judge (read-only) | `ppv_` | `/api` reads | see every session, the plan, execution, verification and proof; download and verify proofs | **any** state-changing call (403), `/mcp` (401), AI helpers |

- A key's prefix decides which list it's checked against, so a key of one kind can never authenticate as another kind.
- Viewer names must differ from reviewer names; the server refuses to start otherwise.

## Controls

| Control | Implementation | Test |
|---|---|---|
| HTTPS only | Caddy TLS; HTTP → HTTPS redirect; HSTS | production smoke: "plain HTTP redirects to HTTPS", "HSTS header" |
| Secure sessions | Random 256-bit id, stored hashed; `HttpOnly; Secure; SameSite=Strict`; 8 h expiry; persisted, so they survive restarts | `http.test.ts` cookie/CSRF/expiry; smoke: cookie attributes |
| CSRF | Per-session token in a header, plus an Origin check for cookie sessions | `http.test.ts`; smoke: missing token → 403, foreign Origin → 403 |
| No unauthenticated approval or execution | Every `/api/sessions/*` action requires a reviewer | smoke: 401 without credentials |
| Agent ≠ reviewer | Separate key spaces; agent key on `/api` → 403 | `http.test.ts`, smoke |
| Judge is read-only | Role checked server-side on every state-changing call | `http.test.ts` (9 actions × bearer and cookie), smoke |
| Recorded demo is immutable | HTTP 409, plus an engine guard that refuses any save and restores the stored record | `http.test.ts` (after restart) |
| Rate limits (per real client) | login 10 / 5 min · verify 30/min · reads 600/min · writes 60/min · MCP 600/min · AI 20/hour per reviewer | `http.test.ts`, `production.test.ts`, smoke |
| Real client IP behind the proxy | Last `X-Forwarded-For` entry, written by our Caddy (Caddy replaces anything the client sent) | `http.test.ts` (spoofed header ignored) |
| Strict CSP | `default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'`. No inline script or style attributes (styles set through CSSOM). | console E2E, smoke |
| Other headers | `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, COOP/CORP same-origin, Permissions-Policy | `http.test.ts` |
| Input validation | JSON-only bodies (1 MB cap); typed field checks; step ids `s\d+`; session ids `[\w-]{1,64}`; MCP args validated against the tool schemas | `http.test.ts`, `adversarial.test.ts` |
| No private files | Console served from a fixed file allowlist. Evidence, database, `.env` and sources are not served. | smoke: 6 paths → 404 |
| No diagnostics or admin endpoints | Only `/healthz` (`{ok:true}`) | review |
| Cross-session isolation | An agent gets 404 for sessions it doesn't own | `http.test.ts` |
| Repository isolation | Allowlist `sohaibzahid197/acme-notes`; the write token is fine-grained to that repo; cross-repo writes are blocked at planning | `http.test.ts`; live test (403 from GitHub on other repos) |
| Read/write credential isolation | Planning, drift and verification use the read token with `X-MCP-Readonly`; only the executor uses the write token. Production refuses to start if they're equal. | `production.test.ts`; live test |
| Secrets | GCP design: Secret Manager → process memory. **Deployed demo:** one git-ignored file on the Mac (mode 600), mounted read-only into the container. Never in the image (allowlist `.dockerignore`), the container's environment, HTTP responses or logs. The log redactor also masks the tokens. | `production.test.ts`; smoke (assets + responses); log scan |
| Signing identity | Ed25519 key from Secret Manager. Production refuses to start without it. Fingerprint published at `/.well-known/planproof-key.json` and in the README. | smoke: fingerprint equals the published one; persistence checks |
| Container | Non-root uid 1000, read-only rootfs, `cap-drop ALL`, `no-new-privileges`, 512 MB memory and 256 pids limit, port bound to 127.0.0.1 | `docker inspect` / image checks in the test report |
| Host | Shielded VM; OS Login; SSH only via IAP; unattended security upgrades; deletion protection | provisioning script |

## Known limits (honest)

- **One VM is a single point of failure.** It restarts automatically, but there is no failover. Acceptable for a demo; see [ROLLBACK_GUIDE.md](ROLLBACK_GUIDE.md).
- **Rate limits are in memory.** That's correct for one process, and they reset on restart.
- **`sslip.io` hostname.** The name depends on a public wildcard-DNS service. If it fails, the IP still serves, but the TLS certificate name won't match.
- **The judge credential** is given to judges privately with the submission, never published in this repository. It's read-only by design, so even if it leaks it grants nothing beyond viewing the demo.
- **Anyone holding the server's signing key can sign anything.** It lives only in Secret Manager and the process's memory. Rotation is documented in [ROLLBACK_GUIDE.md](ROLLBACK_GUIDE.md); rotating changes the published fingerprint, so announce it.
