import { createHash } from 'node:crypto';
import canonicalizeModule from 'canonicalize';

// canonicalize ships as CJS with a default export; normalise both shapes.
const canonicalizeFn = ((canonicalizeModule as unknown as { default?: unknown }).default ??
  canonicalizeModule) as (value: unknown) => string | undefined;

/** RFC 8785 (JCS) canonical JSON. */
export function jcs(value: unknown): string {
  const out = canonicalizeFn(value === undefined ? null : value);
  if (out === undefined) throw new Error('Value cannot be canonicalized');
  return out;
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/** Stable hash of any JSON-compatible value. */
export function hashValue(value: unknown): string {
  return sha256Hex(jcs(value));
}

export const ZERO_HASH = '0'.repeat(64);
