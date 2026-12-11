// HTTP server: /mcp for agents, /api for human reviewers, plus public proof verification.
// Every reviewer endpoint requires a reviewer identity; agent credentials are refused.

import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import { AGENT_PREFIX, bearer, parseCookies, type KeyRing, type ReviewerSessions, safeEqual, SESSION_COOKIE } from './auth.ts';
import type { Engine, SessionState } from './engine.ts';
import type { McpGateway } from './mcp.ts';
import { verifyBundle, type ProofBundle, type Signer } from '../core/ledger.ts';

export interface HttpOptions {
  engine: Engine;
  mcp: McpGateway;
  reviewers: KeyRing;
  reviewerSessions: ReviewerSessions;
  signer: Signer;
  publicOrigin: string;
  secureCookies: boolean;
  chaosEnabled: boolean;
  /** Secret values that must never appear in logs. */
  secrets: string[];
  log?: (line: Record<string, unknown>) => void;
  maxBodyBytes?: number;
  staticHandler?: (req: IncomingMessage, res: ServerResponse) => boolean;
}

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
  'content-security-policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'cache-control': 'no-store',
};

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
  if (/Cannot (approve|apply|request changes) in status|already|stale|expired|mismatch|changed|Nothing approved|Only approved|does not need|Cannot confirm|signature|another plan|allowlist|modified/i.test(msg)) {
    return new HttpError(409, msg);
  }
  return new HttpError(500, 'Internal error');
}

export class PlanproofHttp {
  private readonly o: HttpOptions;
  private readonly loginAttempts = new Map<string, { count: number; resetAt: number }>();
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
        resolve(typeof addr === 'object' && addr ? addr.port : port);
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

  private reviewer(req: IncomingMessage, stateChanging: boolean): string {
    const key = bearer(req.headers.authorization);
    if (key) {
      if (key.startsWith(AGENT_PREFIX)) throw new HttpError(403, 'Agent credentials cannot access reviewer endpoints');
      const name = this.o.reviewers.identify(key);
      if (!name) throw new HttpError(401, 'Invalid reviewer credentials');
      return name;
    }
    const sid = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    const session = this.o.reviewerSessions.get(sid);
    if (!session) throw new HttpError(401, 'Reviewer login required');
    if (stateChanging) {
      const origin = req.headers.origin;
      if (origin && origin !== this.o.publicOrigin) throw new HttpError(403, 'Cross-origin request refused');
      const csrf = String(req.headers['x-csrf-token'] ?? '');
      if (!csrf || !safeEqual(csrf, session.csrf)) throw new HttpError(403, 'Missing or invalid CSRF token');
    }
    return session.reviewer;
  }

  private rateLimitLogin(req: IncomingMessage): void {
    const ip = req.socket.remoteAddress ?? 'unknown';
    const now = Date.now();
    const entry = this.loginAttempts.get(ip);
    if (!entry || entry.resetAt < now) {
      this.loginAttempts.set(ip, { count: 1, resetAt: now + 5 * 60_000 });
      return;
    }
    entry.count += 1;
    if (entry.count > 10) throw new HttpError(429, 'Too many login attempts; try again later');
  }

  // ---------- routing ----------

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const method = req.method ?? 'GET';

    if (path === '/mcp') {
      const body = await readBody(req, this.o.maxBodyBytes ?? 1_000_000);
      await this.o.mcp.handle(req, res, body);
      return;
    }
    if (path === '/healthz') return send(res, 200, { ok: true });
    if (path === '/.well-known/planproof-key.json' && method === 'GET') {
      return send(res, 200, { alg: 'Ed25519', fingerprint: this.o.signer.fingerprint(), publicKeyPem: this.o.signer.publicKeyPem() });
    }

    if (path.startsWith('/api/')) {
      const body = await readBody(req, this.o.maxBodyBytes ?? 1_000_000);
      return this.api(req, res, method, path, body);
    }
    if (this.o.staticHandler?.(req, res)) return;
    send(res, 404, { error: 'Not found' });
  }

  private async api(req: IncomingMessage, res: ServerResponse, method: string, path: string, body: unknown): Promise<void> {
    const b = (body ?? {}) as Record<string, unknown>;
    if (body !== undefined && (typeof body !== 'object' || Array.isArray(body))) throw new HttpError(400, 'Body must be a JSON object');

    // Public: independent proof verification, pinned to this server's published key.
    if (path === '/api/verify' && method === 'POST') {
      const bundle = b.bundle as ProofBundle | undefined;
      if (!bundle || typeof bundle !== 'object') throw new HttpError(400, 'Provide {"bundle": …}');
      return send(res, 200, { pinnedToThisServer: verifyBundle(bundle, { expectedPublicKeyPem: this.o.signer.publicKeyPem() }) });
    }

    if (path === '/api/auth/login' && method === 'POST') {
      this.rateLimitLogin(req);
      const name = typeof b.reviewer === 'string' ? b.reviewer : '';
      const secret = typeof b.secret === 'string' ? b.secret : '';
      const who = this.o.reviewers.identify(secret);
      if (!who || who !== name) throw new HttpError(401, 'Invalid reviewer name or secret');
      const s = this.o.reviewerSessions.create(who);
      const cookie = `${SESSION_COOKIE}=${s.id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor((s.expiresAt - Date.now()) / 1000)}${this.o.secureCookies ? '; Secure' : ''}`;
      return send(res, 200, { reviewer: who, csrfToken: s.csrf, expiresAt: new Date(s.expiresAt).toISOString() }, { 'set-cookie': cookie });
    }
    if (path === '/api/auth/logout' && method === 'POST') {
      const sid = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      if (sid) this.reviewer(req, true); // CSRF-protected
      this.o.reviewerSessions.destroy(sid);
      return send(res, 200, { ok: true }, { 'set-cookie': `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
    }
    if (path === '/api/me' && method === 'GET') return send(res, 200, { reviewer: this.reviewer(req, false) });

    if (path === '/api/sessions' && method === 'GET') {
      this.reviewer(req, false);
      const list = [...this.o.engine.sessions.values()].map((s) => this.summary(s.state));
      return send(res, 200, { sessions: list });
    }

    const m = /^\/api\/sessions\/([\w-]{1,64})(?:\/(approve|reject|apply|status|bundle|chaos|retry)(?:\/(s\d{1,5}))?)?$/.exec(path);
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
        const r = await this.o.engine.approve(id, b.stepIds as string[], reviewer, { expectedPlanHash: b.expectedPlanHash });
        return send(res, 200, { approved: r.approved, excluded: r.excluded, approver: r.token.approver, expiresAt: r.token.expiresAt, repos: r.token.repos });
      }
      if (action === 'reject' && method === 'POST') {
        const feedback = typeof b.feedback === 'string' && b.feedback.trim() ? b.feedback.slice(0, 2000) : null;
        if (!feedback) throw new HttpError(400, 'feedback is required');
        this.o.engine.requestChanges(id, feedback, reviewer);
        return send(res, 200, { status: 'changes_requested' });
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

  private summary(s: SessionState) {
    return {
      id: s.id,
      title: s.title,
      agent: s.agent ?? null,
      status: s.status,
      planVersion: s.planVersion,
      steps: s.steps.length,
      createdAt: s.createdAt,
    };
  }

  /** Reviewer view of a session: never includes secrets (none are stored in session state). */
  private detail(s: SessionState) {
    return {
      ...this.summary(s),
      summary: s.summary ?? null,
      submittedPlanHash: s.submittedHash ?? null,
      approval: s.approval ? { ...s.approval } : null,
      steps: s.steps.map((x) => ({
        id: x.id,
        server: x.server,
        tool: x.tool,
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
