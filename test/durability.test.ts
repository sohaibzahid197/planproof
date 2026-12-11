// Two engine "processes" (separate Engine + separate SQLite connections) sharing one
// database file. In-memory locks cannot coordinate them; the durable store must.

import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GitHubAdapter } from '../src/adapters/github.ts';
import { Signer } from '../src/core/ledger.ts';
import { loadPolicy } from '../src/core/policy.ts';
import { Engine, type SessionState } from '../src/gateway/engine.ts';
import { ConcurrentModificationError, Store } from '../src/gateway/store.ts';
import { FakeGitHub } from './fake-github.ts';

const rules = loadPolicy(readFileSync(new URL('../policies/default.yaml', import.meta.url), 'utf8'));
const R = { owner: 'o', repo: 'r' };

function twoProcesses() {
  const db = join(mkdtempSync(join(tmpdir(), 'pp-dur-')), 'shared.db');
  const gh = new FakeGitHub();
  const signer = new Signer();
  const mk = () =>
    new Engine({ upstreams: [gh], adapters: new Map([['github', new GitHubAdapter()]]), rules, allowlist: ['o/r'], signer, store: new Store(db), probeRetryMs: 1 });
  return { gh, a: mk(), b: mk(), db };
}

describe('durability across processes', () => {
  it('a session created in process A is visible to process B', async () => {
    const { a, b } = twoProcesses();
    const sid = a.createSession('shared').state.id;
    await a.handleCall(sid, 'add_issue_comment', { ...R, issue_number: 1, body: 'hello' });
    expect(b.getSession(sid).state.steps).toHaveLength(1);
  });

  it('concurrent apply from two processes executes each write exactly once', async () => {
    const { a, b, gh } = twoProcesses();
    const sid = a.createSession('shared').state.id;
    await a.handleCall(sid, 'add_issue_comment', { ...R, issue_number: 1, body: 'exactly once' });
    a.submitPlan(a.getSession(sid), 'x');
    await a.approve(sid, ['s1']);
    const results = await Promise.allSettled([a.apply(sid), b.apply(sid)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(gh.issues.get(1)!.comments.filter((c) => c.body === 'exactly once')).toHaveLength(1);
  });

  it('a stale in-memory copy cannot overwrite newer state (compare-and-swap)', async () => {
    const { a, b, db } = twoProcesses();
    const sid = a.createSession('shared').state.id;
    const staleCopy = structuredClone(b.getSession(sid).state) as SessionState; // B reads
    await a.handleCall(sid, 'add_issue_comment', { ...R, issue_number: 1, body: 'newer' }); // A writes
    const store = new Store(db);
    expect(() => store.saveSession(sid, staleCopy, staleCopy.rev ?? 0)).toThrow(ConcurrentModificationError);
  });

  it('after one process approves, the other applies using the persisted signed approval', async () => {
    const { a, b, gh } = twoProcesses();
    const sid = a.createSession('shared').state.id;
    await a.handleCall(sid, 'add_issue_comment', { ...R, issue_number: 1, body: 'cross-process' });
    a.submitPlan(a.getSession(sid), 'x');
    await a.approve(sid, ['s1']);
    const st = await b.apply(sid);
    expect(st.status).toBe('applied');
    expect(gh.issues.get(1)!.comments.some((c) => c.body === 'cross-process')).toBe(true);
  });
});
