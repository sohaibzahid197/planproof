#!/usr/bin/env bash
# Run ON THE VM as root: switch back to the previously deployed image. Data is untouched.
set -euo pipefail
docker image inspect planproof:previous >/dev/null 2>&1 || { echo "no previous image to roll back to" >&2; exit 1; }
docker tag planproof:current planproof:rolled-back
docker tag planproof:previous planproof:current
systemctl restart planproof
for i in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8787/healthz >/dev/null 2>&1; then echo "rolled back: healthy"; exit 0; fi
  sleep 2
done
echo "rolled back but /healthz is not answering" >&2
exit 1
