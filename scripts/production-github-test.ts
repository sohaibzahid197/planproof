// REAL GitHub test against the DEPLOYED Planproof (not a local server, not the fake).
//
//   run:     node --env-file=.env --env-file=.planproof/production.env scripts/production-github-test.ts run <base-url> <fingerprint>
//   persist: node --env-file=.env --env-file=.planproof/production.env scripts/production-github-test.ts persist <evidence-dir> <label>
//
// `run` drives an MCP agent (scripted client, production agent key) that reads acme-notes and proposes ONE
// harmless comment. It confirms nothing was written during planning, approves as the production reviewer,
// executes, verifies the real comment id through GitHub's REST API with the separate READ token,
// exports the proof and verifies it against the pinned key, and checks that a second apply is refused.
// `persist` re-checks the same session after a restart: state, approval, ledger, key, proof, no duplicate write.
// Evidence is written to docs/evidence/production-<timestamp>/. No secret is ever printed or saved.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { verifyBundle, type ProofBundle } from '../src/core/ledger.ts';

const OWNER = 'sohaibzahid197';
const REPO = 'acme-notes';
const ISSUE = 14;
const [mode, a1, a2] = process.argv.slice(2);
const readToken = process.env.GITHUB_READ_PAT!;
const reviewerKey = (process.env.PLANPROOF_REVIEWERS ?? '').split(':')[1]!;
const agentKey = (process.env.PLANPROOF_AGENT_KEYS ?? '').split(':')[1]!;
if (!readToken || !reviewerKey || !agentKey) throw new Error('missing GITHUB_READ_PAT / production reviewer / agent credentials in env');

async function gh(path: string) {
  const res = await fetch(`https://api.github.com${path}`, {
    headers: { authorization: `Bearer ${readToken}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'planproof-production-test' },
  });
  return { status: res.status, json: (await res.json()) as any };
}
const commentCount = async () => {
  let n = 0;
  for (let page = 1; ; page++) {
    const r = await gh(`/repos/${OWNER}/${REPO}/issues/${ISSUE}/comments?per_page=100&page=${page}`);
    n += r.json.length;
    if (r.json.length < 100) return n;
  }
};
const issueState = async (n: number) => (await gh(`/repos/${OWNER}/${REPO}/issues/${n}`)).json.state as string;

function makeApi(base: string) {
  return async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { authorization: `Bearer ${reviewerKey}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: res.status, json };
  };
}

const checks: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
};

if (mode === 'run') {
  const base = a1!;
  const fingerprint = a2!;
  const api = makeApi(base);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = join('docs', 'evidence', `production-${stamp}`);
  mkdirSync(dir, { recursive: true });

  const before = await commentCount();
  check('GitHub REST (read token) reachable', before >= 0, `issue #${ISSUE} has ${before} comments`);

  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${agentKey}` } } });
  const client = new Client({ name: 'planproof-production-test-agent', version: '1.0.0' });
  await client.connect(transport);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    return { text: r.content.map((c) => c.text).join('\n'), isError: r.isError === true };
  };
  const sid = transport.sessionId!;
  const tools = await client.listTools();
  check('agent connected over MCP (Streamable HTTP through the HTTPS proxy)', tools.tools.length > 0, `${tools.tools.length} tools, session ${sid.slice(0, 8)}`);
  check('agent has no approval or execution tool', !tools.tools.some((t) => /approve|apply|execute/i.test(t.name)));

  const read = await call('issue_read', { owner: OWNER, repo: REPO, method: 'get', issue_number: ISSUE });
  check('agent reads acme-notes live through Planproof', !read.isError && /PDF/i.test(read.text), `issue #${ISSUE}`);
  const blocked = await call('add_issue_comment', { owner: OWNER, repo: 'some-other-repo', issue_number: 1, body: 'x' });
  check('a write outside the allowlisted repository is blocked', blocked.isError || /block|allowlist|not allowed/i.test(blocked.text));
  const bodyText = `Planproof production check (${new Date().toISOString().slice(0, 10)}): this comment was proposed by an AI agent, approved by a human reviewer, executed once, and verified by Planproof. No action needed.`;
  const planned = await call('add_issue_comment', { owner: OWNER, repo: REPO, issue_number: ISSUE, body: bodyText });
  check('the write is intercepted and only planned', /PLANNED/.test(planned.text));
  await new Promise((r) => setTimeout(r, 1500));
  const afterPlan = await commentCount();
  check('rehearsal wrote nothing to GitHub', afterPlan === before, `${afterPlan} comments`);
  await call('planproof_submit_plan', { summary: `Post one harmless status comment on #${ISSUE} (production deployment check).` });

  const detail = await api('GET', `/api/sessions/${sid}`);
  check('the plan is visible to the reviewer', detail.status === 200 && detail.json.status === 'submitted', `${detail.json?.steps?.length} step(s)`);
  const approve = await api('POST', `/api/sessions/${sid}/approve`, { stepIds: ['s1'], expectedPlanHash: detail.json.submittedPlanHash });
  check('human reviewer approves (signed, expiring approval)', approve.status === 200, `approver ${approve.json?.approver}, expires ${approve.json?.expiresAt}`);
  const apply = await api('POST', `/api/sessions/${sid}/apply`, {});
  const step = apply.json?.steps?.[0];
  check('execution finished and verified', apply.status === 200 && apply.json.status === 'applied' && step?.verification?.status === 'verified', `status ${apply.json?.status}`);
  const commentId = String(step?.result?.id ?? '');
  const real = await gh(`/repos/${OWNER}/${REPO}/issues/comments/${commentId}`);
  check('GitHub confirms the comment independently (REST, read token)', real.status === 200 && real.json.body === bodyText, `comment ${commentId}`);
  const again = await api('POST', `/api/sessions/${sid}/apply`, {});
  check('a second apply is refused (no duplicate execution)', again.status === 409, `HTTP ${again.status}`);
  const afterApply = await commentCount();
  check('exactly one comment was written', afterApply === before + 1, `${before} → ${afterApply}`);
  check('security issue #5 is still open', (await issueState(5)) === 'open');

  const bundle = (await api('GET', `/api/sessions/${sid}/bundle`)).json as ProofBundle;
  writeFileSync(join(dir, 'proof-bundle.json'), JSON.stringify(bundle, null, 2));
  const v = verifyBundle(bundle, { expectedFingerprint: fingerprint }) as any;
  check('proof verifies independently against the pinned key', v.ok && v.pinned === true && v.unsignedTail === 0, `${v.events} events, ${v.checkpoints} checkpoints`);
  await client.close();

  const report = {
    kind: 'production-real-github',
    base,
    when: new Date().toISOString(),
    sessionId: sid,
    commentId: String(commentId),
    commentUrl: real.json?.html_url ?? null,
    issue: ISSUE,
    commentsBefore: before,
    commentsAfter: afterApply,
    fingerprint,
    ledger: { events: v.events, checkpoints: v.checkpoints },
    checks,
  };
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`\nEvidence: ${dir}`);
} else if (mode === 'persist') {
  const dir = a1!;
  const label = a2 ?? 'after restart';
  const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
  const api = makeApi(report.base);
  const key = await (await fetch(`${report.base}/.well-known/planproof-key.json`)).json();
  check(`[${label}] signing identity unchanged`, key.fingerprint === report.fingerprint, key.fingerprint.slice(0, 16) + '…');
  const d = await api('GET', `/api/sessions/${report.sessionId}`);
  check(`[${label}] session survived`, d.status === 200 && d.json.status === 'applied', d.json?.status);
  check(`[${label}] approval record survived`, !!d.json?.approval?.approver && !!d.json?.approval?.approvedAt, `approved by ${d.json?.approval?.approver}`);
  check(`[${label}] execution + verification record survived`, d.json?.steps?.[0]?.verification?.status === 'verified');
  check(`[${label}] audit ledger survived`, d.json?.ledger?.events >= report.ledger.events, `${d.json?.ledger?.events} events`);
  const old = JSON.parse(readFileSync(join(dir, 'proof-bundle.json'), 'utf8')) as ProofBundle;
  const vOld = verifyBundle(old, { expectedFingerprint: key.fingerprint }) as any;
  check(`[${label}] the previously exported proof still verifies`, vOld.ok && vOld.pinned === true);
  const fresh = (await api('GET', `/api/sessions/${report.sessionId}/bundle`)).json as ProofBundle;
  const vNew = verifyBundle(fresh, { expectedFingerprint: report.fingerprint }) as any;
  check(`[${label}] a fresh export verifies and extends the same chain`, vNew.ok && vNew.pinned === true && fresh.events[old.events.length - 1]?.hash === old.events.at(-1)?.hash);
  const again = await api('POST', `/api/sessions/${report.sessionId}/apply`, {});
  check(`[${label}] apply after restart is refused (no duplicate execution)`, again.status === 409, `HTTP ${again.status}`);
  const count = await commentCount();
  check(`[${label}] still exactly one new comment on GitHub`, count === report.commentsAfter, `${count} comments`);
  const prev = existsSafe(join(dir, 'persistence.json')) ? JSON.parse(readFileSync(join(dir, 'persistence.json'), 'utf8')) : [];
  prev.push({ label, when: new Date().toISOString(), checks });
  writeFileSync(join(dir, 'persistence.json'), JSON.stringify(prev, null, 2));
} else {
  console.error('usage: production-github-test.ts run <base-url> <fingerprint> | persist <evidence-dir> <label>');
  process.exit(2);
}

function existsSafe(p: string): boolean {
  try {
    readFileSync(p);
    return true;
  } catch {
    return false;
  }
}

const failed = checks.filter((c) => !c.ok).length;
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
