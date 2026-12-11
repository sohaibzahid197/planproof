// Shared types for Planproof's deterministic core.

export type Effect =
  | 'read'
  | 'create'
  | 'update'
  | 'close'
  | 'reopen'
  | 'delete'
  | 'comment'
  | 'react'
  | 'merge'
  | 'send'
  | 'unknown-write';

export type Risk = 'low' | 'medium' | 'high' | 'critical';

export const RISK_ORDER: Record<Risk, number> = { low: 0, medium: 1, high: 2, critical: 3 };

export function maxRisk(...risks: (Risk | undefined)[]): Risk {
  let best: Risk = 'low';
  for (const r of risks) if (r && RISK_ORDER[r] > RISK_ORDER[best]) best = r;
  return best;
}

export interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface ToolDef {
  server: string;
  name: string;
  description?: string;
  inputSchema?: unknown;
  outputSchema?: unknown;
  annotations?: ToolAnnotations;
}

export type Args = Record<string, unknown>;

/** What an adapter (or the default rules) says about one call. */
export interface CallFacts {
  effect: Effect;
  risk: Risk;
  /** Resources this call reads or writes, e.g. "github:o/r#issue:5". */
  resourceKeys: string[];
  /** Resources this call brings into existence (by name), e.g. "github:o/r#label:p1". */
  createsResources: string[];
  /** Resources this call refers to by name and that may be created earlier in the plan. */
  referencesResources: string[];
  /** Human-readable one-liner, e.g. "close issue #5". */
  summary: string;
}

export interface Classification extends CallFacts {
  blocked: boolean;
  requiresExplicitApproval: boolean;
  reasons: string[];
  policyHits: string[];
  source: 'adapter' | 'annotation' | 'default';
}

export type StepDecision = 'pending' | 'approved' | 'rejected' | 'excluded';
export type StepState =
  | 'planned'
  | 'stale'
  | 'applying'
  | 'applied'
  /** The call was sent but its outcome is unknown (timeout, connection loss); reconciled by probing. */
  | 'outcome_unknown'
  /** Reconciliation proved the effect did not happen. */
  | 'not_applied'
  | 'failed'
  | 'skipped';
export type VerificationStatus = 'verified' | 'failed' | 'unverifiable' | 'probe_error' | 'pending';

export interface PlanStep {
  id: string; // "s1", "s2", ...
  ordinal: number;
  server: string;
  tool: string;
  args: Args;
  classification: Classification;
  dependsOn: string[];
  /** Virtual values this step's simulated result introduced. */
  virtualOutputs: (number | string)[];
  decision: StepDecision;
  decisionReason?: string;
  state: StepState;
  realResult?: unknown;
  /** State captured right before the write (passed to the verification contract). */
  preState?: { value: unknown; isError: boolean; text: string };
  resolvedArgs?: Args;
  error?: string;
  verification?: { status: VerificationStatus; detail?: unknown };
}
