// Per-call classification: adapter facts -> annotations (trusted servers only)
// -> conservative default, then deterministic policy on top.
// An LLM is never allowed to downgrade a call to "read".

import type { ServerAdapter } from './adapter.ts';
import { evaluatePolicy, type PolicyRule } from './policy.ts';
import type { Args, CallFacts, Classification, ToolAnnotations } from './types.ts';
import { maxRisk } from './types.ts';

export interface ClassifyInput {
  server: string;
  tool: string;
  args: Args;
  annotations?: ToolAnnotations;
  serverTrusted: boolean;
  adapter?: ServerAdapter;
  rules: PolicyRule[];
  /** Allowed scopes (e.g. "owner/repo"); empty = no allowlist. */
  allowlist: string[];
  labelsOf: (resourceKey: string) => string[] | undefined;
}

export function classifyCall(input: ClassifyInput): Classification {
  const reasons: string[] = [];
  let base: CallFacts | null = input.adapter?.facts(input.tool, input.args) ?? null;
  let source: Classification['source'] = 'adapter';

  if (!base && input.serverTrusted && input.annotations?.readOnlyHint === true) {
    base = { effect: 'read', risk: 'low', summary: `read ${input.tool}`, resourceKeys: [], createsResources: [], referencesResources: [] };
    source = 'annotation';
    reasons.push('trusted server marks this tool read-only');
  }
  if (!base) {
    base = {
      effect: 'unknown-write',
      risk: 'high',
      summary: `${input.tool} (unknown effect)`,
      resourceKeys: [],
      createsResources: [],
      referencesResources: [],
    };
    source = 'default';
    reasons.push(
      input.annotations?.readOnlyHint && !input.serverTrusted
        ? 'tool claims read-only, but annotations from untrusted servers are not trusted (MCP spec)'
        : 'no adapter rule for this tool: treated as a write',
    );
  }

  const scope = input.adapter?.scopeOf(input.tool, input.args) ?? null;
  const outsideAllowlist = input.allowlist.length > 0 && scope !== null && !input.allowlist.includes(scope);

  const policy = evaluatePolicy(input.rules, {
    server: input.server,
    tool: input.tool,
    effect: base.effect,
    resourceKeys: base.resourceKeys,
    labelsOf: input.labelsOf,
    outsideAllowlist,
  });
  for (const h of policy.hits) reasons.push(`policy ${h.id}: ${h.description}`);

  const isRead = base.effect === 'read';
  return {
    ...base,
    risk: isRead ? base.risk : maxRisk(base.risk, policy.risk),
    blocked: policy.blocked,
    requiresExplicitApproval: !isRead && policy.requiresExplicitApproval,
    reasons,
    policyHits: policy.hits.map((h) => h.id),
    source,
  };
}
