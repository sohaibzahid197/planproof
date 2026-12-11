#!/usr/bin/env bash
# Provision the approved Planproof deployment in Google Cloud. Run from the repo root on an
# operator machine with gcloud. Every command names the account and project explicitly, so the
# operator's other gcloud configurations are never used or changed.
#
# Resources (approved 2026-12-12, ~US$3.70/month): 1 e2-micro VM (free tier, us-central1-a) with a
# 10 GB standard persistent boot disk (free tier), 1 static external IPv4 (~$3.65/month), a service
# account that can ONLY read the Planproof secrets, 7 Secret Manager secrets, 2 firewall rules.
set -euo pipefail
ACCOUNT="${ACCOUNT:-sohaibzahid9828@gmail.com}"
PROJECT="${PROJECT:-planproof-demo}"
REGION=us-central1
ZONE=us-central1-a
SA="planproof-vm@${PROJECT}.iam.gserviceaccount.com"
g() { gcloud --account="$ACCOUNT" --project="$PROJECT" --quiet "$@"; }

g services enable compute.googleapis.com secretmanager.googleapis.com iap.googleapis.com

# Service identity with no project roles: it is granted access to individual secrets only.
g iam service-accounts describe "$SA" >/dev/null 2>&1 || g iam service-accounts create planproof-vm --display-name="Planproof VM (reads Planproof secrets only)"

# Secrets: values are piped from local git-ignored files, never echoed (see deploy/upload-secrets.ts).
node --env-file=.env --env-file=.planproof/production.env deploy/upload-secrets.ts "$ACCOUNT" "$PROJECT" "$SA"

# Network: web traffic to the VM; SSH only through Google's IAP range (no SSH from the internet).
g compute firewall-rules describe planproof-allow-web >/dev/null 2>&1 || g compute firewall-rules create planproof-allow-web --network=default --direction=INGRESS --allow=tcp:80,tcp:443 --target-tags=planproof-web --source-ranges=0.0.0.0/0
g compute firewall-rules describe planproof-allow-iap-ssh >/dev/null 2>&1 || g compute firewall-rules create planproof-allow-iap-ssh --network=default --direction=INGRESS --allow=tcp:22 --target-tags=planproof-web --source-ranges=35.235.240.0/20
for r in default-allow-ssh default-allow-rdp; do g compute firewall-rules describe "$r" >/dev/null 2>&1 && g compute firewall-rules delete "$r"; done

g compute addresses describe planproof-ip --region="$REGION" >/dev/null 2>&1 || g compute addresses create planproof-ip --region="$REGION"
IP="$(g compute addresses describe planproof-ip --region="$REGION" --format='value(address)')"

g compute instances describe planproof-vm --zone="$ZONE" >/dev/null 2>&1 || g compute instances create planproof-vm \
  --zone="$ZONE" --machine-type=e2-micro \
  --image-family=debian-12 --image-project=debian-cloud \
  --boot-disk-size=10GB --boot-disk-type=pd-standard \
  --address="$IP" --tags=planproof-web \
  --service-account="$SA" --scopes=cloud-platform \
  --shielded-secure-boot --shielded-vtpm --shielded-integrity-monitoring \
  --metadata=enable-oslogin=TRUE \
  --deletion-protection

echo "VM ready at $IP  ->  https://${IP//./-}.sslip.io"
