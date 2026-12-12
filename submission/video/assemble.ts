// Cuts the recorded screen capture (submission/video/.work) into scenes and lays one narration clip
// over each. A scene is stretched (last frame held) when its narration is longer than the screen
// time, so a slower human voice never drifts out of sync. Clips are matched by number prefix:
// "00-title.wav" or "00.aiff" both narrate scene 0.
//
//   node submission/video/assemble.ts --audio-dir submission/video/voice [--out file.mp4]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const WORK = resolve('submission/video/.work');
// The opening title scene shows the submission cover (designed image) when it exists.
export const COVER = resolve('submission/PLANPROOF_COVER.png');
export type Mark = { id: string; start: number; end: number; narration: string; caption: string };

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
  const trimSilence = 'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08,areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.15,areverse';
  const missing: string[] = [];
  const clips = scenes.map((s, i) => {
    const n = String(i).padStart(2, '0');
    const src = files.find((f) => f.startsWith(`${n}-`) || f.startsWith(`${n}.`));
    if (!src) {
      missing.push(`${n}-${s.id}`);
      return { file: '', dur: 0 };
    }
    const file = `${prep}/${n}.wav`;
    const filters = ['aresample=48000', 'pan=mono|c0=c0', ...(opts.clean ? ['highpass=f=80', trimSilence] : [])];
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(audioDir, src), '-af', filters.join(','), file]);
    return { file, dur: probe(file) };
  });
  if (missing.length) throw new Error(`no narration clip for: ${missing.join(', ')} (in ${audioDir})`);

  // 2. Scene length = the screen time, or the narration plus a short breath, whichever is longer.
  const LEAD = 0.25;
  const TAIL = 0.45;
  const args = ['-y', '-loglevel', 'error', '-i', raw];
  clips.forEach((c) => args.push('-i', c.file));
  const lens = scenes.map((s, i) => Math.max(s.end - s.start, LEAD + clips[i]!.dur + TAIL));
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
    total += len;
    if (cover && i === titleIdx) {
      // Cover image instead of the HTML title card: fades in from black, then holds.
      parts.push(`[${coverInput}:v]scale=1920:1080:flags=lanczos,setsar=1,fps=30,format=yuv420p,fade=t=in:st=0:d=0.6,trim=duration=${len.toFixed(3)}[v${i}]`);
    } else parts.push(`[0:v]trim=start=${s.start.toFixed(3)}:end=${s.end.toFixed(3)},setpts=PTS-STARTPTS,fps=30${hold > 0.01 ? `,tpad=stop_mode=clone:stop_duration=${hold.toFixed(3)}` : ''},scale=1920:1080:flags=lanczos,format=yuv420p[v${i}]`);
    parts.push(`[${i + 1}:a]adelay=${LEAD * 1000}|${LEAD * 1000},apad,atrim=0:${len.toFixed(3)},asetpts=PTS-STARTPTS[a${i}]`);
    labels.push(`[v${i}][a${i}]`);
    console.log(`${String(i).padStart(2, '0')} ${s.id.padEnd(13)} narration ${clips[i]!.dur.toFixed(1).padStart(5)} s  screen ${screen.toFixed(1).padStart(5)} s${hold > 0.01 ? `  (+${hold.toFixed(1)} s held)` : ''}`);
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
