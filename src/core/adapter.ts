// Server adapters teach Planproof about one upstream MCP server: per-call
// classification, simulated results, read facts (for drift and policy) and
// verification contracts. Unknown servers fall back to conservative defaults.

import type { Args, CallFacts } from './types.ts';
import type { VirtualRegistry } from './virtual.ts';

export interface ReadFact {
  resourceKey: string;
  /** Hash of the fields that matter for drift detection. */
  hash: string;
  /** Labels on this resource, if known (used by policy). */
  labels?: string[];
  /** Short human description of the state, for drift diffs. */
  snapshot?: Record<string, unknown>;
}

export interface ProbeCall {
  tool: string;
  args: Args;
}

export interface Contract {
  description: string;
  probe: ProbeCall;
  /** Return a list of failures (empty = verified). `probeError` is set when the probe call errored. */
  check: (probe: { value: unknown; isError: boolean; text: string }) => string[];
}

export interface SimulatedResult {
  /** The value returned to the agent (JSON-serialisable). */
  value: unknown;
}

export interface ProbeResult {
  value: unknown;
  isError: boolean;
  text: string;
}

export interface ServerAdapter {
  readonly server: string;
  /** Canonical read for a resource key (same shape every time), used for drift baselines and re-checks. */
  canonicalRead(resourceKey: string): ProbeCall | null;
  /** State to capture right before a write, passed to its contract (e.g. existing comment ids). */
  preWriteProbe(tool: string, args: Args): ProbeCall | null;
  /** True if a probe error means "this resource does not exist" (as opposed to auth, rate limit, network). */
  isNotFound(probe: ProbeResult): boolean;
  /** Facts for a call, or null if this adapter doesn't know the tool. */
  facts(tool: string, args: Args): CallFacts | null;
  /** Simulated result for a rehearsed write, or null to use the generic result. */
  simulate(tool: string, args: Args, registry: VirtualRegistry, stepId: string): SimulatedResult | null;
  /** Facts learned from a live read (resource state hashes, labels). */
  readFacts(tool: string, args: Args, result: unknown): ReadFact[];
  /** Verification contract for an applied write, or null if none. `before` = preWriteProbe result. */
  contract(tool: string, args: Args, result: unknown, before?: ProbeResult): Contract | null;
  /** The owner/repo (or equivalent scope) a call targets, for allowlists. */
  scopeOf(tool: string, args: Args): string | null;
}

/** Parse an MCP CallToolResult into a plain value. */
export function parseToolResult(result: unknown): { value: unknown; isError: boolean; text: string } {
  const r = (result ?? {}) as {
    content?: { type: string; text?: string; resource?: { text?: string } }[];
    structuredContent?: unknown;
    isError?: boolean;
  };
  const texts = (r.content ?? [])
    .map((c) => (c.type === 'text' ? (c.text ?? '') : c.type === 'resource' ? (c.resource?.text ?? '') : ''))
    .filter((t) => t.length > 0);
  const text = texts.join('\n');
  let value: unknown = r.structuredContent;
  if (value === undefined) {
    const first = texts[0];
    if (first !== undefined) {
      try {
        value = JSON.parse(first);
      } catch {
        value = text;
      }
    }
  }
  return { value, isError: r.isError === true, text };
}
