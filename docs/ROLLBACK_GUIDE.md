# Rollback guide (zero-cost demo on the Mac)

The deployed system is the local demo described in [ZERO_COST_DEPLOYMENT_GUIDE.md](ZERO_COST_DEPLOYMENT_GUIDE.md). Nothing here deletes data.

## 1. Kill switch (take the public demo offline now)

```bash
scripts/stop-demo.sh          # public URL stops working immediately; app still runs locally
scripts/stop-demo.sh --all    # also stop the app (graceful SIGTERM)
```

To also revoke GitHub write authority, revoke the fine-grained write token in GitHub (Settings → Developer settings → Fine-grained tokens). Planproof then fails closed: executions are reported as failed, never as success.

## 2. Roll back the application to an earlier commit

Each build is tagged with its commit (`planproof:<short-hash>`). To list the available builds:

```bash
docker images planproof --format '{{.Tag}}  {{.CreatedSince}}'
```

Switch back to one of them; the data and the tunnel URL stay the same:

```bash
docker tag planproof:<previous-hash> planproof:demo
scripts/start-demo.sh          # recreates the container because the image changed
```

To roll forward again, run `git checkout main && scripts/start-demo.sh --rebuild`.

**Database compatibility:** schema changes are additive (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN` with defaults), so older builds read newer databases. One exception: builds before `297f19d` don't know about judge (read-only) sessions and would treat them as reviewers. If you roll back that far, clear all logins first:

```bash
scripts/stop-demo.sh --all
sqlite3 .planproof/demo/data/planproof.db "DELETE FROM reviewer_sessions"
```

Also remove `PLANPROOF_VIEWERS` from `.planproof/demo/secrets.env`.

## 3. Restore data from a backup

```bash
scripts/backup-demo.sh                                      # (first, back up the current state)
scripts/stop-demo.sh --all
cp .planproof/backups/<time>/planproof.db* .planproof/demo/data/
scripts/start-demo.sh
```

Sessions that were mid-execution when the backup was taken come back as `outcome_unknown`. They're reconciled against GitHub before any retry and are never re-sent blindly.

## 4. Rebuild the secrets file (e.g. after rotating a GitHub token in `.env`)

```bash
node scripts/demo-init.ts --force && docker restart planproof-demo
```

**Never change `PLANPROOF_SIGNING_KEY`.** Every exported proof is pinned to its published fingerprint `d1abc2fe…1cea4f`. If it must ever change, publish the new fingerprint and keep the old public key alongside the old proofs.

## 5. Remove the demo completely

```bash
scripts/stop-demo.sh --all && docker rm planproof-demo
```

After this, `.planproof/demo/` still holds the data and secrets. Delete that folder only if you really mean it; back it up first.

## Rollback test record

The rollback procedure was exercised on Dec 12, 2026; see [PRODUCTION_TEST_REPORT.md](PRODUCTION_TEST_REPORT.md).

## Appendix: Google Cloud

The earlier GCP design ([DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md)) was **never provisioned**. The `planproof-demo` project has no billing and no resources. To delete it anyway, run the following. It's free, and the project is recoverable for 30 days.

```bash
gcloud --account=sohaibzahid9828@gmail.com projects delete planproof-demo
```
