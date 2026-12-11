#!/usr/bin/env bash
# Start the zero-cost public demo: production container on 127.0.0.1:8787 + Cloudflare Quick Tunnel.
# Usage: scripts/start-demo.sh [--rebuild]
# Prints the public HTTPS URL. Never prints credentials. Never deletes data.
source "$(dirname "$0")/demo-common.sh"
REBUILD=0; [ "${1:-}" = "--rebuild" ] && REBUILD=1

docker info >/dev/null 2>&1 || { echo "Docker is not running. Start Docker Desktop and retry." >&2; exit 1; }
command -v cloudflared >/dev/null || { echo "cloudflared is not installed: brew install cloudflared" >&2; exit 1; }
if lsof -iTCP:$PORT -sTCP:LISTEN -n -P 2>/dev/null | grep -v -q -E 'com.docke|COMMAND|docker|vpnkit'; then
  [ "$(container_state)" = running ] || { echo "Port $PORT is used by another program (npm run dev?). Stop it first." >&2; exit 1; }
fi

node scripts/demo-init.ts

if [ "$REBUILD" = 1 ] || ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  echo "Building production image $IMAGE from $(git rev-parse --short HEAD)…"
  docker build -q -t "$IMAGE" -t "planproof:$(git rev-parse --short HEAD)" . >/dev/null
fi

# Seed the read-only recorded demonstration once (needs the app stopped: the database has a single writer).
if [ ! -f "$DEMO/data/planproof.db" ] && [ -f "$RECORDED_SRC" ]; then
  echo "Seeding the recorded demonstration…"
  [ "$(container_state)" = running ] && docker stop -t 10 "$NAME" >/dev/null
  TMP="$(mktemp -d)"; cp "$RECORDED_SRC" "$TMP/acc.db"
  docker run --rm -v "$DEMO/data:/data" -v "$TMP:/import" "$IMAGE" node src/cli/main.ts import-recorded /import/acc.db "$RECORDED_ID" \
    --recorded-at 2026-12-11T18:19:17Z \
    --note "Real acceptance run: Claude Code proposed 3 GitHub operations through Planproof; a human approved the 2 comments and withheld closing security issue #5. The comments were posted and verified on GitHub; #5 stayed open." \
    --evidence https://github.com/sohaibzahid197/planproof/tree/main/docs/evidence/acceptance-2026-12-11T18-19-17-998Z
  rm -rf "$TMP"
fi

# 1) Tunnel first: the container must know its exact public origin (strict CSRF/Host checks).
if alive "$TUNNEL_PID" && [ -s "$URL_FILE" ]; then
  URL="$(cat "$URL_FILE")"; echo "Tunnel already running."
else
  # Retry: on some networks one of Cloudflare's API addresses is unreachable, and DNS order varies per attempt.
  URL=""
  for attempt in 1 2 3 4 5; do
    : > "$TUNNEL_LOG"
    # GODEBUG=netdns=go: cloudflared resolves both IPv4 and IPv6 itself and falls back between them.
    # (With the macOS resolver it can stick to an unreachable Cloudflare IPv4 address on some networks.)
    GODEBUG=netdns=go nohup cloudflared tunnel --no-autoupdate --url "http://localhost:$PORT" >>"$TUNNEL_LOG" 2>&1 &
    echo $! > "$TUNNEL_PID"; disown || true
    for i in $(seq 1 45); do
      # The tunnel's own hostname (never api.trycloudflare.com, which appears in error messages).
      URL="$(grep -oE 'https://[a-z0-9]+(-[a-z0-9]+)+\.trycloudflare\.com' "$TUNNEL_LOG" | head -1 || true)"
      [ -n "$URL" ] && break 2
      if grep -q 'failed to request quick Tunnel' "$TUNNEL_LOG" || ! alive "$TUNNEL_PID"; then break; fi
      sleep 1
    done
    echo "Tunnel request attempt $attempt failed: $(grep -oE 'failed to request quick Tunnel.*' "$TUNNEL_LOG" | cut -c1-120 | tail -1)" >&2
    kill "$(cat "$TUNNEL_PID")" 2>/dev/null || true; rm -f "$TUNNEL_PID"
    sleep 3
  done
  [ -n "$URL" ] || { echo "Cloudflare did not issue a tunnel after 5 attempts; see $TUNNEL_LOG" >&2; exit 1; }
  echo "$URL" > "$URL_FILE"
fi

# 2) Exactly one app container, bound to this Mac only, started with that origin.
CURRENT_IMAGE="$(docker image inspect -f '{{.Id}}' "$IMAGE")"
RUNNING_IMAGE="$(docker inspect -f '{{.Image}}' "$NAME" 2>/dev/null || true)"
if [ "$(container_state)" = running ] && [ "$(container_origin)" = "$URL" ] && [ "$RUNNING_IMAGE" = "$CURRENT_IMAGE" ]; then
  echo "Container already running for this URL."
else
  if [ "$(container_state)" != absent ]; then docker stop -t 10 "$NAME" >/dev/null 2>&1 || true; docker rm "$NAME" >/dev/null; fi
  docker run -d --name "$NAME" --restart unless-stopped \
    -p "127.0.0.1:$PORT:8787" \
    -v "$DEMO/data:/data" \
    -v "$DEMO/secrets.env:/run/planproof/secrets.env:ro" \
    -e NODE_ENV=production \
    -e PLANPROOF_PUBLIC_ORIGIN="$URL" \
    -e PLANPROOF_SECRETS_FILE=/run/planproof/secrets.env \
    -e PLANPROOF_ALLOWED_REPOS=sohaibzahid197/acme-notes \
    -e PLANPROOF_TRUST_PROXY=1 \
    -e PLANPROOF_SQLITE_EXCLUSIVE=1 \
    -e PLANPROOF_MCP_LOCAL_ONLY=1 \
    -e PLANPROOF_MODEL=claude-opus-5-5 \
    --read-only --tmpfs /tmp:rw,noexec,nosuid,size=16m \
    --cap-drop=ALL --security-opt=no-new-privileges \
    --memory=512m --pids-limit=256 --stop-timeout 10 \
    "$IMAGE" >/dev/null
fi

for i in $(seq 1 60); do curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1 && break; sleep 1; done
curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null || { echo "App is not healthy; see: docker logs $NAME" >&2; exit 1; }

# 3) Keep the Mac awake while the tunnel runs (ends automatically when the tunnel stops).
if ! alive "$CAFFEINATE_PID"; then nohup caffeinate -dimsu -w "$(cat "$TUNNEL_PID")" >/dev/null 2>&1 & echo $! > "$CAFFEINATE_PID"; disown || true; fi

for i in $(seq 1 45); do curl -fsS "$URL/healthz" >/dev/null 2>&1 && break; sleep 2; done
if curl -fsS "$URL/healthz" >/dev/null 2>&1; then PUB=reachable; else PUB="not reachable yet (DNS can take a minute; re-run scripts/demo-status.sh)"; fi
echo
echo "Planproof demo is up."
echo "  Public URL (temporary): $URL   [$PUB]"
echo "  Local reviewer URL:     http://localhost:$PORT"
echo "  Judges: read-only account from .planproof/production.env (PLANPROOF_VIEWERS); never share the reviewer key."
echo "  Stop the tunnel:        scripts/stop-demo.sh        (add --all to also stop the app)"
