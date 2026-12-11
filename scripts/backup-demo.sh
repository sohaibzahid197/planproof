#!/usr/bin/env bash
# Consistent backup of the demo database + secrets file into .planproof/backups/<time>/ (git-ignored).
# The app holds SQLite's exclusive lock, so it is paused for a few seconds and restarted. Never deletes data.
source "$(dirname "$0")/demo-common.sh"
DEST="$ROOT/.planproof/backups/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$DEST"; chmod 700 "$ROOT/.planproof/backups" "$DEST"
WAS=$(container_state)
[ "$WAS" = running ] && docker stop -t 10 "$NAME" >/dev/null
cp -p "$DEMO/data/"planproof.db* "$DEST/" && cp -p "$DEMO/secrets.env" "$DEST/"
[ "$WAS" = running ] && docker start "$NAME" >/dev/null
for i in $(seq 1 30); do [ "$WAS" != running ] && break; curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1 && break; sleep 1; done
echo "Backup written to ${DEST#$ROOT/} ($(ls "$DEST" | wc -l | tr -d ' ') files). Keep it private: it contains secrets."
