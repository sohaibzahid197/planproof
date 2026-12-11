// Builds submission/PLANPROOF_PRESENTATION.pptx from the rendered slide images, with speaker notes.
// The editable design source is submission/source/slides.html (re-render with render-assets.ts).
// Needs pptxgenjs: NODE_PATH=<dir with node_modules> node submission/tools/build-pptx.cjs
const pptxgen = require('pptxgenjs');
const { readdirSync } = require('node:fs');
const { join, resolve } = require('node:path');

const dir = resolve('submission/assets/slides');
const notes = [
  'Planproof: plan it, approve it, prove it. A safety and accountability layer between AI agents and real systems.',
  'Agents act faster than humans can supervise: they hold write tokens, humans approve one call at a time, and "done" is often unverified.',
  'Planproof draws a hard line: the agent can read and propose, but cannot approve, execute, hold the write token or rewrite the record.',
  'Architecture: MCP planning path with a read-only token; signed human approval; deterministic executor with the only write token; read-back verifier; signed ledger.',
  'Approval is signed, names the reviewer, is bound to the exact plan hash and to GitHub state, expires in 30 minutes; critical steps need separate confirmation. Screenshot from the real Dec 11 run.',
  'Enforced on the server: MCP-native with no approve tool, permission separation, stale-state checks, safe retries, replay protection, adversarial tests.',
  'Verification by real GitHub ID; claim audit of the agent report; hash chain plus Ed25519 signatures; verify in browser, CLI or API; tampering is rejected (live judge view).',
  'Real run on Dec 11: Claude Code proposed closing a security issue; the human withheld it; only the two approved comments ran and were verified; #5 is still open. Results are dated.',
  'Compared with per-call prompts and after-the-fact checks. Applications: software teams, DevOps, sensitive workflows. GitHub only today.',
  'AI agents should be able to act, but real-world actions must remain authorised, verifiable and accountable.',
];

const pres = new pptxgen();
pres.layout = 'LAYOUT_16x9';
pres.title = 'Planproof: Plan it. Approve it. Prove it.';
pres.author = 'Planproof';
const files = readdirSync(dir).filter((f) => /^slide-\d+\.png$/.test(f)).sort();
files.forEach((f, i) => {
  const slide = pres.addSlide();
  slide.background = { color: '070B14' };
  slide.addImage({ path: join(dir, f), x: 0, y: 0, w: 10, h: 5.625, altText: `Slide ${i + 1}: ${notes[i] ?? ''}` });
  if (notes[i]) slide.addNotes(notes[i]);
});
pres.writeFile({ fileName: resolve('submission/PLANPROOF_PRESENTATION.pptx') }).then((f) => console.log('wrote', f, `(${files.length} slides)`));
