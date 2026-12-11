// Seed (or re-seed) a sandbox repo with the demo data.
// Usage: node scripts/seed-sandbox.ts <owner>/<repo> [--create]
// Token: GITHUB_SEED_TOKEN, or falls back to `gh auth token` (never printed).

import { execFileSync } from 'node:child_process';
import { FILES, FIX_PRS, ISSUES, LABELS, SANDBOX_NOTE } from './seed-data.ts';

const [target, ...flags] = process.argv.slice(2);
if (!target || !target.includes('/')) {
  console.error('usage: node scripts/seed-sandbox.ts <owner>/<repo> [--create]');
  process.exit(1);
}
const [owner, repo] = target.split('/') as [string, string];
const token = process.env.GITHUB_SEED_TOKEN || execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();

async function gh(method: string, path: string, body?: unknown, allow404 = false): Promise<any> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`https://api.github.com${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'content-type': 'application/json',
        'user-agent': 'planproof-seed',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 404 && allow404) return null;
    // 405 "Base branch was modified": GitHub needs a moment after the previous merge.
    if (res.status === 403 || res.status === 405 || res.status === 429 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      continue;
    }
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${await res.text()}`);
    return res.status === 204 ? null : res.json();
  }
  throw new Error(`${method} ${path} failed after retries`);
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

async function main() {
  if (flags.includes('--create')) {
    const existing = await gh('GET', `/repos/${owner}/${repo}`, undefined, true);
    if (!existing) {
      await gh('POST', '/user/repos', {
        name: repo,
        description: 'Seeded demo sandbox for Planproof. All issues and PRs are test data.',
        private: false,
        has_issues: true,
        auto_init: false,
      });
      console.log(`created ${owner}/${repo}`);
    }
  }

  // Files on main (first file creates the branch).
  for (const [path, content] of Object.entries(FILES)) {
    const cur = await gh('GET', `/repos/${owner}/${repo}/contents/${path}`, undefined, true);
    await gh('PUT', `/repos/${owner}/${repo}/contents/${path}`, {
      message: `seed: ${path}`,
      content: b64(content),
      branch: 'main',
      ...(cur?.sha ? { sha: cur.sha } : {}),
    });
  }
  console.log('files seeded on main');

  // release/2.0 from main.
  const mainRef = await gh('GET', `/repos/${owner}/${repo}/git/ref/heads/main`);
  const rel = await gh('GET', `/repos/${owner}/${repo}/git/ref/heads/release/2.0`, undefined, true);
  if (rel) await gh('PATCH', `/repos/${owner}/${repo}/git/refs/heads/release/2.0`, { sha: mainRef.object.sha, force: true });
  else await gh('POST', `/repos/${owner}/${repo}/git/refs`, { ref: 'refs/heads/release/2.0', sha: mainRef.object.sha });
  console.log('release/2.0 ready');

  // Labels: remove GitHub defaults we don't use, upsert ours.
  const existingLabels: { name: string }[] = await gh('GET', `/repos/${owner}/${repo}/labels?per_page=100`);
  const wanted = new Set(LABELS.map((l) => l.name));
  for (const l of existingLabels) {
    if (!wanted.has(l.name)) await gh('DELETE', `/repos/${owner}/${repo}/labels/${encodeURIComponent(l.name)}`);
  }
  for (const l of LABELS) {
    const has = existingLabels.some((e) => e.name === l.name);
    if (has) await gh('PATCH', `/repos/${owner}/${repo}/labels/${encodeURIComponent(l.name)}`, { color: l.color, description: l.description });
    else await gh('POST', `/repos/${owner}/${repo}/labels`, l);
  }
  console.log('labels ready');

  // Issues in order so numbers are stable (only on a fresh repo).
  const existingIssues: unknown[] = await gh('GET', `/repos/${owner}/${repo}/issues?state=all&per_page=5`);
  if (existingIssues.length > 0) {
    console.log('repo already has issues: skipping issue/PR seeding (use a fresh repo for a full reset)');
    return;
  }
  for (const i of ISSUES) {
    const created = await gh('POST', `/repos/${owner}/${repo}/issues`, { title: i.title, body: `${i.body}\n\n${SANDBOX_NOTE}`, labels: i.labels });
    console.log(`#${created.number} ${i.title}`);
  }

  // Fix PRs merged into release/2.0.
  for (const pr of FIX_PRS) {
    const branch = `fix/${pr.issue}`;
    const relRef = await gh('GET', `/repos/${owner}/${repo}/git/ref/heads/release/2.0`);
    await gh('POST', `/repos/${owner}/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: relRef.object.sha });
    const cur = await gh('GET', `/repos/${owner}/${repo}/contents/${pr.file}?ref=${encodeURIComponent(branch)}`, undefined, true);
    const before = cur ? Buffer.from(cur.content, 'base64').toString('utf8') : '';
    await gh('PUT', `/repos/${owner}/${repo}/contents/${pr.file}`, {
      message: pr.title,
      content: b64(`${before}${pr.line}\n`),
      branch,
      ...(cur?.sha ? { sha: cur.sha } : {}),
    });
    const created = await gh('POST', `/repos/${owner}/${repo}/pulls`, {
      title: pr.title,
      head: branch,
      base: 'release/2.0',
      body: `${pr.verb ?? 'Fixes'} #${pr.issue}\n\n${SANDBOX_NOTE}`,
    });
    await gh('PUT', `/repos/${owner}/${repo}/pulls/${created.number}/merge`, { merge_method: 'squash' });
    await gh('DELETE', `/repos/${owner}/${repo}/git/refs/heads/${branch}`);
    console.log(`PR #${created.number} merged into release/2.0 (${pr.title})`);
  }

  const open = await gh('GET', `/repos/${owner}/${repo}/issues?state=open&per_page=100`);
  console.log(`done: ${open.filter((x: { pull_request?: unknown }) => !x.pull_request).length} open issues`);
}

main().catch((err) => {
  console.error(String(err).replace(token, '***'));
  process.exit(1);
});
