// Console logic, run under Node's WebCrypto (same API as the browser).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GitHubAdapter } from '../src/adapters/github.ts';
import { jcs as serverJcs } from '../src/core/hash.ts';
import { Signer, verifyBundle } from '../src/core/ledger.ts';
import { loadPolicy } from '../src/core/policy.ts';
import { Engine } from '../src/gateway/engine.ts';
import { stepStatus } from '../src/gateway/http.ts';
// @ts-expect-error plain JS module shipped to the browser
import * as lib from '../console/lib.js';
import { FakeGitHub } from './fake-github.ts';

const rules = loadPolicy(readFileSync(new URL('../policies/default.yaml', import.meta.url), 'utf8'));
const R = { owner: 'o', repo: 'r' };

async function realBundle() {
  const signer = new Signer();
  const engine = new Engine({ upstreams: [new FakeGitHub()], adapters: new Map([['github', new GitHubAdapter()]]), rules, allowlist: ['o/r'], signer, probeRetryMs: 1 });
  const sid = engine.createSession('t').state.id;
  await engine.handleCall(sid, 'add_issue_comment', { ...R, issue_number: 1, body: 'héllo "quoted" \n ✓ 🔥' });
  engine.submitPlan(engine.getSession(sid), 'x');
  await engine.approve(sid, ['s1']);
  await engine.apply(sid);
  return { bundle: engine.bundle(sid), signer };
}

describe('console: in-browser proof verification', () => {
  it('agrees with the server verifier on a real bundle (pinned)', async () => {
    const { bundle, signer } = await realBundle();
    expect(verifyBundle(bundle, { expectedFingerprint: signer.fingerprint() }).ok).toBe(true);
    const r = await lib.verifyBundleInBrowser(bundle, signer.fingerprint());
    expect(r).toMatchObject({ ok: true, pinned: true, unsignedTail: 0, keyFingerprint: signer.fingerprint() });
  });

  it('rejects a proof whose last events are not covered by a signature (unsigned tail)', async () => {
    const { bundle, signer } = await realBundle();
    const t = structuredClone(bundle);
    t.checkpoints = t.checkpoints.slice(0, 1);
    const r = await lib.verifyBundleInBrowser(t, signer.fingerprint());
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/not covered by any signature/);
  });

  it('rejects a tampered event, a forged signature, and the wrong key', async () => {
    const { bundle, signer } = await realBundle();
    const t1 = structuredClone(bundle);
    (t1.events[2]!.payload as Record<string, unknown>).tampered = true;
    expect((await lib.verifyBundleInBrowser(t1, signer.fingerprint())).ok).toBe(false);
    const t2 = structuredClone(bundle);
    t2.checkpoints[0]!.signature = Buffer.from('x'.repeat(64)).toString('base64');
    expect((await lib.verifyBundleInBrowser(t2, signer.fingerprint())).error).toMatch(/invalid signature/);
    expect((await lib.verifyBundleInBrowser(bundle, new Signer().fingerprint())).error).toMatch(/unexpected key/);
    const t3 = structuredClone(bundle);
    t3.events.splice(1, 1);
    expect((await lib.verifyBundleInBrowser(t3, signer.fingerprint())).ok).toBe(false);
  });

  it('canonical JSON matches the server (unicode, escapes, key order, numbers)', () => {
    const samples = [{ b: 1, a: [true, null, 'x'], c: { z: 'é"\n\u0001', y: 1.5e-7, x: -0 } }, 'plain', 42, [{ k: '🔥' }]];
    for (const v of samples) expect(lib.jcs(v)).toBe(serverJcs(v));
  });
});

describe('console: dependency preview and statuses', () => {
  const steps = [
    { id: 's1', dependsOn: [] },
    { id: 's2', dependsOn: ['s1'] },
    { id: 's3', dependsOn: ['s2'] },
    { id: 's4', dependsOn: [] },
  ];
  it('deselecting a prerequisite excludes its dependents (mirrors the server)', () => {
    const p = lib.closurePreview(steps, ['s2', 's3', 's4']);
    expect(p.approved).toEqual(['s4']);
    expect([...p.excluded.keys()]).toEqual(['s2', 's3']);
  });

  it('unknown or unverified outcomes are never shown as success', () => {
    for (const s of ['outcome unknown', 'executed (verifying)', 'executed (unverifiable)', 'needs attention', 'blocked (stale)', 'applied_unverified', 'partially_applied', 'needs_attention']) {
      expect(lib.statusTone(s)).not.toBe('success');
    }
    expect(lib.statusTone('verified')).toBe('success');
  });

  it('server step status: executed-but-unverified never reads as verified', () => {
    const base = { decision: 'approved', state: 'applied' } as never;
    expect(stepStatus({ ...(base as object), verification: { status: 'failed' } } as never)).toBe('needs attention');
    expect(stepStatus({ ...(base as object), verification: { status: 'probe_error' } } as never)).toBe('needs attention');
    expect(stepStatus({ ...(base as object), verification: { status: 'unverifiable' } } as never)).toBe('executed (unverifiable)');
    expect(stepStatus({ ...(base as object) } as never)).toBe('executed (verifying)');
    expect(stepStatus({ decision: 'approved', state: 'outcome_unknown' } as never)).toBe('outcome unknown');
    expect(stepStatus({ ...(base as object), verification: { status: 'verified' } } as never)).toBe('verified');
  });
});
