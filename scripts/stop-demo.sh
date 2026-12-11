#!/usr/bin/env bash
# Stop the public tunnel (the URL stops working; a new one is issued next start).
# Usage: scripts/stop-demo.sh [--all]    --all also stops the app container (gracefully). Data is never deleted.
source "$(dirname "$0")/demo-common.sh"
if alive "$TUNNEL_PID"; then kill "$(cat "$TUNNEL_PID")"; echo "Tunnel stopped."; else echo "Tunnel was not running."; fi
alive "$CAFFEINATE_PID" && kill "$(cat "$CAFFEINATE_PID")" 2>/dev/null || true
rm -f "$TUNNEL_PID" "$CAFFEINATE_PID" "$URL_FILE"
if [ "${1:-}" = "--all" ]; then
  if [ "$(container_state)" = running ]; then docker stop -t 10 "$NAME" >/dev/null; echo "App container stopped (data kept in .planproof/demo/data)."; else echo "App container was not running."; fi
else
  echo "App container left running on http://localhost:$PORT (use --all to stop it)."
fi
