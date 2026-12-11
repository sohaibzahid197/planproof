#!/usr/bin/env bash
# Records your narration one scene at a time, then rebuilds the demo video with your voice.
#   bash submission/video/record-voice.sh            # record every scene not yet recorded
#   bash submission/video/record-voice.sh --redo 4   # re-record scene 4 (of 12) only
#   bash submission/video/record-voice.sh --build    # just rebuild the video from the clips
# Clips go to submission/video/voice/ (git-ignored: your voice is not committed).
# The first recording makes macOS ask whether your terminal app may use the microphone: allow it.
set -euo pipefail
cd "$(dirname "$0")/../.."
VOICE_DIR="${VOICE_DIR:-submission/video/voice}"
MARKS=submission/video/.work/marks.json
mkdir -p "$VOICE_DIR"
[ -f "$MARKS" ] || { echo "Missing $MARKS: run 'bash submission/video/build-video.sh' once first."; exit 1; }

build() {
  node submission/video/assemble.ts --audio-dir "$VOICE_DIR"
  echo
  echo "Done. Watch it: open submission/PLANPROOF_DEMO.mp4"
}
if [ "${1:-}" = "--build" ]; then build; exit 0; fi
ONLY=""
[ "${1:-}" = "--redo" ] && ONLY="$(printf '%02d' $(( ${2:?scene number 1-12} - 1 )))"

# Microphone: the built-in Mac mic by default (Bluetooth headset mics sound muffled).
# Override with MIC=<index>; list devices with: ffmpeg -f avfoundation -list_devices true -i ""
if [ -z "${MIC:-}" ]; then
  MIC="$(ffmpeg -hide_banner -f avfoundation -list_devices true -i "" 2>&1 | sed -n '/audio devices/,$p' | grep -E 'MacBook|Built-in' | head -1 | sed -E 's/.*\[([0-9]+)\] .*/\1/' || true)"
  MIC="${MIC:-0}"
fi
INPUT=(-f avfoundation -i ":$MIC")
[ -n "${VOICE_TEST_INPUT:-}" ] && INPUT=(-re -f lavfi -i "$VOICE_TEST_INPUT") # for testing without a mic
echo "Microphone: $(ffmpeg -hide_banner -f avfoundation -list_devices true -i "" 2>&1 | sed -n '/audio devices/,$p' | grep -E "\[$MIC\]" | sed -E 's/.*\] //' || true)"

dur() { ffprobe -v error -show_entries format=duration -of csv=p=0 "$1" | awk '{printf "%.1f", $1}'; }

# id <TAB> seconds the synthetic voice took <TAB> narration
SCENES="$(node -e '
  const m = require(process.argv[1]).scenes;
  m.forEach((s, i) => console.log([String(i).padStart(2, "0"), s.id, (s.end - s.start - 0.7).toFixed(0), s.narration].join("\t")));
' "$PWD/$MARKS")"

TOTAL="$(printf '%s\n' "$SCENES" | wc -l | tr -d ' ')"
echo
echo "For each scene: read the text aloud at a relaxed pace. Taking a little longer than the"
echo "target is fine: the video holds the picture until you finish."
while IFS=$'\t' read -r n id target text <&3; do
  [ -n "$ONLY" ] && [ "$n" != "$ONLY" ] && continue
  out="$VOICE_DIR/$n-$id.wav"
  if [ -z "$ONLY" ] && [ -f "$out" ]; then
    echo "Scene $((10#$n + 1)) ($id): already recorded ($(dur "$out") s), skipping. Use --redo $((10#$n + 1)) to redo it."
    continue
  fi
  while true; do
    printf '\n\033[1m━━ Scene %s of %s · %s · aim for about %s s ━━\033[0m\n\n' "$((10#$n + 1))" "$TOTAL" "$id" "$target"
    printf '\033[1;36m%s\033[0m\n\n' "$text" | fold -s -w 90
    read -r -p "Press Enter to START recording (s = skip scene, q = quit) " a
    [ "$a" = "q" ] && exit 0
    [ "$a" = "s" ] && break
    ffmpeg -nostdin -hide_banner -loglevel error -y "${INPUT[@]}" -ac 1 -ar 48000 "$out" &
    pid=$!
    sleep 0.3
    read -r -p "● Recording… press Enter to STOP " _
    kill -TERM "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
    echo "Recorded $(dur "$out") s (target about $target s)."
    read -r -p "Enter = keep and continue · p = play it back · r = record again " a
    if [ "$a" = "p" ]; then
      afplay "$out" || true
      read -r -p "Enter = keep · r = record again " a
    fi
    [ "$a" = "r" ] && continue
    break
  done
done 3<<<"$SCENES"

echo
count="$(find "$VOICE_DIR" -name "*.wav" | wc -l | tr -d ' ')"
if [ "$count" -lt "$TOTAL" ]; then
  echo "$count of $TOTAL scenes recorded. Run this again to record the rest."
  exit 0
fi
read -r -p "All $TOTAL scenes recorded. Build the video with your voice now? [Y/n] " a || exit 0
[ "$a" = "n" ] || build
