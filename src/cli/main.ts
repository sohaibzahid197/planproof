#!/usr/bin/env node
// planproof CLI: serve | verify | init-secrets

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createAi } from '../gateway/ai.ts';
import { createApp } from '../gateway/app.ts';
import { AGENT_PREFIX, newSecret, REVIEWER_PREFIX } from '../gateway/auth.ts';
import { ConfigError, loadConfig } from '../gateway/config.ts';
import { Signer, signedOutcome, verifyBundle, type ProofBundle } from '../core/ledger.ts';
import { loadGcpSecrets } from '../gateway/secrets.ts';
import { Store } from '../gateway/store.ts';

const [cmd, ...rest] = process.argv.slice(2);

async function serve() {
  let cfg;
  // Local deployments: secrets from one read-only file (never on the command line, in the image or in `docker inspect`).
  if (process.env.PLANPROOF_SECRETS_FILE) {
    try {
      process.loadEnvFile(process.env.PLANPROOF_SECRETS_FILE);
      console.log(JSON.stringify({ msg: 'secrets loaded from file', file: process.env.PLANPROOF_SECRETS_FILE }));
    } catch (err) {
      console.error(`Secret loading error: cannot read PLANPROOF_SECRETS_FILE (${(err as NodeJS.ErrnoException).code ?? 'error'})`);
      process.exit(2);
    }
  }
  try {
    const loaded = await loadGcpSecrets(process.env);
    if (loaded.length) console.log(JSON.stringify({ msg: 'secrets loaded from Secret Manager', names: loaded }));
  } catch (err) {
    console.error(`Secret loading error: ${(err as Error).message}`);
    process.exit(2);
  }
  try {
    cfg = loadConfig();
  } catch (err) {
    console.error(`Configuration error:\n${(err as ConfigError).message}`);
    process.exit(2);
  }
  for (const w of cfg.warnings) console.warn(`WARNING: ${w}`);
  const ai = process.env.ANTHROPIC_API_KEY ? createAi(process.env.ANTHROPIC_API_KEY, process.env.PLANPROOF_MODEL || 'claude-opus-5-5') : undefined;
  const app = await createApp(cfg, { log: (l) => console.log(JSON.stringify(l)), ai });
  const port = await app.http.listen(cfg.port, cfg.host);
  console.log(
    JSON.stringify({
      msg: 'planproof listening',
      port,
      mcp: cfg.mcpLocalOnly ? `http://localhost:${cfg.port}/mcp (local agents only; not reachable through the public URL)` : `${cfg.publicOrigin}/mcp`,
      signingKeyFingerprint: app.signer.fingerprint(),
      readTokenSeparate: cfg.readTokenIsSeparate,
      tools: app.engine.listTools().length,
      aiHelpers: ai ? 'enabled (advisory only)' : 'disabled',
      console: `${cfg.publicOrigin}/`,
    }),
  );
  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(JSON.stringify({ msg: 'shutting down', signal }));
    // Hard deadline: never hang a restart. State is already durable (every change is committed before it is acknowledged).
    setTimeout(() => process.exit(0), 8000).unref();
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop('SIGINT'));
  process.on('SIGTERM', () => void stop('SIGTERM'));
}

function verify() {
  const file = rest[0];
  if (!file) {
    console.error('usage: planproof verify <bundle.json> [--fingerprint <hex>] [--key <public.pem>]');
    process.exit(2);
  }
  const bundle = JSON.parse(readFileSync(file, 'utf8')) as ProofBundle;
  const fpIdx = rest.indexOf('--fingerprint');
  const keyIdx = rest.indexOf('--key');
  const opts =
    fpIdx >= 0 ? { expectedFingerprint: rest[fpIdx + 1] } : keyIdx >= 0 ? { expectedPublicKeyPem: readFileSync(rest[keyIdx + 1]!, 'utf8') } : {};
  const r = verifyBundle(bundle, opts);
  if (!r.ok) {
    console.log(`✗ INVALID: ${r.error}${r.seq ? ` (event ${r.seq})` : ''}`);
    process.exit(1);
  }
  console.log(`✓ hash chain intact (${r.events} events)`);
  console.log(`✓ ${r.checkpoints} signed checkpoint(s); every event is covered by a signature`);
  console.log(`  signing key fingerprint: ${r.keyFingerprint}`);
  console.log(r.pinned ? '✓ signer matches the pinned key' : '! UNPINNED: proves internal consistency only. Re-run with --fingerprint <published fingerprint>.');
  // Show only what the SIGNED events say. The bundle's `summary` field is a convenience copy that no
  // signature covers, so it is never displayed here.
  const out = signedOutcome(bundle.events);
  console.log(`\n${out.title} — status: ${out.status}   (from the signed events)`);
  for (const s of out.steps) {
    const decision = s.approved ? 'approved' : 'not approved';
    console.log(`  ${s.id.padEnd(4)} ${decision.padEnd(13)} ran: ${s.result.padEnd(8)} verified: ${String(s.verification ?? '-').padEnd(13)} ${s.tool}${s.risk ? ` (${s.risk})` : ''}`);
  }
}

/** Generate local agent/reviewer keys and a signing key into .env (never printed). */
function initSecrets() {
  const path = '.env';
  let env = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const has = (k: string) => new RegExp(`^${k}=.+`, 'm').test(env);
  const set = (k: string, v: string) => {
    env = new RegExp(`^${k}=.*$`, 'm').test(env) ? env.replace(new RegExp(`^${k}=.*$`, 'm'), `${k}=${v}`) : `${env.trimEnd()}\n${k}=${v}\n`;
  };
  const created: string[] = [];
  if (!has('PLANPROOF_AGENT_KEYS')) {
    set('PLANPROOF_AGENT_KEYS', `claude:${newSecret(AGENT_PREFIX)}`);
    created.push('PLANPROOF_AGENT_KEYS (agent "claude")');
  }
  if (!has('PLANPROOF_REVIEWERS')) {
    set('PLANPROOF_REVIEWERS', `sohaib:${newSecret(REVIEWER_PREFIX)}`);
    created.push('PLANPROOF_REVIEWERS (reviewer "sohaib")');
  }
  if (!has('PLANPROOF_SIGNING_KEY')) {
    set('PLANPROOF_SIGNING_KEY', new Signer().privateKeyPem().trim().replace(/\n/g, '\\n'));
    created.push('PLANPROOF_SIGNING_KEY');
  }
  writeFileSync(path, env, { mode: 0o600 });
  // Claude Code MCP config with the agent key (git-ignored).
  const agentKey = /^PLANPROOF_AGENT_KEYS=[^:]+:(\S+?)(?:,|$)/m.exec(env)?.[1];
  const port = /^PORT=(\d+)/m.exec(env)?.[1] ?? '8787';
  if (agentKey) {
    mkdirSync('.planproof', { recursive: true });
    writeFileSync(
      '.planproof/claude-mcp.json',
      JSON.stringify({ mcpServers: { planproof: { type: 'http', url: `http://localhost:${port}/mcp`, headers: { Authorization: `Bearer ${agentKey}` } } } }, null, 2),
      { mode: 0o600 },
    );
  }
  console.log(created.length ? `Added to .env: ${created.join(', ')}` : 'All Planproof secrets already present in .env.');
  console.log('Wrote .planproof/claude-mcp.json (agent credentials for Claude Code; git-ignored). Secrets were not printed.');
}

/**
 * Copy one real, finished session into this server's database as a READ-ONLY recorded demonstration.
 * usage: planproof import-recorded <source.db> <sessionId> --recorded-at <iso> --note <text> [--evidence <path-or-url>]
 */
function importRecorded() {
  const [src, id] = rest;
  const opt = (name: string) => {
    const i = rest.indexOf(name);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  const recordedAt = opt('--recorded-at');
  const note = opt('--note');
  if (!src || !id || !recordedAt || !note) {
    console.error('usage: planproof import-recorded <source.db> <sessionId> --recorded-at <iso> --note <text> [--evidence <path-or-url>]');
    process.exit(2);
  }
  const target = process.env.PLANPROOF_DB ?? 'data/planproof.db';
  const from = new Store(src);
  const session = from.loadSession<{ rev?: number; ledger?: { events: { seq: number }[]; checkpoints: { seq: number }[] }; status?: string }>(id);
  from.close();
  if (!session) {
    console.error(`Session ${id} not found in ${src}`);
    process.exit(1);
  }
  const lastSeq = session.ledger?.events.at(-1)?.seq ?? 0;
  const signedThrough = session.ledger?.checkpoints.at(-1)?.seq ?? 0;
  if (signedThrough < lastSeq) {
    console.error(`Refusing: the ledger is signed through event ${signedThrough} of ${lastSeq}. Export a proof bundle on the source server first so every event is signed.`);
    process.exit(1);
  }
  const to = new Store(target);
  if (to.loadSession(id)) {
    console.log(`Session ${id} already present in ${target}; marker refreshed.`);
  } else {
    to.saveSession(id, { ...session, rev: undefined }, 0);
    console.log(`Imported session ${id} (${lastSeq} events, signed through ${signedThrough}) into ${target}.`);
  }
  to.set(`recorded:${id}`, JSON.stringify({ recordedAt, note, evidence: opt('--evidence') }));
  to.close();
  console.log('Marked as a READ-ONLY recorded demonstration.');
}

switch (cmd) {
  case 'import-recorded':
    importRecorded();
    break;
  case 'serve':
    await serve();
    break;
  case 'verify':
    verify();
    break;
  case 'init-secrets':
    initSecrets();
    break;
  default:
    console.log('usage: planproof <serve|verify|init-secrets|import-recorded>');
    process.exit(cmd ? 2 : 0);
}
