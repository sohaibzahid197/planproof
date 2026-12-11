# Shared settings for the zero-cost demo scripts (sourced, not run).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
DEMO="$ROOT/.planproof/demo"
NAME=planproof-demo
IMAGE=planproof:demo
PORT=8787
TUNNEL_PID="$DEMO/cloudflared.pid"
CAFFEINATE_PID="$DEMO/caffeinate.pid"
TUNNEL_LOG="$DEMO/cloudflared.log"
URL_FILE="$DEMO/public-url"
RECORDED_ID=74e4102d-800b-412a-9597-78ca7e24cb26
RECORDED_SRC="$ROOT/data/acceptance-2026-12-11T18-19-17-998Z.db"
alive() { [ -f "$1" ] && kill -0 "$(cat "$1")" 2>/dev/null; }
container_state() { local s; if s=$(docker inspect -f '{{.State.Status}}' "$NAME" 2>/dev/null) && [ -n "$s" ]; then echo "$s"; else echo absent; fi; }
container_origin() { docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$NAME" 2>/dev/null | sed -n 's/^PLANPROOF_PUBLIC_ORIGIN=//p'; }
