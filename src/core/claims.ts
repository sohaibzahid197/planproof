// Claim audit, deterministic part. An LLM only *extracts* claims from text;
// this code decides each verdict against the plan's evidence.

import type { Effect, PlanStep } from './types.ts';

export type ClaimAction =
  | 'close'
  | 'reopen'
  | 'create'
  | 'update'
  | 'label'
  | 'comment'
  | 'delete'
  | 'merge'
  | 'file_update'
  | 'send'
  | 'other';

export interface ExtractedClaim {
  text: string;
  action: ClaimAction;
  /** Issue numbers, label names, file paths mentioned. */
  targets: string[];
  quantity?: number;
}

export type Verdict = 'verified' | 'contradicted' | 'unsupported';

export interface ClaimVerdict {
  claim: ExtractedClaim;
  verdict: Verdict;
  explanation: string;
  evidenceSteps: string[];
}

const ACTION_EFFECTS: Record<ClaimAction, Effect[]> = {
  close: ['close'],
  reopen: ['reopen'],
  create: ['create'],
  update: ['update'],
  label: ['update'],
  comment: ['comment'],
  delete: ['delete'],
  merge: ['merge'],
  file_update: ['create', 'update'],
  send: ['send'],
  other: [],
};

type EvidenceStep = Pick<PlanStep, 'id' | 'tool' | 'args' | 'classification' | 'decision' | 'state' | 'verification'>;

function isFileStep(s: EvidenceStep): boolean {
  return s.classification.resourceKeys.some((k) => k.includes('#file:'));
}

function matchesTarget(s: EvidenceStep, target: string): boolean {
  const t = target.replace(/^#/, '').toLowerCase();
  const keys = s.classification.resourceKeys.join(' ').toLowerCase();
  if (/^\d+$/.test(t)) {
    // Exact resource match: "#1" must not match "#10".
    const re = new RegExp(`#(?:issue|pr):${t}(?:/|$)`);
    return s.classification.resourceKeys.some((k) => re.test(k));
  }
  const argText = JSON.stringify(s.args).toLowerCase();
  return keys.includes(t) || argText.includes(t);
}

function relevant(claim: ExtractedClaim, steps: EvidenceStep[]): EvidenceStep[] {
  const effects = ACTION_EFFECTS[claim.action];
  return steps.filter((s) => {
    if (!effects.includes(s.classification.effect)) return false;
    if (claim.action === 'file_update' && !isFileStep(s)) return false;
    if (claim.action === 'label' && !('labels' in s.args)) return false;
    if (claim.targets.length === 0) return true;
    return claim.targets.some((t) => matchesTarget(s, t));
  });
}

function done(s: EvidenceStep): boolean {
  return s.state === 'applied' && s.verification?.status === 'verified';
}

function whyNot(s: EvidenceStep): string {
  if (s.decision === 'rejected') return `#${s.id} rejected by reviewer`;
  if (s.decision === 'excluded') return `#${s.id} excluded (dependency not approved)`;
  if (s.state === 'stale') return `#${s.id} blocked by drift`;
  if (s.state === 'failed') return `#${s.id} failed`;
  if (s.state === 'skipped') return `#${s.id} skipped`;
  if (s.state === 'applied' && s.verification?.status !== 'verified') return `#${s.id} applied but ${s.verification?.status ?? 'not verified'}`;
  return `#${s.id} not applied`;
}

export function auditClaims(claims: ExtractedClaim[], steps: EvidenceStep[]): ClaimVerdict[] {
  return claims.map((claim) => {
    if (claim.action === 'other') {
      return { claim, verdict: 'unsupported', explanation: 'not a checkable action', evidenceSteps: [] };
    }
    const rel = relevant(claim, steps);
    if (rel.length === 0) {
      return { claim, verdict: 'unsupported', explanation: 'no matching action in the ledger', evidenceSteps: [] };
    }
    const ok = rel.filter(done);
    const notOk = rel.filter((s) => !done(s));
    const ids = rel.map((s) => s.id);
    if (claim.quantity !== undefined) {
      if (ok.length >= claim.quantity) {
        return { claim, verdict: 'verified', explanation: `${ok.length} verified`, evidenceSteps: ok.map((s) => s.id) };
      }
      const why = notOk.map(whyNot).join('; ');
      return {
        claim,
        verdict: ok.length === 0 && notOk.length === 0 ? 'unsupported' : 'contradicted',
        explanation: `claimed ${claim.quantity}, ${ok.length} verified${why ? ` (${why})` : ''}`,
        evidenceSteps: ids,
      };
    }
    if (notOk.length === 0) {
      return { claim, verdict: 'verified', explanation: `${ok.length} verified`, evidenceSteps: ids };
    }
    return {
      claim,
      verdict: 'contradicted',
      explanation: `${ok.length} of ${rel.length} verified (${notOk.map(whyNot).join('; ')})`,
      evidenceSteps: ids,
    };
  });
}
