// Production smoke test against a RUNNING deployment (local container or the public URL).
// Read-only: it never approves or executes anything and creates no agent sessions.
//
//   node --env-file=.planproof/production.env scripts/production-smoke.ts <base-url> <recorded-session-id> <expected-fingerprint>
//
// Credentials come from the env file (never printed). Exit code 1 if any check fails.

import { readFileSync } from 'node:fs';
import { verifyBundle, type ProofBundle } from '../src/core/ledger.ts';

const [base, recordedId, expectedFp] = process.argv.slice(2);
if (!base || !recordedId || !expectedFp) {
  console.error('usage: production-smoke.ts <base-url> <recorded-session-id> <expected-fingerprint>');
  process.exit(2);
}
const pair = (v: string | undefined) => {
  const [name, key] = (v ?? '').split(',')[0]!.split(':');
  return { name: name!, key: key! };
};
const reviewer = pair(process.env.PLANPROOF_REVIEWERS);
const viewer = pair(process.env.PLANPROOF_VIEWERS);
const agentKey = pair(process.env.PLANPROOF_AGENT_KEYS).key;

const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
};

async function req(method: string, path: string, opts: { key?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const res = await fetch(base + path, {
    method,
    redirect: 'manual',
    headers: {
      ...(opts.key ? { authorization: `Bearer ${opts.key}` } : {}),
      ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...opts.headers,
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

// ---- A. application
const health = await req('GET', '/healthz');
check('health endpoint', health.status === 200 && health.json?.ok === true);
const home = await req('GET', '/');
check('console HTML loads', home.status === 200 && home.text.includes('<'), `HTTP ${home.status}`);
const assets: Record<string, string> = {};
for (const a of ['/app.js', '/lib.js', '/styles.css', '/favicon.svg']) {
  const r = await req('GET', a);
  assets[a] = r.text;
  check(`static asset ${a}`, r.status === 200, `HTTP ${r.status}`);
}
const csp = home.headers.get('content-security-policy') ?? '';
check('strict CSP (no inline scripts, no framing)', csp.includes("default-src 'self'") && csp.includes("frame-ancestors 'none'") && !csp.includes('unsafe-inline'), csp);
check('HSTS header', /max-age=\d{7,}/.test(home.headers.get('strict-transport-security') ?? ''));
check('X-Frame-Options DENY', home.headers.get('x-frame-options') === 'DENY');
if (base.startsWith('https://')) {
  const http = await fetch(base.replace('https://', 'http://') + '/healthz', { redirect: 'manual' }).catch(() => null);
  check('plain HTTP redirects to HTTPS', !!http && [301, 302, 307, 308].includes(http.status) && (http.headers.get('location') ?? '').startsWith('https://'), `HTTP ${http?.status}`);
}
const key = await req('GET', '/.well-known/planproof-key.json');
check('published signing key is the expected identity', key.json?.fingerprint === expectedFp, String(key.json?.fingerprint).slice(0, 16) + '…');

// ---- B. authentication and authorization
const badLogin = await req('POST', '/api/auth/login', { body: { reviewer: reviewer.name, secret: 'ppr_' + 'x'.repeat(40) } });
check('wrong reviewer secret rejected', badLogin.status === 401, `HTTP ${badLogin.status}`);
const login = await req('POST', '/api/auth/login', { body: { reviewer: reviewer.name, secret: reviewer.key } });
check('valid reviewer login', login.status === 200 && login.json?.role === 'reviewer', `HTTP ${login.status}`);
const setCookie = login.headers.get('set-cookie') ?? '';
check(
  'session cookie is HttpOnly, SameSite=Strict, expiring' + (base.startsWith('https://') ? ', Secure' : ''),
  /HttpOnly/.test(setCookie) && /SameSite=Strict/.test(setCookie) && /Max-Age=\d+/.test(setCookie) && (!base.startsWith('https://') || /Secure/.test(setCookie)),
);
const cookie = setCookie.split(';')[0]!;
const csrf = login.json?.csrfToken as string;
const unauth = await req('POST', `/api/sessions/${recordedId}/approve`, { body: { stepIds: ['s1'], expectedPlanHash: 'x' } });
check('unauthenticated approval rejected', unauth.status === 401, `HTTP ${unauth.status}`);
const unauthApply = await req('POST', `/api/sessions/${recordedId}/apply`, { body: {} });
check('unauthenticated execution rejected', unauthApply.status === 401, `HTTP ${unauthApply.status}`);
const agentApi = await req('POST', `/api/sessions/${recordedId}/approve`, { key: agentKey, body: { stepIds: ['s1'], expectedPlanHash: 'x' } });
check('agent credential cannot approve', agentApi.status === 403, `HTTP ${agentApi.status}`);
const agentLogin = await req('POST', '/api/auth/login', { body: { reviewer: 'claude', secret: agentKey } });
check('agent credential cannot log in as a reviewer', agentLogin.status === 401, `HTTP ${agentLogin.status}`);
const noCsrf = await req('POST', `/api/sessions/${recordedId}/check-drift`, { headers: { cookie }, body: {} });
check('cookie request without CSRF token rejected', noCsrf.status === 403, `HTTP ${noCsrf.status}`);
const xOrigin = await req('POST', `/api/sessions/${recordedId}/check-drift`, { headers: { cookie, 'x-csrf-token': csrf, origin: 'https://evil.example' }, body: {} });
check('cross-origin request rejected', xOrigin.status === 403, `HTTP ${xOrigin.status}`);
const vLogin = await req('POST', '/api/auth/login', { body: { reviewer: viewer.name, secret: viewer.key } });
check('judge (read-only) login', vLogin.status === 200 && vLogin.json?.role === 'viewer', `HTTP ${vLogin.status}`);
const vApprove = await req('POST', `/api/sessions/${recordedId}/approve`, { key: viewer.key, body: { stepIds: ['s1'], expectedPlanHash: 'x' } });
check('judge account cannot approve', vApprove.status === 403, `HTTP ${vApprove.status}`);
const vApply = await req('POST', `/api/sessions/${recordedId}/apply`, { key: viewer.key, body: {} });
check('judge account cannot execute', vApply.status === 403, `HTTP ${vApply.status}`);
const vMcp = await req('POST', '/mcp', { key: viewer.key, headers: { accept: 'application/json, text/event-stream' }, body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} } });
check('judge key refused on the agent endpoint', vMcp.status === 401 || vMcp.status === 404, `HTTP ${vMcp.status}`);
const noKeyMcp = await req('POST', '/mcp', { headers: { accept: 'application/json, text/event-stream' }, body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} } });
check('unauthenticated agent endpoint refused', noKeyMcp.status === 401 || noKeyMcp.status === 404, `HTTP ${noKeyMcp.status}`);
if (process.env.SMOKE_EXPECT_MCP_PRIVATE === '1') {
  const aMcp = await req('POST', '/mcp', { key: agentKey, headers: { accept: 'application/json, text/event-stream' }, body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } } } });
  check('agent endpoint is not public: even a VALID agent key gets 404 through the public URL', aMcp.status === 404, `HTTP ${aMcp.status}`);
}
const traversal = await req('GET', '/..%2f..%2fetc/passwd');
// 404 from Planproof, or 400 when a proxy (Cloudflare) rejects the malformed path before it arrives: never served.
check('no path traversal / no private files', traversal.status === 404 || traversal.status === 400, `HTTP ${traversal.status}`);
for (const p of ['/.env', '/data/planproof.db', '/docs/evidence/', '/package-lock.json', '/src/cli/main.ts']) {
  const r = await req('GET', p);
  check(`not served: ${p}`, r.status === 404, `HTTP ${r.status}`);
}

// ---- C. recorded demonstration
const detail = await req('GET', `/api/sessions/${recordedId}`, { key: viewer.key });
check('recorded session visible to judges and labelled', detail.status === 200 && !!detail.json?.recorded?.note, detail.json?.recorded?.recordedAt ?? '');
check(
  'recorded session shows the real outcome (2 verified, critical close of #5 rejected)',
  detail.json?.steps?.filter((s: any) => s.verification?.status === 'verified').length === 2 && detail.json?.steps?.some((s: any) => s.explicitApproval && s.decision === 'rejected'),
);
const recApprove = await req('POST', `/api/sessions/${recordedId}/apply`, { headers: { cookie, 'x-csrf-token': csrf }, body: {} });
check('recorded session cannot be executed even by the reviewer', recApprove.status === 409, `HTTP ${recApprove.status}`);
const bundleRes = await req('GET', `/api/sessions/${recordedId}/bundle`, { key: viewer.key });
const bundle = bundleRes.json as ProofBundle;
const v = verifyBundle(bundle, { expectedFingerprint: expectedFp }) as any;
check('recorded proof verifies independently against the pinned key', v.ok && v.pinned === true && v.unsignedTail === 0, `${v.events} events, ${v.checkpoints} checkpoints`);
const serverV = await req('POST', '/api/verify', { body: { bundle } });
check('server-side verification agrees', serverV.json?.pinnedToThisServer?.ok === true);
const tampered = JSON.parse(JSON.stringify(bundle));
tampered.events[1].payload = { tampered: true };
check('a tampered proof is rejected', verifyBundle(tampered, { expectedFingerprint: expectedFp }).ok === false);

// ---- E. no secrets in browser assets or public responses
const secretValues = [process.env.PLANPROOF_REVIEWERS, process.env.PLANPROOF_VIEWERS, process.env.PLANPROOF_AGENT_KEYS]
  .flatMap((s) => (s ?? '').split(',').map((x) => x.split(':')[1]))
  .filter((x): x is string => !!x);
const SECRET_VARS = new Set(['GITHUB_PAT', 'GITHUB_READ_PAT', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'PLANPROOF_SIGNING_KEY', 'PLANPROOF_AGENT_KEYS', 'PLANPROOF_REVIEWERS', 'PLANPROOF_VIEWERS']);
for (const f of process.env.SMOKE_EXTRA_SECRET_FILES?.split(',') ?? []) {
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    // Only real secrets (public config such as the allowed repo name is expected to appear).
    if (!SECRET_VARS.has(line.split('=')[0]!.trim())) continue;
    const val = line.slice(line.indexOf('=') + 1).trim().replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\\n/g, '');
    for (const part of val.split(',')) {
      const v2 = part.includes(':') && /^(ppa|ppr|ppv)_/.test(part.split(':')[1] ?? '') ? part.split(':')[1]! : part;
      if (v2.length >= 20) secretValues.push(v2);
    }
  }
}
const publicText = [home.text, ...Object.values(assets), key.text, detail.text, bundleRes.text].join('\n');
const leaked = secretValues.filter((s) => publicText.includes(s)).length;
check(`no secret values in served assets or API responses (${secretValues.length} checked)`, leaked === 0, leaked ? `${leaked} leaked` : '');
check('no token patterns in served assets', !/github_pat_|sk-ant-|BEGIN PRIVATE KEY/.test(publicText));

// ---- F. abuse control (last: it locks this client out of login for 5 minutes)
if (process.env.SMOKE_SKIP_RATE_LIMIT !== '1') {
  let limited = false;
  for (let i = 0; i < 12 && !limited; i++) limited = (await req('POST', '/api/auth/login', { body: { reviewer: 'nobody', secret: 'ppr_' + 'y'.repeat(40) } })).status === 429;
  check('login attempts are rate limited', limited);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} production smoke checks passed against ${base}`);
process.exit(failed.length ? 1 : 0);
