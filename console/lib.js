// Planproof console: pure logic (no DOM). Tested under Node (test/console-lib.test.ts).
// Proof verification here is INDEPENDENT of the server: it recomputes the hash chain and
// checks Ed25519 signatures in the browser with WebCrypto.

/** RFC 8785-style canonical JSON for the values Planproof writes (objects, arrays, strings, finite numbers, booleans, null). */
export function jcs(value) {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('non-finite number');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((v) => jcs(v === undefined ? null : v)).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${jcs(value[k])}`).join(',')}}`;
}

const enc = new TextEncoder();

function hex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(text) {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

function pemToDer(pem) {
  const b64 = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function keyFingerprint(publicKeyPem) {
  return hex(await crypto.subtle.digest('SHA-256', pemToDer(publicKeyPem)));
}

const ZERO = '0'.repeat(64);

/**
 * Verify a Planproof proof bundle in the browser.
 * Returns { ok, events, checkpoints, keyFingerprint, pinned, signedThrough, unsignedTail } or { ok:false, error, seq? }.
 */
export async function verifyBundleInBrowser(bundle, expectedFingerprint) {
  try {
    if (!bundle || bundle.format !== 'planproof-bundle/1') return { ok: false, error: `unknown bundle format ${bundle && bundle.format}` };
    const events = bundle.events;
    if (!Array.isArray(events) || !Array.isArray(bundle.checkpoints)) return { ok: false, error: 'malformed bundle (events/checkpoints must be arrays)' };
    if (events.length === 0) return { ok: false, error: 'bundle has no events' };
    let prev = ZERO;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (e.sessionId !== bundle.sessionId) return { ok: false, error: 'event belongs to another session', seq: e.seq };
      if (e.seq !== i + 1) return { ok: false, error: `missing or reordered event (expected ${i + 1})`, seq: e.seq };
      if (e.prevHash !== prev) return { ok: false, error: 'hash chain broken (prevHash mismatch)', seq: e.seq };
      const h = await sha256Hex(prev + jcs({ seq: e.seq, ts: e.ts, sessionId: e.sessionId, type: e.type, payload: e.payload }));
      if (h !== e.hash) return { ok: false, error: 'event content does not match its hash (tampered)', seq: e.seq };
      prev = e.hash;
    }
    const fp = await keyFingerprint(bundle.publicKeyPem);
    let pinned = false;
    if (expectedFingerprint) {
      if (expectedFingerprint.toLowerCase() !== fp) return { ok: false, error: `signed by an unexpected key ${fp.slice(0, 16)}… (expected ${expectedFingerprint.slice(0, 16)}…)` };
      pinned = true;
    }
    if (!bundle.checkpoints || bundle.checkpoints.length === 0) return { ok: false, error: 'bundle has no signed checkpoints' };
    let key;
    try {
      key = await crypto.subtle.importKey('spki', pemToDer(bundle.publicKeyPem), { name: 'Ed25519' }, false, ['verify']);
    } catch {
      return { ok: false, error: 'this browser cannot verify Ed25519 signatures (use the server check or the CLI)' };
    }
    let signedThrough = 0;
    for (const cp of bundle.checkpoints) {
      const ev = events.find((e) => e.seq === cp.seq);
      if (!ev || ev.hash !== cp.hash) return { ok: false, error: `checkpoint "${cp.label}" does not match an event`, seq: cp.seq };
      if (cp.keyId && cp.keyId !== fp) return { ok: false, error: `checkpoint "${cp.label}" names a different key`, seq: cp.seq };
      const ok = await crypto.subtle.verify({ name: 'Ed25519' }, key, b64ToBytes(cp.signature), enc.encode(`${cp.seq}:${cp.hash}`));
      if (!ok) return { ok: false, error: `invalid signature on checkpoint "${cp.label}"`, seq: cp.seq };
      signedThrough = Math.max(signedThrough, cp.seq);
    }
    if (signedThrough < events.length) {
      return { ok: false, error: `${events.length - signedThrough} event(s) after the last signed checkpoint are not covered by any signature`, seq: signedThrough + 1 };
    }
    return { ok: true, events: events.length, checkpoints: bundle.checkpoints.length, keyFingerprint: fp, pinned, signedThrough, unsignedTail: events.length - signedThrough };
  } catch (err) {
    return { ok: false, error: `verification error: ${err && err.message}` };
  }
}

/**
 * Preview of which steps would actually run if the reviewer ticks `ticked`
 * (mirrors the server's closure; the SERVER re-validates and is authoritative).
 */
export function closurePreview(steps, ticked) {
  const tickedSet = new Set(ticked);
  const approved = new Set();
  const excluded = new Map();
  for (const s of steps) {
    if (!tickedSet.has(s.id)) continue;
    const missing = s.dependsOn.filter((d) => !approved.has(d));
    if (missing.length) excluded.set(s.id, missing);
    else approved.add(s.id);
  }
  return { approved: steps.filter((s) => approved.has(s.id)).map((s) => s.id), excluded };
}

/** Steps a step depends on (transitively), and steps that depend on it. */
export function dependencyLinks(steps) {
  const dependents = new Map(steps.map((s) => [s.id, []]));
  for (const s of steps) for (const d of s.dependsOn) dependents.get(d)?.push(s.id);
  return { dependents };
}

/** Visual tone for a display status. Unknown and unverified states never map to "success". */
export function statusTone(status) {
  switch (status) {
    case 'verified':
    case 'applied':
      return 'success';
    case 'approved':
    case 'executing':
    case 'applying':
    case 'executed (verifying)':
      return 'info';
    case 'pending review':
    case 'submitted':
    case 'planning':
      return 'pending';
    case 'rejected':
    case 'excluded':
    case 'skipped':
    case 'changes_requested':
      return 'muted';
    case 'blocked (stale)':
    case 'blocked':
    case 'partially_applied':
    case 'applied_unverified':
    case 'executed (unverifiable)':
      return 'warn';
    case 'outcome unknown':
      return 'unknown';
    case 'needs attention':
    case 'needs_attention':
    case 'failed':
      return 'danger';
    default:
      return 'muted';
  }
}

export const STATUS_LABEL = {
  planning: 'Planning',
  submitted: 'Awaiting review',
  changes_requested: 'Changes requested',
  approved: 'Approved',
  applying: 'Executing',
  applied: 'Applied · verified',
  applied_unverified: 'Applied · unverified',
  partially_applied: 'Partially applied',
  needs_attention: 'Needs attention',
  failed: 'Failed',
  rejected: 'Rejected',
};

export const RISK_ORDER = { low: 0, medium: 1, high: 2, critical: 3 };

export function effectGlyph(effect) {
  return { create: '+', update: '~', close: '✕', reopen: '↺', delete: '−', comment: '✎', react: '☺', merge: '⇉', read: '◦' }[effect] || '?';
}

export function shortHash(h, n = 12) {
  return h ? `${String(h).slice(0, n)}…` : '—';
}

export function timeAgo(iso, now = Date.now()) {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/** Plain-language one-liner from deterministic facts (no AI). */
export function describeStep(step) {
  const t = step.preview?.target || '';
  const num = (/#issue:(\d+)/.exec(t) || [])[1];
  const where = num ? `issue #${num}` : t.split('#').pop() || 'the repository';
  const crit = step.explicitApproval ? ' This needs your explicit confirmation.' : '';
  switch (step.effect) {
    case 'comment':
      return `Post a new comment on ${where}.${crit}`;
    case 'close':
      return `Close ${where}${step.args?.state_reason ? ` as "${step.args.state_reason}"` : ''}.${crit}`;
    case 'reopen':
      return `Reopen ${where}.${crit}`;
    case 'create':
      return step.tool === 'issue_write' ? `Create a new issue "${step.args?.title ?? ''}".${crit}` : `Create ${step.action}.${crit}`;
    case 'delete':
      return `Delete ${step.action.replace(/^delete /, '')}.${crit}`;
    case 'update':
      return `Change ${where} (${step.action}).${crit}`;
    default:
      return `${step.action}.${crit}`;
  }
}
