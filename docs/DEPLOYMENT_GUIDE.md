# Deployment guide

> **Not deployed.** This describes the Google Cloud design from Dec 12, 2026. It was superseded the same day by the **$0** setup ([ZERO_COST_DEPLOYMENT_PLAN.md](ZERO_COST_DEPLOYMENT_PLAN.md), [ZERO_COST_DEPLOYMENT_GUIDE.md](ZERO_COST_DEPLOYMENT_GUIDE.md)). No billing was linked and no Google Cloud resources were created. The project `planproof-demo` exists but is empty and unused. Kept for reference only.


These are the exact steps used to deploy Planproof to Google Cloud. The architecture is described in [DEPLOYMENT_ARCHITECTURE.md](DEPLOYMENT_ARCHITECTURE.md) and the costs in [COST_ESTIMATE.md](COST_ESTIMATE.md).

## Prerequisites (operator machine)

- `gcloud`, signed in as the project owner: `sohaibzahid9828@gmail.com`.
- **Billing linked** to project `planproof-demo`. Only the owner can do this, in the Cloud console under Billing.
- Node 24, plus a clone of this repository with:
  - `.env`, which supplies `GITHUB_PAT` (fine-grained, write, acme-notes only), `GITHUB_READ_PAT` (read-only), `PLANPROOF_SIGNING_KEY` (the published identity `d1abc2fe…1cea4f`) and `ANTHROPIC_API_KEY`
  - `.planproof/production.env`, which holds fresh production `PLANPROOF_AGENT_KEYS`, `PLANPROOF_REVIEWERS` and `PLANPROOF_VIEWERS`
  
  Both files are git-ignored. Neither is ever copied to the VM or into an image.

## 1. Provision (once)

```bash
bash deploy/gcp-provision.sh
```

This script:
- enables Compute Engine, Secret Manager and IAP
- creates the `planproof-vm` service account, which has no project roles
- uploads the 7 secrets from the local files, piped and never printed (`deploy/upload-secrets.ts`)
- grants that service account read access to those 7 secrets only
- opens ports 80/443, limits SSH to the IAP range and deletes the default SSH/RDP-from-anywhere rules
- reserves the static IP and creates the e2-micro VM with deletion protection

It prints the URL `https://<ip-with-dashes>.sslip.io`.

## 2. Prepare the VM (once)

Copy the deploy files to the VM and run the setup script:

```bash
export ACCOUNT=sohaibzahid9828@gmail.com PROJECT=planproof-demo ZONE=us-central1-a HOST=<ip-with-dashes>.sslip.io
gcloud --account=$ACCOUNT --project=$PROJECT compute scp --recurse deploy planproof-vm:/tmp/ --zone=$ZONE --tunnel-through-iap
gcloud --account=$ACCOUNT --project=$PROJECT compute ssh planproof-vm --zone=$ZONE --tunnel-through-iap --command "sudo PLANPROOF_HOST=$HOST bash /tmp/deploy/vm-setup.sh"
```

Then write the **non-secret** configuration. Start from `deploy/planproof.env.example` and fill in the real origin:

```bash
sed "s|https://<ip-with-dashes>.sslip.io|https://$HOST|" deploy/planproof.env.example > /tmp/planproof.env
gcloud --account=$ACCOUNT --project=$PROJECT compute scp /tmp/planproof.env planproof-vm:/tmp/planproof.env --zone=$ZONE --tunnel-through-iap
gcloud --account=$ACCOUNT --project=$PROJECT compute ssh planproof-vm --zone=$ZONE --tunnel-through-iap --command "sudo install -m 0644 /tmp/planproof.env /etc/planproof/planproof.env"
```

## 3. Deploy a commit

```bash
gcloud --account=$ACCOUNT --project=$PROJECT compute ssh planproof-vm --zone=$ZONE --tunnel-through-iap --command "sudo /opt/planproof/deploy.sh <commit>"
```

This builds the image from that commit of the public repository and restarts the service: the old container stops before the new one starts. It then waits for `/healthz`.

## 4. Seed the recorded demonstration (once)

This imports the real Dec 11, 2026 acceptance session as a **read-only** recorded demo. The source database is local only (git-ignored), so copy it over first:

```bash
gcloud --account=$ACCOUNT --project=$PROJECT compute scp data/acceptance-2026-12-11T18-19-17-998Z.db planproof-vm:/tmp/acc.db --zone=$ZONE --tunnel-through-iap
gcloud --account=$ACCOUNT --project=$PROJECT compute ssh planproof-vm --zone=$ZONE --tunnel-through-iap --command '
  sudo install -d -m 0700 -o 1000 -g 1000 /tmp/import && sudo install -m 0600 -o 1000 -g 1000 /tmp/acc.db /tmp/import/acc.db &&
  sudo systemctl stop planproof &&
  sudo docker run --rm -v /var/lib/planproof:/data -v /tmp/import:/import planproof:current node src/cli/main.ts import-recorded /import/acc.db 74e4102d-800b-412a-9597-78ca7e24cb26 --recorded-at 2026-12-11T18:19:17Z --note "Real acceptance run: Claude Code proposed 3 GitHub operations through Planproof; a human approved the 2 comments and withheld closing security issue #5. The comments were posted and verified on GitHub; #5 stayed open." --evidence https://github.com/sohaibzahid197/planproof/tree/main/docs/evidence/acceptance-2026-12-11T18-19-17-998Z &&
  sudo systemctl start planproof && sudo rm -rf /tmp/import /tmp/acc.db'
```

## 5. Verify

Run the read-only checks, then the real GitHub test (which writes one harmless comment):

```bash
node --env-file=.planproof/production.env scripts/production-smoke.ts https://$HOST 74e4102d-800b-412a-9597-78ca7e24cb26 d1abc2fe18699a85c934a98df882a8ce09fca169dd393c6effef09539b1cea4f
node --env-file=.planproof/production.env scripts/judge-walkthrough.ts https://$HOST 74e4102d-800b-412a-9597-78ca7e24cb26
node --env-file=.env --env-file=.planproof/production.env scripts/production-github-test.ts run https://$HOST d1abc2fe18699a85c934a98df882a8ce09fca169dd393c6effef09539b1cea4f
```

## Operating

| Task | Command (via `compute ssh … --command`) |
|---|---|
| Logs | `sudo journalctl -u planproof -n 100 --no-pager` |
| Status | `systemctl status planproof caddy` |
| Restart | `sudo systemctl restart planproof` |
| Deployed commit | `cat /opt/planproof/DEPLOYED_COMMIT` |
| Roll back | see [ROLLBACK_GUIDE.md](ROLLBACK_GUIDE.md) |

## Connecting Claude Code to the deployment

Use the production agent key from `.planproof/production.env`:

```json
{ "mcpServers": { "planproof": { "type": "http", "url": "https://<host>/mcp", "headers": { "Authorization": "Bearer <ppa_ key>" } } } }
```

Proposed changes then appear in the console at `https://<host>/` for the reviewer.
