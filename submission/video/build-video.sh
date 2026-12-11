#!/usr/bin/env bash
# Builds submission/PLANPROOF_DEMO.mp4 from real screens of the public demo (read-only judge view).
#   bash submission/video/build-video.sh                       # record screens + synthetic narration
#   bash submission/video/build-video.sh --no-voice            # voice-free cut for an editor voiceover
#   bash submission/video/record-voice.sh                      # then: re-voice it, scene by scene
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT=submission/PLANPROOF_DEMO.mp4
if [ "${1:-}" = "--voice" ]; then
  echo "Record your narration scene by scene with: bash submission/video/record-voice.sh"
  exit 1
fi
URL="$(cat .planproof/demo/public-url)"
node --env-file=.planproof/production.env submission/video/record-demo.ts "$URL" "$@"
[ "${1:-}" = "--no-voice" ] && OUT=submission/PLANPROOF_DEMO_NO_VOICE.mp4
ffprobe -v error -show_entries format=duration,size -of default=nw=1 "$OUT"
