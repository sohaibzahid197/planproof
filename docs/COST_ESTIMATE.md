# Cost estimate

> **Not deployed.** This describes the Google Cloud design from Dec 12, 2026. It was superseded the same day by the **$0** setup ([ZERO_COST_DEPLOYMENT_PLAN.md](ZERO_COST_DEPLOYMENT_PLAN.md), [ZERO_COST_DEPLOYMENT_GUIDE.md](ZERO_COST_DEPLOYMENT_GUIDE.md)). No billing was linked and no Google Cloud resources were created. The project `planproof-demo` exists but is empty and unused. Kept for reference only.


**Approved by the project owner:** Dec 12, 2026.
**Google Cloud project:** `planproof-demo`.
**Prices:** Google's published list prices as of December 2026; verify them on the live [pricing pages](https://cloud.google.com/pricing) before relying on them.

## Monthly (steady state)

| Resource | Size | Free tier / assumption | Expected cost |
|---|---|---|---|
| Compute Engine VM | 1 × `e2-micro`, `us-central1-a`, always on | 1 non-preemptible e2-micro per month in us-central1/us-west1/us-east1 is free ([free tier](https://docs.cloud.google.com/free)) | **$0.00** |
| Boot disk (holds the data) | 10 GB **standard** persistent disk | 30 GB-month of standard PD is free. A *balanced* disk would **not** be free, so standard is used deliberately. | **$0.00** |
| External IPv4 address | 1 static, in use | Billed at about $0.005/hour since 2024. Google's free-tier page says otherwise, so we **assume it is charged**. | **≈ $3.65** |
| Secret Manager | 7 secrets × 1 version | 6 active versions free, then $0.06 per version per month. Access calls: 10,000 free per month (we use about 7 per restart). | **≈ $0.06** |
| Network egress | A few hundred MB to judges | 1 GB per month from North America is free | **$0.00** expected |
| IAP TCP forwarding (SSH) | Operator only | No charge | **$0.00** |
| **Total** | | | **≈ $3.71 per month** |

## One-time charges

**None.** No domain is purchased (`sslip.io` is free), and the TLS certificate comes from Let's Encrypt via Caddy at no cost. The image is built on the VM, so there are no Artifact Registry or Cloud Build charges.

## Usage-based charges that could appear

- **Egress beyond 1 GB per month:** about $0.12/GB. That would take thousands of judge visits, since a console page view is about 100 KB.
- **Disk snapshots:** none are scheduled. If you enable them later, they cost about $0.026 per GB-month.
- **Anthropic API (not Google):**
  - Only a signed-in **reviewer** can trigger AI helpers; judges cannot.
  - They are capped at 20 calls per hour per reviewer.
  - Each call costs about $0.01–0.05, billed to your Anthropic credit.

## How to stop all charges

The cheapest full stop is to delete the project. That's irreversible after 30 days, and it deletes the proofs on the VM, so back up the database first (see [ROLLBACK_GUIDE.md](ROLLBACK_GUIDE.md)):

```bash
gcloud --account=sohaibzahid9828@gmail.com projects delete planproof-demo
```

To pause without deleting, stop the VM. Note that a *reserved static IP* attached to a stopped VM is billed at a higher idle rate, about $0.01/hour.

## Alternatives considered (not chosen)

| Option | Monthly | Why not |
|---|---|---|
| Cloud Run + SQLite copied to Cloud Storage (Litestream) | ≈ $0–2 | Google documents brief extra instances during deploys, and replication is asynchronous. That breaks the single-writer locking that prevents duplicate execution (audit D2). |
| Cloud Run + Cloud SQL | ≈ $9–10+ | Needs the store rewritten from synchronous SQLite to an asynchronous database, which is a large change to safety-critical code under deadline. |
| Cloud Run + Filestore (NFS) | ≈ $160+ | Cost. |
