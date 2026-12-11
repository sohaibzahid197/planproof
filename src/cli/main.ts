#!/usr/bin/env node
// planproof CLI: serve | verify | init-secrets

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createAi } from '../gateway/ai.ts';
import { createApp } from '../gateway/app.ts';
import { AGENT_PREFIX, newSecret, REVIEWER_PREFIX } from '../gateway/auth.ts';
import { ConfigError, loadConfig } from '../gateway/config.ts';
import { Signer, verifyBundle, type ProofBundle } from '../core/ledger.ts';

const [cmd, ...rest] = process.argv.slice(2);

async function serve() {
  let cfg;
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
      mcp: `${cfg.publicOrigin}/mcp`,
      signingKeyFingerprint: app.signer.fingerprint(),
      readTokenSeparate: cfg.readTokenIsSeparate,
      tools: app.engine.listTools().length,
      aiHelpers: ai ? 'enabled (advisory only)' : 'disabled',
      console: `${cfg.publicOrigin}/`,
    }),
  );
  const stop = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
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
  console.log(`✓ ${r.checkpoints} signed checkpoint(s), signed through event ${r.signedThrough}${r.unsignedTail ? ` — ${r.unsignedTail} UNSIGNED trailing event(s)` : ''}`);
  console.log(`  signing key fingerprint: ${r.keyFingerprint}`);
  console.log(r.pinned ? '✓ signer matches the pinned key' : '! UNPINNED: proves internal consistency only. Re-run with --fingerprint <published fingerprint>.');
  const summary = bundle.summary as { title?: string; status?: string; steps?: { id: string; action: string; state: string; verification: string | null }[] };
  if (summary?.steps) {
    console.log(`\n${summary.title ?? ''} — status: ${summary.status}`);
    for (const s of summary.steps) console.log(`  ${s.id.padEnd(4)} ${s.state.padEnd(16)} ${String(s.verification ?? '-').padEnd(13)} ${s.action}`);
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

switch (cmd) {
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
    console.log('usage: planproof <serve|verify|init-secrets>');
    process.exit(cmd ? 2 : 0);
}
