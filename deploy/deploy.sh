#!/usr/bin/env bash
# Run ON THE VM as root: build the given commit of the public repo and switch to it.
# Usage: sudo /opt/planproof/deploy.sh <git-commit>
# Keeps the previous image tagged planproof:previous for rollback (see rollback.sh).
set -euo pipefail
COMMIT="${1:?usage: deploy.sh <git-commit>}"
SRC=/opt/planproof/src
if [ ! -d "$SRC/.git" ]; then git clone https://github.com/sohaibzahid197/planproof.git "$SRC"; fi
git -C "$SRC" fetch --quiet origin
git -C "$SRC" checkout --quiet --detach "$COMMIT"
docker build --pull -t "planproof:$COMMIT" "$SRC"
if docker image inspect planproof:current >/dev/null 2>&1; then docker tag planproof:current planproof:previous; fi
docker tag "planproof:$COMMIT" planproof:current
echo "$COMMIT" > /opt/planproof/DEPLOYED_COMMIT
systemctl restart planproof
for i in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8787/healthz >/dev/null 2>&1; then echo "deployed $COMMIT: healthy"; exit 0; fi
  sleep 2
done
echo "deployed $COMMIT but /healthz is not answering: run rollback.sh" >&2
exit 1
