# Planproof demo video: recording checklist

## A. Automated recording (already produced)

The captioned recording uses the real screens: the live demo as judge, public GitHub, and title cards. The narration is a synthetic voice.

```bash
cd ~/Desktop/Sohaibs/LabAgentStack48/planproof
bash submission/video/build-video.sh
```

**Steps it runs:**
1. Renders the narration for each scene with macOS `say` (voice: Samantha).
2. Records each scene with Chrome through Playwright. Each scene lasts as long as its narration, and the captions are drawn onto the page.
3. Joins the scenes and the narration with `ffmpeg`, and writes `submission/PLANPROOF_DEMO.mp4` (H.264 + AAC, 1920×1080).

**Requirements:**
- `.planproof/production.env`, so it can sign in as the judge. The key is never printed or shown on screen.
- `ffmpeg`, Chrome, and the demo running (`scripts/demo-status.sh`).

## B. Recommended: replace the synthetic voice with your own (about 15–20 minutes)

A human voice scores better on Presentation. You record **one short clip per scene** (12 in all). Each scene's picture is held until you finish speaking, so a slower pace never drifts out of sync.

1. **Set up:**
   - sit somewhere quiet, about a hand's width from the laptop;
   - the recorder uses the **MacBook's built-in mic** (Bluetooth earbud mics sound muffled);
   - the first recording makes macOS ask whether your terminal app may use the microphone: click **Allow**.
2. **Run the recorder** in your own Terminal:

   ```bash
   bash submission/video/record-voice.sh
   ```

   For each scene it shows the text and a target length:
   - **Enter** starts recording;
   - **Enter** again stops it;
   - then **p** plays it back, **r** records it again, and **Enter** keeps it and moves on.

   Pauses before and after you speak are trimmed automatically. You can quit with **q** at any time; running the recorder again resumes from the first scene not yet recorded.
3. **Redo a scene** later with `bash submission/video/record-voice.sh --redo 5`. When you have recorded all 12, the recorder offers to build the video. To build it again yourself, run `bash submission/video/record-voice.sh --build`.
4. **Output:** the result **replaces** `submission/PLANPROOF_DEMO.mp4`. The synthetic version stays in git history (`git checkout HEAD -- submission/PLANPROOF_DEMO.mp4` brings it back). Your clips stay in `submission/video/voice/`, which git ignores.
5. **Watch the whole file once.** Check:
   - the captions match what you say;
   - no secret is visible;
   - the length is under 3:00.

**Tips:**
- Read the text as written. It matches the captions and makes only claims the repository backs up.
- Smile slightly and slow down: about 2.5 words a second sounds natural.

## B2. Alternative: add your voice in a video editor

`submission/PLANPROOF_DEMO_NO_VOICE.mp4` is the same walkthrough with no voice:
- **Format:** 2:40, 1920×1080, captions burned in, silent audio track.
- **Pacing:** about 2.3 words a second, so a relaxed human read fits.
- **Rebuild:** `bash submission/video/build-video.sh --no-voice`.

To add your voice:
1. Open the video in CapCut, iMovie, DaVinci Resolve or Descript.
2. Record your voiceover. `submission/video/VOICEOVER_TIMINGS.md` gives each scene's start time and the exact line to read.
3. **Optional:** import `submission/PLANPROOF_DEMO_NO_VOICE.srt` as a read-along guide. Delete that track before export, because the captions are already in the picture.
4. If a line runs long, extend that scene with a freeze frame.
5. Export as MP4 (H.264, 1080p) and watch it once before uploading.

## C. Optional live segment (only if you want to show Claude Code live)

1. `npm run dev` locally, with `.env` set up as in the README.
2. Start a screen recording: **Cmd+Shift+5 → Record Selected Portion**.
3. Run `claude --mcp-config .planproof/claude-mcp.json` with the prompt from `docs/DEMO_SCRIPT.md`.
4. This makes **real** GitHub writes on `acme-notes`. Only approve the harmless comments, never the close.
5. Cut it in as scene 3 instead of the recorded transcript, and say it is live.

## D. Before uploading

- [ ] Duration under 5:00 (target 2:30–3:00): `ffprobe -v error -show_entries format=duration -of csv=p=0 submission/PLANPROOF_DEMO.mp4`
- [ ] File size under 300 MB.
- [ ] Plays in QuickTime from start to finish; audio is in sync.
- [ ] Captions are readable on a laptop screen.
- [ ] No keys, cookies or private URLs on screen. The demo URL is public on purpose.
- [ ] The recorded run is labelled "Recorded".
- [ ] Upload: use the form's video upload if offered. Otherwise upload to YouTube as **Unlisted** and paste the link.
