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

## B. Recommended: replace the synthetic voice with your own (about 20 minutes)

A human voice scores better on Presentation.

1. Open `submission/VIDEO_SCRIPT.md` and read the Narration column aloud. Record it in QuickTime (**File → New Audio Recording**) or with your phone, in a quiet room, keeping each scene's line within its time window. Save it as `submission/video/my-voice.m4a`.
2. Run:

   ```bash
   bash submission/video/build-video.sh --voice submission/video/my-voice.m4a
   ```

   This keeps the recorded screens and swaps in your audio.
3. Watch the whole file once. Check:
   - the captions match what you say;
   - no secret is visible;
   - the length is under 3:00.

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
