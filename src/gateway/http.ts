// HTTP server: /mcp for agents, /api for human reviewers, plus public proof verification.
// Every reviewer endpoint requires a reviewer identity; agent credentials are refused.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import { extname, join } from 'node:path';
import { AGENT_PREFIX, bearer, parseCookies, type KeyRing, type ReviewerSessions, type Role, safeEqual, SESSION_COOKIE, VIEWER_PREFIX } from './auth.ts';
import type { Engine, SessionState, TimelineEntry } from './engine.ts';
import type { PlanStep } from '../core/types.ts';
import type { McpGateway } from './mcp.ts';
import { verifyBundle, type ProofBundle, type Signer } from '../core/ledger.ts';

export interface HttpOptions {
  engine: Engine;
  mcp: McpGateway;
  reviewers: KeyRing;
  /** Read-only accounts (judges). They can inspect and download proofs, never approve, apply or use AI helpers. */
  viewers?: KeyRing;
  /** Behind a local reverse proxy: take the client address from the last X-Forwarded-For entry. */
  trustProxy?: boolean;
  /** Agent endpoint only for local clients (Host localhost/127.0.0.1:<localPort>, no Cloudflare headers). */
  mcpLocalOnly?: boolean;
  localPort?: number;
  production?: boolean;
  reviewerSessions: ReviewerSessions;
  signer: Signer;
  publicOrigin: string;
  /** Hosts this server answers as (shared with MCP DNS-rebinding protection). */
  allowedHosts?: string[];
  secureCookies: boolean;
  chaosEnabled: boolean;
  /** Secret values that must never appear in logs. */
  secrets: string[];
  log?: (line: Record<string, unknown>) => void;
  maxBodyBytes?: number;
  /** Directory with the reviewer console (index.html, *.js, *.css). */
  consoleDir?: string;
  /** Optional AI helpers (advisory only). */
  ai?: {
    explain(state: SessionState): Promise<string>;
    extractClaims(report: string, state: SessionState): Promise<import('../core/claims.ts').ExtractedClaim[]>;
  };
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const SECURITY_EVENT_TYPES = new Set([
  'call.blocked',
  'apply.refused',
  'drift.checked',
  'step.stale',
  'step.outcome_unknown',
  'step.reconciled',
  'recovery.after_crash',
  'chaos.armed',
  'chaos.injected',
  'plan.rejected',
  'plan.changes_requested',
]);

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  'cache-control': 'no-store',
  'strict-transport-security': 'max-age=31536000',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

/** Fixed-window rate limiter keyed by client and bucket. In-memory: correct for the single-process deployment. */
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  private readonly now: () => number;
  constructor(now: () => number = Date.now) {
    this.now = now;
  }
  /** Returns true if allowed. */
  take(key: string, limit: number, windowMs: number): boolean {
    const t = this.now();
    if (this.hits.size > 50_000) for (const [k, v] of this.hits) if (v.resetAt < t) this.hits.delete(k);
    const e = this.hits.get(key);
    if (!e || e.resetAt < t) {
      this.hits.set(key, { count: 1, resetAt: t + windowMs });
      return true;
    }
    e.count += 1;
    return e.count <= limit;
  }
}

/** Per-client limits (requests per window). */
export const RATE_LIMITS = {
  login: { limit: 10, windowMs: 5 * 60_000 },
  verify: { limit: 30, windowMs: 60_000 },
  read: { limit: 600, windowMs: 60_000 },
  write: { limit: 60, windowMs: 60_000 },
  ai: { limit: 20, windowMs: 60 * 60_000 },
  mcp: { limit: 600, windowMs: 60_000 },
} as const;

function send(res: ServerResponse, status: number, body: unknown, extra: Record<string, string | string[]> = {}): void {
  const json = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...extra });
  res.end(json);
}

async function readBody(req: IncomingMessage, limit: number): Promise<unknown> {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'DELETE') return undefined;
  const len = Number(req.headers['content-length'] ?? 0);
  if (len > limit) throw new HttpError(413, `Request body too large (limit ${limit} bytes)`);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, `Request body too large (limit ${limit} bytes)`);
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return undefined;
  const ct = String(req.headers['content-type'] ?? '');
  if (!ct.includes('application/json')) throw new HttpError(415, 'Content-Type must be application/json');
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Malformed JSON body');
  }
}

/** Map engine errors to HTTP status codes without leaking internals. */
function engineError(err: unknown): HttpError {
  const msg = (err as Error).message ?? 'error';
  if (/^Unknown session/.test(msg)) return new HttpError(404, 'Session not found');
  if (/already running/.test(msg)) return new HttpError(409, msg);
  if (/^Retry refused|Cannot (approve|apply|reject|request changes) in status|already|stale|expired|mismatch|changed|Nothing approved|Only approved|does not need|Cannot confirm|signature|another plan|allowlist|modified|read-only/i.test(msg)) {
    return new HttpError(409, msg);
  }
  return new HttpError(500, 'Internal error');
}

export class PlanproofHttp {
  private readonly o: HttpOptions;
  private readonly limiter = new RateLimiter();
  private boundPort?: number;
  readonly server: HttpServer;

  constructor(opts: HttpOptions) {
    this.o = opts;
    this.server = createServer((req, res) => {
      const t0 = Date.now();
      this.route(req, res)
        .catch((err) => {
          const e = err instanceof HttpError ? err : new HttpError(500, 'Internal error');
          if (!res.headersSent) send(res, e.status, { error: e.message });
          else res.end();
          if (e.status === 500) this.log({ level: 'error', msg: (err as Error)?.message ?? String(err) });
        })
        .finally(() => this.log({ method: req.method, path: (req.url ?? '').split('?')[0], status: res.statusCode, ms: Date.now() - t0 }));
    });
  }

  private log(line: Record<string, unknown>): void {
    if (!this.o.log) return;
    let s = JSON.stringify(line);
    for (const secret of this.o.secrets) if (secret) s = s.split(secret).join('***');
    this.o.log(JSON.parse(s) as Record<string, unknown>);
  }

  listen(port: number, host: string): Promise<number> {
    return new Promise((resolve) => {
      this.server.listen(port, host, () => {
        const addr = this.server.address();
        this.boundPort = typeof addr === 'object' && addr ? addr.port : port;
        resolve(this.boundPort);
      });
    });
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      this.server.close(() => resolve());
      // MCP clients keep a long-lived SSE stream open; close it so shutdown completes.
      this.server.closeAllConnections();
    });
  }

  // ---------- auth ----------

  /** A human reviewer for state-changing calls; reviewer or read-only viewer for reads. */
  private reviewer(req: IncomingMessage, stateChanging: boolean): string {
    const p = this.principal(req, stateChanging);
    if (stateChanging && p.role !== 'reviewer') throw new HttpError(403, 'This account is read-only: only a reviewer can approve, reject, execute or run AI helpers');
    return p.name;
  }

  private principal(req: IncomingMessage, stateChanging: boolean): { name: string; role: Role } {
    const key = bearer(req.headers.authorization);
    if (key) {
      if (key.startsWith(AGENT_PREFIX)) throw new HttpError(403, 'Agent credentials cannot access reviewer endpoints');
      if (key.startsWith(VIEWER_PREFIX)) {
        const v = this.o.viewers?.identify(key);
        if (!v) throw new HttpError(401, 'Invalid reviewer credentials');
        return { name: v, role: 'viewer' };
      }
      const name = this.o.reviewers.identify(key);
      if (!name) throw new HttpError(401, 'Invalid reviewer credentials');
      return { name, role: 'reviewer' };
    }
    const sid = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    const session = this.o.reviewerSessions.get(sid);
    if (!session) throw new HttpError(401, 'Reviewer login required');
    if (stateChanging) {
      const origin = req.headers.origin;
      if (origin && !this.sameOrigin(origin, req)) throw new HttpError(403, 'Cross-origin request refused');
      const csrf = String(req.headers['x-csrf-token'] ?? '');
      if (!csrf || !safeEqual(csrf, session.csrf)) throw new HttpError(403, 'Missing or invalid CSRF token');
    }
    return { name: session.reviewer, role: session.role };
  }

  /** A request made on this machine directly, not relayed by the public tunnel. */
  private isLocalRequest(req: IncomingMessage): boolean {
    const port = this.boundPort || this.o.localPort || 8787;
    const host = String(req.headers.host ?? '');
    const viaCloudflare = ['cf-ray', 'cf-connecting-ip', 'cf-visitor', 'x-forwarded-for'].some((h) => req.headers[h] !== undefined);
    // The container port is published on the Mac's 127.0.0.1 only, so every request comes from this machine;
    // the tunnel's requests are the ones Cloudflare's edge stamps (cf-ray etc. cannot be removed by a client).
    return !viaCloudflare && (host === `localhost:${port}` || host === `127.0.0.1:${port}`);
  }

  /** Client address for rate limiting. Behind the local proxy, the proxy writes the real client as the last X-Forwarded-For entry. */
  private clientIp(req: IncomingMessage): string {
    if (this.o.trustProxy) {
      const xff = String(req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      if (xff.length) return xff.at(-1)!;
    }
    return req.socket.remoteAddress ?? 'unknown';
  }

  private limit(req: IncomingMessage, bucket: keyof typeof RATE_LIMITS, key = this.clientIp(req)): void {
    const { limit, windowMs } = RATE_LIMITS[bucket];
    if (!this.limiter.take(`${bucket}:${key}`, limit, windowMs)) throw new HttpError(429, 'Too many requests; slow down and try again shortly');
  }

  /** Same-origin: Origin equals the public origin, or Origin's host equals the request Host and that host is allowlisted. */
  private sameOrigin(origin: string, req: IncomingMessage): boolean {
    if (origin === this.o.publicOrigin) return true;
    let host: string;
    try {
      host = new URL(origin).host;
    } catch {
      return false;
    }
    return host === req.headers.host && (this.o.allowedHosts ?? []).includes(host);
  }


  // ---------- routing ----------

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const method = req.method ?? 'GET';

    if (path === '/mcp') {
      if (this.o.mcpLocalOnly && !this.isLocalRequest(req)) return send(res, 404, { error: 'Not found' });
      this.limit(req, 'mcp');
      const body = await readBody(req, this.o.maxBodyBytes ?? 1_000_000);
      await this.o.mcp.handle(req, res, body);
      return;
    }
    if (path === '/healthz') return send(res, 200, { ok: true });
    if (path === '/.well-known/planproof-key.json' && method === 'GET') {
      return send(res, 200, { alg: 'Ed25519', fingerprint: this.o.signer.fingerprint(), publicKeyPem: this.o.signer.publicKeyPem() });
    }

    if (path === '/.well-known/planproof-key.pem' && method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/x-pem-file', 'content-disposition': 'attachment; filename="planproof-public-key.pem"', ...SECURITY_HEADERS });
      res.end(this.o.signer.publicKeyPem());
      return;
    }

    if (path.startsWith('/api/')) {
      this.limit(req, method === 'GET' ? 'read' : 'write');
      const body = await readBody(req, this.o.maxBodyBytes ?? 1_000_000);
      return this.api(req, res, method, path, body);
    }
    if (method === 'GET' && this.serveStatic(path, res)) return;
    send(res, 404, { error: 'Not found' });
  }

  private async api(req: IncomingMessage, res: ServerResponse, method: string, path: string, body: unknown): Promise<void> {
    const b = (body ?? {}) as Record<string, unknown>;
    if (body !== undefined && (typeof body !== 'object' || Array.isArray(body))) throw new HttpError(400, 'Body must be a JSON object');

    // Public: independent proof verification, pinned to this server's published key.
    if (path === '/api/verify' && method === 'POST') {
      this.limit(req, 'verify');
      const bundle = b.bundle as ProofBundle | undefined;
      if (!bundle || typeof bundle !== 'object') throw new HttpError(400, 'Provide {"bundle": …}');
      return send(res, 200, { pinnedToThisServer: verifyBundle(bundle, { expectedPublicKeyPem: this.o.signer.publicKeyPem() }) });
    }

    if (path === '/api/auth/login' && method === 'POST') {
      this.limit(req, 'login');
      const name = typeof b.reviewer === 'string' ? b.reviewer : '';
      const secret = typeof b.secret === 'string' ? b.secret : '';
      const asReviewer = this.o.reviewers.identify(secret);
      const asViewer = asReviewer ? undefined : this.o.viewers?.identify(secret);
      const who = asReviewer ?? asViewer;
      if (!who || who !== name) throw new HttpError(401, 'Invalid reviewer name or secret');
      const role: Role = asReviewer ? 'reviewer' : 'viewer';
      const s = this.o.reviewerSessions.create(who, role);
      const cookie = `${SESSION_COOKIE}=${s.id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor((s.expiresAt - Date.now()) / 1000)}${this.o.secureCookies ? '; Secure' : ''}`;
      return send(res, 200, { reviewer: who, role, csrfToken: s.csrf, expiresAt: new Date(s.expiresAt).toISOString() }, { 'set-cookie': cookie });
    }
    if (path === '/api/auth/logout' && method === 'POST') {
      const sid = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      if (sid) this.principal(req, true); // CSRF-protected (read-only accounts may sign out too)
      this.o.reviewerSessions.destroy(sid);
      return send(res, 200, { ok: true }, { 'set-cookie': `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
    }
    if (path === '/api/me' && method === 'GET') {
      const p = this.principal(req, false);
      return send(res, 200, { reviewer: p.name, role: p.role });
    }

    if (path === '/api/overview' && method === 'GET') {
      this.reviewer(req, false);
      return send(res, 200, this.overview());
    }
    if (path === '/api/activity' && method === 'GET') {
      this.reviewer(req, false);
      const limit = Math.min(Math.max(Number(new URL(req.url ?? '/', 'http://x').searchParams.get('limit') ?? 100) || 100, 1), 500);
      return send(res, 200, { activity: this.activity(limit) });
    }
    if (path === '/api/sessions' && method === 'GET') {
      this.reviewer(req, false);
      const list = [...this.o.engine.sessions.values()].map((s) => this.summary(s.state));
      return send(res, 200, { sessions: list });
    }

    const m = /^\/api\/sessions\/([\w-]{1,64})(?:\/(approve|reject|reject-plan|apply|status|bundle|chaos|retry|check-drift|explain|audit)(?:\/(s\d{1,5}))?)?$/.exec(path);
    if (!m) throw new HttpError(404, 'Not found');
    const [, id, action, stepId] = m as unknown as [string, string, string | undefined, string | undefined];
    const stateChanging = method !== 'GET';
    const reviewer = this.reviewer(req, stateChanging);
    let session;
    try {
      session = this.o.engine.getSession(id);
    } catch {
      throw new HttpError(404, 'Session not found');
    }
    if (stateChanging && this.o.engine.recordedInfo(id)) {
      throw new HttpError(409, 'Recorded demonstration is read-only: it shows a real past run and can never be approved, executed or modified again');
    }
    if (action === 'explain' || action === 'audit') this.limit(req, 'ai', `reviewer:${reviewer}`);

    try {
      if (!action && method === 'GET') return send(res, 200, this.detail(session.state));
      if (action === 'status' && method === 'GET') {
        return send(res, 200, { ...this.o.engine.resultsForAgent(session), drift: session.state.drift ?? null, oversight: this.o.engine.oversightMetrics(id) });
      }
      if (action === 'bundle' && method === 'GET') {
        const bundle = this.o.engine.bundle(id);
        return send(res, 200, bundle, { 'content-disposition': `attachment; filename="planproof-${id}.bundle.json"` });
      }
      if (action === 'approve' && method === 'POST') {
        if (!Array.isArray(b.stepIds) || !b.stepIds.every((x) => typeof x === 'string')) throw new HttpError(400, 'stepIds must be an array of step ids');
        if (typeof b.expectedPlanHash !== 'string') throw new HttpError(400, 'expectedPlanHash (the plan hash you reviewed) is required');
        // Critical steps need an explicit, separate confirmation (enforced here, not only in the UI).
        const confirmed = Array.isArray(b.confirmCritical) ? (b.confirmCritical as unknown[]).filter((x) => typeof x === 'string') : [];
        const unconfirmed = session.state.steps.filter(
          (x) => (b.stepIds as string[]).includes(x.id) && x.classification.requiresExplicitApproval && !confirmed.includes(x.id),
        );
        if (unconfirmed.length > 0) {
          throw new HttpError(400, `Critical step(s) ${unconfirmed.map((x) => x.id).join(', ')} need explicit confirmation (confirmCritical)`);
        }
        const r = await this.o.engine.approve(id, b.stepIds as string[], reviewer, { expectedPlanHash: b.expectedPlanHash });
        return send(res, 200, { approved: r.approved, excluded: r.excluded, approver: r.token.approver, expiresAt: r.token.expiresAt, repos: r.token.repos });
      }
      if (action === 'reject' && method === 'POST') {
        const feedback = typeof b.feedback === 'string' && b.feedback.trim() ? b.feedback.slice(0, 2000) : null;
        if (!feedback) throw new HttpError(400, 'feedback is required');
        this.o.engine.requestChanges(id, feedback, reviewer);
        return send(res, 200, { status: 'changes_requested' });
      }
      if (action === 'reject-plan' && method === 'POST') {
        const reason = typeof b.reason === 'string' && b.reason.trim() ? b.reason.slice(0, 2000) : null;
        if (!reason) throw new HttpError(400, 'reason is required');
        this.o.engine.rejectPlan(id, reason, reviewer);
        return send(res, 200, { status: 'rejected' });
      }
      if (action === 'check-drift' && method === 'POST') {
        const d = await this.o.engine.checkDrift(id);
        return send(res, 200, { checked: d.checkedResources, stale: d.staleSteps, diffs: d.diffs });
      }
      if (action === 'explain' && method === 'POST') {
        if (!this.o.ai) throw new HttpError(503, 'AI helpers are not configured');
        const text = await this.o.ai.explain(session.state);
        return send(res, 200, { advisory: true, text });
      }
      if (action === 'audit' && method === 'POST') {
        if (!this.o.ai) throw new HttpError(503, 'AI helpers are not configured');
        const report = session.state.reports.find((r) => r.id === b.reportId) ?? [...session.state.reports].reverse().find((r) => r.source === 'final_report');
        if (!report) throw new HttpError(409, 'No agent report to audit yet');
        const claims = await this.o.ai.extractClaims(report.text, session.state);
        const verdicts = this.o.engine.auditReport(id, report.id, claims);
        return send(res, 200, { reportId: report.id, source: report.source, verdicts });
      }
      if (action === 'apply' && method === 'POST') {
        const st = await this.o.engine.apply(id, { skipStale: b.skipStale === true });
        return send(res, 200, { status: st.status, steps: this.detail(st).steps });
      }
      if (action === 'retry' && method === 'POST' && stepId) {
        const step = await this.o.engine.retryStep(id, stepId);
        return send(res, 200, { step: { id: step.id, state: step.state, verification: step.verification?.status ?? null } });
      }
      if (action === 'chaos' && method === 'POST') {
        if (!this.o.chaosEnabled) throw new HttpError(403, 'Fault injection is disabled');
        this.o.engine.setChaos(id, typeof b.stepId === 'string' ? b.stepId : undefined);
        return send(res, 200, { armed: b.stepId ?? null, reviewer });
      }
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw engineError(err);
    }
    throw new HttpError(405, 'Method not allowed');
  }

  private staticFiles?: Map<string, string>;

  /** Serve the console from a fixed allowlist of files (no path traversal possible). */
  private serveStatic(path: string, res: ServerResponse): boolean {
    const dir = this.o.consoleDir;
    if (!dir || !existsSync(dir)) return false;
    if (!this.staticFiles) {
      this.staticFiles = new Map(readdirSync(dir).filter((f) => MIME[extname(f)]).map((f) => [`/${f}`, join(dir, f)]));
    }
    const file = this.staticFiles.get(path === '/' ? '/index.html' : path);
    if (!file) return false;
    res.writeHead(200, { 'content-type': MIME[extname(file)]!, ...SECURITY_HEADERS, 'cache-control': 'no-cache' });
    res.end(readFileSync(file));
    return true;
  }

  private repoOf(args: Record<string, unknown>): string | null {
    return typeof args.owner === 'string' && typeof args.repo === 'string' ? `${args.owner}/${args.repo}` : null;
  }

  private overview() {
    const sessions = [...this.o.engine.sessions.values()].map((x) => x.state);
    const steps = sessions.flatMap((x) => x.steps);
    const count = (f: (st: PlanStep) => boolean) => steps.filter(f).length;
    return {
      sessions: sessions.length,
      awaitingReview: sessions.filter((x) => x.status === 'submitted').length,
      executing: sessions.filter((x) => x.status === 'applying').length,
      actions: {
        proposed: steps.length,
        pending: count((x) => x.decision === 'pending'),
        approved: count((x) => x.decision === 'approved'),
        rejected: count((x) => x.decision === 'rejected' || x.decision === 'excluded'),
        verified: count((x) => x.verification?.status === 'verified'),
        needsAttention: count((x) => x.verification?.status === 'failed' || x.verification?.status === 'probe_error' || x.state === 'failed'),
        outcomeUnknown: count((x) => x.state === 'outcome_unknown'),
        stale: count((x) => x.state === 'stale'),
      },
      blockedCalls: sessions.reduce((n, x) => n + x.timeline.filter((t) => t.kind === 'blocked').length, 0),
      byStatus: sessions.reduce<Record<string, number>>((acc, x) => ((acc[x.status] = (acc[x.status] ?? 0) + 1), acc), {}),
      recentActivity: this.activity(12),
      securityEvents: sessions
        .flatMap((x) => x.ledger.events.filter((e) => SECURITY_EVENT_TYPES.has(e.type)).map((e) => ({ session: x.id, agent: x.agent ?? null, ts: e.ts, type: e.type, payload: e.payload })))
        .sort((a, b) => (a.ts < b.ts ? 1 : -1))
        .slice(0, 12),
    };
  }

  private activity(limit: number) {
    const items: (TimelineEntry & { session: string; agent: string | null; repo: string | null; status: string })[] = [];
    for (const { state: x } of this.o.engine.sessions.values()) {
      for (const t of x.timeline) {
        const step = t.stepId ? x.steps.find((st) => st.id === t.stepId) : undefined;
        const status = t.kind === 'read' ? (t.error ? 'error' : 'read') : t.kind === 'blocked' ? 'blocked' : t.kind === 'virtual-read' ? 'planned-state read' : step ? stepStatus(step) : 'superseded';
        items.push({ ...t, session: x.id, agent: x.agent ?? null, repo: this.repoOf(t.args), status });
      }
    }
    return items.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : b.seq - a.seq)).slice(0, limit);
  }

  /** Before/after preview of a proposed step, from what the agent read + the proposed arguments. */
  private preview(s: SessionState, x: PlanStep) {
    const key = x.classification.resourceKeys.find((k) => /#issue:\d+$/.test(k));
    const before = key ? (s.reads[key]?.snapshot ?? null) : null;
    const a = x.args;
    let after: Record<string, unknown> | null = null;
    if (x.tool === 'add_issue_comment') after = { newComment: a.body ?? null };
    else if (x.tool === 'issue_write' && a.method === 'create') after = { newIssue: { title: a.title ?? null, body: a.body ?? null, labels: a.labels ?? [] } };
    else if (x.tool === 'issue_write') {
      after = {};
      if (a.state !== undefined) after.state = String(a.state).toLowerCase();
      if (a.state_reason !== undefined) after.state_reason = a.state_reason;
      if (a.labels !== undefined) after.labels = a.labels;
      if (a.title !== undefined) after.title = a.title;
    } else if (x.tool === 'label_write') after = { label: a.name, method: a.method, color: a.color ?? null, newName: a.new_name ?? null };
    else if (x.tool === 'create_or_update_file') after = { path: a.path, branch: a.branch, content: a.content };
    return { target: key ?? x.classification.resourceKeys[0] ?? null, before, after };
  }

  private summary(s: SessionState) {
    return {
      id: s.id,
      title: s.title,
      agent: s.agent ?? null,
      status: s.status,
      planVersion: s.planVersion,
      steps: s.steps.length,
      createdAt: s.createdAt,
      recorded: this.o.engine.recordedInfo(s.id),
    };
  }

  /** Reviewer view of a session: never includes secrets (none are stored in session state). */
  private detail(s: SessionState) {
    return {
      ...this.summary(s),
      summary: s.summary ?? null,
      submittedPlanHash: s.submittedHash ?? null,
      approval: s.approval ? { ...s.approval } : null,
      repos: [...new Set(s.steps.map((x) => this.repoOf(x.args)).filter(Boolean))],
      oversight: this.o.engine.oversightMetrics(s.id),
      feedback: s.feedback ?? null,
      steps: s.steps.map((x) => ({
        id: x.id,
        server: x.server,
        tool: x.tool,
        repo: this.repoOf(x.args),
        preview: this.preview(s, x),
        stillValid: x.state !== 'stale',
        displayStatus: stepStatus(x),
        args: x.args,
        action: x.classification.summary,
        effect: x.classification.effect,
        risk: x.classification.risk,
        explicitApproval: x.classification.requiresExplicitApproval,
        reasons: x.classification.reasons,
        dependsOn: x.dependsOn,
        placeholders: x.virtualOutputs,
        decision: x.decision,
        decisionReason: x.decisionReason ?? null,
        state: x.state,
        resolvedArgs: x.resolvedArgs ?? null,
        result: x.realResult ?? null,
        error: x.error ?? null,
        verification: x.verification ?? null,
      })),
      drift: s.drift ?? null,
      timeline: s.timeline,
      reports: s.reports,
      ledger: { events: s.ledger.events.length, checkpoints: s.ledger.checkpoints.map((c) => ({ seq: c.seq, label: c.label })) },
    };
  }
}

/** One human-readable status per step. Never reports success without verification. */
export function stepStatus(x: PlanStep): string {
  if (x.decision === 'rejected') return 'rejected';
  if (x.decision === 'excluded') return 'excluded';
  if (x.state === 'stale') return 'blocked (stale)';
  if (x.state === 'outcome_unknown') return 'outcome unknown';
  if (x.state === 'failed' || x.state === 'not_applied') return 'needs attention';
  if (x.state === 'skipped') return 'skipped';
  if (x.state === 'applying') return 'executing';
  if (x.state === 'applied') {
    const v = x.verification?.status;
    if (v === 'verified') return 'verified';
    if (v === 'unverifiable') return 'executed (unverifiable)';
    if (v === 'failed' || v === 'probe_error') return 'needs attention';
    return 'executed (verifying)';
  }
  if (x.decision === 'approved') return 'approved';
  return 'pending review';
}
