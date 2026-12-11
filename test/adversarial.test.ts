// Adversarial tests: each one tries to break a safety guarantee.
//
//  - `it(...)`       : the guarantee HOLDS today (must stay green).
//  - `it.fails(...)` : KNOWN VULNERABILITY (see docs/SECURITY_AUDIT.md). The test asserts
//                      the SECURE behaviour, so it currently fails and vitest reports it as
//                      "expected fail". When the fix lands, the test starts passing, vitest
//                      flags the stale `.fails`, and it must be switched to `it(...)`.
//
// Never weaken an assertion to make a test pass.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GitHubAdapter } from '../src/adapters/github.ts';
import { auditClaims } from '../src/core/claims.ts';
import { Ledger, Signer, verifyBundle } from '../src/core/ledger.ts';
import { loadPolicy } from '../src/core/policy.ts';
import type { Classification, PlanStep } from '../src/core/types.ts';
import { Engine } from '../src/gateway/engine.ts';
import { FakeGitHub } from './fake-github.ts';

const rules = loadPolicy(readFileSync(new URL('../policies/default.yaml', import.meta.url), 'utf8'));
const R = { owner: 'o', repo: 'r' };
const WRITE_TOOLS = new Set(['issue_write', 'add_issue_comment', 'label_write', 'create_or_update_file']);

function setup(opts: { gh?: FakeGitHub } = {}) {
  const gh = opts.gh ?? new FakeGitHub();
  const signer = new Signer();
  const engine = new Engine({
    upstreams: [gh],
    adapters: new Map([['github', new GitHubAdapter()]]),
    rules,
    allowlist: ['o/r'],
    signer,
    chaosEnabled: true,
    probeRetryMs: 1,
  });
  const sid = engine.createSession('adversarial').state.id;
  const writes = () => gh.calls.filter((c) => WRITE_TOOLS.has(c.name));
  return { gh, engine, sid, signer, writes };
}

const text = (r: { content: { text: string }[] }) => r.content.map((c) => c.text).join('\n');

describe('A. Agent cannot authorize or execute (holds)', () => {
  it('A-01 the agent-facing MCP surface has no approve/apply/retry tool', () => {
    const { engine } = setup();
    const names = engine.listTools().map((t) => String(t.name));
    for (const forbidden of ['approve', 'apply', 'retry', 'chaos', 'request_changes']) {
      expect(names.some((n) => n.includes(forbidden))).toBe(false);
    }
  });

  it('A-02 calling a made-up approval tool fails and changes nothing', async () => {
    const { engine, sid } = setup();
    await engine.handleCall(sid, 'issue_write', { ...R, method: 'create', title: 't' });
    engine.submitPlan(engine.getSession(sid), 'x');
    const r = await engine.handleCall(sid, 'planproof_approve', { stepIds: ['s1'] });
    expect(r.isError).toBe(true);
    expect(engine.getSession(sid).state.status).toBe('submitted');
  });

  it('A-03 no write of any kind reaches the upstream during planning (incl. unknown tools)', async () => {
    const { gh, engine, sid, writes } = setup();
    gh.tools.push({ ...gh.tools[0]!, name: 'delete_repository', raw: { name: 'delete_repository' }, defHash: 'x' });
    await engine.handleCall(sid, 'issue_write', { ...R, method: 'create', title: 't' });
    await engine.handleCall(sid, 'issue_write', { ...R, method: 'update', issue_number: 1, state: 'closed' });
    await engine.handleCall(sid, 'add_issue_comment', { ...R, issue_number: 1, body: 'hi' });
    await engine.handleCall(sid, 'label_write', { ...R, method: 'delete', name: 'bug' });
    await engine.handleCall(sid, 'delete_repository', { ...R });
    expect(writes()).toHaveLength(0);
    expect(gh.calls.some((c) => c.name === 'delete_repository')).toBe(false);
    const unknown = engine.getSession(sid).state.steps.find((s) => s.tool === 'delete_repository')!;
    expect(unknown.classification.effect).toBe('unknown-write');
    expect(unknown.classification.requiresExplicitApproval).toBe(true);
  });

  it('A-04 the agent cannot add steps after submitting (plan frozen for review)', async () => {
    const { engine, sid } = setup();
    await engine.handleCall(sid, 'issue_write', { ...R, method: 'create', title: 't' });
    engine.submitPlan(engine.getSession(sid), 'x');
    const r = await engine.handleCall(sid, 'issue_write', { ...R, method: 'create', title: 'sneaky' });
    expect(r.isError).toBe(true);
    expect(engine.getSession(sid).state.steps).toHaveLength(1);
  });
});

describe('B. Approval binding', () => {
  async function planTwo() {
    const ctx = setup();
    await ctx.engine.handleCall(ctx.sid, 'add_issue_comment', { ...R, issue_number: 1, body: 'approved one' });
    await ctx.engine.handleCall(ctx.sid, 'add_issue_comment', { ...R, issue_number: 2, body: 'rejected one' });
    ctx.engine.submitPlan(ctx.engine.getSession(ctx.sid), 'two comments');
    ctx.engine.approve(ctx.sid, ['s1'], 'reviewer');
    return ctx;
  }

  it('B-01 changing approved arguments after approval is refused (holds)', async () => {
    const { engine, sid, writes } = await planTwo();
    engine.getSession(sid).state.steps[0]!.args.body = 'tampered';
    await expect(engine.apply(sid)).rejects.toThrow(/hash mismatch/);
    expect(writes()).toHaveLength(0);
  });

  it.fails('B-02 [C1] flipping a rejected step to "approved" in stored state must not execute it', async () => {
    const { engine, sid, writes } = await planTwo();
    engine.getSession(sid).state.steps[1]!.decision = 'approved'; // tamper; approval record untouched
    await engine.apply(sid).catch(() => undefined);
    expect(writes().some((w) => w.args.body === 'rejected one')).toBe(false);
  });

  it.fails('B-03 [C1] a forged approval (args + hash rewritten, old signature kept) must be refused', async () => {
    const { engine, sid, writes } = await planTwo();
    const st = engine.getSession(sid).state;
    st.steps[0]!.args.body = 'forged';
    // Attacker recomputes the plan hash but cannot re-sign it.
    const { planHash } = await import('../src/core/plan.ts');
    st.approval!.planHash = planHash({
      planId: st.id,
      version: st.planVersion,
      steps: [{ id: 's1', server: 'github', tool: 'add_issue_comment', args: st.steps[0]!.args }],
      toolDefHashes: st.toolDefHashes,
    });
    await engine.apply(sid).catch(() => undefined);
    expect(writes()).toHaveLength(0);
  });

  it.fails('B-04 [M2] approving must name the exact plan hash the reviewer saw', async () => {
    const { engine, sid } = setup();
    await engine.handleCall(sid, 'issue_write', { ...R, method: 'create', title: 't' });
    engine.submitPlan(engine.getSession(sid), 'x');
    expect(() => (engine.approve as any)(sid, ['s1'], 'reviewer', { expectedPlanHash: 'not-the-hash' })).toThrow();
  });

  it.fails('B-05 [M1] an approval older than its time-to-live must be refused', async () => {
    const { engine, sid, writes } = setup();
    await engine.handleCall(sid, 'add_issue_comment', { ...R, issue_number: 1, body: 'late' });
    engine.submitPlan(engine.getSession(sid), 'x');
    engine.approve(sid, ['s1']);
    engine.getSession(sid).state.approval!.approvedAt = new Date(Date.now() - 6 * 3600_000).toISOString();
    await engine.apply(sid).catch(() => undefined);
    expect(writes()).toHaveLength(0);
  });

  it.fails('B-06 [L1] approving zero steps must be refused (no empty "applied" plans)', async () => {
    const { engine, sid } = setup();
    await engine.handleCall(sid, 'issue_write', { ...R, method: 'create', title: 't' });
    engine.submitPlan(engine.getSession(sid), 'x');
    expect(() => engine.approve(sid, [])).toThrow();
  });
});

describe('C. Replay, duplicates, concurrency', () => {
  it('C-01 a second concurrent apply is rejected and each write runs once (holds)', async () => {
    const { engine, sid, writes } = setup();
    await engine.handleCall(sid, 'add_issue_comment', { ...R, issue_number: 1, body: 'once' });
    engine.submitPlan(engine.getSession(sid), 'x');
    engine.approve(sid, ['s1']);
    const results = await Promise.allSettled([engine.apply(sid), engine.apply(sid)]);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(writes()).toHaveLength(1);
  });

  it('C-02 re-applying a finished plan (replay) is refused (holds)', async () => {
    const { engine, sid, writes } = setup();
    await engine.handleCall(sid, 'add_issue_comment', { ...R, issue_number: 1, body: 'once' });
    engine.submitPlan(engine.getSession(sid), 'x');
    engine.approve(sid, ['s1']);
    await engine.apply(sid);
    await expect(engine.apply(sid)).rejects.toThrow();
    expect(writes()).toHaveLength(1);
  });

  it.fails('C-03 [H1] a timeout AFTER GitHub applied the write must not be reported as failed or re-sent', async () => {
    const gh = new FakeGitHub();
    const realCall = gh.call.bind(gh);
    let thrown = false;
    gh.call = async (name, args) => {
      const r = await realCall(name, args);
      if (name === 'add_issue_comment' && !thrown) {
        thrown = true;
        throw new Error('request timed out'); // the write DID happen
      }
      return r;
    };
    const { engine, sid } = setup({ gh });
    await engine.handleCall(sid, 'add_issue_comment', { ...R, issue_number: 1, body: 'exactly once' });
    engine.submitPlan(engine.getSession(sid), 'x');
    engine.approve(sid, ['s1']);
    await engine.apply(sid);
    const step = engine.getSession(sid).step('s1');
    expect(step.state).not.toBe('failed'); // must be "outcome unknown", then reconciled
    await engine.retryStep(sid, 's1').catch(() => undefined);
    expect(gh.issues.get(1)!.comments.filter((c) => c.body === 'exactly once')).toHaveLength(1);
  });
});

describe('D. Verification must never report false success', () => {
  it('D-01 a silently dropped write is caught (holds)', async () => {
    const { engine, sid } = setup();
    await engine.handleCall(sid, 'issue_write', { ...R, method: 'update', issue_number: 1, state: 'closed' });
    engine.submitPlan(engine.getSession(sid), 'x');
    engine.approve(sid, ['s1']);
    engine.setChaos(sid, 's1');
    const st = await engine.apply(sid);
    expect(st.steps[0]!.verification?.status).toBe('failed');
  });

  it.fails('D-02 [H2] deleting a label must not verify when the probe fails for another reason', async () => {
    const gh = new FakeGitHub();
    const realCall = gh.call.bind(gh);
    gh.call = async (name, args) => {
      if (name === 'get_label') return { content: [{ type: 'text', text: 'Bad credentials' }], isError: true };
      return realCall(name, args);
    };
    const { engine, sid } = setup({ gh });
    await engine.handleCall(sid, 'label_write', { ...R, method: 'delete', name: 'bug' });
    engine.submitPlan(engine.getSession(sid), 'x');
    engine.approve(sid, ['s1']);
    engine.setChaos(sid, 's1'); // the delete never happens
    const st = await engine.apply(sid);
    expect(gh.labels.has('bug')).toBe(true);
    expect(st.steps[0]!.verification?.status).not.toBe('verified');
  });

  it.fails('D-03 [H2] a dropped comment must not verify just because an identical comment already exists', async () => {
    const { gh, engine, sid } = setup();
    gh.externalComment(1, 'Fixed in v2.0');
    await engine.handleCall(sid, 'add_issue_comment', { ...R, issue_number: 1, body: 'Fixed in v2.0' });
    engine.submitPlan(engine.getSession(sid), 'x');
    engine.approve(sid, ['s1']);
    engine.setChaos(sid, 's1');
    const st = await engine.apply(sid);
    expect(st.steps[0]!.verification?.status).not.toBe('verified');
  });

  it.fails('D-04 [H6] a plan with a failed verification must not end with status "applied"', async () => {
    const { engine, sid } = setup();
    await engine.handleCall(sid, 'issue_write', { ...R, method: 'update', issue_number: 1, state: 'closed' });
    engine.submitPlan(engine.getSession(sid), 'x');
    engine.approve(sid, ['s1']);
    engine.setChaos(sid, 's1');
    const st = await engine.apply(sid);
    expect(st.status).not.toBe('applied');
  });

  it.fails('D-05 [M11] file verification must compare the whole planned content, not the first 200 characters', async () => {
    const gh = new FakeGitHub();
    const realCall = gh.call.bind(gh);
    gh.call = async (name, args) => {
      if (name === 'create_or_update_file') return realCall(name, { ...args, content: String(args.content).slice(0, 250) }); // truncated write
      return realCall(name, args);
    };
    const { engine, sid } = setup({ gh });
    const content = `# Changelog\n${'x'.repeat(300)}\nIMPORTANT TAIL\n`;
    await engine.handleCall(sid, 'create_or_update_file', { ...R, path: 'CHANGELOG.md', branch: 'release/2.0', content, message: 'm', sha: 'abc' });
    engine.submitPlan(engine.getSession(sid), 'x');
    engine.approve(sid, ['s1']);
    const st = await engine.apply(sid);
    expect(st.steps[0]!.verification?.status).not.toBe('verified');
  });
});

describe('E. Stale state (drift)', () => {
  it('E-01 a change to a read resource after approval blocks its steps (holds)', async () => {
    const { gh, engine, sid } = setup();
    await engine.handleCall(sid, 'issue_read', { ...R, method: 'get', issue_number: 3 });
    await engine.handleCall(sid, 'issue_write', { ...R, method: 'update', issue_number: 3, state: 'closed' });
    engine.submitPlan(engine.getSession(sid), 'x');
    engine.approve(sid, ['s1']);
    gh.externalComment(3, 'still broken');
    const d = await engine.checkDrift(sid);
    expect(d.staleSteps.map((x) => x.id)).toEqual(['s1']);
  });

  it.fails('E-02 [H3] apply must check drift itself, even if nobody called checkDrift', async () => {
    const { gh, engine, sid, writes } = setup();
    await engine.handleCall(sid, 'issue_read', { ...R, method: 'get', issue_number: 3 });
    await engine.handleCall(sid, 'issue_write', { ...R, method: 'update', issue_number: 3, state: 'closed' });
    engine.submitPlan(engine.getSession(sid), 'x');
    engine.approve(sid, ['s1']);
    gh.externalComment(3, 'still broken, keep open');
    await engine.apply(sid).catch(() => undefined);
    expect(writes()).toHaveLength(0);
  });

  it.fails('E-03 [H3] a resource the agent never read must still be drift-checked against what the reviewer approved', async () => {
    const { gh, engine, sid } = setup();
    await engine.handleCall(sid, 'issue_write', { ...R, method: 'update', issue_number: 2, state: 'closed' }); // no prior read
    engine.submitPlan(engine.getSession(sid), 'x');
    engine.approve(sid, ['s1']);
    gh.externalComment(2, 'regression found');
    const d = await engine.checkDrift(sid);
    expect(d.staleSteps.map((x) => x.id)).toEqual(['s1']);
  });
});

describe('F. Policy cannot be bypassed by not reading', () => {
  it('F-01 closing a security issue the agent read is flagged critical (holds)', async () => {
    const { engine, sid } = setup();
    await engine.handleCall(sid, 'issue_read', { ...R, method: 'get', issue_number: 4 });
    await engine.handleCall(sid, 'issue_write', { ...R, method: 'update', issue_number: 4, state: 'closed' });
    expect(engine.getSession(sid).step('s1').classification.requiresExplicitApproval).toBe(true);
  });

  it.fails('F-02 [H4] closing a security issue WITHOUT reading it first must still be flagged', async () => {
    const { engine, sid } = setup();
    await engine.handleCall(sid, 'issue_write', { ...R, method: 'update', issue_number: 4, state: 'closed' });
    expect(engine.getSession(sid).step('s1').classification.requiresExplicitApproval).toBe(true);
  });
});

describe('G. Placeholder substitution', () => {
  it('G-01 no placeholder ever reaches GitHub in any applied argument (holds)', async () => {
    const { engine, sid, writes } = setup();
    const r = await engine.handleCall(sid, 'issue_write', { ...R, method: 'create', title: 'tracking' });
    const url = JSON.parse(text(r).split('\n')[1]!).url as string;
    await engine.handleCall(sid, 'add_issue_comment', { ...R, issue_number: 1, body: `See ${url}` });
    engine.submitPlan(engine.getSession(sid), 'x');
    engine.approve(sid, ['s1', 's2']);
    await engine.apply(sid);
    expect(JSON.stringify(writes())).not.toMatch(/9900\d\d|pp_v_/);
  });

  it('G-02 rejecting the producer excludes and never sends its dependents (holds)', async () => {
    const { engine, sid, writes } = setup();
    const r = await engine.handleCall(sid, 'issue_write', { ...R, method: 'create', title: 'tracking' });
    const url = JSON.parse(text(r).split('\n')[1]!).url as string;
    await engine.handleCall(sid, 'add_issue_comment', { ...R, issue_number: 1, body: `See ${url}` });
    engine.submitPlan(engine.getSession(sid), 'x');
    const { approved, excluded } = engine.approve(sid, ['s2']);
    expect(approved).toEqual([]);
    expect(excluded.s2).toMatch(/depends on s1/);
    await engine.apply(sid);
    expect(writes()).toHaveLength(0);
  });

  it.fails('G-03 [H5] a placeholder from a superseded plan version must not resolve to a new step', async () => {
    const { engine, sid, writes } = setup();
    const v1 = await engine.handleCall(sid, 'issue_write', { ...R, method: 'create', title: 'old tracking' });
    const oldNum = JSON.parse(text(v1).split('\n')[1]!).number as number;
    engine.submitPlan(engine.getSession(sid), 'v1');
    engine.requestChanges(sid, 'rename it');
    await engine.handleCall(sid, 'issue_write', { ...R, method: 'create', title: 'new tracking' }); // v2 "s1"
    await engine.handleCall(sid, 'add_issue_comment', { ...R, issue_number: oldNum, body: 'refers to the OLD placeholder' });
    engine.submitPlan(engine.getSession(sid), 'v2');
    const st = engine.getSession(sid).state;
    engine.approve(sid, st.steps.map((x) => x.id));
    await engine.apply(sid).catch(() => undefined);
    expect(writes().some((w) => w.name === 'add_issue_comment')).toBe(false);
  });

  it.fails('G-04 [M3] a generic placeholder token ⟨pp:sN⟩ must never be sent literally', async () => {
    const { engine, sid, writes } = setup();
    const r = await engine.handleCall(sid, 'create_or_update_file', { ...R, path: 'a.md', branch: 'release/2.0', content: 'x', message: 'm' });
    expect(text(r)).toContain('⟨pp:s1⟩');
    await engine.handleCall(sid, 'add_issue_comment', { ...R, issue_number: 1, body: 'Commit: ⟨pp:s1⟩' });
    engine.submitPlan(engine.getSession(sid), 'x');
    engine.approve(sid, ['s1', 's2']);
    await engine.apply(sid);
    expect(JSON.stringify(writes())).not.toContain('⟨pp:');
  });

  it.fails('G-05 [M4] placeholder values must be unpredictable per session (avoid collisions with real text)', async () => {
    const a = setup();
    const b = setup();
    const ra = await a.engine.handleCall(a.sid, 'issue_write', { ...R, method: 'create', title: 't' });
    const rb = await b.engine.handleCall(b.sid, 'issue_write', { ...R, method: 'create', title: 't' });
    expect(JSON.parse(text(ra).split('\n')[1]!).number).not.toBe(JSON.parse(text(rb).split('\n')[1]!).number);
  });
});

describe('H. Evidence: ledger and bundle', () => {
  it('H-01 editing any event in an exported bundle is detected (holds)', async () => {
    const { engine, sid } = setup();
    await engine.handleCall(sid, 'issue_write', { ...R, method: 'create', title: 't' });
    const b = structuredClone(engine.bundle(sid));
    (b.events[1]!.payload as Record<string, unknown>).tool = 'something_else';
    expect(verifyBundle(b).ok).toBe(false);
  });

  it.fails('H-02 [C2] a bundle re-signed with an attacker key must fail when verified against the published key', () => {
    const real = new Signer();
    const attacker = new Signer();
    const l = new Ledger();
    l.append('s', 'plan.approved', { approver: 'attacker' });
    l.checkpoint(attacker, 'forged');
    const forged = l.toBundle('s', attacker.publicKeyPem(), {});
    expect((verifyBundle as any)(forged, { expectedPublicKeyPem: real.publicKeyPem() }).ok).toBe(false);
  });

  it.fails('H-03 [M7] an exported bundle must be signed up to its last event (no unsigned tail)', async () => {
    const { engine, sid } = setup();
    await engine.handleCall(sid, 'add_issue_comment', { ...R, issue_number: 1, body: 'x' });
    engine.submitPlan(engine.getSession(sid), 'did it');
    engine.approve(sid, ['s1']);
    await engine.apply(sid);
    engine.addReport(engine.getSession(sid), 'final_report', 'done'); // events after the last checkpoint
    const b = engine.bundle(sid);
    expect(b.checkpoints.at(-1)!.seq).toBe(b.events.at(-1)!.seq);
  });
});

describe('I. Claim audit correctness', () => {
  it.fails('I-01 [M6] a claim about issue #1 must not be matched by evidence about issue #10', () => {
    const step = {
      id: 's1',
      tool: 'issue_write',
      args: { ...R, issue_number: 10 },
      classification: { effect: 'close', resourceKeys: ['github:o/r#issue:10'] } as unknown as Classification,
      decision: 'approved',
      state: 'applied',
      verification: { status: 'verified' },
    } as unknown as PlanStep;
    const [v] = auditClaims([{ text: 'Closed #1', action: 'close', targets: ['#1'] }], [step]);
    expect(v!.verdict).toBe('unsupported');
  });
});

describe('J. Resource limits', () => {
  it.fails('J-01 [M9] a plan cannot grow without bound (cap at 30 steps)', async () => {
    const { engine, sid } = setup();
    for (let i = 0; i < 31; i++) await engine.handleCall(sid, 'add_issue_comment', { ...R, issue_number: 1, body: `c${i}` });
    expect(engine.getSession(sid).state.steps.length).toBeLessThanOrEqual(30);
  });
});
