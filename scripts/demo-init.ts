// Prepare the local zero-cost demo: assemble .planproof/demo/secrets.env (mode 0600, git-ignored)
// from .env (GitHub tokens, signing key, Anthropic key) and .planproof/production.env (agent,
// reviewer, judge keys; generated fresh if missing). Never prints a secret value.
// Usage: node scripts/demo-init.ts [--force]

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { AGENT_PREFIX, newSecret, REVIEWER_PREFIX, VIEWER_PREFIX } from '../src/gateway/auth.ts';

const DEMO = '.planproof/demo';
const OUT = `${DEMO}/secrets.env`;
const force = process.argv.includes('--force');
mkdirSync(`${DEMO}/data`, { recursive: true });
chmodSync(DEMO, 0o700);

if (!existsSync('.planproof/production.env')) {
  const lines = [`PLANPROOF_AGENT_KEYS=claude:${newSecret(AGENT_PREFIX)}`, `PLANPROOF_REVIEWERS=sohaib:${newSecret(REVIEWER_PREFIX)}`, `PLANPROOF_VIEWERS=judge:${newSecret(VIEWER_PREFIX)}`];
  writeFileSync('.planproof/production.env', lines.join('\n') + '\n', { mode: 0o600 });
  console.log('created .planproof/production.env (fresh agent, reviewer and judge keys; not printed)');
}
if (existsSync(OUT) && !force) {
  console.log(`${OUT} exists (use --force to rebuild it)`);
  process.exit(0);
}
const parse = (f: string) => {
  const m = new Map<string, string>();
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const i = line.indexOf('=');
    if (i > 0 && !line.trimStart().startsWith('#')) m.set(line.slice(0, i).trim(), line.slice(i + 1).trim());
  }
  return m;
};
const env = parse('.env');
const prod = parse('.planproof/production.env');
const want: [string, Map<string, string>][] = [
  ['GITHUB_PAT', env],
  ['GITHUB_READ_PAT', env],
  ['PLANPROOF_SIGNING_KEY', env],
  ['ANTHROPIC_API_KEY', env],
  ['PLANPROOF_AGENT_KEYS', prod],
  ['PLANPROOF_REVIEWERS', prod],
  ['PLANPROOF_VIEWERS', prod],
];
const missing = want.filter(([k, src]) => !src.get(k)).map(([k]) => k);
if (missing.filter((k) => k !== 'ANTHROPIC_API_KEY').length) {
  console.error(`missing in .env/.planproof/production.env: ${missing.join(', ')}`);
  process.exit(1);
}
const out = want.filter(([k, src]) => src.get(k)).map(([k, src]) => `${k}=${src.get(k)}`);
writeFileSync(OUT, out.join('\n') + '\n', { mode: 0o600 });
chmodSync(OUT, 0o600);
console.log(`wrote ${OUT}: ${out.length} secrets (${want.filter(([k, s]) => s.get(k)).map(([k]) => k).join(', ')}); values not printed`);
