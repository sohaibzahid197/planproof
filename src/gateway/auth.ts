// Identities. Agents and human reviewers use separate credential spaces:
//   agent keys    "ppa_..."  -> only accepted on /mcp
//   reviewer keys "ppr_..."  -> only accepted on /api (login or bearer)
// Keys are configured as "name:key" pairs and kept only as SHA-256 hashes.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Store } from './store.ts';

export const AGENT_PREFIX = 'ppa_';
export const REVIEWER_PREFIX = 'ppr_';
/** Read-only judge/observer keys: can inspect everything, can never approve, apply or spend AI budget. */
export const VIEWER_PREFIX = 'ppv_';
export type Role = 'reviewer' | 'viewer';
const MIN_SECRET_LEN = 36;

function sha(s: string): Buffer {
  return createHash('sha256').update(s, 'utf8').digest();
}

export function newSecret(prefix: string): string {
  return prefix + randomBytes(24).toString('base64url');
}

export class CredentialError extends Error {}

export class KeyRing {
  private readonly entries: { name: string; hash: Buffer }[];
  private readonly prefix: string;

  constructor(spec: string | undefined, prefix: string, label: string) {
    this.prefix = prefix;
    this.entries = [];
    for (const raw of (spec ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
      const idx = raw.indexOf(':');
      if (idx <= 0) throw new CredentialError(`${label}: entries must be "name:key"`);
      const name = raw.slice(0, idx).trim();
      const key = raw.slice(idx + 1).trim();
      if (!/^[a-zA-Z0-9_.-]{1,40}$/.test(name)) throw new CredentialError(`${label}: invalid name "${name}"`);
      if (!key.startsWith(prefix) || key.length < MIN_SECRET_LEN) {
        throw new CredentialError(`${label}: key for "${name}" must start with ${prefix} and be at least ${MIN_SECRET_LEN} characters`);
      }
      this.entries.push({ name, hash: sha(key) });
    }
  }

  get size(): number {
    return this.entries.length;
  }

  names(): string[] {
    return this.entries.map((e) => e.name);
  }

  /** Name of the identity owning this key, or undefined. Constant-time comparison over all entries. */
  identify(key: string | undefined): string | undefined {
    if (!key || !key.startsWith(this.prefix)) return undefined;
    const h = sha(key);
    let found: string | undefined;
    for (const e of this.entries) if (timingSafeEqual(e.hash, h)) found = e.name;
    return found;
  }
}

export function bearer(header: string | undefined): string | undefined {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? '');
  return m?.[1];
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

export const SESSION_COOKIE = 'pp_rs';

/** Server-side reviewer sessions: random id in an HttpOnly cookie, stored hashed, with a CSRF token. */
export class ReviewerSessions {
  private readonly store: Store;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(store: Store, ttlMs: number, now: () => number = Date.now) {
    this.store = store;
    this.ttlMs = ttlMs;
    this.now = now;
  }

  create(reviewer: string, role: Role = 'reviewer'): { id: string; csrf: string; expiresAt: number } {
    const id = randomBytes(32).toString('base64url');
    const csrf = randomBytes(24).toString('base64url');
    const expiresAt = this.now() + this.ttlMs;
    this.store.createReviewerSession(sha(id).toString('hex'), reviewer, csrf, expiresAt, role);
    return { id, csrf, expiresAt };
  }

  get(id: string | undefined): { reviewer: string; csrf: string; role: Role } | undefined {
    if (!id) return undefined;
    const row = this.store.getReviewerSession(sha(id).toString('hex'));
    if (!row) return undefined;
    if (row.expiresAt < this.now()) {
      this.store.deleteReviewerSession(sha(id).toString('hex'));
      return undefined;
    }
    return { reviewer: row.reviewer, csrf: row.csrf, role: row.role };
  }

  destroy(id: string | undefined): void {
    if (id) this.store.deleteReviewerSession(sha(id).toString('hex'));
  }
}

export function safeEqual(a: string, b: string): boolean {
  const ha = sha(a);
  const hb = sha(b);
  return timingSafeEqual(ha, hb);
}
