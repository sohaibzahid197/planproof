# Rollback guide

All commands run from an operator machine with `gcloud`, using the project's explicit account:

```bash
export ACCOUNT=sohaibzahid9828@gmail.com PROJECT=planproof-demo ZONE=us-central1-a
alias pp-ssh='gcloud --account=$ACCOUNT --project=$PROJECT compute ssh planproof-vm --zone=$ZONE --tunnel-through-iap --command'
```

## 1. Roll back the application (data untouched)

Every deploy keeps the previous image as `planproof:previous`. To switch back:

```bash
pp-ssh 'sudo /opt/planproof/rollback.sh'
```

- The script stops the current container (SIGTERM, graceful), starts the previous image on the **same database**, and waits for `/healthz`.
- Or deploy any earlier commit explicitly: `pp-ssh 'sudo /opt/planproof/deploy.sh <commit>'`.
- To see what is deployed: `pp-ssh 'cat /opt/planproof/DEPLOYED_COMMIT'`.

**Database compatibility:**
- Schema changes are additive only (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN` with defaults), so an older build can read a newer database.
- Example: the `reviewer_sessions.role` column added in `297f19d` is ignored by older builds. Those builds treat every logged-in session as a reviewer, so after a rollback past `297f19d`, also remove `PLANPROOF_VIEWERS` and sign everyone out:

```bash
pp-ssh 'sudo sqlite3 /var/lib/planproof/planproof.db "DELETE FROM reviewer_sessions"'
```

## 2. Back up and restore the data

Take a consistent backup while the app runs (SQLite online backup), then copy it out:

```bash
pp-ssh 'sudo sqlite3 /var/lib/planproof/planproof.db ".backup /tmp/planproof-backup.db" && sudo chmod 644 /tmp/planproof-backup.db'
gcloud --account=$ACCOUNT --project=$PROJECT compute scp planproof-vm:/tmp/planproof-backup.db ./planproof-backup.db --zone=$ZONE --tunnel-through-iap
```

To restore, stop the app first:

```bash
pp-ssh 'sudo systemctl stop planproof && sudo cp /tmp/planproof-backup.db /var/lib/planproof/planproof.db && sudo rm -f /var/lib/planproof/planproof.db-wal /var/lib/planproof/planproof.db-shm && sudo chown 1000:1000 /var/lib/planproof/planproof.db && sudo systemctl start planproof'
```

After a restore, sessions that were `applying` when the backup was taken become `outcome_unknown` and are reconciled against GitHub. They're never re-sent blindly.

## 3. Take the public demo offline (fast kill switch)

Stop the app but keep everything:

```bash
pp-ssh 'sudo systemctl stop planproof'
```

Caddy then returns 502, and nothing can reach GitHub.

To also revoke GitHub write authority immediately, revoke the fine-grained write token in GitHub settings (Developer settings → Fine-grained tokens). Planproof then fails closed: any execution is reported as failed, never as success.

## 4. Rotate a secret

```bash
printf '%s' "<new value>" | gcloud --account=$ACCOUNT --project=$PROJECT secrets versions add planproof-github-write --data-file=-
pp-ssh 'sudo systemctl restart planproof'   # secrets are read at startup
```

**Never rotate `planproof-signing-key` silently.** Its fingerprint is published, and every exported proof pins to it. If it must change:
1. Keep the old public key (`/.well-known/planproof-key.pem`) with the old proofs.
2. Publish the new fingerprint in the README.
3. Note the rotation date.

## 5. Remove everything

This is irreversible after Google's 30-day recovery window. Back up the data first (section 2).

```bash
gcloud --account=$ACCOUNT --project=$PROJECT compute instances update planproof-vm --zone=$ZONE --no-deletion-protection
gcloud --account=$ACCOUNT projects delete planproof-demo
```

## Rollback test record

The rollback script was run against the live deployment. The results are in [PRODUCTION_TEST_REPORT.md](PRODUCTION_TEST_REPORT.md).
