// Shape-preserving virtual values ("known after apply").
//
// While planning, a rehearsed write returns a result shaped like the real one,
// filled with values from reserved ranges. The registry remembers, for every
// virtual value, which step produced it and how to derive the real value from
// that step's real result once it has been applied.

import { getPath } from './jsonpath.ts';

export const VIRTUAL_NUMBER_BASE = 990000;
export const VIRTUAL_STRING_PREFIX = 'pp_v_';

export type Transform = 'identity' | 'githubNumberFromUrl' | 'unresolvable';

export interface VirtualEntry {
  value: number | string;
  stepId: string;
  /** Path into the real result, e.g. "$.url". */
  path: string;
  transform: Transform;
}

export class UnresolvableVirtualValue extends Error {
  readonly value: number | string;
  constructor(value: number | string, reason: string) {
    super(`Cannot resolve virtual value ${String(value)}: ${reason}`);
    this.value = value;
  }
}

export function applyTransform(transform: Transform, raw: unknown): number | string {
  if (transform === 'unresolvable') throw new Error('this placeholder has no real value (the tool returns nothing usable)');
  if (transform === 'identity') {
    if (typeof raw === 'number' || typeof raw === 'string') return raw;
    throw new Error(`expected number or string, got ${typeof raw}`);
  }
  // githubNumberFromUrl: https://github.com/o/r/issues/23 -> 23
  if (typeof raw !== 'string') throw new Error('expected a URL string');
  const m = /\/(?:issues|pull)\/(\d+)(?:[/?#]|$)/.exec(raw);
  if (!m || !m[1]) throw new Error(`no issue/PR number in URL ${raw}`);
  return Number(m[1]);
}

/** Random per-session base for virtual numbers: 7 digits, so collisions with real text are unlikely and unpredictable. */
export function randomVirtualBase(): number {
  return 9_100_000 + Math.floor(Math.random() * 800) * 1000;
}

export class VirtualRegistry {
  private next = 1;
  private readonly base: number;
  private readonly entries = new Map<string, VirtualEntry>();
  /** Steps whose placeholders must no longer be used (superseded plan versions). */
  private readonly dead = new Set<string>();

  constructor(base: number = VIRTUAL_NUMBER_BASE) {
    this.base = base;
  }

  private key(v: number | string): string {
    return `${typeof v}:${String(v)}`;
  }

  allocNumber(stepId: string, path: string, transform: Transform = 'identity'): number {
    const value = this.base + this.next++;
    this.entries.set(this.key(value), { value, stepId, path, transform });
    return value;
  }

  allocString(stepId: string, path: string, transform: Transform = 'identity'): string {
    const value = `${VIRTUAL_STRING_PREFIX}${String(this.next++).padStart(4, '0')}`;
    this.entries.set(this.key(value), { value, stepId, path, transform });
    return value;
  }

  /** Register a derived virtual string (e.g. a URL that embeds a virtual number). */
  registerString(value: string, stepId: string, path: string, transform: Transform = 'identity'): void {
    this.entries.set(this.key(value), { value, stepId, path, transform });
  }

  get(value: number | string): VirtualEntry | undefined {
    return this.entries.get(this.key(value));
  }

  all(): VirtualEntry[] {
    return [...this.entries.values()];
  }

  byStep(stepId: string): VirtualEntry[] {
    return this.all().filter((e) => e.stepId === stepId);
  }

  markDead(stepIds: Iterable<string>): void {
    for (const id of stepIds) this.dead.add(id);
  }

  isDead(stepId: string): boolean {
    return this.dead.has(stepId);
  }

  toJSON(): { next: number; base: number; entries: VirtualEntry[]; dead: string[] } {
    return { next: this.next, base: this.base, entries: this.all(), dead: [...this.dead] };
  }

  static fromJSON(data: { next: number; base?: number; entries: VirtualEntry[]; dead?: string[] }): VirtualRegistry {
    const r = new VirtualRegistry(data.base ?? VIRTUAL_NUMBER_BASE);
    r.next = data.next;
    for (const e of data.entries) r.entries.set(r.key(e.value), e);
    for (const d of data.dead ?? []) r.dead.add(d);
    return r;
  }

  /** Step ids whose virtual values appear anywhere in `value` (deep, incl. inside strings). */
  findDependencies(value: unknown): Set<string> {
    const deps = new Set<string>();
    const strings = this.all().filter((e) => typeof e.value === 'string');
    const numbers = this.all().filter((e) => typeof e.value === 'number');
    const visit = (v: unknown): void => {
      if (typeof v === 'number') {
        const e = this.get(v);
        if (e) deps.add(e.stepId);
      } else if (typeof v === 'string') {
        for (const e of strings) if (v.includes(e.value as string)) deps.add(e.stepId);
        for (const e of numbers) if (numberPattern(e.value as number).test(v)) deps.add(e.stepId);
      } else if (Array.isArray(v)) {
        v.forEach(visit);
      } else if (v && typeof v === 'object') {
        Object.values(v).forEach(visit);
      }
    };
    visit(value);
    return deps;
  }

  /**
   * Replace every virtual value in `value` with its real value.
   * `realResults` maps stepId -> the parsed real result of that step.
   */
  resolve<T>(value: T, realResults: Map<string, unknown>): T {
    const realOf = (e: VirtualEntry): number | string => {
      if (this.dead.has(e.stepId)) throw new UnresolvableVirtualValue(e.value, `step ${e.stepId} belongs to a superseded plan`);
      if (e.transform === 'unresolvable') throw new UnresolvableVirtualValue(e.value, 'the producing tool returns no usable value');
      if (!realResults.has(e.stepId)) {
        throw new UnresolvableVirtualValue(e.value, `step ${e.stepId} has no real result`);
      }
      const raw = getPath(realResults.get(e.stepId), e.path);
      if (raw === undefined) {
        throw new UnresolvableVirtualValue(e.value, `path ${e.path} missing in result of ${e.stepId}`);
      }
      try {
        return applyTransform(e.transform, raw);
      } catch (err) {
        throw new UnresolvableVirtualValue(e.value, (err as Error).message);
      }
    };
    // Longest strings first so that URLs are replaced before shorter tokens.
    const strings = this.all()
      .filter((e) => typeof e.value === 'string')
      .sort((a, b) => String(b.value).length - String(a.value).length);
    const numbers = this.all().filter((e) => typeof e.value === 'number');

    const visit = (v: unknown): unknown => {
      if (typeof v === 'number') {
        const e = this.get(v);
        return e ? realOf(e) : v;
      }
      if (typeof v === 'string') {
        const exact = this.get(v);
        if (exact) return realOf(exact);
        let s = v;
        for (const e of strings) {
          if (s.includes(e.value as string)) s = s.split(e.value as string).join(String(realOf(e)));
        }
        for (const e of numbers) {
          const re = numberPattern(e.value as number, 'g');
          if (re.test(s)) s = s.replace(numberPattern(e.value as number, 'g'), String(realOf(e)));
        }
        return s;
      }
      if (Array.isArray(v)) return v.map(visit);
      if (v && typeof v === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, val] of Object.entries(v)) out[k] = visit(val);
        return out;
      }
      return v;
    };
    return visit(value) as T;
  }
}

function numberPattern(n: number, flags = ''): RegExp {
  return new RegExp(`(?<!\\d)${n}(?!\\d)`, flags);
}

/** True if any reserved-range virtual token remains in a value (post-apply invariant). */
export function containsVirtualToken(value: unknown): boolean {
  const s = JSON.stringify(value ?? null);
  return /(?<!\d)9900\d\d(?!\d)/.test(s) || s.includes(VIRTUAL_STRING_PREFIX);
}
