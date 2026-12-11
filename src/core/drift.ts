// Drift detection: optimistic concurrency for agent plans.
// Compare the resource hashes recorded while planning with fresh reads made
// just before apply; steps touching changed resources (and their dependents)
// become stale.

import { dependentsOf } from './plan.ts';
import type { PlanStep } from './types.ts';

export interface ResourceSnapshot {
  hash: string;
  snapshot?: Record<string, unknown>;
}

export interface DriftChange {
  resourceKey: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  kind: 'changed' | 'disappeared';
}

export interface DriftReport {
  checkedResources: number;
  changes: DriftChange[];
  staleSteps: { id: string; reason: string }[];
}

/** Resource keys a step depends on, including sub-resources like "#issue:3/comments". */
function touches(step: Pick<PlanStep, 'classification'>, key: string): boolean {
  return step.classification.resourceKeys.some((k) => key === k || key.startsWith(`${k}/`) || k.startsWith(`${key}/`));
}

export function computeDrift(
  steps: Pick<PlanStep, 'id' | 'dependsOn' | 'classification'>[],
  atPlan: Map<string, ResourceSnapshot>,
  atApply: Map<string, ResourceSnapshot | undefined>,
): DriftReport {
  const changes: DriftChange[] = [];
  for (const [key, before] of atPlan) {
    if (!atApply.has(key)) continue; // not re-checked
    const after = atApply.get(key);
    if (!after) changes.push({ resourceKey: key, before: before.snapshot, kind: 'disappeared' });
    else if (after.hash !== before.hash) changes.push({ resourceKey: key, before: before.snapshot, after: after.snapshot, kind: 'changed' });
  }
  const stale = new Map<string, string>();
  for (const s of steps) {
    const hit = changes.find((c) => touches(s, c.resourceKey));
    if (hit) stale.set(s.id, `${hit.resourceKey} ${hit.kind} since planning`);
  }
  for (const id of dependentsOf(steps, stale.keys())) stale.set(id, 'depends on a stale step');
  return {
    checkedResources: [...atApply.keys()].length,
    changes,
    staleSteps: steps.filter((s) => stale.has(s.id)).map((s) => ({ id: s.id, reason: stale.get(s.id)! })),
  };
}

/** Field-level diff of two snapshots, for the UI. */
export function diffSnapshots(before: Record<string, unknown> = {}, after: Record<string, unknown> = {}): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const out: string[] = [];
  for (const k of keys) {
    const a = JSON.stringify(before[k] ?? null);
    const b = JSON.stringify(after[k] ?? null);
    if (a !== b) out.push(`${k}: ${a} → ${b}`);
  }
  return out;
}
