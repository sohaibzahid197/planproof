// Deterministic policy rules (loaded from YAML). First match decides `requires`
// (block beats explicit-approval); risk is the max over all matching rules.

import { parse } from 'yaml';
import type { Effect, Risk } from './types.ts';
import { maxRisk } from './types.ts';

export interface PolicyWhen {
  server?: string;
  tool?: string; // exact name or "*"-glob
  effects?: Effect[];
  /** Matches when any resource this call touches carries this label (e.g. "security"). */
  resourceLabel?: string;
  /** Matches when the call targets a repo outside the configured allowlist. */
  outsideAllowlist?: boolean;
}

export interface PolicyThen {
  risk?: Risk;
  requires?: 'explicit-approval' | 'block';
}

export interface PolicyRule {
  id: string;
  description: string;
  when: PolicyWhen;
  then: PolicyThen;
}

export interface PolicyContext {
  server: string;
  tool: string;
  effect: Effect;
  resourceKeys: string[];
  labelsOf: (resourceKey: string) => string[] | undefined;
  outsideAllowlist: boolean;
}

export interface PolicyResult {
  risk?: Risk;
  blocked: boolean;
  requiresExplicitApproval: boolean;
  hits: { id: string; description: string }[];
}

const WHEN_KEYS = new Set(['server', 'tool', 'effects', 'resourceLabel', 'outsideAllowlist']);
const THEN_KEYS = new Set(['risk', 'requires']);
const RISKS = new Set(['low', 'medium', 'high', 'critical']);

export class PolicyError extends Error {}

export function loadPolicy(yamlText: string): PolicyRule[] {
  const doc = parse(yamlText) as { rules?: unknown };
  if (!doc || !Array.isArray(doc.rules)) throw new PolicyError('policy must have a "rules" list');
  return doc.rules.map((raw, i) => validateRule(raw, i));
}

function validateRule(raw: unknown, i: number): PolicyRule {
  const where = `rules[${i}]`;
  if (!raw || typeof raw !== 'object') throw new PolicyError(`${where} must be an object`);
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string') throw new PolicyError(`${where}.id must be a string`);
  const when = (r.when ?? {}) as Record<string, unknown>;
  const then = (r.then ?? {}) as Record<string, unknown>;
  for (const k of Object.keys(when)) if (!WHEN_KEYS.has(k)) throw new PolicyError(`${where} (${r.id}): unknown "when" key "${k}"`);
  for (const k of Object.keys(then)) if (!THEN_KEYS.has(k)) throw new PolicyError(`${where} (${r.id}): unknown "then" key "${k}"`);
  if (then.risk !== undefined && !RISKS.has(String(then.risk))) throw new PolicyError(`${where} (${r.id}): bad risk "${String(then.risk)}"`);
  if (then.requires !== undefined && then.requires !== 'explicit-approval' && then.requires !== 'block') {
    throw new PolicyError(`${where} (${r.id}): "requires" must be explicit-approval or block`);
  }
  return {
    id: r.id,
    description: typeof r.description === 'string' ? r.description : r.id,
    when: when as PolicyWhen,
    then: then as PolicyThen,
  };
}

function globMatch(pattern: string, value: string): boolean {
  const re = new RegExp('^' + pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
  return re.test(value);
}

function matches(rule: PolicyRule, ctx: PolicyContext): boolean {
  const w = rule.when;
  if (w.server && !globMatch(w.server, ctx.server)) return false;
  if (w.tool && !globMatch(w.tool, ctx.tool)) return false;
  if (w.effects && !w.effects.includes(ctx.effect)) return false;
  if (w.outsideAllowlist !== undefined && w.outsideAllowlist !== ctx.outsideAllowlist) return false;
  if (w.resourceLabel) {
    const has = ctx.resourceKeys.some((k) => (ctx.labelsOf(k) ?? []).includes(w.resourceLabel!));
    if (!has) return false;
  }
  return true;
}

export function evaluatePolicy(rules: PolicyRule[], ctx: PolicyContext): PolicyResult {
  const hits = rules.filter((r) => matches(r, ctx));
  return {
    risk: hits.length ? maxRisk(...hits.map((h) => h.then.risk)) : undefined,
    blocked: hits.some((h) => h.then.requires === 'block'),
    requiresExplicitApproval: hits.some((h) => h.then.requires === 'explicit-approval'),
    hits: hits.map((h) => ({ id: h.id, description: h.description })),
  };
}
