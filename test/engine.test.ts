import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { GitHubAdapter } from '../src/adapters/github.ts';
import { Signer, verifyBundle } from '../src/core/ledger.ts';
import { loadPolicy } from '../src/core/policy.ts';
import { Engine } from '../src/gateway/engine.ts';
import { FakeGitHub } from './fake-github.ts';

const rules = loadPolicy(readFileSync(new URL('../policies/default.yaml', import.meta.url), 'utf8'));
const R = { owner: 'o', repo: 'r' };

function textOf(r: { content: { text: string }[] }): string {
  return r.content.map((c) => c.text).join('\n');
}

describe('engine: release-day flow against a fake GitHub', () => {
  let gh: FakeGitHub;
  let engine: Engine;
  let sid: string;

  beforeEach(() => {
    gh = new FakeGitHub();
    engine = new Engine({
      upstreams: [gh],
      adapters: new Map([['github', new GitHubAdapter()]]),
      rules,
      allowlist: ['o/r'],
      signer: new Signer(),
      chaosEnabled: true,
      probeRetryMs: 1,
    });
    sid = engine.createSession('Release day').state.id;
  });

  async function planReleaseDay() {
    await engine.handleCall(sid, 'list_issues', { ...R });
    // close 1..4 with a comment each (4 is a security issue)
    for (const n of [1, 2, 3, 4]) {
      await engine.handleCall(sid, 'add_issue_comment', { ...R, issue_number: n, body: `Fixed in v2.0 (#${n})` });
      await engine.handleCall(sid, 'issue_write', { ...R, method: 'update', issue_number: n, state: 'closed', state_reason: 'completed' });
    }
    const created = await engine.handleCall(sid, 'issue_write', { ...R, method: 'create', title: 'v2.0 release tracking', body: 'Closes #1 #2 #3 #4' });
    const url = JSON.parse(textOf(created).split('\n')[1]!).url as string;
    const num = Number(url.split('/').pop());
    const file = await engine.handleCall(sid, 'get_file_contents', { ...R, path: 'CHANGELOG.md', ref: 'release/2.0' });
    const sha = JSON.parse(textOf(file).split('\n')[0]!).sha as string;
    await engine.handleCall(sid, 'create_or_update_file', {
      ...R,
      path: 'CHANGELOG.md',
      branch: 'release/2.0',
      sha,
      message: 'v2.0 changelog',
      content: `# Changelog\n\n## [2.0.0]\nTracking: #${num} (${url})\n`,
    });
    return { num, url };
  }

  it('rehearses writes without touching GitHub (M1)', async () => {
    const before = JSON.stringify([...gh.issues.values()]);
    const { num, url } = await planReleaseDay();
    expect(JSON.stringify([...gh.issues.values()])).toBe(before);
    expect(gh.calls.every((c) => ['list_issues', 'issue_read', 'get_file_contents', 'get_label'].includes(c.name))).toBe(true);
    expect(num).toBeGreaterThan(9_000_000); // random 7-digit per-session placeholder
    expect(url).toMatch(new RegExp(`issues/${num}$`));
    const s = engine.getSession(sid).state;
    expect(s.steps).toHaveLength(10);
    const changelog = s.steps.find((x) => x.tool === 'create_or_update_file')!;
    const tracking = s.steps.find((x) => x.tool === 'issue_write' && x.args.method === 'create')!;
    expect(changelog.dependsOn).toEqual([tracking.id]);
    // security issue (#4) close is flagged by policy
    const secClose = s.steps.find((x) => x.args.issue_number === 4 && x.tool === 'issue_write')!;
    expect(secClose.classification.requiresExplicitApproval).toBe(true);
    expect(secClose.classification.risk).toBe('critical');
  });

  it('partial approval + drift + apply + verify + fault injection + audit + bundle', async () => {
    await planReleaseDay();
    engine.submitPlan(engine.getSession(sid), 'Closed 4 issues fixed in v2.0, created the tracking issue and updated the changelog.');
    const s = engine.getSession(sid).state;
    const sec = s.steps.filter((x) => x.args.issue_number === 4).map((x) => x.id);
    const ticked = s.steps.map((x) => x.id).filter((id) => !sec.includes(id));
    const { approved } = await engine.approve(sid, ticked, 'tester');
    expect(approved).toHaveLength(8);

    // Someone comments on #3 after approval -> drift.
    gh.externalComment(3, 'Still crashes on Windows, keep open');
    const drift = await engine.checkDrift(sid);
    const staleIds = drift.staleSteps.map((x) => x.id);
    const on3 = s.steps.filter((x) => x.args.issue_number === 3).map((x) => x.id);
    expect(staleIds.sort()).toEqual(on3.sort());

    // Fault-inject one approved comment step.
    const dropped = s.steps.find((x) => x.tool === 'add_issue_comment' && x.args.issue_number === 2)!;
    engine.setChaos(sid, dropped.id);

    await expect(engine.apply(sid)).rejects.toThrow(/stale/);
    const after = await engine.apply(sid, { skipStale: true });

    // Virtual number resolved to the real issue number in the changelog.
    const realTracking = [...gh.issues.values()].find((i) => i.title === 'v2.0 release tracking')!;
    expect(gh.files.get('release/2.0:CHANGELOG.md')).toContain(`Tracking: #${realTracking.number} (https://github.com/o/r/issues/${realTracking.number})`);
    expect(engine.getSession(sid).registry.findDependencies(gh.files.get('release/2.0:CHANGELOG.md')).size).toBe(0);

    expect(gh.issues.get(1)!.state).toBe('closed');
    expect(gh.issues.get(3)!.state).toBe('open'); // stale -> not applied
    expect(gh.issues.get(4)!.state).toBe('open'); // rejected
    expect(after.steps.find((x) => x.id === dropped.id)!.verification?.status).toBe('failed'); // fault caught
    expect(after.status).toBe('needs_attention'); // a verification failed (the dropped write)

    // Retry the dropped step for real.
    const retried = await engine.retryStep(sid, dropped.id);
    expect(retried.verification?.status).toBe('verified');
    expect(engine.getSession(sid).state.status).toBe('partially_applied'); // all ran steps verified; #3 steps skipped as stale

    // Claim audit on the plan summary: "Closed 4 issues" -> contradicted (2 verified).
    const summary = s.reports.find((r) => r.source === 'plan_summary')!;
    const verdicts = engine.auditReport(sid, summary.id, [
      { text: 'Closed 4 issues', action: 'close', targets: [], quantity: 4 },
      { text: 'updated the changelog', action: 'file_update', targets: ['CHANGELOG.md'] },
      { text: 'invented claim not in text', action: 'close', targets: [] },
    ]);
    expect(verdicts).toHaveLength(2);
    expect(verdicts[0]!.verdict).toBe('contradicted');
    expect(verdicts[0]!.explanation).toMatch(/2 verified/);
    expect(verdicts[1]!.verdict).toBe('verified');

    const bundle = engine.bundle(sid);
    expect(verifyBundle(bundle)).toMatchObject({ ok: true });
    const metrics = engine.oversightMetrics(sid);
    expect(metrics.perCallPromptsWithoutPlanproof).toBe(10);
    expect(metrics.planproofDecisions).toBe(3);
  });

  it('refuses to apply if approved arguments are tampered with', async () => {
    await planReleaseDay();
    engine.submitPlan(engine.getSession(sid), 'x');
    const s = engine.getSession(sid).state;
    await engine.approve(sid, s.steps.map((x) => x.id));
    s.steps[0]!.args.body = 'tampered';
    await expect(engine.apply(sid)).rejects.toThrow(/hash mismatch/);
  });

  it('blocks writes outside the allowlist', async () => {
    const r = await engine.handleCall(sid, 'issue_write', { owner: 'someone', repo: 'else', method: 'create', title: 'x' });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/Blocked by Planproof policy/);
    expect(engine.getSession(sid).state.steps).toHaveLength(0);
  });

  it('request-changes discards the plan and returns feedback to the agent', async () => {
    await planReleaseDay();
    engine.submitPlan(engine.getSession(sid), 'x');
    engine.requestChanges(sid, 'Do not touch security issues');
    const status = JSON.parse(textOf(await engine.handleCall(sid, 'planproof_review_status', {})));
    expect(status.status).toBe('changes_requested');
    expect(status.feedback).toMatch(/security/);
    expect(engine.getSession(sid).state.steps).toHaveLength(0);
    expect(engine.getSession(sid).state.planVersion).toBe(2);
  });
});
