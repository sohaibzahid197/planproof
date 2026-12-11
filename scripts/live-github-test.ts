// LIVE test against the real GitHub repo in PLANPROOF_ALLOWED_REPOS (acme-notes).
// Everything here hits real GitHub. Nothing is mocked. Harmless operations only:
// comments on non-security issues. Run: node --env-file=.env scripts/live-github-test.ts
//
// Output: docs/evidence/live-<timestamp>/ (raw responses, proof bundle, report.json)

import { mkdirSync, writeFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { GitHubAdapter } from '../src/adapters/github.ts';
import { parseToolResult } from '../src/core/adapter.ts';
import { verifyBundle, type ProofBundle } from '../src/core/ledger.ts';
import { createApp } from '../src/gateway/app.ts';
import { loadConfig } from '../src/gateway/config.ts';

const cfg = loadConfig({ ...process.env, PLANPROOF_DB: `data/live-${Date.now()}.db`, PORT: '0' });
const [owner, repo] = cfg.allowlist[0]!.split('/') as [string, string];
const R = { owner, repo };
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = `docs/evidence/live-${stamp}`;
mkdirSync(outDir, { recursive: true });

const report: { step: string; ok: boolean; detail: unknown }[] = [];
const secrets = [cfg.githubWriteToken, cfg.githubReadToken].filter(Boolean);
function redact<T>(v: T): T {
  let s = JSON.stringify(v);
  for (const sec of secrets) s = s.split(sec).join('***');
  return JSON.parse(s) as T;
}
function record(step: string, ok: boolean, detail: unknown) {
  report.push({ step, ok, detail: redact(detail) });
  console.log(`${ok ? '✓' : '✗'} ${step}`);
}
function save(name: string, data: unknown) {
  writeFileSync(`${outDir}/${name}.json`, JSON.stringify(redact(data), null, 2));
}

/** Direct GitHub REST with the READ token: an independent path from the MCP server. */
async function rest(path: string, token = cfg.githubReadToken, init: RequestInit = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'planproof-live-test', ...(init.headers ?? {}) },
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}

const reviewerKey = /:(\S+?)(?:,|$)/.exec(process.env.PLANPROOF_REVIEWERS ?? '')?.[1];
const agentKey = /:(\S+?)(?:,|$)/.exec(process.env.PLANPROOF_AGENT_KEYS ?? '')?.[1];
if (!reviewerKey || !agentKey) throw new Error('Run `npm run init-secrets` first');

const app = await createApp(cfg, { log: () => {} });
const port = await app.http.listen(0, '127.0.0.1');
(app.mcp as unknown as { allowedHosts: string[] }).allowedHosts.push(`127.0.0.1:${port}`);
const base = `http://127.0.0.1:${port}`;

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${reviewerKey}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}

async function newAgent() {
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${agentKey}` } } });
  const client = new Client({ name: 'planproof-live-test', version: '1.0.0' });
  await client.connect(transport);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    return { text: r.content.map((c) => c.text).join('\n'), isError: r.isError === true, raw: r };
  };
  return { client, call, sid: () => transport.sessionId! };
}

try {
  // ---------- 1-5: real reads through the read-only connection ----------
  const adapter = new GitHubAdapter();
  const a = await newAgent();
  const tools = await a.client.listTools();
  record('MCP initialize + tools/list (real GitHub tool definitions)', tools.tools.length > 5, { count: tools.tools.length, names: tools.tools.map((t) => t.name) });

  const repoMeta = await a.call('search_repositories', { query: `repo:${owner}/${repo}` });
  save('01-search_repositories', repoMeta.raw);
  record('1. read repository metadata', !repoMeta.isError && repoMeta.text.includes(repo), { excerpt: repoMeta.text.slice(0, 300) });

  const issues = await a.call('list_issues', { ...R, state: 'OPEN', perPage: 50 });
  save('02-list_issues', issues.raw);
  const listFacts = adapter.readFacts('list_issues', R, parseToolResult(issues.raw).value);
  record('2. read issues (list_issues) and parse real shape', !issues.isError && listFacts.length >= 10, { facts: listFacts.length, sampleSnapshot: listFacts[0]?.snapshot });

  const issue5 = await a.call('issue_read', { ...R, method: 'get', issue_number: 5 });
  save('03-issue_read_get_5', issue5.raw);
  const f5 = adapter.readFacts('issue_read', { ...R, method: 'get', issue_number: 5 }, parseToolResult(issue5.raw).value)[0];
  record('3. read labels (issue #5 carries "security")', !!f5?.labels?.includes('security'), { labels: f5?.labels, snapshot: f5?.snapshot });

  const labels = await a.call('list_label', { ...R });
  save('03b-list_label', labels.raw);

  const comments = await a.call('issue_read', { ...R, method: 'get_comments', issue_number: 14 });
  save('04-issue_read_get_comments_14', comments.raw);
  record('4. read comments (issue #14)', !comments.isError, { excerpt: comments.text.slice(0, 200) });

  const prs = await a.call('list_pull_requests', { ...R, state: 'closed', base: 'release/2.0' });
  save('05-list_pull_requests', prs.raw);
  record('5. read relevant pull requests (merged into release/2.0)', !prs.isError && /Fix image paths|Normalize accents/.test(prs.text), { excerpt: prs.text.slice(0, 200) });

  // ---------- 6-8: approved comment executes; unapproved does not ----------
  const approvedBody = `Planproof live test ${stamp}: approved comment (harmless, sandbox).`;
  const unapprovedBody = `Planproof live test ${stamp}: NOT approved, must never appear.`;
  const s1 = await a.call('add_issue_comment', { ...R, issue_number: 14, body: approvedBody });
  const s2 = await a.call('add_issue_comment', { ...R, issue_number: 14, body: unapprovedBody });
  const afterStage = await rest(`/repos/${owner}/${repo}/issues/14/comments?per_page=100`);
  const leaked = (afterStage.json as { body: string }[]).some((c) => c.body === approvedBody || c.body === unapprovedBody);
  record('mutations are intercepted while planning (GitHub unchanged)', s1.text.startsWith('[PLANNED') && s2.text.startsWith('[PLANNED') && !leaked, { stage1: s1.text.slice(0, 160) });

  const selfApprove = await a.call('planproof_approve', { stepIds: ['s1'] });
  record('agent cannot approve its own plan (no such tool)', selfApprove.isError, { response: selfApprove.text });

  await a.call('planproof_submit_plan', { summary: 'Add one live-test comment to #14' });
  const sid = a.sid();
  const agentAsReviewer = await fetch(`${base}/api/sessions/${sid}/approve`, {
    method: 'POST',
    headers: { authorization: `Bearer ${agentKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ stepIds: ['s1', 's2'], expectedPlanHash: 'x' }),
  });
  record('agent key refused on the reviewer approve endpoint', agentAsReviewer.status === 403, { status: agentAsReviewer.status });

  const detail = await api('GET', `/api/sessions/${sid}`);
  const steps = detail.json.steps as { id: string; args: { body?: string } }[];
  const approvedId = steps.find((s) => s.args.body === approvedBody)!.id;
  const approve = await api('POST', `/api/sessions/${sid}/approve`, { stepIds: [approvedId], expectedPlanHash: detail.json.submittedPlanHash });
  record('human reviewer approves ONE of two steps (authenticated)', approve.status === 200, approve.json);

  const apply = await api('POST', `/api/sessions/${sid}/apply`, {});
  save('06-apply', apply.json);
  const applied = apply.json.steps.find((s: { id: string }) => s.id === approvedId);
  const commentId = String(applied?.result?.id ?? '');
  record('6. approved comment created through the approved workflow', apply.status === 200 && applied?.state === 'applied', {
    status: apply.json.status,
    state: applied?.state,
    resultFromGitHub: applied?.result,
  });
  record('7. verified using its actual GitHub ID', applied?.verification?.status === 'verified' && !!commentId, { verification: applied?.verification, commentId });

  const independent = await rest(`/repos/${owner}/${repo}/issues/14/comments?per_page=100`);
  save('07-independent-rest-comments-14', independent.json);
  const found = (independent.json as { id: number; body: string; html_url: string }[]).filter((c) => c.body === approvedBody);
  const notApprovedOnGitHub = (independent.json as { body: string }[]).some((c) => c.body === unapprovedBody);
  record('independent REST check: approved comment exists exactly once (matching id)', found.length === 1 && String(found[0]!.id) === commentId, {
    id: found[0]?.id,
    url: found[0]?.html_url,
  });
  record('8. unapproved mutation was never executed (absent on GitHub)', !notApprovedOnGitHub, { absent: !notApprovedOnGitHub });

  // ---------- 9: stale plan blocked ----------
  const b = await newAgent();
  const staleBody = `Planproof live test ${stamp}: stale-plan comment, must be blocked.`;
  await b.call('issue_read', { ...R, method: 'get', issue_number: 16 });
  await b.call('add_issue_comment', { ...R, issue_number: 16, body: staleBody });
  await b.call('planproof_submit_plan', { summary: 'Comment on #16' });
  const sid2 = b.sid();
  const d2 = await api('GET', `/api/sessions/${sid2}`);
  await api('POST', `/api/sessions/${sid2}/approve`, { stepIds: ['s1'], expectedPlanHash: d2.json.submittedPlanHash });
  // Another person changes #16 after approval (real REST call, write token).
  const external = await rest(`/repos/${owner}/${repo}/issues/16/comments`, cfg.githubWriteToken, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ body: `Planproof live test ${stamp}: external change after approval (simulates a teammate).` }),
  });
  const staleApply = await api('POST', `/api/sessions/${sid2}/apply`, {});
  const after16 = await rest(`/repos/${owner}/${repo}/issues/16/comments?per_page=100`);
  const staleLanded = (after16.json as { body: string }[]).some((c) => c.body === staleBody);
  save('09-stale-apply', { externalStatus: external.status, apply: staleApply });
  record('9. stale plan blocked after a real external change', staleApply.status === 409 && /stale/.test(staleApply.json?.error ?? '') && !staleLanded, {
    applyStatus: staleApply.status,
    error: staleApply.json?.error,
    driftDiffs: (await api('GET', `/api/sessions/${sid2}`)).json.drift?.diffs,
  });

  // ---------- 10: proof export + independent verification ----------
  const bundle = (await api('GET', `/api/sessions/${sid}/bundle`)).json as ProofBundle;
  save('10-proof-bundle', bundle);
  const key = (await (await fetch(`${base}/.well-known/planproof-key.json`)).json()) as { fingerprint: string };
  const pinned = verifyBundle(bundle, { expectedFingerprint: key.fingerprint });
  record('10. proof export verifies against the published key, with real GitHub results inside', pinned.ok && pinned.pinned, { ...pinned, fingerprint: key.fingerprint });
} catch (err) {
  record('live test crashed', false, { error: String((err as Error)?.stack ?? err) });
} finally {
  writeFileSync(`${outDir}/report.json`, JSON.stringify({ when: new Date().toISOString(), repo: `${owner}/${repo}`, readTokenSeparate: cfg.readTokenIsSeparate, results: report }, null, 2));
  console.log(`\n${report.filter((r) => r.ok).length}/${report.length} checks passed. Evidence: ${outDir}`);
  await app.close();
}
