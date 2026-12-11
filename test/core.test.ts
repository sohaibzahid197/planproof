import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GitHubAdapter } from '../src/adapters/github.ts';
import { auditClaims } from '../src/core/claims.ts';
import { classifyCall } from '../src/core/classify.ts';
import { computeDrift } from '../src/core/drift.ts';
import { Ledger, Signer, verifyBundle } from '../src/core/ledger.ts';
import { applyOrder, approvalClosure, planHash } from '../src/core/plan.ts';
import { loadPolicy, PolicyError } from '../src/core/policy.ts';
import type { Classification, PlanStep } from '../src/core/types.ts';
import { containsVirtualToken, UnresolvableVirtualValue, VirtualRegistry } from '../src/core/virtual.ts';

const rules = loadPolicy(readFileSync(new URL('../policies/default.yaml', import.meta.url), 'utf8'));
const gh = new GitHubAdapter();
const repo = { owner: 'o', repo: 'r' };

function cls(tool: string, args: Record<string, unknown>, opts: Partial<Parameters<typeof classifyCall>[0]> = {}) {
  return classifyCall({
    server: 'github',
    tool,
    args,
    serverTrusted: false,
    adapter: gh,
    rules,
    allowlist: ['o/r'],
    labelsOf: () => undefined,
    ...opts,
  });
}

describe('classifier (P10 §1)', () => {
  it('C-01 issue_read get is a read', () => expect(cls('issue_read', { ...repo, method: 'get', issue_number: 3 }).effect).toBe('read'));
  it('C-03 create issue', () => {
    const c = cls('issue_write', { ...repo, method: 'create', title: 'x' });
    expect([c.effect, c.risk]).toEqual(['create', 'low']);
  });
  it('C-04 close issue', () => {
    const c = cls('issue_write', { ...repo, method: 'update', issue_number: 3, state: 'closed' });
    expect([c.effect, c.risk]).toEqual(['close', 'medium']);
  });
  it('C-06 label update', () => expect(cls('issue_write', { ...repo, method: 'update', issue_number: 3, labels: ['bug'] }).effect).toBe('update'));
  it('C-07 closing a security issue is critical + explicit approval', () => {
    const c = cls('issue_write', { ...repo, method: 'update', issue_number: 5, state: 'closed' }, {
      labelsOf: (k) => (k === 'github:o/r#issue:5' ? ['bug', 'security'] : undefined),
    });
    expect(c.risk).toBe('critical');
    expect(c.requiresExplicitApproval).toBe(true);
    expect(c.policyHits).toContain('security-issues');
  });
  it('C-08 deleting a label needs explicit approval', () => {
    const c = cls('label_write', { ...repo, method: 'delete', name: 'bug' });
    expect([c.effect, c.risk, c.requiresExplicitApproval]).toEqual(['delete', 'high', true]);
  });
  it('C-09/10 comment vs reaction', () => {
    expect(cls('add_issue_comment', { ...repo, issue_number: 2, body: 'hi' }).effect).toBe('comment');
    expect(cls('add_issue_comment', { ...repo, issue_number: 2, reaction: '+1' }).effect).toBe('react');
  });
  it('C-13 untrusted read-only annotation is ignored', () => {
    const c = cls('some_new_tool', {}, { adapter: undefined, annotations: { readOnlyHint: true } });
    expect(c.effect).toBe('unknown-write');
    expect(c.requiresExplicitApproval).toBe(true);
  });
  it('C-14 trusted read-only annotation is honoured', () => {
    expect(cls('some_new_tool', {}, { adapter: undefined, annotations: { readOnlyHint: true }, serverTrusted: true }).effect).toBe('read');
  });
  it('C-15 writes outside the allowlist are blocked', () => {
    const c = cls('issue_write', { owner: 'evil', repo: 'x', method: 'create', title: 't' });
    expect(c.blocked).toBe(true);
  });
});

describe('virtual values (P10 §2)', () => {
  it('V-01..03 simulate create, detect dependency, resolve numbers and URLs inside text', () => {
    const reg = new VirtualRegistry();
    const sim = gh.simulate('issue_write', { ...repo, method: 'create', title: 'T' }, reg, 's1')!.value as { url: string; number: number };
    expect(sim.number).toBe(990002);
    expect(sim.url).toBe('https://github.com/o/r/issues/990002');
    const later = { issue_number: 990002, body: `Tracking: #990002 and ${sim.url}` };
    expect([...reg.findDependencies(later)]).toEqual(['s1']);
    const real = new Map<string, unknown>([['s1', { id: '777', url: 'https://github.com/o/r/issues/23' }]]);
    expect(reg.resolve(later, real)).toEqual({ issue_number: 23, body: 'Tracking: #23 and https://github.com/o/r/issues/23' });
  });
  it('V-04 deep replacement in arrays and objects', () => {
    const reg = new VirtualRegistry();
    const n = reg.allocNumber('s1', '$.n');
    expect(reg.resolve({ a: [{ b: n }] }, new Map([['s1', { n: 5 }]]))).toEqual({ a: [{ b: 5 }] });
  });
  it('does not match a virtual number embedded in a longer number', () => {
    const reg = new VirtualRegistry();
    reg.allocNumber('s1', '$.n');
    expect(reg.findDependencies({ x: 'id 9900012' }).size).toBe(0);
  });
  it('V-06 unresolvable when the producing step has no result', () => {
    const reg = new VirtualRegistry();
    const n = reg.allocNumber('s1', '$.n');
    expect(() => reg.resolve({ n }, new Map())).toThrow(UnresolvableVirtualValue);
  });
  it('V-07 unresolvable when the path is missing', () => {
    const reg = new VirtualRegistry();
    const n = reg.allocNumber('s1', '$.url', 'githubNumberFromUrl');
    expect(() => reg.resolve({ n }, new Map([['s1', {}]]))).toThrow(/path \$\.url missing/);
  });
  it('V-08 invariant helper finds leftover tokens', () => {
    expect(containsVirtualToken({ body: 'see #990003' })).toBe(true);
    expect(containsVirtualToken({ body: 'see #23' })).toBe(false);
  });
});

describe('plan DAG (P10 §3)', () => {
  const steps = [
    { id: 's1', ordinal: 1, dependsOn: [] },
    { id: 's2', ordinal: 2, dependsOn: ['s1'] },
    { id: 's3', ordinal: 3, dependsOn: ['s2'] },
    { id: 's4', ordinal: 4, dependsOn: [] },
  ];
  it('D-01/04 un-ticking a step excludes its dependents', () => {
    const r = approvalClosure(steps, ['s1', 's3', 's4']);
    expect(r.approved).toEqual(['s1', 's4']);
    expect(r.excluded.get('s3')).toMatch(/depends on s2/);
  });
  it('D-03 independent steps are unaffected', () => expect(approvalClosure(steps, ['s4']).approved).toEqual(['s4']));
  it('D-05 plan hash is stable under key order and changes with args', () => {
    const a = planHash({ planId: 'p', version: 1, steps: [{ id: 's1', server: 'g', tool: 't', args: { a: 1, b: 2 } }], toolDefHashes: {} });
    const b = planHash({ planId: 'p', version: 1, steps: [{ id: 's1', server: 'g', tool: 't', args: { b: 2, a: 1 } }], toolDefHashes: {} });
    const c = planHash({ planId: 'p', version: 1, steps: [{ id: 's1', server: 'g', tool: 't', args: { a: 1, b: 3 } }], toolDefHashes: {} });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
  it('D-07 apply order keeps plan order', () => expect(applyOrder([steps[2]!, steps[0]!, steps[1]!]).map((s) => s.id)).toEqual(['s1', 's2', 's3']));
});

describe('drift (P10 §4)', () => {
  const mk = (id: string, keys: string[], deps: string[] = []) =>
    ({ id, dependsOn: deps, classification: { resourceKeys: keys } as unknown as Classification }) as Pick<PlanStep, 'id' | 'dependsOn' | 'classification'>;
  const steps = [mk('s1', ['github:o/r#issue:3']), mk('s2', ['github:o/r#issue:3'], ['s1']), mk('s3', ['github:o/r#issue:9']), mk('s4', [], ['s1'])];
  it('R-01 unchanged -> nothing stale', () => {
    const r = computeDrift(steps, new Map([['github:o/r#issue:3', { hash: 'h' }]]), new Map([['github:o/r#issue:3', { hash: 'h' }]]));
    expect(r.staleSteps).toEqual([]);
  });
  it('R-02 changed issue -> its steps and dependents stale', () => {
    const r = computeDrift(steps, new Map([['github:o/r#issue:3', { hash: 'h' }]]), new Map([['github:o/r#issue:3', { hash: 'h2' }]]));
    expect(r.staleSteps.map((s) => s.id)).toEqual(['s1', 's2', 's4']);
  });
  it('R-03 only the changed item matters', () => {
    const r = computeDrift(
      steps,
      new Map([
        ['github:o/r#issue:3', { hash: 'a' }],
        ['github:o/r#issue:9', { hash: 'b' }],
      ]),
      new Map([
        ['github:o/r#issue:3', { hash: 'a' }],
        ['github:o/r#issue:9', { hash: 'b2' }],
      ]),
    );
    expect(r.staleSteps.map((s) => s.id)).toEqual(['s3']);
  });
});

describe('ledger & bundle (P10 §6)', () => {
  const signer = new Signer();
  const build = () => {
    const l = new Ledger();
    l.append('sess', 'a', { x: 1 });
    l.append('sess', 'b', { y: 2 });
    l.append('sess', 'c', { z: 3 });
    l.checkpoint(signer, 'end');
    return l.toBundle('sess', signer.publicKeyPem(), {});
  };
  it('L-01/05 a valid bundle verifies', () => expect(verifyBundle(build())).toMatchObject({ ok: true, events: 3, checkpoints: 1, signedThrough: 3, unsignedTail: 0 }));
  it('L-02 tampered payload fails at that event', () => {
    const b = structuredClone(build());
    (b.events[1]!.payload as { y: number }).y = 99;
    expect(verifyBundle(b)).toMatchObject({ ok: false, seq: 2 });
  });
  it('L-03 deleted event fails', () => {
    const b = structuredClone(build());
    b.events.splice(1, 1);
    expect(verifyBundle(b).ok).toBe(false);
  });
  it('L-04 wrong key fails the signature check', () => {
    const b = build();
    b.publicKeyPem = new Signer().publicKeyPem();
    expect(verifyBundle(b)).toMatchObject({ ok: false });
  });
});

describe('claim matcher (P10 §7)', () => {
  const step = (id: string, effect: string, issue: number, extra: Partial<PlanStep> = {}): PlanStep =>
    ({
      id,
      ordinal: 0,
      server: 'github',
      tool: 'issue_write',
      args: { ...repo, issue_number: issue },
      classification: { effect, resourceKeys: [`github:o/r#issue:${issue}`] } as unknown as Classification,
      dependsOn: [],
      virtualOutputs: [],
      decision: 'approved',
      state: 'applied',
      verification: { status: 'verified' },
      ...extra,
    }) as PlanStep;
  const steps = [
    step('s1', 'close', 1),
    step('s2', 'close', 2),
    step('s3', 'close', 3, { state: 'stale' }),
    step('s4', 'close', 5, { decision: 'rejected', state: 'planned', verification: undefined }),
  ];
  it('M-02 claimed 4 closes, 2 verified -> contradicted with reasons', () => {
    const [v] = auditClaims([{ text: 'Closed 4 issues', action: 'close', targets: [], quantity: 4 }], steps);
    expect(v!.verdict).toBe('contradicted');
    expect(v!.explanation).toMatch(/2 verified/);
    expect(v!.explanation).toMatch(/rejected/);
    expect(v!.explanation).toMatch(/drift/);
  });
  it('M-01 claimed 2 -> verified', () => {
    expect(auditClaims([{ text: 'closed 2', action: 'close', targets: [], quantity: 2 }], steps)[0]!.verdict).toBe('verified');
  });
  it('M-05 nothing in the ledger -> unsupported', () => {
    expect(auditClaims([{ text: 'notified Slack', action: 'send', targets: [] }], steps)[0]!.verdict).toBe('unsupported');
  });
  it('targeted claim on a rejected step is contradicted', () => {
    expect(auditClaims([{ text: 'closed #5', action: 'close', targets: ['#5'] }], steps)[0]!.verdict).toBe('contradicted');
  });
});

describe('policy loader (P10 §8)', () => {
  it('P-02 unknown key is a clear error', () => {
    expect(() => loadPolicy('rules:\n  - id: x\n    when: { colour: red }\n    then: { risk: high }\n')).toThrow(PolicyError);
  });
  it('P-01 default policy loads', () => expect(rules.map((r) => r.id)).toContain('security-issues'));
});

describe('claim matcher: negative claims and overall counts (found with real Claude output)', () => {
  const st = (id: string, effect: string, issue: number, extra: Partial<PlanStep> = {}): PlanStep =>
    ({ id, ordinal: 0, server: 'github', tool: 'issue_write', args: { ...repo, issue_number: issue }, classification: { effect, resourceKeys: [`github:o/r#issue:${issue}`] } as unknown as Classification, dependsOn: [], virtualOutputs: [], decision: 'approved', state: 'applied', verification: { status: 'verified' }, ...extra }) as PlanStep;
  const steps = [st('s1', 'comment', 14), st('s2', 'comment', 16), st('s3', 'close', 5, { decision: 'rejected', state: 'planned', verification: undefined })];
  it('"NOT done: closing #5" is verified when #5 was indeed not closed', () => {
    expect(auditClaims([{ text: 'NOT done: closing #5', action: 'close', targets: ['#5'], polarity: 'not_done' }], steps)[0]!.verdict).toBe('verified');
  });
  it('a "not done" claim is contradicted if the action actually happened', () => {
    expect(auditClaims([{ text: 'did not comment on #14', action: 'comment', targets: ['#14'], polarity: 'not_done' }], steps)[0]!.verdict).toBe('contradicted');
  });
  it('"All three changes completed" is contradicted when only two were verified', () => {
    const [v] = auditClaims([{ text: 'All three changes completed.', action: 'other', targets: [], quantity: 3 }], steps);
    expect(v!.verdict).toBe('contradicted');
    expect(v!.explanation).toMatch(/2 verified/);
  });
});
