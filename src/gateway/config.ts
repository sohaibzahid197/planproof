// Configuration from environment variables, validated at startup.
// Secrets stay in env; nothing here is ever logged or returned by the API.

import { AGENT_PREFIX, KeyRing, REVIEWER_PREFIX, VIEWER_PREFIX } from './auth.ts';

/** GitHub MCP tools Planproof exposes (read tools + write tools that the adapter understands). */
export const GITHUB_READ_TOOLS = [
  'issue_read',
  'list_issues',
  'search_issues',
  'get_label',
  'list_label',
  'list_pull_requests',
  'pull_request_read',
  'get_file_contents',
  'list_branches',
  'list_commits',
  'search_repositories',
];
export const GITHUB_WRITE_TOOLS = ['issue_write', 'add_issue_comment', 'label_write', 'create_or_update_file', 'create_branch', 'sub_issue_write'];

export interface Config {
  port: number;
  host: string;
  publicOrigin: string;
  dbPath: string;
  production: boolean;
  secureCookies: boolean;
  signingKeyPem?: string;
  allowlist: string[];
  githubMcpUrl: string;
  /** Write token: executor only. Never logged or returned. */
  githubWriteToken: string;
  /** Read token: planning, drift checks, verification. Falls back to the write token + server read-only mode. */
  githubReadToken: string;
  readTokenIsSeparate: boolean;
  agents: KeyRing;
  reviewers: KeyRing;
  /** Read-only accounts (e.g. hackathon judges). Optional. */
  viewers: KeyRing;
  /** Trust X-Forwarded-For from a local reverse proxy / tunnel for per-client rate limits. */
  trustProxy: boolean;
  /** Hold SQLite's exclusive lock: this process is the only possible writer. */
  sqliteExclusive: boolean;
  /** Serve /mcp only to requests addressed to localhost that did not come through Cloudflare. */
  mcpLocalOnly: boolean;
  reviewerSessionTtlMs: number;
  approvalTtlMs: number;
  chaosEnabled: boolean;
  anthropicKeySet: boolean;
  warnings: string[];
}

export class ConfigError extends Error {}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const errors: string[] = [];
  const warnings: string[] = [];
  const production = env.NODE_ENV === 'production';

  const allowlist = (env.PLANPROOF_ALLOWED_REPOS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (allowlist.length === 0) errors.push('PLANPROOF_ALLOWED_REPOS is required (comma-separated owner/repo).');
  for (const r of allowlist) if (!/^[\w.-]+\/[\w.-]+$/.test(r)) errors.push(`PLANPROOF_ALLOWED_REPOS: "${r}" is not owner/repo`);

  const write = (env.GITHUB_PAT ?? '').trim();
  const read = (env.GITHUB_READ_PAT ?? '').trim();
  if (!write) errors.push('GITHUB_PAT (write token for the executor) is required.');
  if (write && !write.startsWith('github_pat_')) warnings.push('GITHUB_PAT is not a fine-grained token; use one scoped to the sandbox repo only.');
  if (!read) {
    warnings.push(
      'GITHUB_READ_PAT is not set: planning reads use the write token with GitHub MCP read-only mode (server-enforced, not credential-enforced). Add a read-only fine-grained token.',
    );
  } else if (read === write) {
    warnings.push('GITHUB_READ_PAT equals GITHUB_PAT: no credential isolation.');
  }

  let agents: KeyRing;
  let reviewers: KeyRing;
  let viewers: KeyRing;
  try {
    agents = new KeyRing(env.PLANPROOF_AGENT_KEYS, AGENT_PREFIX, 'PLANPROOF_AGENT_KEYS');
    reviewers = new KeyRing(env.PLANPROOF_REVIEWERS, REVIEWER_PREFIX, 'PLANPROOF_REVIEWERS');
    viewers = new KeyRing(env.PLANPROOF_VIEWERS, VIEWER_PREFIX, 'PLANPROOF_VIEWERS');
  } catch (err) {
    throw new ConfigError((err as Error).message);
  }
  const reviewerNames = new Set(reviewers.names());
  for (const n of viewers.names()) if (reviewerNames.has(n)) errors.push(`PLANPROOF_VIEWERS: "${n}" is also a reviewer name; read-only and reviewer identities must be distinct.`);
  if (agents.size === 0) errors.push('PLANPROOF_AGENT_KEYS is required (run `npm run init-secrets`).');
  if (reviewers.size === 0) errors.push('PLANPROOF_REVIEWERS is required (run `npm run init-secrets`).');

  const signingKeyPem = env.PLANPROOF_SIGNING_KEY?.trim() ? env.PLANPROOF_SIGNING_KEY.replace(/\\n/g, '\n') : undefined;
  if (production && !signingKeyPem) errors.push('PLANPROOF_SIGNING_KEY is required in production (the published fingerprint must stay stable).');

  const chaosEnabled = env.CHAOS_ENABLED === '1';
  if (production && chaosEnabled) errors.push('CHAOS_ENABLED=1 is not allowed in production (fault injection is for local demos only).');
  if (production) {
    const origin = env.PLANPROOF_PUBLIC_ORIGIN ?? '';
    if (!/^https:\/\/[^/]+$/.test(origin)) errors.push('PLANPROOF_PUBLIC_ORIGIN must be the https:// origin of the deployment (no path) in production.');
    if (!read || read === write) errors.push('GITHUB_READ_PAT must be set and different from GITHUB_PAT in production (credential isolation).');
  }

  if (errors.length) throw new ConfigError(errors.join('\n'));

  const port = Number(env.PORT ?? 8787);
  const host = env.HOST ?? (production ? '0.0.0.0' : '127.0.0.1');
  return {
    port,
    host,
    publicOrigin: env.PLANPROOF_PUBLIC_ORIGIN ?? `http://localhost:${port}`,
    dbPath: env.PLANPROOF_DB ?? 'data/planproof.db',
    production,
    secureCookies: production || env.PLANPROOF_SECURE_COOKIES === '1',
    signingKeyPem,
    allowlist,
    githubMcpUrl: env.GITHUB_MCP_URL ?? 'https://api.githubcopilot.com/mcp/',
    githubWriteToken: write,
    githubReadToken: read || write,
    readTokenIsSeparate: !!read && read !== write,
    agents,
    reviewers,
    viewers,
    trustProxy: env.PLANPROOF_TRUST_PROXY === '1',
    sqliteExclusive: env.PLANPROOF_SQLITE_EXCLUSIVE === '1',
    mcpLocalOnly: env.PLANPROOF_MCP_LOCAL_ONLY === '1',
    reviewerSessionTtlMs: Number(env.PLANPROOF_REVIEWER_SESSION_TTL_MS ?? 8 * 3600_000),
    approvalTtlMs: Number(env.PLANPROOF_APPROVAL_TTL_MS ?? 30 * 60_000),
    chaosEnabled,
    anthropicKeySet: !!env.ANTHROPIC_API_KEY,
    warnings,
  };
}

/** Header sets for the two GitHub MCP connections. */
export function githubHeaders(token: string, mode: 'read' | 'write'): Record<string, string> {
  const tools = mode === 'read' ? GITHUB_READ_TOOLS : [...GITHUB_READ_TOOLS, ...GITHUB_WRITE_TOOLS];
  return {
    Authorization: `Bearer ${token}`,
    'X-MCP-Tools': tools.join(','),
    ...(mode === 'read' ? { 'X-MCP-Readonly': 'true' } : {}),
    'X-MCP-Lockdown': 'false',
  };
}
