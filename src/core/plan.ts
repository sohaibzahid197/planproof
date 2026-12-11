// Plan DAG: dependency closure for partial approval, apply order, plan hash.

import { hashValue } from './hash.ts';
import type { PlanStep } from './types.ts';

/**
 * Given the step ids a reviewer ticked, return the ids that can actually run:
 * a step is excluded if any step it depends on is not approved (transitively).
 * Also returns, for each excluded step, the reason.
 */
export function approvalClosure(
  steps: Pick<PlanStep, 'id' | 'dependsOn'>[],
  ticked: Iterable<string>,
): { approved: string[]; excluded: Map<string, string> } {
  const tickedSet = new Set(ticked);
  const approved = new Set<string>();
  const excluded = new Map<string, string>();
  // Steps are in plan order and dependencies always point to earlier steps,
  // so one pass in order is enough.
  for (const s of steps) {
    if (!tickedSet.has(s.id)) continue;
    const missing = s.dependsOn.filter((d) => !approved.has(d));
    if (missing.length > 0) {
      excluded.set(s.id, `depends on ${missing.join(', ')}, which ${missing.length > 1 ? 'are' : 'is'} not approved`);
    } else {
      approved.add(s.id);
    }
  }
  return { approved: steps.filter((s) => approved.has(s.id)).map((s) => s.id), excluded };
}

/** Dependents of a set of steps (transitive), in plan order. */
export function dependentsOf(steps: Pick<PlanStep, 'id' | 'dependsOn'>[], roots: Iterable<string>): string[] {
  const hit = new Set(roots);
  const out: string[] = [];
  for (const s of steps) {
    if (hit.has(s.id)) continue;
    if (s.dependsOn.some((d) => hit.has(d))) {
      hit.add(s.id);
      out.push(s.id);
    }
  }
  return out;
}

/** Apply order: plan order, which already respects dependencies (deps are earlier). */
export function applyOrder<T extends Pick<PlanStep, 'id' | 'ordinal' | 'dependsOn'>>(steps: T[]): T[] {
  const sorted = [...steps].sort((a, b) => a.ordinal - b.ordinal);
  const seen = new Set<string>();
  for (const s of sorted) {
    for (const d of s.dependsOn) {
      if (!seen.has(d) && sorted.some((x) => x.id === d)) {
        throw new Error(`Step ${s.id} depends on later step ${d}`);
      }
    }
    seen.add(s.id);
  }
  return sorted;
}

export interface PlanHashInput {
  planId: string;
  version: number;
  steps: { id: string; server: string; tool: string; args: unknown }[];
  /** server/tool -> definition hash, pinned at planning time. */
  toolDefHashes: Record<string, string>;
}

/** Hash that an approval signs: exact approved calls + pinned tool definitions. */
export function planHash(input: PlanHashInput): string {
  return hashValue({
    planId: input.planId,
    version: input.version,
    steps: input.steps.map((s) => ({ id: s.id, server: s.server, tool: s.tool, args: s.args })),
    toolDefHashes: input.toolDefHashes,
  });
}
