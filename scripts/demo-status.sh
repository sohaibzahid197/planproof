#!/usr/bin/env bash
# Show the demo's state. Prints no credentials.
source "$(dirname "$0")/demo-common.sh"
echo "Container:   $(container_state) $(docker inspect -f '({{.State.Health.Status}})' "$NAME" 2>/dev/null || true)"
if alive "$TUNNEL_PID"; then echo "Tunnel:      running (pid $(cat "$TUNNEL_PID"))"; else echo "Tunnel:      not running"; fi
URL="$(cat "$URL_FILE" 2>/dev/null || true)"
echo "Public URL:  ${URL:-none}"
echo "Local health:  $(curl -fsS -m 5 "http://127.0.0.1:$PORT/healthz" 2>/dev/null || echo unreachable)"
[ -n "$URL" ] && echo "Public health: $(curl -fsS -m 10 "$URL/healthz" 2>/dev/null || echo unreachable)"
echo "Signing key:   $(curl -fsS -m 5 "http://127.0.0.1:$PORT/.well-known/planproof-key.json" 2>/dev/null | sed -n 's/.*"fingerprint":"\([0-9a-f]\{16\}\).*/\1…/p')"
echo "Data:          $(du -sh "$DEMO/data" 2>/dev/null | cut -f1) in .planproof/demo/data"
echo "Origin in app: $(container_origin)"
[ -n "$URL" ] && [ "$(container_origin)" != "$URL" ] && echo "WARNING: app origin differs from tunnel URL: run scripts/start-demo.sh" || true
