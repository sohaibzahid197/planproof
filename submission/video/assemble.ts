// Cuts the recorded screen capture (submission/video/.work) into scenes and lays one narration clip
// over each. A scene is stretched (last frame held) when its narration is longer than the screen
// time, so a slower human voice never drifts out of sync. Clips are matched by number prefix:
// "00-title.wav" or "00.aiff" both narrate scene 0.
//
//   node submission/video/assemble.ts --audio-dir submission/video/voice [--out file.mp4]
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const WORK = resolve('submission/video/.work');
// The opening title scene shows the submission cover (designed image) when it exists.
export const COVER = resolve('submission/PLANPROOF_COVER.png');
export type Mark = { id: string; start: number; end: number; narration: string; caption: string };

function parseSpan(log: string, total: number): [number, number] {
  const ev = [...log.matchAll(/silence_(start|end): ([0-9.]+)/g)].map((m) => ({ k: m[1], t: Number(m[2]) }));
  let a = 0;
  let b = total;
  if (ev[0]?.k === 'start' && ev[0].t < 0.05 && ev[1]?.k === 'end') a = ev[1].t;
  const lastStart = [...ev].reverse().find((e) => e.k === 'start');
  const lastEnd = [...ev].reverse().find((e) => e.k === 'end');
  // A trailing silence has no end, or ends within 0.6 s of the end of the file (the click of
  // stopping the recorder can follow it).
  if (lastStart && lastStart.t > a && (!lastEnd || lastEnd.t < lastStart.t || lastEnd.t > total - 0.6)) b = lastStart.t;
  return [a, Math.max(b, a + 0.2)];
}

const probe = (f: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());

export function assemble(audioDir: string, outFile: string, opts: { clean: boolean; work?: string; silent?: boolean; cover?: string | null }) {
  const WORK_DIR = opts.work ?? WORK;
  const cover = opts.cover === null ? undefined : (opts.cover ?? (existsSync(COVER) ? COVER : undefined));
  const { scenes } = JSON.parse(readFileSync(`${WORK_DIR}/marks.json`, 'utf8')) as { scenes: Mark[] };
  const raw = join(`${WORK_DIR}/raw`, readdirSync(`${WORK_DIR}/raw`).find((f) => f.endsWith('.webm'))!);
  const files = readdirSync(audioDir).filter((f) => /\.(wav|aiff|m4a|mp3|caf|aac|ogg|opus|webm|mp4)$/i.test(f));
  const prep = `${WORK_DIR}/prep`;
  rmSync(prep, { recursive: true, force: true });
  mkdirSync(prep, { recursive: true });

  // 1. Normalise each clip: mono 48 kHz; for a human recording also cut the silence at both ends
  //    (the pause before and after pressing Enter) and remove low rumble.
  // Speech span: from the end of the leading silence to the start of the trailing silence, as
  // found by silencedetect (pauses of 0.3 s or more below -42 dB). Short clicks are ignored, and
  // nothing inside the span is ever removed.
  const speechSpan = (f: string): [number, number] => {
    const total = probe(f);
    const log = spawnSync('ffmpeg', ['-hide_banner', '-i', f, '-af', 'highpass=f=80,silencedetect=n=-42dB:d=0.3', '-f', 'null', '-']).stderr.toString();
    return parseSpan(log, total);
  };
  const missing: string[] = [];
  const clips = scenes.map((s, i) => {
    const n = String(i).padStart(2, '0');
    const src = files.find((f) => f.startsWith(`${n}-`) || f.startsWith(`${n}.`));
    if (!src) {
      missing.push(`${n}-${s.id}`);
      return { file: '', dur: 0 };
    }
    const file = `${prep}/${n}.wav`;
    let trim: string[] = [];
    if (opts.clean) {
      const [a, b] = speechSpan(join(audioDir, src));
      trim = ['highpass=f=80', `atrim=start=${Math.max(0, a - 0.12).toFixed(3)}:end=${(b + 0.25).toFixed(3)}`, 'asetpts=PTS-STARTPTS'];
    }
    const filters = ['aresample=48000', 'pan=mono|c0=c0', ...trim];
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(audioDir, src), '-af', filters.join(','), file]);
    return { file, dur: probe(file) };
  });
  if (missing.length) throw new Error(`no narration clip for: ${missing.join(', ')} (in ${audioDir})`);

  // 2. Scene length = the screen time, or the narration plus a short breath, whichever is longer.
  const LEAD = 0.25;
  const TAIL = 0.45;
  const args = ['-y', '-loglevel', 'error', '-i', raw];
  clips.forEach((c) => args.push('-i', c.file));
  // With a human voice, a scene whose screen time runs well past the narration is played a little
  // faster (at most 1.35x) so there is no long dead air; nothing on screen is skipped.
  const MAX_SPEED = 1.35;
  const lens = scenes.map((s, i) => {
    const screen = s.end - s.start;
    const need = LEAD + clips[i]!.dur + TAIL;
    if (opts.clean && screen > need + 1.5) return Math.max(need + 0.6, screen / MAX_SPEED);
    return Math.max(screen, need);
  });
  const titleIdx = scenes.findIndex((s) => s.id === 'title');
  const coverInput = clips.length + 1;
  if (cover && titleIdx >= 0) args.push('-loop', '1', '-framerate', '30', '-t', lens[titleIdx]!.toFixed(3), '-i', cover);
  const parts: string[] = [];
  const labels: string[] = [];
  let total = 0;
  scenes.forEach((s, i) => {
    const screen = s.end - s.start;
    const len = lens[i]!;
    const hold = len - screen;
    const speed = len < screen - 0.01 ? screen / len : 1;
    total += len;
    if (cover && i === titleIdx) {
      // Cover image instead of the HTML title card: fades in from black, then holds.
      parts.push(`[${coverInput}:v]scale=1920:1080:flags=lanczos,setsar=1,fps=30,format=yuv420p,fade=t=in:st=0:d=0.6,trim=duration=${len.toFixed(3)}[v${i}]`);
    } else parts.push(`[0:v]trim=start=${s.start.toFixed(3)}:end=${s.end.toFixed(3)},setpts=${speed > 1 ? `(PTS-STARTPTS)/${speed.toFixed(4)}` : 'PTS-STARTPTS'},fps=30${hold > 0.01 ? `,tpad=stop_mode=clone:stop_duration=${hold.toFixed(3)}` : ''},scale=1920:1080:flags=lanczos,format=yuv420p[v${i}]`);
    parts.push(`[${i + 1}:a]adelay=${LEAD * 1000}|${LEAD * 1000},apad,atrim=0:${len.toFixed(3)},asetpts=PTS-STARTPTS[a${i}]`);
    labels.push(`[v${i}][a${i}]`);
    console.log(`${String(i).padStart(2, '0')} ${s.id.padEnd(13)} narration ${clips[i]!.dur.toFixed(1).padStart(5)} s  screen ${screen.toFixed(1).padStart(5)} s${hold > 0.01 ? `  (+${hold.toFixed(1)} s held)` : ''}${speed > 1 ? `  (played at ${speed.toFixed(2)}x)` : ''}`);
  });
  // Even out loudness across the whole track (broadcast-style target, no clipping). A silent
  // track (the no-voice cut, for adding a voiceover in an editor) is left as it is.
  parts.push(`${labels.join('')}concat=n=${scenes.length}:v=1:a=1[v][acat]`, opts.silent ? '[acat]anull[a]' : '[acat]loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[a]');
  args.push('-filter_complex', parts.join(';'), '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', outFile);
  execFileSync('ffmpeg', args, { stdio: 'inherit' });
  console.log(`wrote ${outFile} (${Math.floor(total / 60)}:${String(Math.round(total % 60)).padStart(2, '0')})`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve('submission/video/assemble.ts')) {
  const arg = (name: string) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const dir = arg('--audio-dir');
  if (!dir) throw new Error('usage: assemble.ts --audio-dir <dir> [--out file.mp4] [--raw-audio] [--work dir] [--silent] [--no-cover]');
  assemble(resolve(dir), resolve(arg('--out') ?? 'submission/PLANPROOF_DEMO.mp4'), {
    clean: !process.argv.includes('--raw-audio'),
    work: arg('--work') ? resolve(arg('--work')!) : undefined,
    silent: process.argv.includes('--silent'),
    cover: process.argv.includes('--no-cover') ? null : undefined,
  });
}
