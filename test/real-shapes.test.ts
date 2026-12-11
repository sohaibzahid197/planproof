// Regression tests on RESPONSES CAPTURED FROM REAL GITHUB (docs/evidence/live-*),
// not hand-written fakes. They lock in what the adapter must handle (audit T-H3-c).

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GitHubAdapter } from '../src/adapters/github.ts';
import { parseToolResult } from '../src/core/adapter.ts';

const load = (name: string) => parseToolResult(JSON.parse(readFileSync(new URL(`./fixtures/github/${name}`, import.meta.url), 'utf8'))).value;
const A = new GitHubAdapter();
const R = { owner: 'sohaibzahid197', repo: 'acme-notes' };

describe('adapter on real GitHub MCP responses', () => {
  it('list_issues: one fact per issue, with labels and updated_at', () => {
    const facts = A.readFacts('list_issues', R, load('list_issues.real.json'));
    expect(facts.length).toBe(16);
    for (const f of facts) {
      expect(f.resourceKey).toMatch(/^github:sohaibzahid197\/acme-notes#issue:\d+$/);
      expect(f.snapshot?.updated_at).toMatch(/^2026-12-11T/);
      expect(Array.isArray(f.labels)).toBe(true);
    }
  });

  it('issue_read get: security label recognised (policy input)', () => {
    const [f] = A.readFacts('issue_read', { ...R, method: 'get', issue_number: 5 }, load('issue_read_get_5.real.json'));
    expect(f!.resourceKey).toBe('github:sohaibzahid197/acme-notes#issue:5');
    expect(f!.labels).toEqual(expect.arrayContaining(['security', 'bug']));
    expect(f!.snapshot?.state).toBe('open');
  });

  it('real shapes omit the comment count, so drift must rely on updated_at (it is present)', () => {
    const [f] = A.readFacts('issue_read', { ...R, method: 'get', issue_number: 5 }, load('issue_read_get_5.real.json'));
    expect(f!.snapshot?.comments).toBeNull();
    expect(f!.snapshot?.updated_at).toBeTruthy();
    const listFact = A.readFacts('list_issues', R, load('list_issues.real.json')).find((x) => x.resourceKey.endsWith('#issue:5'))!;
    // same issue via list vs get: fields both shapes know must agree (no false drift)
    expect(listFact.snapshot?.updated_at).toBe(f!.snapshot?.updated_at);
    expect(listFact.snapshot?.state).toBe(f!.snapshot?.state);
  });

  it('get_comments on an issue without comments parses as an empty list', () => {
    expect(load('get_comments_empty.real.json')).toEqual([]);
  });
});
