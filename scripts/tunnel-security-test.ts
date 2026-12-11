// Security test of the PUBLIC demo URL with a LIVE plan (no GitHub writes).
// A local agent (on this Mac, the only place /mcp is reachable) proposes a harmless comment and the
// CRITICAL closing of security issue #5. Through the public URL we then check: critical confirmation is
// server-enforced, CSRF and Origin checks hold, the judge cannot approve, forged X-Forwarded-For cannot
// dodge rate limits. The reviewer finally REJECTS the plan, so nothing is ever executed; GitHub is
// checked independently (read token) to prove nothing changed.
//
//   node --env-file=.env --env-file=.planproof/production.env scripts/tunnel-security-test.ts <public-url>

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const pub = process.argv[2]!;
if (!pub?.startsWith('https://')) throw new Error('usage: tunnel-security-test.ts <public-https-url>');
const local = 'http://localhost:8787';
const OWNER = 'sohaibzahid197';
const REPO = 'acme-notes';
const pair = (v?: string) => (v ?? '').split(',')[0]!.split(':') as [string, string];
const [rName, rKey] = pair(process.env.PLANPROOF_REVIEWERS);
const [, vKey] = pair(process.env.PLANPROOF_VIEWERS);
const [, aKey] = pair(process.env.PLANPROOF_AGENT_KEYS);
const readToken = process.env.GITHUB_READ_PAT!;

const results: [string, boolean, string][] = [];
const check = (n: string, ok: boolean, d = '') => {
  results.push([n, ok, d]);
  console.log(`${ok ? '✓' : '✗'} ${n}${d ? ` — ${d}` : ''}`);
};
async function req(method: string, path: string, o: { key?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const r = await fetch(pub + path, {
    method,
    headers: { ...(o.key ? { authorization: `Bearer ${o.key}` } : {}), ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}), ...o.headers },
    body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
  });
  const t = await r.text();
  let j: any = null;
  try {
    j = JSON.parse(t);
  } catch {}
  return { status: r.status, json: j, headers: r.headers };
}
const gh = async (p: string) =>
  (await fetch(`https://api.github.com${p}`, { headers: { authorization: `Bearer ${readToken}`, accept: 'application/vnd.github+json', 'user-agent': 'planproof-tunnel-test' } })).json() as Promise<any>;

const issue5Before = await gh(`/repos/${OWNER}/${REPO}/issues/5`);
const c14Before = (await gh(`/repos/${OWNER}/${REPO}/issues/14`)).comments;

// Local agent proposes (through Planproof; writes are only planned)
const transport = new StreamableHTTPClientTransport(new URL(`${local}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${aKey}` } } });
const client = new Client({ name: 'planproof-tunnel-security-test', version: '1.0.0' });
await client.connect(transport);
const call = async (name: string, args: Record<string, unknown>) => ((await client.callTool({ name, arguments: args })) as { content: { text: string }[] }).content.map((c) => c.text).join('\n');
const sid = transport.sessionId!;
await call('issue_read', { owner: OWNER, repo: REPO, method: 'get', issue_number: 5 });
await call('add_issue_comment', { owner: OWNER, repo: REPO, issue_number: 14, body: 'Security-test proposal (will be rejected; never posted).' });
await call('issue_write', { owner: OWNER, repo: REPO, method: 'update', issue_number: 5, state: 'closed', state_reason: 'completed' });
await call('planproof_submit_plan', { summary: 'Security test through the public URL: comment on #14 and close security issue #5. The reviewer will reject this plan.' });
await client.close();
check('local agent proposed a live plan (MCP reachable only on this Mac)', !!sid, sid.slice(0, 8));

const d = await req('GET', `/api/sessions/${sid}`, { key: rKey });
const crit = d.json.steps.find((s: any) => s.explicitApproval);
check('the close of security issue #5 is classified critical', !!crit && crit.risk === 'critical', crit ? `${crit.id} ${crit.risk}` : 'none');

const noConfirm = await req('POST', `/api/sessions/${sid}/approve`, { key: rKey, body: { stepIds: d.json.steps.map((s: any) => s.id), expectedPlanHash: d.json.submittedPlanHash } });
check('critical step cannot be approved without separate confirmation (server-enforced)', noConfirm.status === 400, `HTTP ${noConfirm.status}: ${noConfirm.json?.error}`);
const judge = await req('POST', `/api/sessions/${sid}/approve`, { key: vKey, body: { stepIds: ['s1'], expectedPlanHash: d.json.submittedPlanHash } });
check('judge cannot approve a live plan', judge.status === 403, `HTTP ${judge.status}`);
const agentApprove = await req('POST', `/api/sessions/${sid}/approve`, { key: aKey, body: { stepIds: ['s1'], expectedPlanHash: d.json.submittedPlanHash } });
check('agent cannot approve its own plan', agentApprove.status === 403, `HTTP ${agentApprove.status}`);
const anon = await req('POST', `/api/sessions/${sid}/apply`, { body: {} });
check('anonymous visitor cannot execute', anon.status === 401, `HTTP ${anon.status}`);

const login = await req('POST', '/api/auth/login', { body: { reviewer: rName, secret: rKey } });
const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0]!;
check('reviewer login over the tunnel; cookie is Secure + HttpOnly + SameSite=Strict', login.status === 200 && /Secure/.test(login.headers.get('set-cookie') ?? '') && /HttpOnly/.test(login.headers.get('set-cookie') ?? '') && /SameSite=Strict/.test(login.headers.get('set-cookie') ?? ''));
const csrf = login.json?.csrfToken;
const noCsrf = await req('POST', `/api/sessions/${sid}/reject-plan`, { headers: { cookie }, body: { reason: 'x' } });
check('cookie request without CSRF token refused', noCsrf.status === 403, `HTTP ${noCsrf.status}`);
const evil = await req('POST', `/api/sessions/${sid}/reject-plan`, { headers: { cookie, 'x-csrf-token': csrf, origin: 'https://evil-demo.trycloudflare.com' }, body: { reason: 'x' } });
check('another trycloudflare.com origin is refused (exact-origin CSRF check)', evil.status === 403, `HTTP ${evil.status}`);
const reject = await req('POST', `/api/sessions/${sid}/reject-plan`, { headers: { cookie, 'x-csrf-token': csrf, origin: pub }, body: { reason: 'Security test: closing security issue #5 is not approved. Nothing in this plan runs.' } });
check('same-origin reviewer with CSRF token can reject the plan', reject.status === 200, `HTTP ${reject.status}`);
const afterApprove = await req('POST', `/api/sessions/${sid}/approve`, { key: rKey, body: { stepIds: ['s1'], expectedPlanHash: d.json.submittedPlanHash } });
const afterApply = await req('POST', `/api/sessions/${sid}/apply`, { key: rKey, body: {} });
check('a rejected plan can never be approved or executed', afterApprove.status === 409 && afterApply.status === 409, `approve ${afterApprove.status}, apply ${afterApply.status}`);
await req('POST', '/api/auth/logout', { headers: { cookie, 'x-csrf-token': csrf, origin: pub }, body: {} });

// Forged X-Forwarded-For must not create fresh rate-limit buckets (Cloudflare appends the real client last)
let limited = false;
for (let i = 0; i < 40 && !limited; i++) {
  limited = (await req('POST', '/api/verify', { headers: { 'x-forwarded-for': `198.51.100.${i}` }, body: { bundle: {} } })).status === 429;
}
check('forged X-Forwarded-For cannot dodge the public rate limit', limited);

await new Promise((r) => setTimeout(r, 1500));
const issue5After = await gh(`/repos/${OWNER}/${REPO}/issues/5`);
const c14After = (await gh(`/repos/${OWNER}/${REPO}/issues/14`)).comments;
check('GitHub unchanged: #5 still open, no new comment on #14 (independent REST, read token)', issue5After.state === 'open' && issue5Before.updated_at === issue5After.updated_at && c14After === c14Before, `#5 ${issue5After.state}; #14 comments ${c14Before}→${c14After}`);

const failed = results.filter((r) => !r[1]).length;
console.log(`\n${results.length - failed}/${results.length} public-URL security checks passed (live session ${sid})`);
process.exit(failed ? 1 : 0);
