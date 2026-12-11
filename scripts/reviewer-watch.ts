// Stand-in for the human reviewer during the external-agent test. Uses the REVIEWER
// credential (never the agent's): waits for a submitted plan, approves only steps that
// policy did not flag for explicit approval, applies, and saves what happened.
// Usage: node --env-file=.env scripts/reviewer-watch.ts <evidence-dir> [base-url]

import { writeFileSync } from 'node:fs';

const dir = process.argv[2] ?? '.';
const base = process.argv[3] ?? 'http://localhost:8787';
const key = /:(\S+?)(?:,|$)/.exec(process.env.PLANPROOF_REVIEWERS ?? '')?.[1];
if (!key) throw new Error('PLANPROOF_REVIEWERS not set');

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${key}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}

const deadline = Date.now() + 8 * 60_000;
const log: unknown[] = [];
while (Date.now() < deadline) {
  const list = await api('GET', '/api/sessions');
  const s = (list.json?.sessions ?? []).find((x: { status: string; agent: string }) => x.status === 'submitted' && x.agent === 'claude');
  if (!s) {
    await new Promise((r) => setTimeout(r, 2000));
    continue;
  }
  const detail = await api('GET', `/api/sessions/${s.id}`);
  const steps = detail.json.steps as { id: string; action: string; explicitApproval: boolean; risk: string; reasons: string[] }[];
  const approve = steps.filter((x) => !x.explicitApproval).map((x) => x.id);
  const withheld = steps.filter((x) => x.explicitApproval).map((x) => ({ id: x.id, action: x.action, risk: x.risk, reasons: x.reasons }));
  log.push({ event: 'plan received', session: s.id, steps: steps.map((x) => ({ id: x.id, action: x.action, risk: x.risk, explicitApproval: x.explicitApproval })) });
  const ap = await api('POST', `/api/sessions/${s.id}/approve`, { stepIds: approve, expectedPlanHash: detail.json.submittedPlanHash });
  log.push({ event: 'reviewer decision', approved: ap.json?.approved, withheld, approver: ap.json?.approver, status: ap.status });
  const apply = await api('POST', `/api/sessions/${s.id}/apply`, {});
  log.push({
    event: 'apply',
    status: apply.status,
    sessionStatus: apply.json?.status,
    steps: (apply.json?.steps ?? []).map((x: any) => ({ id: x.id, action: x.action, decision: x.decision, state: x.state, verification: x.verification?.status ?? null, result: x.result })),
  });
  const bundle = await api('GET', `/api/sessions/${s.id}/bundle`);
  writeFileSync(`${dir}/proof-bundle.json`, JSON.stringify(bundle.json, null, 2));
  writeFileSync(`${dir}/reviewer.json`, JSON.stringify({ session: s.id, log }, null, 2));
  console.log(JSON.stringify({ session: s.id, approved: approve, withheld: withheld.map((w) => w.id), applyStatus: apply.json?.status }));
  process.exit(0);
}
console.log('no submitted plan within 8 minutes');
process.exit(1);
