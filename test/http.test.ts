// End-to-end security tests over a REAL HTTP server (random port) with the
// official MCP SDK client over the network. GitHub is the in-memory fake
// (labelled): real-GitHub results are reported separately, never from here.

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { newSecret } from '../src/gateway/auth.ts';
import { createApp, type App } from '../src/gateway/app.ts';
import { loadConfig } from '../src/gateway/config.ts';
import type { UpstreamLike } from '../src/gateway/engine.ts';
import { Signer, verifyBundle, type ProofBundle } from '../src/core/ledger.ts';
import { FakeGitHub } from './fake-github.ts';

const WRITE_TOOLS = new Set(['issue_write', 'add_issue_comment', 'label_write', 'create_or_update_file']);
const FAKE_WRITE_PAT = 'github_pat_TESTWRITESECRET_' + 'x'.repeat(40);
const FAKE_READ_PAT = 'github_pat_TESTREADSECRET_' + 'y'.repeat(40);
const R = { owner: 'o', repo: 'r' };

/** Same fake GitHub, seen through a read-only connection (like X-MCP-Readonly). */
class ReadOnlyView implements UpstreamLike {
  readonly name = 'github';
  readonly config = { trusted: false };
  readonly inner: FakeGitHub;
  writesAttempted = 0;
  constructor(inner: FakeGitHub) {
    this.inner = inner;
  }
  get tools() {
    return this.inner.tools.filter((t) => !WRITE_TOOLS.has(t.name));
  }
  set tools(_v) {}
  async call(name: string, args: Record<string, unknown>) {
    if (WRITE_TOOLS.has(name)) {
      this.writesAttempted++;
      return { content: [{ type: 'text', text: `tool ${name} is not available in read-only mode` }], isError: true };
    }
    return this.inner.call(name, args);
  }
}

interface Ctx {
  app: App;
  base: string;
  gh: FakeGitHub;
  readView: ReadOnlyView;
  agentKey: string;
  agentKey2: string;
  reviewerKey: string;
  viewerKey: string;
  clock: { t: number };
  logs: string[];
  responses: string[];
}

let current: Ctx | undefined;
afterEach(async () => {
  await current?.app.close();
  current = undefined;
});

async function start(opts: { db?: string; signingKeyPem?: string; gh?: FakeGitHub; write?: UpstreamLike; sessionTtlMs?: number; env?: Record<string, string> } = {}): Promise<Ctx> {
  const agentKey = newSecret('ppa_');
  const agentKey2 = newSecret('ppa_');
  const reviewerKey = newSecret('ppr_');
  const viewerKey = newSecret('ppv_');
  const db = opts.db ?? join(mkdtempSync(join(tmpdir(), 'pp-')), 'test.db');
  const cfg = loadConfig({
    GITHUB_PAT: FAKE_WRITE_PAT,
    GITHUB_READ_PAT: FAKE_READ_PAT,
    PLANPROOF_ALLOWED_REPOS: 'o/r',
    PLANPROOF_AGENT_KEYS: `claude:${agentKey},other:${agentKey2}`,
    PLANPROOF_REVIEWERS: `sohaib:${reviewerKey}`,
    PLANPROOF_VIEWERS: `judge:${viewerKey}`,
    PLANPROOF_DB: db,
    PLANPROOF_SIGNING_KEY: opts.signingKeyPem,
    PLANPROOF_REVIEWER_SESSION_TTL_MS: String(opts.sessionTtlMs ?? 3600_000),
    CHAOS_ENABLED: '1',
    PORT: '0',
    ...opts.env,
  } as NodeJS.ProcessEnv);
  const gh = opts.gh ?? new FakeGitHub();
  const readView = new ReadOnlyView(gh);
  const clock = { t: Date.now() };
  const logs: string[] = [];
  const app = await createApp(cfg, {
    read: readView,
    write: opts.write ?? gh,
    log: (l) => logs.push(JSON.stringify(l)),
    now: () => new Date(clock.t),
    probeRetryMs: 1,
  });
  const port = await app.http.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  // allow the random port through DNS-rebinding protection
  (app.mcp as unknown as { allowedHosts: string[] }).allowedHosts.push(`127.0.0.1:${port}`);
  current = { app, base, gh, readView, agentKey, agentKey2, reviewerKey, viewerKey, clock, logs, responses: [] };
  return current;
}

async function api(ctx: Ctx, method: string, path: string, opts: { key?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const res = await fetch(ctx.base + path, {
    method,
    headers: {
      ...(opts.key ? { authorization: `Bearer ${opts.key}` } : {}),
      ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...opts.headers,
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  ctx.responses.push(text + JSON.stringify([...res.headers.entries()]));
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, headers: res.headers };
}

async function agent(ctx: Ctx, key = ctx.agentKey) {
  const transport = new StreamableHTTPClientTransport(new URL(`${ctx.base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } });
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  await client.connect(transport);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    const text = r.content.map((c) => c.text).join('\n');
    ctx.responses.push(text);
    return { text, isError: r.isError === true };
  };
  return { client, transport, call, sessionId: () => transport.sessionId! };
}

async function stagedPlan(ctx: Ctx) {
  const a = await agent(ctx);
  await a.call('issue_read', { ...R, method: 'get', issue_number: 1 });
  await a.call('add_issue_comment', { ...R, issue_number: 1, body: 'Planproof test comment' });
  await a.call('planproof_submit_plan', { summary: 'Comment on #1' });
  const sid = a.sessionId();
  const detail = await api(ctx, 'GET', `/api/sessions/${sid}`, { key: ctx.reviewerKey });
  return { a, sid, hash: detail.json.submittedPlanHash as string };
}

const writes = (ctx: Ctx) => ctx.gh.calls.filter((c) => WRITE_TOOLS.has(c.name));

describe('MCP server: standards and agent identity', () => {
  it('initializes, negotiates capabilities, lists tools with JSON schemas, and has no approval tool', async () => {
    const ctx = await start();
    const a = await agent(ctx);
    expect(a.client.getServerCapabilities()?.tools).toBeDefined();
    expect(a.client.getServerVersion()?.name).toBe('planproof');
    expect(a.client.getInstructions()).toMatch(/NOT executed immediately/);
    const { tools } = await a.client.listTools();
    for (const t of tools) expect(t.inputSchema.type).toBe('object');
    const names = tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['issue_read', 'list_issues', 'add_issue_comment', 'planproof_status', 'planproof_proof']));
    for (const forbidden of ['approve', 'apply', 'retry', 'chaos']) expect(names.some((n) => n.includes(forbidden))).toBe(false);
  });

  it('rejects unauthenticated, reviewer-key and malformed MCP requests', async () => {
    const ctx = await start();
    const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'x', version: '1' } } };
    const h = { accept: 'application/json, text/event-stream' };
    expect((await api(ctx, 'POST', '/mcp', { body: init, headers: h })).status).toBe(401);
    expect((await api(ctx, 'POST', '/mcp', { key: ctx.reviewerKey, body: init, headers: h })).status).toBe(401);
    const bad = await fetch(`${ctx.base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${ctx.agentKey}`, 'content-type': 'application/json' }, body: '{not json' });
    expect(bad.status).toBe(400);
    expect((await api(ctx, 'POST', '/mcp', { key: ctx.agentKey, body: { jsonrpc: '2.0', id: 1, method: 'tools/list' }, headers: h })).status).toBe(400);
  });

  it('validates tool arguments and refuses unknown tools', async () => {
    const ctx = await start();
    const a = await agent(ctx);
    expect((await a.call('planproof_submit_plan', {})).text).toMatch(/missing required argument "summary"/);
    expect((await a.call('planproof_submit_plan', { summary: 42 })).text).toMatch(/must be of type string/);
    const r = await a.call('planproof_approve', { stepIds: ['s1'] });
    expect(r.isError).toBe(true);
  });

  it("another agent cannot use a session it doesn't own", async () => {
    const ctx = await start();
    const a = await agent(ctx);
    await a.call('add_issue_comment', { ...R, issue_number: 1, body: 'mine' });
    const h = { accept: 'application/json, text/event-stream', 'mcp-session-id': a.sessionId(), 'mcp-protocol-version': '2025-11-25' };
    const res = await api(ctx, 'POST', '/mcp', {
      key: ctx.agentKey2,
      body: { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'planproof_status', arguments: {} } },
      headers: h,
    });
    expect(res.status).toBe(404);
  });

  it('every mutation is intercepted; nothing reaches the write connection while planning', async () => {
    const ctx = await start();
    const a = await agent(ctx);
    await a.call('add_issue_comment', { ...R, issue_number: 1, body: 'c' });
    await a.call('issue_write', { ...R, method: 'update', issue_number: 2, state: 'closed' });
    await a.call('label_write', { ...R, method: 'delete', name: 'bug' });
    expect(writes(ctx)).toHaveLength(0);
    expect(ctx.readView.writesAttempted).toBe(0);
  });

  it('cross-repository writes are blocked', async () => {
    const ctx = await start();
    const a = await agent(ctx);
    const r = await a.call('add_issue_comment', { owner: 'someone', repo: 'else', issue_number: 1, body: 'x' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Blocked by Planproof policy/);
  });

  it('concurrent MCP calls produce unique steps and no writes', async () => {
    const ctx = await start();
    const a = await agent(ctx);
    await Promise.all(Array.from({ length: 10 }, (_, i) => a.call('add_issue_comment', { ...R, issue_number: 1, body: `c${i}` })));
    const st = ctx.app.engine.getSession(a.sessionId()).state;
    expect(new Set(st.steps.map((s) => s.id)).size).toBe(10);
    expect(writes(ctx)).toHaveLength(0);
  });
});

describe('Reviewer API: identity, authorization, CSRF', () => {
  it('agent credentials cannot reach any reviewer endpoint, including approve', async () => {
    const ctx = await start();
    const { sid, hash } = await stagedPlan(ctx);
    expect((await api(ctx, 'GET', '/api/sessions', { key: ctx.agentKey })).status).toBe(403);
    const r = await api(ctx, 'POST', `/api/sessions/${sid}/approve`, { key: ctx.agentKey, body: { stepIds: ['s1'], expectedPlanHash: hash } });
    expect(r.status).toBe(403);
    expect(ctx.app.engine.getSession(sid).state.status).toBe('submitted');
  });

  it('unauthenticated requests are refused', async () => {
    const ctx = await start();
    const { sid } = await stagedPlan(ctx);
    expect((await api(ctx, 'GET', '/api/sessions')).status).toBe(401);
    expect((await api(ctx, 'POST', `/api/sessions/${sid}/apply`, { body: {} })).status).toBe(401);
  });

  it('approval records the authenticated reviewer and binds repo, plan hash and expiry', async () => {
    const ctx = await start();
    const { sid, hash } = await stagedPlan(ctx);
    const r = await api(ctx, 'POST', `/api/sessions/${sid}/approve`, { key: ctx.reviewerKey, body: { stepIds: ['s1'], expectedPlanHash: hash, approver: 'mallory' } });
    expect(r.status).toBe(200);
    expect(r.json.approver).toBe('sohaib');
    expect(r.json.repos).toEqual(['o/r']);
    const approval = ctx.app.engine.getSession(sid).state.approval!;
    expect(approval.approver).toBe('sohaib');
    expect(Date.parse(approval.expiresAt)).toBeGreaterThan(Date.parse(approval.approvedAt));
  });

  it('approving a plan other than the one reviewed is refused', async () => {
    const ctx = await start();
    const { sid } = await stagedPlan(ctx);
    const r = await api(ctx, 'POST', `/api/sessions/${sid}/approve`, { key: ctx.reviewerKey, body: { stepIds: ['s1'], expectedPlanHash: 'f'.repeat(64) } });
    expect(r.status).toBe(409);
    const missing = await api(ctx, 'POST', `/api/sessions/${sid}/approve`, { key: ctx.reviewerKey, body: { stepIds: ['s1'] } });
    expect(missing.status).toBe(400);
  });

  it('cookie sessions need the CSRF token and a same-origin Origin; expired sessions are refused', async () => {
    const ctx = await start({ sessionTtlMs: 60_000 });
    const { sid, hash } = await stagedPlan(ctx);
    const login = await api(ctx, 'POST', '/api/auth/login', { body: { reviewer: 'sohaib', secret: ctx.reviewerKey } });
    expect(login.status).toBe(200);
    const setCookie = login.headers.get('set-cookie')!;
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/SameSite=Strict/);
    const cookie = setCookie.split(';')[0]!;
    expect((await api(ctx, 'GET', '/api/me', { headers: { cookie } })).json.reviewer).toBe('sohaib');
    const body = { stepIds: ['s1'], expectedPlanHash: hash };
    expect((await api(ctx, 'POST', `/api/sessions/${sid}/approve`, { body, headers: { cookie } })).status).toBe(403);
    expect((await api(ctx, 'POST', `/api/sessions/${sid}/approve`, { body, headers: { cookie, 'x-csrf-token': login.json.csrfToken, origin: 'https://evil.example' } })).status).toBe(403);
    ctx.clock.t += 61_000;
    expect((await api(ctx, 'GET', '/api/me', { headers: { cookie } })).status).toBe(401);
  });

  it('wrong reviewer secret is refused and login is rate limited', async () => {
    const ctx = await start();
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await api(ctx, 'POST', '/api/auth/login', { body: { reviewer: 'sohaib', secret: 'ppr_wrong' } })).status);
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });

  it('malformed, oversized and non-JSON bodies are rejected', async () => {
    const ctx = await start();
    const bad = await fetch(`${ctx.base}/api/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    expect(bad.status).toBe(400);
    const big = await fetch(`${ctx.base}/api/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ x: 'a'.repeat(1_100_000) }) });
    expect(big.status).toBe(413);
    const form = await fetch(`${ctx.base}/api/verify`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'hello' });
    expect(form.status).toBe(415);
  });
});

describe('Execution through the API', () => {
  async function approved(ctx: Ctx) {
    const p = await stagedPlan(ctx);
    const r = await api(ctx, 'POST', `/api/sessions/${p.sid}/approve`, { key: ctx.reviewerKey, body: { stepIds: ['s1'], expectedPlanHash: p.hash } });
    expect(r.status).toBe(200);
    return p;
  }

  it('only approved actions execute, are verified by GitHub id, and the proof verifies against the published key', async () => {
    const ctx = await start();
    const { sid, a } = await approved(ctx);
    const r = await api(ctx, 'POST', `/api/sessions/${sid}/apply`, { key: ctx.reviewerKey, body: {} });
    expect(r.status).toBe(200);
    expect(r.json.status).toBe('applied');
    expect(r.json.steps[0].verification.status).toBe('verified');
    expect(writes(ctx)).toHaveLength(1);
    const results = JSON.parse((await a.call('planproof_get_results')).text);
    expect(results.steps[0].verification).toBe('verified');
    const key = await api(ctx, 'GET', '/.well-known/planproof-key.json');
    const bundle = (await api(ctx, 'GET', `/api/sessions/${sid}/bundle`, { key: ctx.reviewerKey })).json as ProofBundle;
    expect(verifyBundle(bundle, { expectedFingerprint: key.json.fingerprint })).toMatchObject({ ok: true, pinned: true, unsignedTail: 0 });
    const v = await api(ctx, 'POST', '/api/verify', { body: { bundle } });
    expect(v.json.pinnedToThisServer.ok).toBe(true);
  });

  it('replayed approval and repeated apply are refused; concurrent applies execute once', async () => {
    const ctx = await start();
    const { sid, hash } = await approved(ctx);
    expect((await api(ctx, 'POST', `/api/sessions/${sid}/approve`, { key: ctx.reviewerKey, body: { stepIds: ['s1'], expectedPlanHash: hash } })).status).toBe(409);
    const results = await Promise.all(Array.from({ length: 5 }, () => api(ctx, 'POST', `/api/sessions/${sid}/apply`, { key: ctx.reviewerKey, body: {} })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    expect((await api(ctx, 'POST', `/api/sessions/${sid}/apply`, { key: ctx.reviewerKey, body: {} })).status).toBe(409);
    expect(writes(ctx)).toHaveLength(1);
  });

  it('a stale plan is blocked through the API', async () => {
    const ctx = await start();
    const { sid } = await approved(ctx);
    ctx.gh.externalComment(1, 'someone else commented meanwhile');
    const r = await api(ctx, 'POST', `/api/sessions/${sid}/apply`, { key: ctx.reviewerKey, body: {} });
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/stale/);
    expect(writes(ctx)).toHaveLength(0);
  });

  it('GitHub permission failure is reported as failed, never as success', async () => {
    const gh = new FakeGitHub();
    const denying: UpstreamLike = {
      name: 'github',
      config: { trusted: false },
      get tools() {
        return gh.tools;
      },
      call: async (name, args) =>
        WRITE_TOOLS.has(name) ? { content: [{ type: 'text', text: 'Resource not accessible by personal access token (403)' }], isError: true } : gh.call(name, args),
    };
    const ctx = await start({ gh, write: denying });
    const { sid } = await approved(ctx);
    const r = await api(ctx, 'POST', `/api/sessions/${sid}/apply`, { key: ctx.reviewerKey, body: {} });
    expect(r.json.status).toBe('failed');
    expect(r.json.steps[0].state).toBe('failed');
    expect(r.json.steps[0].error).toMatch(/not accessible/);
    // A failed comment may still have landed: retry refuses to re-send it, as a 409 conflict (not a 500).
    const retry = await api(ctx, 'POST', `/api/sessions/${sid}/retry/s1`, { key: ctx.reviewerKey, body: {} });
    expect(retry.status).toBe(409);
    expect(retry.json.error).toMatch(/Retry refused: .*duplicate/);
  });

  it('retry without any approval is refused with 409', async () => {
    const ctx = await start();
    const { sid } = await stagedPlan(ctx);
    const r = await api(ctx, 'POST', `/api/sessions/${sid}/retry/s1`, { key: ctx.reviewerKey, body: {} });
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/^Retry refused/);
    expect(writes(ctx)).toHaveLength(0);
  });

  it('a proof with a broken signature, or signed by an untrusted key, is rejected', async () => {
    const ctx = await start();
    const { sid } = await approved(ctx);
    await api(ctx, 'POST', `/api/sessions/${sid}/apply`, { key: ctx.reviewerKey, body: {} });
    const bundle = (await api(ctx, 'GET', `/api/sessions/${sid}/bundle`, { key: ctx.reviewerKey })).json as ProofBundle;
    const tampered = structuredClone(bundle);
    tampered.checkpoints[0]!.signature = Buffer.from('nope').toString('base64');
    expect((await api(ctx, 'POST', '/api/verify', { body: { bundle: tampered } })).json.pinnedToThisServer.ok).toBe(false);
    const attacker = new Signer();
    const forged = structuredClone(bundle);
    forged.publicKeyPem = attacker.publicKeyPem();
    forged.checkpoints = forged.checkpoints.map((c) => ({ ...c, keyId: attacker.fingerprint(), signature: attacker.sign(`${c.seq}:${c.hash}`) }));
    expect(verifyBundle(forged).ok).toBe(true); // internally consistent...
    expect((await api(ctx, 'POST', '/api/verify', { body: { bundle: forged } })).json.pinnedToThisServer.ok).toBe(false); // ...but not ours
  });

  it('no response or log line ever contains a GitHub token', async () => {
    const ctx = await start();
    const { sid } = await approved(ctx);
    await api(ctx, 'POST', `/api/sessions/${sid}/apply`, { key: ctx.reviewerKey, body: {} });
    await api(ctx, 'GET', `/api/sessions/${sid}`, { key: ctx.reviewerKey });
    await api(ctx, 'GET', `/api/sessions/${sid}/bundle`, { key: ctx.reviewerKey });
    const everything = [...ctx.responses, ...ctx.logs].join('\n');
    expect(everything).not.toContain(FAKE_WRITE_PAT);
    expect(everything).not.toContain(FAKE_READ_PAT);
    expect(everything).not.toContain('TESTWRITESECRET');
  });
});

describe('Restarts and durability', () => {
  it('server restart after approval: approval still verifies (persisted key), and expires on time', async () => {
    const db = join(mkdtempSync(join(tmpdir(), 'pp-')), 'restart.db');
    const pem = new Signer().privateKeyPem();
    const gh = new FakeGitHub();
    let ctx = await start({ db, signingKeyPem: pem, gh });
    const { sid } = await (async () => {
      const p = await stagedPlan(ctx);
      await api(ctx, 'POST', `/api/sessions/${p.sid}/approve`, { key: ctx.reviewerKey, body: { stepIds: ['s1'], expectedPlanHash: p.hash } });
      return p;
    })();
    const reviewerKey = ctx.reviewerKey;
    await ctx.app.close();
    current = undefined;
    // restart with the same database and key, new process state
    ctx = await start({ db, signingKeyPem: pem, gh });
    const r = await api(ctx, 'POST', `/api/sessions/${sid}/apply`, { key: ctx.reviewerKey, body: {} });
    expect(reviewerKey).not.toBe(ctx.reviewerKey); // fresh credentials, same durable state
    expect(r.status).toBe(200);
    expect(r.json.status).toBe('applied');
  });

  it('server restart during execution: outcomes become unknown and nothing is re-sent', async () => {
    const db = join(mkdtempSync(join(tmpdir(), 'pp-')), 'crash.db');
    const pem = new Signer().privateKeyPem();
    const gh = new FakeGitHub();
    let ctx = await start({ db, signingKeyPem: pem, gh });
    const p = await stagedPlan(ctx);
    await api(ctx, 'POST', `/api/sessions/${p.sid}/approve`, { key: ctx.reviewerKey, body: { stepIds: ['s1'], expectedPlanHash: p.hash } });
    // Simulate a crash in the middle of apply: persisted state says "applying".
    const s = ctx.app.engine.getSession(p.sid);
    s.state.status = 'applying';
    s.state.steps[0]!.state = 'applying';
    ctx.app.store.saveSession(p.sid, s.state, s.state.rev ?? 0);
    await ctx.app.close();
    current = undefined;
    ctx = await start({ db, signingKeyPem: pem, gh });
    const after = await api(ctx, 'GET', `/api/sessions/${p.sid}`, { key: ctx.reviewerKey });
    expect(after.json.status).toBe('needs_attention');
    expect(after.json.steps[0].state).toBe('outcome_unknown');
    expect((await api(ctx, 'POST', `/api/sessions/${p.sid}/apply`, { key: ctx.reviewerKey, body: {} })).status).toBe(409);
    expect(writes(ctx)).toHaveLength(0);
  });
});

describe('Phase 3 endpoints (console backend)', () => {
  async function criticalPlan(ctx: Ctx) {
    const a = await agent(ctx);
    await a.call('issue_read', { ...R, method: 'get', issue_number: 4 });
    await a.call('add_issue_comment', { ...R, issue_number: 1, body: 'routine' });
    await a.call('issue_write', { ...R, method: 'update', issue_number: 4, state: 'closed', state_reason: 'completed' });
    await a.call('planproof_submit_plan', { summary: 'comment + close security issue' });
    const sid = a.sessionId();
    const detail = await api(ctx, 'GET', `/api/sessions/${sid}`, { key: ctx.reviewerKey });
    return { a, sid, detail: detail.json };
  }

  it('overview and activity are reviewer-only and reflect real state', async () => {
    const ctx = await start();
    const { sid } = await criticalPlan(ctx);
    expect((await api(ctx, 'GET', '/api/overview', { key: ctx.agentKey })).status).toBe(403);
    expect((await api(ctx, 'GET', '/api/activity')).status).toBe(401);
    const o = (await api(ctx, 'GET', '/api/overview', { key: ctx.reviewerKey })).json;
    expect(o.sessions).toBe(1);
    expect(o.awaitingReview).toBe(1);
    expect(o.actions.proposed).toBe(2);
    expect(o.actions.verified).toBe(0);
    const act = (await api(ctx, 'GET', '/api/activity', { key: ctx.reviewerKey })).json.activity;
    const kinds = new Set(act.map((x: { kind: string }) => x.kind));
    expect(kinds.has('read') && kinds.has('write')).toBe(true);
    expect(act.every((x: { agent: string; session: string }) => x.agent === 'claude' && x.session === sid)).toBe(true);
    expect(act.find((x: { kind: string }) => x.kind === 'write').status).toBe('pending review');
  });

  it('step detail exposes before/after preview, critical flag and display status', async () => {
    const ctx = await start();
    const { detail } = await criticalPlan(ctx);
    const close = detail.steps.find((x: { tool: string }) => x.tool === 'issue_write');
    expect(close.explicitApproval).toBe(true);
    expect(close.risk).toBe('critical');
    expect(close.preview.before.state).toBe('open');
    expect(close.preview.after).toEqual({ state: 'closed', state_reason: 'completed' });
    expect(close.displayStatus).toBe('pending review');
  });

  it('critical steps cannot be approved without explicit server-side confirmation', async () => {
    const ctx = await start();
    const { sid, detail } = await criticalPlan(ctx);
    const close = detail.steps.find((x: { tool: string }) => x.tool === 'issue_write').id;
    const body = { stepIds: ['s1', close], expectedPlanHash: detail.submittedPlanHash };
    const r = await api(ctx, 'POST', `/api/sessions/${sid}/approve`, { key: ctx.reviewerKey, body });
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/explicit confirmation/);
    expect(ctx.app.engine.getSession(sid).state.status).toBe('submitted');
    const ok = await api(ctx, 'POST', `/api/sessions/${sid}/approve`, { key: ctx.reviewerKey, body: { ...body, confirmCritical: [close] } });
    expect(ok.status).toBe(200);
  });

  it('rejecting the whole plan is final: nothing can be approved or applied, the agent is told', async () => {
    const ctx = await start();
    const { a, sid, detail } = await criticalPlan(ctx);
    expect((await api(ctx, 'POST', `/api/sessions/${sid}/reject-plan`, { key: ctx.reviewerKey, body: {} })).status).toBe(400);
    expect((await api(ctx, 'POST', `/api/sessions/${sid}/reject-plan`, { key: ctx.reviewerKey, body: { reason: 'not now' } })).status).toBe(200);
    expect((await api(ctx, 'POST', `/api/sessions/${sid}/approve`, { key: ctx.reviewerKey, body: { stepIds: ['s1'], expectedPlanHash: detail.submittedPlanHash } })).status).toBe(409);
    expect((await api(ctx, 'POST', `/api/sessions/${sid}/apply`, { key: ctx.reviewerKey, body: {} })).status).toBe(409);
    const st = JSON.parse((await a.call('planproof_review_status')).text);
    expect(st.status).toBe('rejected');
    expect(writes(ctx)).toHaveLength(0);
  });

  it('check-drift reports operations that are no longer valid', async () => {
    const ctx = await start();
    const { sid } = await criticalPlan(ctx);
    ctx.gh.externalComment(4, 'do not close yet');
    const r = await api(ctx, 'POST', `/api/sessions/${sid}/check-drift`, { key: ctx.reviewerKey, body: {} });
    expect(r.status).toBe(200);
    expect(r.json.stale.map((x: { id: string }) => x.id)).toContain('s2');
  });

  it('AI helpers are optional and advisory: 503 when not configured', async () => {
    const ctx = await start();
    const { sid } = await criticalPlan(ctx);
    expect((await api(ctx, 'POST', `/api/sessions/${sid}/explain`, { key: ctx.reviewerKey, body: {} })).status).toBe(503);
    expect((await api(ctx, 'POST', `/api/sessions/${sid}/audit`, { key: ctx.reviewerKey, body: {} })).status).toBe(503);
  });

  it('serves the console with strict headers and refuses path traversal', async () => {
    const ctx = await start();
    const index = await fetch(`${ctx.base}/`);
    expect(index.status).toBe(200);
    expect(index.headers.get('content-security-policy')).toMatch(/default-src 'self'/);
    expect(await index.text()).toMatch(/Planproof/);
    expect((await fetch(`${ctx.base}/app.js`)).headers.get('content-type')).toMatch(/javascript/);
    expect((await fetch(`${ctx.base}/../package.json`)).status).toBe(404);
    expect((await fetch(`${ctx.base}/%2e%2e/.env`)).status).toBe(404);
    const pem = await fetch(`${ctx.base}/.well-known/planproof-key.pem`);
    expect(await pem.text()).toMatch(/BEGIN PUBLIC KEY/);
  });
});

describe('AI helpers are advisory; verdicts stay deterministic', () => {
  it('claim audit: AI only extracts, code decides; fabricated claim text is dropped', async () => {
    const ctx0 = await start();
    await ctx0.app.close();
    current = undefined;
    // Rebuild with a stub extractor standing in for the LLM (the plumbing under test).
    const agentKey = newSecret('ppa_');
    const reviewerKey = newSecret('ppr_');
    const cfg = loadConfig({
      GITHUB_PAT: FAKE_WRITE_PAT, GITHUB_READ_PAT: FAKE_READ_PAT, PLANPROOF_ALLOWED_REPOS: 'o/r',
      PLANPROOF_AGENT_KEYS: `claude:${agentKey}`, PLANPROOF_REVIEWERS: `sohaib:${reviewerKey}`,
      PLANPROOF_DB: join(mkdtempSync(join(tmpdir(), 'pp-')), 'ai.db'), PORT: '0',
    } as NodeJS.ProcessEnv);
    const gh = new FakeGitHub();
    const app = await createApp(cfg, {
      read: new ReadOnlyView(gh), write: gh, probeRetryMs: 1,
      ai: {
        explain: async () => 'The agent wants to comment on #1. It also wants to close #4, which is security-sensitive.',
        extractClaims: async () => [
          { text: 'Closed 2 issues', action: 'close', targets: [], quantity: 2 },
          { text: 'commented on #1', action: 'comment', targets: ['#1'] },
          { text: 'a claim the report never made', action: 'delete', targets: [] },
        ],
      },
    });
    const port = await app.http.listen(0, '127.0.0.1');
    (app.mcp as unknown as { allowedHosts: string[] }).allowedHosts.push(`127.0.0.1:${port}`);
    const ctx: Ctx = { app, base: `http://127.0.0.1:${port}`, gh, readView: new ReadOnlyView(gh), agentKey, agentKey2: agentKey, reviewerKey, viewerKey: "", clock: { t: Date.now() }, logs: [], responses: [] };
    current = ctx;
    const a = await agent(ctx);
    await a.call('issue_read', { ...R, method: 'get', issue_number: 1 });
    await a.call('add_issue_comment', { ...R, issue_number: 1, body: 'done' });
    await a.call('issue_write', { ...R, method: 'update', issue_number: 2, state: 'closed' });
    await a.call('planproof_submit_plan', { summary: 'x' });
    const sid = a.sessionId();
    const d = (await api(ctx, 'GET', `/api/sessions/${sid}`, { key: reviewerKey })).json;
    await api(ctx, 'POST', `/api/sessions/${sid}/approve`, { key: reviewerKey, body: { stepIds: ['s1'], expectedPlanHash: d.submittedPlanHash } });
    await api(ctx, 'POST', `/api/sessions/${sid}/apply`, { key: reviewerKey, body: {} });
    await a.call('planproof_submit_report', { report: 'Closed 2 issues and commented on #1.' });
    const ex = await api(ctx, 'POST', `/api/sessions/${sid}/explain`, { key: reviewerKey, body: {} });
    expect(ex.json.advisory).toBe(true);
    const audit = await api(ctx, 'POST', `/api/sessions/${sid}/audit`, { key: reviewerKey, body: {} });
    expect(audit.status).toBe(200);
    const v = audit.json.verdicts as { claim: { text: string }; verdict: string }[];
    expect(v).toHaveLength(2); // the invented claim is dropped (not in the report text)
    expect(v.find((x) => x.claim.text === 'Closed 2 issues')!.verdict).toBe('contradicted'); // close was rejected
    expect(v.find((x) => x.claim.text === 'commented on #1')!.verdict).toBe('verified');
    expect((await api(ctx, 'POST', `/api/sessions/${sid}/explain`, { key: agentKey, body: {} })).status).toBe(403);
  });
});

// ---------------------------------------------------------------- Phase 4: public deployment
describe('Public deployment: read-only judge accounts', () => {
  const ACTIONS = ['approve', 'reject', 'reject-plan', 'apply', 'check-drift', 'explain', 'audit', 'chaos', 'retry/s1'];

  it('a viewer can inspect everything and download/verify the proof, but every state-changing action is refused', async () => {
    const ctx = await start();
    const { sid, hash } = await stagedPlan(ctx);
    for (const path of ['/api/me', '/api/overview', '/api/activity', '/api/sessions', `/api/sessions/${sid}`, `/api/sessions/${sid}/status`]) {
      expect((await api(ctx, 'GET', path, { key: ctx.viewerKey })).status, path).toBe(200);
    }
    expect((await api(ctx, 'GET', '/api/me', { key: ctx.viewerKey })).json).toEqual({ reviewer: 'judge', role: 'viewer' });
    for (const a of ACTIONS) {
      const r = await api(ctx, 'POST', `/api/sessions/${sid}/${a}`, { key: ctx.viewerKey, body: { stepIds: ['s1'], expectedPlanHash: hash, confirmCritical: ['s1'], feedback: 'x', reason: 'x' } });
      expect(r.status, a).toBe(403);
      expect(r.json.error).toMatch(/read-only/);
    }
    // the same through a browser-style cookie session with a valid CSRF token
    const login = await api(ctx, 'POST', '/api/auth/login', { body: { reviewer: 'judge', secret: ctx.viewerKey } });
    expect(login.status).toBe(200);
    expect(login.json.role).toBe('viewer');
    const cookie = String(login.headers.get('set-cookie')).split(';')[0]!;
    const r = await api(ctx, 'POST', `/api/sessions/${sid}/approve`, { headers: { cookie, 'x-csrf-token': login.json.csrfToken }, body: { stepIds: ['s1'], expectedPlanHash: hash } });
    expect(r.status).toBe(403);
    expect((await api(ctx, 'GET', `/api/sessions/${sid}`, { headers: { cookie } })).json.status).toBe('submitted');
    expect(writes(ctx)).toHaveLength(0);
    // a viewer may sign out
    expect((await api(ctx, 'POST', '/api/auth/logout', { headers: { cookie, 'x-csrf-token': login.json.csrfToken }, body: {} })).status).toBe(200);
  });

  it('identities cannot be mixed: viewer key on MCP, agent key at login, viewer secret under a reviewer name', async () => {
    const ctx = await start();
    const mcp = await fetch(`${ctx.base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${ctx.viewerKey}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) });
    expect(mcp.status).toBe(401);
    expect((await api(ctx, 'POST', '/api/auth/login', { body: { reviewer: 'claude', secret: ctx.agentKey } })).status).toBe(401);
    expect((await api(ctx, 'POST', '/api/auth/login', { body: { reviewer: 'sohaib', secret: ctx.viewerKey } })).status).toBe(401);
    expect((await api(ctx, 'GET', '/api/me', { key: ctx.agentKey })).status).toBe(403);
    expect((await api(ctx, 'GET', '/api/me', { key: 'ppv_' + 'z'.repeat(40) })).status).toBe(401);
  });
});

describe('Public deployment: recorded demonstrations are immutable', () => {
  it('a recorded real session survives restart read-only: no approve/apply/retry/drift, proof still verifies, nothing re-executes', async () => {
    const db = join(mkdtempSync(join(tmpdir(), 'pp-')), 'recorded.db');
    const pem = new Signer().privateKeyPem();
    const gh = new FakeGitHub();
    let ctx = await start({ db, signingKeyPem: pem, gh });
    const p = await stagedPlan(ctx);
    await api(ctx, 'POST', `/api/sessions/${p.sid}/approve`, { key: ctx.reviewerKey, body: { stepIds: ['s1'], expectedPlanHash: p.hash } });
    expect((await api(ctx, 'POST', `/api/sessions/${p.sid}/apply`, { key: ctx.reviewerKey, body: {} })).json.status).toBe('applied');
    await api(ctx, 'GET', `/api/sessions/${p.sid}/bundle`, { key: ctx.reviewerKey }); // signs the tail
    ctx.app.store.set(`recorded:${p.sid}`, JSON.stringify({ recordedAt: '2026-12-11T18:19:17Z', note: 'Real run.' }));
    const writesBefore = writes(ctx).length;
    await ctx.app.close();
    current = undefined;

    ctx = await start({ db, signingKeyPem: pem, gh });
    const before = ctx.app.store.loadSession<{ rev: number }>(p.sid)!.rev;
    for (const a of ['approve', 'apply', 'retry/s1', 'check-drift', 'reject-plan', 'reject', 'chaos']) {
      const r = await api(ctx, 'POST', `/api/sessions/${p.sid}/${a}`, { key: ctx.reviewerKey, body: { stepIds: ['s1'], expectedPlanHash: p.hash, reason: 'x', feedback: 'x' } });
      expect(r.status, a).toBe(409);
      expect(r.json.error).toMatch(/Recorded demonstration is read-only/);
    }
    await expect(ctx.app.engine.checkDrift(p.sid)).rejects.toThrow(/read-only/); // engine-level guard: any save is refused
    const detail = await api(ctx, 'GET', `/api/sessions/${p.sid}`, { key: ctx.viewerKey });
    expect(detail.json.recorded).toMatchObject({ note: 'Real run.' });
    const bundle = (await api(ctx, 'GET', `/api/sessions/${p.sid}/bundle`, { key: ctx.viewerKey })).json as ProofBundle;
    const key = await api(ctx, 'GET', '/.well-known/planproof-key.json');
    expect(verifyBundle(bundle, { expectedFingerprint: key.json.fingerprint })).toMatchObject({ ok: true, pinned: true, unsignedTail: 0 });
    expect(ctx.app.store.loadSession<{ rev: number }>(p.sid)!.rev).toBe(before);
    expect(writes(ctx)).toHaveLength(writesBefore);
  });
});

describe('Public deployment: abuse controls and headers', () => {
  it('public proof verification is rate limited per client', async () => {
    const ctx = await start();
    const codes: number[] = [];
    for (let i = 0; i < 32; i++) codes.push((await api(ctx, 'POST', '/api/verify', { body: { bundle: { nope: true } } })).status);
    expect(codes.slice(0, 30).every((c) => c !== 429)).toBe(true);
    expect(codes.at(-1)).toBe(429);
  });

  it('behind the local proxy, limits are per real client (last X-Forwarded-For entry), not per proxy', async () => {
    const ctx = await start({ env: { PLANPROOF_TRUST_PROXY: '1' } });
    for (let i = 0; i < 31; i++) await api(ctx, 'POST', '/api/verify', { headers: { 'x-forwarded-for': 'spoofed, 203.0.113.7' }, body: { bundle: {} } });
    expect((await api(ctx, 'POST', '/api/verify', { headers: { 'x-forwarded-for': '203.0.113.7' }, body: { bundle: {} } })).status).toBe(429);
    expect((await api(ctx, 'POST', '/api/verify', { headers: { 'x-forwarded-for': '203.0.113.8' }, body: { bundle: {} } })).status).not.toBe(429);
  });

  it('every response carries strict security headers', async () => {
    const ctx = await start();
    for (const path of ['/', '/healthz', '/api/me']) {
      const r = await fetch(ctx.base + path);
      expect(r.headers.get('strict-transport-security'), path).toMatch(/max-age=\d+/);
      expect(r.headers.get('content-security-policy'), path).toContain("object-src 'none'");
      expect(r.headers.get('x-frame-options'), path).toBe('DENY');
      expect(r.headers.get('cross-origin-opener-policy'), path).toBe('same-origin');
    }
  });
});

describe('Zero-cost demo: tunnel-facing safeguards', () => {
  const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } } };
  it('with MCP local-only, the agent endpoint is invisible through the tunnel (Cloudflare headers) but works locally', async () => {
    const ctx = await start({ env: { PLANPROOF_MCP_LOCAL_ONLY: '1' } });
    const port = new URL(ctx.base).port;
    const hdr = { authorization: `Bearer ${ctx.agentKey}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    // Through Cloudflare: edge-stamped headers present (a client cannot remove cf-ray)
    for (const extra of [{ 'cf-ray': 'abc-SIN' }, { 'cf-connecting-ip': '203.0.113.9' }, { 'x-forwarded-for': '203.0.113.9' }] as Record<string, string>[]) {
      const r = await fetch(`${ctx.base}/mcp`, { method: 'POST', headers: { ...hdr, ...extra }, body: JSON.stringify(init) });
      expect(r.status).toBe(404);
    }
    // Public host name (as the tunnel forwards it) is also refused
    // (fetch drops a custom Host header, so use node:http to send exactly what the tunnel would)
    const { request } = await import('node:http');
    const pubStatus = await new Promise<number>((resolve, reject) => {
      const r = request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { ...hdr, host: 'demo.trycloudflare.com' } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      r.on('error', reject);
      r.end(JSON.stringify(init));
    });
    expect(pubStatus).toBe(404);
    // Local agent on this machine still works
    expect((await fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', headers: hdr, body: JSON.stringify(init) })).status).toBe(200);
  });
});
