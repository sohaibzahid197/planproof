// Production configuration, secret loading and the recorded-demo import (no network, no real GitHub).

import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newSecret } from '../src/gateway/auth.ts';
import { loadConfig } from '../src/gateway/config.ts';
import { RateLimiter } from '../src/gateway/http.ts';
import { loadGcpSecrets, parseSecretMap, type FetchLike } from '../src/gateway/secrets.ts';
import { Store } from '../src/gateway/store.ts';
import { Signer } from '../src/core/ledger.ts';

const W = 'github_pat_W_' + 'a'.repeat(40);
const RD = 'github_pat_R_' + 'b'.repeat(40);
const base = () => ({
  NODE_ENV: 'production',
  GITHUB_PAT: W,
  GITHUB_READ_PAT: RD,
  PLANPROOF_ALLOWED_REPOS: 'o/r',
  PLANPROOF_AGENT_KEYS: `claude:${newSecret('ppa_')}`,
  PLANPROOF_REVIEWERS: `sohaib:${newSecret('ppr_')}`,
  PLANPROOF_SIGNING_KEY: new Signer().privateKeyPem(),
  PLANPROOF_PUBLIC_ORIGIN: 'https://planproof.example',
});

describe('production configuration is validated at startup', () => {
  it('accepts a complete production config: secure cookies, binds all interfaces', () => {
    const c = loadConfig(base() as NodeJS.ProcessEnv);
    expect(c.production).toBe(true);
    expect(c.secureCookies).toBe(true);
    expect(c.host).toBe('0.0.0.0');
    expect(c.readTokenIsSeparate).toBe(true);
  });

  it.each([
    ['missing signing key (fingerprint must stay stable)', { PLANPROOF_SIGNING_KEY: '' }, /PLANPROOF_SIGNING_KEY/],
    ['http origin', { PLANPROOF_PUBLIC_ORIGIN: 'http://planproof.example' }, /https/],
    ['origin with a path', { PLANPROOF_PUBLIC_ORIGIN: 'https://planproof.example/app' }, /https/],
    ['no read token', { GITHUB_READ_PAT: '' }, /GITHUB_READ_PAT/],
    ['read token equals write token', { GITHUB_READ_PAT: W }, /GITHUB_READ_PAT/],
    ['fault injection on', { CHAOS_ENABLED: '1' }, /CHAOS_ENABLED/],
    ['viewer reusing a reviewer name', { PLANPROOF_VIEWERS: `sohaib:${newSecret('ppv_')}` }, /distinct/],
    ['viewer key with the wrong prefix', { PLANPROOF_VIEWERS: `judge:${newSecret('ppr_')}` }, /ppv_/],
  ])('refuses %s', (_name, override, err) => {
    expect(() => loadConfig({ ...base(), ...override } as NodeJS.ProcessEnv)).toThrow(err);
  });
});

describe('secrets come from Secret Manager, never from disk or logs', () => {
  const fakeFetch = (secrets: Record<string, string>, seen: string[] = []): FetchLike =>
    (async (url: string, init?: { headers?: Record<string, string> }) => {
      seen.push(url);
      if (url.endsWith('/token')) {
        expect(init?.headers?.['Metadata-Flavor']).toBe('Google');
        return { ok: true, status: 200, json: async () => ({ access_token: 'tok' }) };
      }
      const m = /secrets\/([^/]+)\/versions\/latest:access$/.exec(url);
      if (m && secrets[m[1]!] !== undefined) {
        expect(init?.headers?.Authorization).toBe('Bearer tok');
        return { ok: true, status: 200, json: async () => ({ payload: { data: Buffer.from(secrets[m[1]!]! + '\n').toString('base64') } }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    }) as FetchLike;

  it('loads mapped secrets into the process env and never overwrites explicit values', async () => {
    const env: NodeJS.ProcessEnv = { GOOGLE_CLOUD_PROJECT: 'p', PLANPROOF_GCP_SECRETS: 'GITHUB_PAT=gh-write,GITHUB_READ_PAT=gh-read', GITHUB_READ_PAT: 'explicit' };
    const seen: string[] = [];
    const loaded = await loadGcpSecrets(env, fakeFetch({ 'gh-write': 'W-VALUE', 'gh-read': 'R-VALUE' }, seen));
    expect(loaded).toEqual(['GITHUB_PAT']);
    expect(env.GITHUB_PAT).toBe('W-VALUE'); // trailing newline stripped
    expect(env.GITHUB_READ_PAT).toBe('explicit');
    expect(seen.some((u) => u.includes('gh-read'))).toBe(false);
  });

  it('fails closed with the secret NAME only', async () => {
    const env: NodeJS.ProcessEnv = { GOOGLE_CLOUD_PROJECT: 'p', PLANPROOF_GCP_SECRETS: 'GITHUB_PAT=missing-secret' };
    await expect(loadGcpSecrets(env, fakeFetch({}))).rejects.toThrow(/"missing-secret" for GITHUB_PAT \(HTTP 404\)/);
    expect(env.GITHUB_PAT).toBeUndefined();
  });

  it('does nothing without PLANPROOF_GCP_SECRETS and rejects malformed maps', async () => {
    expect(await loadGcpSecrets({}, fakeFetch({}))).toEqual([]);
    expect(() => parseSecretMap('lower=x')).toThrow(/invalid entry/);
    expect(() => parseSecretMap('GITHUB_PAT=bad/name')).toThrow(/invalid entry/);
  });
});

describe('rate limiter', () => {
  it('allows `limit` hits per window per key, then resets', () => {
    let t = 0;
    const rl = new RateLimiter(() => t);
    for (let i = 0; i < 3; i++) expect(rl.take('a', 3, 1000)).toBe(true);
    expect(rl.take('a', 3, 1000)).toBe(false);
    expect(rl.take('b', 3, 1000)).toBe(true);
    t = 1001;
    expect(rl.take('a', 3, 1000)).toBe(true);
  });
});

describe('import-recorded (CLI)', () => {
  const cli = (args: string[], db: string) => spawnSync(process.execPath, ['src/cli/main.ts', 'import-recorded', ...args], { encoding: 'utf8', env: { ...process.env, PLANPROOF_DB: db } });
  const seed = (signedThrough: number) => {
    const dir = mkdtempSync(join(tmpdir(), 'pp-imp-'));
    const src = new Store(join(dir, 'src.db'));
    src.saveSession('sess-1', { id: 'sess-1', ledger: { events: [{ seq: 1 }, { seq: 2 }], checkpoints: [{ seq: signedThrough }] } } as never, 0);
    src.close();
    return { src: join(dir, 'src.db'), dst: join(dir, 'dst.db') };
  };

  it('refuses a session whose ledger has unsigned events', () => {
    const { src, dst } = seed(1);
    const r = cli([src, 'sess-1', '--recorded-at', '2026-12-11T18:19:17Z', '--note', 'n'], dst);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/signed through event 1 of 2/);
  });

  it('imports a fully signed session and marks it read-only', () => {
    const { src, dst } = seed(2);
    const r = cli([src, 'sess-1', '--recorded-at', '2026-12-11T18:19:17Z', '--note', 'Real run', '--evidence', 'docs/evidence/x'], dst);
    expect(r.status, r.stderr).toBe(0);
    const s = new Store(dst);
    expect(s.loadSession('sess-1')).toBeTruthy();
    expect(JSON.parse(s.get('recorded:sess-1')!)).toEqual({ recordedAt: '2026-12-11T18:19:17Z', note: 'Real run', evidence: 'docs/evidence/x' });
    s.close();
  });
});

describe('single-writer SQLite (exclusive lock)', () => {
  it('while the app holds the database, a second process cannot write to it', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'pp-excl-')), 'x.db');
    const app = new Store(path, { exclusive: true });
    app.set('k', 'v1'); // the first write takes and keeps the lock
    const script = `const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(${JSON.stringify(path)});d.exec('PRAGMA busy_timeout=200');try{d.exec("INSERT INTO kv(k,v) VALUES('x','y')");console.log('WROTE')}catch(e){console.log('BLOCKED '+e.message)}`;
    const r = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8' });
    expect(r.stdout).toMatch(/BLOCKED .*locked/);
    expect(app.get('k')).toBe('v1');
    app.set('k', 'v2');
    expect(app.get('k')).toBe('v2');
    app.close();
  });
});
