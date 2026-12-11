# Deployment architecture

> **Not deployed.** This describes the Google Cloud design from Dec 12, 2026. It was superseded the same day by the **$0** setup ([ZERO_COST_DEPLOYMENT_PLAN.md](ZERO_COST_DEPLOYMENT_PLAN.md), [ZERO_COST_DEPLOYMENT_GUIDE.md](ZERO_COST_DEPLOYMENT_GUIDE.md)). No billing was linked and no Google Cloud resources were created. The project `planproof-demo` exists but is empty and unused. Kept for reference only.


The smallest architecture that keeps every Planproof guarantee true in production. The reasoning is in [DEPLOYMENT_AUDIT.md](DEPLOYMENT_AUDIT.md).

```mermaid
flowchart LR
  J[Judge browser<br/>read-only ppv_ key] -->|HTTPS 443| C
  R[Reviewer browser<br/>ppr_ key] -->|HTTPS 443| C
  A[AI agent, e.g. Claude Code<br/>ppa_ key, MCP] -->|HTTPS 443 /mcp| C
  subgraph VM["Compute Engine e2-micro (us-central1-a), one VM"]
    C[Caddy<br/>TLS, HTTP→HTTPS,<br/>sets X-Forwarded-For] -->|127.0.0.1:8787| P
    P[Planproof container<br/>non-root, read-only rootfs,<br/>cap-drop ALL] --> D[(SQLite WAL<br/>/var/lib/planproof<br/>persistent disk)]
  end
  P -->|startup: service-account token| SM[Secret Manager<br/>7 secrets]
  P -->|read token| GR[GitHub MCP<br/>read-only connection]
  P -->|write token, executor only| GW[GitHub MCP<br/>write connection]
  GR & GW --> GH[(github.com<br/>sohaibzahid197/acme-notes only)]
```

## Components

| Component | Choice | Why |
|---|---|---|
| Compute | **1** `e2-micro` VM, Debian 12, Shielded VM, deletion protection | One process on one disk is what makes the SQLite lease lock and compare-and-swap revisions authoritative. There's no autoscaling, so there can never be a second instance. |
| Storage | SQLite (WAL) on the VM's persistent standard disk, at `/var/lib/planproof` | It survives process restarts, container rebuilds and VM resets. The durability semantics are the ones already tested (`test/durability.test.ts`). |
| TLS | Caddy with an automatic Let's Encrypt certificate for `<ip-with-dashes>.sslip.io` | Free and auto-renewing. Plain HTTP redirects to HTTPS. |
| App | Planproof Docker image built from a **pinned git commit** on the VM | No registry needed; a deploy is reproducible from the commit hash. |
| Process supervision | systemd `planproof.service` (`Restart=always`) plus the Docker healthcheck | Restarts on crash and on boot. `docker stop -t 10` sends SIGTERM first, so shutdown is graceful. |
| Secrets | Secret Manager. The app fetches them at startup with the VM service account. | They're never written to disk, image or logs. Service account `planproof-vm@` has **no project roles**, only `secretAccessor` on the 7 Planproof secrets. |
| Network | Firewall allows 80/443 from anywhere, and 22 **only from Google IAP** (35.235.240.0/20). The default SSH-from-anywhere and RDP rules are deleted. | The app port (8787) is bound to `127.0.0.1` and is never reachable from outside. |
| Operator access | `gcloud compute ssh --tunnel-through-iap` with OS Login | No SSH keys in metadata, and no public SSH. |

## Endpoints exposed

| Path | Who | Notes |
|---|---|---|
| `/` + console assets | anyone | Static allowlist; the login page explains the product. |
| `/healthz` | anyone | Returns `{ok:true}` only. No versions, config or secrets. |
| `/.well-known/planproof-key.{json,pem}` | anyone | Public signing key and fingerprint, for independent verification. |
| `/api/verify` | anyone | Verifies a proof against this server's pinned key. Rate limited to 30/min per client. |
| `/api/auth/login` | anyone | Rate limited to 10 per 5 min per client. |
| `/api/*` (reads) | reviewer or judge | Read-only judges can see sessions and download proofs. |
| `/api/*` (state-changing) | **reviewer only** | CSRF token plus Origin check for cookie sessions. AI helpers are capped at 20/hour per reviewer. |
| `/mcp` | **agent keys only** | Separate credential space; reviewer and judge keys are refused. |

## Process model and restarts

- **Single writer:**
  - systemd runs exactly one container.
  - `deploy.sh` *restarts* the service: it stops the old container, then starts the new one. Two never run together.
  - The lease lock in SQLite also guards against two processes on the same disk.
- **Restart during execution:** steps that were `applying` become `outcome_unknown` at startup and are reconciled against GitHub before any retry. Nothing is re-sent blindly.
- **MCP transport sessions** are in memory. After a restart an agent re-initializes, while its earlier plans remain durable and reviewable.

## Data seeded at deploy

**Recorded demonstration:**
- **What:** the real Dec 11, 2026 acceptance session (`74e4102d…`), imported with `planproof import-recorded`.
- **How it's shown:** labelled "Recorded demonstration (not live)" in the console.
- **Protection:** it can never be approved, executed or modified.

**Proof:** its signed ledger (26 events, signed through 26) verifies against the same published key, `d1abc2fe…1cea4f`.
