#!/usr/bin/env bash
# Builds submission/PLANPROOF_DEMO.mp4 from real screens of the public demo (read-only judge view).
#   bash submission/video/build-video.sh                       # record screens + synthetic narration
#   bash submission/video/build-video.sh --voice my-voice.m4a  # keep the video, replace the narration
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT=submission/PLANPROOF_DEMO.mp4
if [ "${1:-}" = "--voice" ]; then
  VOICE="${2:?path to your narration audio}"
  ffmpeg -y -loglevel error -i "$OUT" -i "$VOICE" -map 0:v -map 1:a -c:v copy -c:a aac -b:a 160k -shortest -movflags +faststart submission/PLANPROOF_DEMO_voice.mp4
  echo "wrote submission/PLANPROOF_DEMO_voice.mp4"
  exit 0
fi
URL="$(cat .planproof/demo/public-url)"
node --env-file=.planproof/production.env submission/video/record-demo.ts "$URL"
ffprobe -v error -show_entries format=duration,size -of default=nw=1 "$OUT"
