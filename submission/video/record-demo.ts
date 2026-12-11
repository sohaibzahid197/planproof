// Records the Planproof demo video from REAL screens: the public deployment as the read-only
// judge, public GitHub, and title cards (submission/video/cards.html). Narration is synthesised
// with macOS `say` (replaceable with your own voice: submission/video/record-voice.sh).
// No writes are performed anywhere. The judge key is read from the environment and never shown.
//
//   node --env-file=.planproof/production.env submission/video/record-demo.ts <base-url>
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright-core';
import { judgeState, RECORDED_SESSION as SID } from '../tools/judge-session.ts';
import { assemble } from './assemble.ts';

const base = process.argv[2];
if (!base) throw new Error('usage: record-demo.ts <base-url> [--no-voice]');
// --no-voice: a voice-free cut paced for a human narrator (about 2.3 words a second plus a breath),
// with a silent audio track, for adding your own voiceover in a video editor.
const NO_VOICE = process.argv.includes('--no-voice');
const work = resolve(NO_VOICE ? 'submission/video/.work-novoice' : 'submission/video/.work');
rmSync(work, { recursive: true, force: true });
mkdirSync(`${work}/aud`, { recursive: true });
mkdirSync(`${work}/raw`, { recursive: true });
const cards = pathToFileURL(resolve('submission/video/cards.html')).href;
const W = 1440;
const H = 810;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

// ---- the real agent transcript (recorded run, Dec 11) ----
function transcriptLines(): { cls: string; text: string }[] {
  const file = 'docs/evidence/acceptance-2026-12-11T18-19-17-998Z/claude-transcript.jsonl';
  const uses = new Map<string, { name: string; input: Record<string, unknown> }>();
  const out: { cls: string; text: string }[] = [];
  const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  let texts = 0;
  for (const raw of readFileSync(file, 'utf8').split('\n')) {
    let m: any;
    try {
      m = JSON.parse(raw);
    } catch {
      continue;
    }
    const content = Array.isArray(m?.message?.content) ? m.message.content : [];
    for (const c of content) {
      if (c.type === 'tool_use') {
        const name = String(c.name).replace('mcp__planproof__', '');
        uses.set(c.id, { name, input: c.input });
        const i = c.input ?? {};
        const show =
          name === 'issue_read' && i.method === 'get' ? `issue_read #${i.issue_number}`
          : name === 'add_issue_comment' ? `add_issue_comment #${i.issue_number} "${short(String(i.body), 60)}"`
          : name === 'issue_write' ? `issue_write #${i.issue_number} state=${i.state} (${i.state_reason})`
          : name === 'planproof_submit_plan' ? 'planproof_submit_plan'
          : '';
        if (show) out.push({ cls: 'call', text: `▸ ${show}` });
      }
      if (c.type === 'tool_result') {
        const u = uses.get(c.tool_use_id);
        const txt = typeof c.content === 'string' ? c.content : (c.content ?? []).map((x: any) => x.text ?? '').join('');
        if (!u) continue;
        if (u.name === 'issue_read' && u.input.method === 'get') {
          try {
            const j = JSON.parse(txt);
            out.push({ cls: 'read', text: `  ← #${j.number} "${short(String(j.title), 48)}" (${String(j.state).toLowerCase()}) · live read` });
          } catch {}
        }
        const planned = /^\[PLANNED[^\]]*\]/.exec(txt.trim());
        if (planned) out.push({ cls: 'planned', text: `  ← ${short(planned[0], 190)}` });
        if (u.name === 'planproof_submit_plan') out.push({ cls: 'ok', text: `  ← ${short(txt, 120)}` });
      }
      if (c.type === 'text' && m.type === 'assistant' && texts === 0 && /approve/i.test(c.text)) {
        texts++;
        out.push({ cls: 'text', text: `Claude: “${c.text.trim()}”` });
      }
    }
  }
  return out;
}

// ---- scenes ----
type Scene = { id: string; caption: string; say: string; run: (p: Page, ms: number) => Promise<void> };
async function caption(p: Page, text: string) {
  await p.evaluate((t) => {
    let el = document.getElementById('pp-cap');
    if (!el) {
      el = document.createElement('div');
      el.id = 'pp-cap';
      Object.assign(el.style, { position: 'fixed', left: '50%', bottom: '26px', transform: 'translateX(-50%)', zIndex: '2147483647', maxWidth: '1240px', padding: '12px 22px', borderRadius: '12px', background: 'rgba(5,8,15,0.88)', border: '1px solid #2e3e60', color: '#e6ebf5', font: '600 22px -apple-system, BlinkMacSystemFont, sans-serif', textAlign: 'center', boxShadow: '0 10px 30px rgba(0,0,0,0.5)', pointerEvents: 'none' });
      document.body.appendChild(el);
    }
    el.textContent = t;
  }, text);
}
async function card(p: Page, id: string) {
  await p.goto(`${cards}#${id}`);
  await p.evaluate(() => document.fonts.ready);
}
async function app(p: Page, hash: string, wait: string) {
  await p.goto(`${base}/${hash}`);
  await p.waitForSelector(`text=${wait}`, { timeout: 30000 });
  await p.waitForTimeout(700);
}
const smoothTo = (p: Page, selectorText: string) =>
  p.getByText(selectorText).first().evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));

const scenes: Scene[] = [
  { id: 'title', caption: 'Planproof — Plan it. Approve it. Prove it.', say: 'An AI agent can read your repository and propose changes in seconds. But should it be allowed to carry out every change on its own authority?', run: async () => {} },
  { id: 'problem', caption: 'Agents act. Who authorised it, and did it really happen?', say: "Today, agents either hold a write token, or a human clicks allow on one call at a time. Nothing checks that the world didn't change after the click, and logs can be edited. Planproof draws a hard line between what an agent intends, and what is authorised.", run: async () => {} },
  {
    id: 'agent',
    caption: 'Recorded real run: the agent has no GitHub token — every write becomes a plan step',
    say: 'Here is a real run, recorded on December eleventh. Claude Code is connected only to Planproof, and holds no GitHub token. It reads the issues live. When it tries to comment on two issues, and close security issue number five, nothing is sent. Each change becomes a plan step. Claude itself notes that no tool lets it approve its own changes.',
    run: async (p, ms) => {
      const n = await p.locator('#term .l').count();
      for (let i = 0; i < n; i++) {
        await p.evaluate((k) => document.querySelectorAll('#term .l')[k]!.classList.add('show'), i);
        await sleep((ms * 0.9) / n);
      }
    },
  },
  { id: 'overview', caption: 'Live console · read-only judge view', say: 'This is the live console, signed in as a read-only judge.', run: async () => {} },
  {
    id: 'review',
    caption: 'Closing a security issue is critical: it needs separate confirmation',
    say: 'The reviewer sees the whole plan in one place: every operation, its risk, and its before and after. Closing issue five touches a security issue, so policy marks it critical. It is never pre-selected, and needs its own confirmation.',
    run: async (p, ms) => {
      await sleep(ms * 0.3);
      await p.locator('.op', { hasText: 'close issue #5' }).first().evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    },
  },
  {
    id: 'execution',
    caption: 'Signed approval: names the reviewer, bound to this plan and GitHub state, expires',
    say: "The reviewer approved the two comments, and withheld the close. The approval is signed, names the reviewer, is bound to this exact plan and to GitHub's state, and expires after thirty minutes.",
    run: async () => {},
  },
  { id: 'selfapproval', caption: 'The agent cannot approve its own plan — the server refuses', say: 'And the agent has no way to approve anything. The server refuses it.', run: async () => {} },
  {
    id: 'verification',
    caption: 'Read back from GitHub by real ID, through a separate read-only token',
    say: "Planproof's own executor ran only the approved steps, then read each one back from GitHub, through a separate read-only token, matching it by its real ID.",
    run: async (p, ms) => {
      await sleep(ms * 0.45);
      await smoothTo(p, 'Not executed');
    },
  },
  { id: 'gh14', caption: 'Live GitHub: the approved comment exists', say: 'On GitHub, the approved comment is there.', run: async () => {} },
  { id: 'gh5', caption: 'Live GitHub: the withheld close never happened — #5 is still open', say: 'And issue number five is still open.', run: async () => {} },
  {
    id: 'proof',
    caption: 'Signed proof verified in your browser · a tampered copy is rejected',
    say: 'Everything is sealed in a hash chain with signatures. Anyone can verify it in the browser, from the command line, or through the API, against the published key. Change a single event, and verification fails.',
    run: async (p, ms) => {
      await smoothTo(p, 'Hash chain (recomputed in this browser)');
      await sleep(ms * 0.55);
      await p.locator('button', { hasText: 'Tamper with a local copy' }).click();
      await p.waitForSelector('text=Tampered copy rejected', { timeout: 15000 });
      await smoothTo(p, 'Tampered copy rejected');
    },
  },
  { id: 'closing', caption: 'Planproof — Plan it. Approve it. Prove it.', say: 'AI agents should be able to act. But real-world actions must remain authorised, verifiable, and accountable. Planproof. Plan it. Approve it. Prove it.', run: async () => {} },
];
// Title cards carry their own text; captions are drawn only on real product and GitHub screens (and the transcript).
const CARD_SCENES = new Set(['title', 'problem', 'selfapproval', 'closing']);
// How each scene is loaded (off the clock; the loading frames are cut out).
const load: Record<string, (p: Page) => Promise<void>> = {
  title: (p) => card(p, 'title'),
  problem: (p) => card(p, 'problem'),
  agent: async (p) => {
    await card(p, 'agent');
    await p.evaluate((lines) => {
      const t = document.getElementById('term')!;
      for (const l of lines) {
        const d = document.createElement('div');
        d.className = `l ${l.cls}`;
        d.textContent = l.text;
        t.appendChild(d);
      }
    }, transcriptLines());
  },
  overview: (p) => app(p, '#/', 'Agent sessions'),
  review: (p) => app(p, `#/sessions/${SID}/review`, 'Recorded demonstration (not live).'),
  execution: (p) => app(p, `#/sessions/${SID}/execution`, 'Signed approval'),
  selfapproval: (p) => card(p, 'selfapproval'),
  verification: async (p) => {
    await app(p, `#/sessions/${SID}/verification`, 'approved operation');
    await smoothTo(p, 'approved operation');
  },
  gh14: async (p) => {
    await p.goto('https://github.com/sohaibzahid197/acme-notes/issues/14#issuecomment-7630405709', { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(3500);
  },
  gh5: async (p) => {
    await p.goto('https://github.com/sohaibzahid197/acme-notes/issues/5', { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(3000);
  },
  proof: async (p) => {
    await app(p, `#/sessions/${SID}/proof`, 'Download signed proof');
    await p.waitForFunction(() => /intact/i.test(document.body.innerText), undefined, { timeout: 20000 });
  },
  closing: (p) => card(p, 'closing'),
};

// 1. Narration
const dur: number[] = [];
scenes.forEach((s, i) => {
  if (NO_VOICE) {
    const d = Math.max(3, s.say.split(/\s+/).length / 2.3 + 0.8);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', d.toFixed(3), `${work}/aud/${String(i).padStart(2, '0')}.wav`]);
    dur.push(d);
    return;
  }
  const f = `${work}/aud/${String(i).padStart(2, '0')}.aiff`;
  execFileSync('say', ['-v', 'Samantha', '-r', '168', '-o', f, s.say]);
  dur.push(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString()));
});

// 2. Screens
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const marks: [number, number][] = [];
try {
  const ctx = await browser.newContext({ storageState: await judgeState(browser, base), viewport: { width: W, height: H }, colorScheme: 'dark', recordVideo: { dir: `${work}/raw`, size: { width: W, height: H } } });
  const page = await ctx.newPage();
  const t0 = Date.now();
  for (const [i, s] of scenes.entries()) {
    await load[s.id]!(page);
    if (!CARD_SCENES.has(s.id)) await caption(page, s.caption);
    await sleep(350);
    const start = (Date.now() - t0) / 1000;
    const ms = (dur[i]! + 0.7) * 1000;
    const began = Date.now();
    await s.run(page, ms);
    await sleep(ms - (Date.now() - began));
    marks.push([start, (Date.now() - t0) / 1000]);
    console.log(`scene ${s.id}: ${(marks.at(-1)![1] - start).toFixed(1)} s`);
  }
  await ctx.close();
} finally {
  await browser.close();
}
// 3. Save where each scene sits in the raw capture, then cut and narrate it (assemble.ts).
writeFileSync(`${work}/marks.json`, JSON.stringify({ scenes: scenes.map((s, i) => ({ id: s.id, start: marks[i]![0], end: marks[i]![1], narration: s.say, caption: s.caption })) }, null, 2));
const outFile = resolve(NO_VOICE ? 'submission/PLANPROOF_DEMO_NO_VOICE.mp4' : 'submission/PLANPROOF_DEMO.mp4');
assemble(`${work}/aud`, outFile, { clean: false, work, silent: NO_VOICE });
if (NO_VOICE) writeVoiceoverGuide(scenes, marks);

// A timed script to read along to in the editor: a Markdown sheet and an SRT you can import as a
// guide track (delete it before export if you don't want it shown).
function writeVoiceoverGuide(list: Scene[], m: [number, number][]) {
  const tc = (t: number, srt = false) => {
    const h = Math.floor(t / 3600), mi = Math.floor((t % 3600) / 60), se = Math.floor(t % 60), ms = Math.round((t % 1) * 1000);
    return srt ? `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:${String(se).padStart(2, '0')},${String(ms).padStart(3, '0')}` : `${mi}:${String(se).padStart(2, '0')}.${Math.floor(ms / 100)}`;
  };
  let t = 0;
  const rows: string[] = [];
  const srt: string[] = [];
  list.forEach((s, i) => {
    const len = m[i]![1] - m[i]![0];
    rows.push(`| ${i + 1} | ${tc(t)} – ${tc(t + len)} | ${len.toFixed(1)} s | ${s.caption} | ${s.say} |`);
    srt.push(`${i + 1}\n${tc(t + 0.25, true)} --> ${tc(t + len - 0.2, true)}\n${s.say}\n`);
    t += len;
  });
  writeFileSync('submission/PLANPROOF_DEMO_NO_VOICE.srt', srt.join('\n'));
  writeFileSync('submission/video/VOICEOVER_TIMINGS.md', `# Voiceover timings for PLANPROOF_DEMO_NO_VOICE.mp4

Generated by \`submission/video/record-demo.ts --no-voice\`. Total length: ${tc(t)}.

- The video has captions burned in and a silent audio track. Add your voice in any editor
  (CapCut, iMovie, DaVinci Resolve, Descript).
- Each scene is paced at about 2.3 words a second. Start each line on the scene's start time.
- If you run long, extend that scene in the editor (freeze frame); if you are early, leave the pause.
- \`submission/PLANPROOF_DEMO_NO_VOICE.srt\` holds the same lines with these timings. Import it as a
  read-along guide, and remove it before export (the captions are already in the picture).

| # | Time | Length | On-screen caption | Read this |
|---|---|---|---|---|
${rows.join('\n')}
`);
  console.log('wrote submission/video/VOICEOVER_TIMINGS.md and submission/PLANPROOF_DEMO_NO_VOICE.srt');
}
