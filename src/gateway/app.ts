// Composition root: config -> store, signer, GitHub read/write connections,
// engine, MCP gateway, HTTP server.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GitHubAdapter } from '../adapters/github.ts';
import { Signer } from '../core/ledger.ts';
import { loadPolicy } from '../core/policy.ts';
import { ReviewerSessions } from './auth.ts';
import { githubHeaders, type Config } from './config.ts';
import { Engine, type RecordedInfo, type SessionState, type UpstreamLike } from './engine.ts';
import { PlanproofHttp } from './http.ts';
import { McpGateway } from './mcp.ts';
import { Store } from './store.ts';
import { Upstream } from './upstream.ts';

/**
 * Planning-side view of a server: tool DEFINITIONS come from the write connection
 * (so the agent can stage writes), but every CALL goes through the read connection.
 * A misclassified write therefore cannot execute during planning.
 */
export class SplitUpstream implements UpstreamLike {
  readonly name: string;
  readonly config: { trusted?: boolean };
  private readonly read: UpstreamLike;
  private readonly defs: UpstreamLike;

  constructor(read: UpstreamLike, defs: UpstreamLike) {
    this.name = read.name;
    this.config = read.config;
    this.read = read;
    this.defs = defs;
  }

  get tools() {
    return this.defs.tools;
  }

  set tools(_v) {
    // definitions are owned by the write connection
  }

  call(name: string, args: Record<string, unknown>): Promise<unknown> {
    return this.read.call(name, args);
  }

  async refreshTools(): Promise<void> {
    await this.defs.refreshTools?.();
  }
}

export function loadOrCreateSigner(store: Store, pem?: string): Signer {
  if (pem) return new Signer(pem);
  const saved = store.get('signing_key_pem');
  if (saved) return new Signer(saved);
  const signer = new Signer();
  store.set('signing_key_pem', signer.privateKeyPem());
  return signer;
}

export interface AppOverrides {
  read?: UpstreamLike;
  write?: UpstreamLike;
  log?: (line: Record<string, unknown>) => void;
  now?: () => Date;
  probeRetryMs?: number;
  ai?: import('./http.ts').HttpOptions['ai'];
}

export interface App {
  engine: Engine;
  http: PlanproofHttp;
  mcp: McpGateway;
  store: Store;
  signer: Signer;
  close(): Promise<void>;
}

export async function createApp(cfg: Config, overrides: AppOverrides = {}): Promise<App> {
  const store = new Store(cfg.dbPath, { exclusive: cfg.sqliteExclusive });
  const signer = loadOrCreateSigner(store, cfg.signingKeyPem);

  let read = overrides.read;
  let write = overrides.write;
  if (!read || !write) {
    const r = new Upstream({ name: 'github', url: cfg.githubMcpUrl, headers: githubHeaders(cfg.githubReadToken, 'read') });
    const w = new Upstream({ name: 'github', url: cfg.githubMcpUrl, headers: githubHeaders(cfg.githubWriteToken, 'write') });
    await r.connect();
    await w.connect();
    read = r;
    write = w;
  }

  const rules = loadPolicy(readFileSync(new URL('../../policies/default.yaml', import.meta.url), 'utf8'));
  const engine = new Engine({
    upstreams: [new SplitUpstream(read, write)],
    writeUpstreams: [write],
    adapters: new Map([['github', new GitHubAdapter()]]),
    rules,
    allowlist: cfg.allowlist,
    signer,
    store,
    chaosEnabled: cfg.chaosEnabled,
    approvalTtlMs: cfg.approvalTtlMs,
    now: overrides.now,
    probeRetryMs: overrides.probeRetryMs,
  });
  engine.load(store.loadSessions<SessionState>());
  for (const { k, v } of store.list('recorded:')) {
    try {
      engine.markRecorded(k.slice('recorded:'.length), JSON.parse(v) as RecordedInfo);
    } catch {
      // ignore malformed markers
    }
  }

  const url = new URL(cfg.publicOrigin);
  const allowedHosts = [url.host, `localhost:${cfg.port}`, `127.0.0.1:${cfg.port}`];
  const mcp = new McpGateway(engine, cfg.agents, allowedHosts);
  const http = new PlanproofHttp({
    engine,
    mcp,
    reviewers: cfg.reviewers,
    viewers: cfg.viewers,
    trustProxy: cfg.trustProxy,
    mcpLocalOnly: cfg.mcpLocalOnly,
    localPort: cfg.port,
    production: cfg.production,
    reviewerSessions: new ReviewerSessions(store, cfg.reviewerSessionTtlMs, overrides.now ? () => overrides.now!().getTime() : Date.now),
    signer,
    publicOrigin: cfg.publicOrigin,
    allowedHosts,
    secureCookies: cfg.secureCookies,
    chaosEnabled: cfg.chaosEnabled,
    secrets: [cfg.githubWriteToken, cfg.githubReadToken],
    log: overrides.log,
    consoleDir: fileURLToPath(new URL('../../console', import.meta.url)),
    ai: overrides.ai,
  });

  return {
    engine,
    http,
    mcp,
    store,
    signer,
    async close() {
      await http.close();
      store.close();
      await (read as { close?: () => Promise<void> }).close?.();
      await (write as { close?: () => Promise<void> }).close?.();
    },
  };
}
