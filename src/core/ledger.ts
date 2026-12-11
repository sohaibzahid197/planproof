// Append-only, hash-chained, Ed25519-signed ledger and portable proof bundle.

import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto';
import { jcs, sha256Hex, ZERO_HASH } from './hash.ts';

export interface LedgerEvent {
  seq: number;
  ts: string;
  sessionId: string;
  type: string;
  payload: unknown;
  prevHash: string;
  hash: string;
}

export interface Checkpoint {
  seq: number;
  hash: string;
  label: string;
  signature: string; // base64 Ed25519 over `${seq}:${hash}`
}

export interface ProofBundle {
  format: 'planproof-bundle/1';
  createdAt: string;
  sessionId: string;
  publicKeyPem: string;
  events: LedgerEvent[];
  checkpoints: Checkpoint[];
  summary: unknown;
}

export function eventHash(prevHash: string, e: Pick<LedgerEvent, 'seq' | 'ts' | 'sessionId' | 'type' | 'payload'>): string {
  return sha256Hex(prevHash + jcs({ seq: e.seq, ts: e.ts, sessionId: e.sessionId, type: e.type, payload: e.payload }));
}

export class Signer {
  readonly privateKey: KeyObject;
  readonly publicKey: KeyObject;

  constructor(privateKeyPem?: string) {
    if (privateKeyPem && privateKeyPem.trim()) {
      this.privateKey = createPrivateKey(privateKeyPem);
      this.publicKey = createPublicKey(this.privateKey);
    } else {
      const kp = generateKeyPairSync('ed25519');
      this.privateKey = kp.privateKey;
      this.publicKey = kp.publicKey;
    }
  }

  privateKeyPem(): string {
    return this.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  }

  publicKeyPem(): string {
    return this.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  }

  sign(message: string): string {
    return sign(null, Buffer.from(message, 'utf8'), this.privateKey).toString('base64');
  }
}

export class Ledger {
  readonly events: LedgerEvent[] = [];
  readonly checkpoints: Checkpoint[] = [];
  private readonly onAppend?: (e: LedgerEvent) => void;

  constructor(initial: LedgerEvent[] = [], onAppend?: (e: LedgerEvent) => void, checkpoints: Checkpoint[] = []) {
    this.events.push(...initial);
    this.checkpoints.push(...checkpoints);
    this.onAppend = onAppend;
  }

  get head(): string {
    return this.events.at(-1)?.hash ?? ZERO_HASH;
  }

  append(sessionId: string, type: string, payload: unknown, now: Date = new Date()): LedgerEvent {
    const seq = this.events.length + 1;
    const ts = now.toISOString();
    const prevHash = this.head;
    // Round-trip through JSON so the stored payload is exactly what was hashed.
    const clean = JSON.parse(JSON.stringify(payload ?? null)) as unknown;
    const hash = eventHash(prevHash, { seq, ts, sessionId, type, payload: clean });
    const event: LedgerEvent = { seq, ts, sessionId, type, payload: clean, prevHash, hash };
    this.events.push(event);
    this.onAppend?.(event);
    return event;
  }

  checkpoint(signer: Signer, label: string): Checkpoint {
    const last = this.events.at(-1);
    if (!last) throw new Error('Cannot checkpoint an empty ledger');
    const cp: Checkpoint = { seq: last.seq, hash: last.hash, label, signature: signer.sign(`${last.seq}:${last.hash}`) };
    this.checkpoints.push(cp);
    return cp;
  }

  /** Portable proof bundle for this (per-session) ledger. */
  toBundle(sessionId: string, publicKeyPem: string, summary: unknown, now: Date = new Date()): ProofBundle {
    return {
      format: 'planproof-bundle/1',
      createdAt: now.toISOString(),
      sessionId,
      publicKeyPem,
      events: this.events,
      checkpoints: this.checkpoints,
      summary,
    };
  }
}

export type BundleCheck =
  | { ok: true; events: number; checkpoints: number }
  | { ok: false; error: string; seq?: number };

/** Verify a proof bundle offline: chain integrity + every checkpoint signature. */
export function verifyBundle(bundle: ProofBundle): BundleCheck {
  if (bundle.format !== 'planproof-bundle/1') return { ok: false, error: `unknown format ${String(bundle.format)}` };
  const events = bundle.events;
  if (events.length === 0) return { ok: false, error: 'bundle has no events' };
  // Each session has its own chain, starting from the zero hash at seq 1.
  let prev = ZERO_HASH;
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    if (e.seq !== i + 1) return { ok: false, error: `missing or reordered event (expected seq ${i + 1})`, seq: e.seq };
    if (e.prevHash !== prev) return { ok: false, error: 'chain broken (prevHash mismatch)', seq: e.seq };
    const expected = eventHash(e.prevHash, e);
    if (expected !== e.hash) return { ok: false, error: 'event content does not match its hash', seq: e.seq };
    prev = e.hash;
  }
  let pub: KeyObject;
  try {
    pub = createPublicKey(bundle.publicKeyPem);
  } catch {
    return { ok: false, error: 'invalid public key' };
  }
  for (const cp of bundle.checkpoints) {
    const ev = events.find((e) => e.seq === cp.seq);
    if (!ev || ev.hash !== cp.hash) return { ok: false, error: `checkpoint ${cp.label} does not match an event`, seq: cp.seq };
    const okSig = verify(null, Buffer.from(`${cp.seq}:${cp.hash}`, 'utf8'), pub, Buffer.from(cp.signature, 'base64'));
    if (!okSig) return { ok: false, error: `bad signature on checkpoint ${cp.label}`, seq: cp.seq };
  }
  return { ok: true, events: events.length, checkpoints: bundle.checkpoints.length };
}
