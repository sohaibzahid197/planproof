// Durable storage with Node's built-in SQLite.
// - Sessions are saved with compare-and-swap on a revision number, so two
//   processes can never silently overwrite each other's state.
// - Locks are leases in a table, acquired inside BEGIN IMMEDIATE (one writer
//   at a time across processes), so an in-memory mutex is not the only guard.

import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export class ConcurrentModificationError extends Error {}

export interface SessionStore {
  loadSession<T extends { rev?: number }>(id: string): T | undefined;
  /** Save iff the stored revision equals `expectedRev`. Returns the new revision. */
  saveSession(id: string, value: { rev?: number }, expectedRev: number): number;
  acquireLock(name: string, owner: string, ttlMs: number): boolean;
  releaseLock(name: string, owner: string): void;
}

export class Store implements SessionStore {
  private readonly db: DatabaseSync;

  /**
   * @param exclusive Hold SQLite's EXCLUSIVE lock for the life of the process: no other process can
   *   write (single-writer deployments), and WAL needs no shared-memory file (safe on bind mounts).
   */
  constructor(path: string, opts: { exclusive?: boolean } = {}) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    if (opts.exclusive) this.db.exec('PRAGMA locking_mode = EXCLUSIVE;');
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        rev INTEGER NOT NULL DEFAULT 0,
        json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS kv (
        k TEXT PRIMARY KEY,
        v TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS locks (
        name TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS reviewer_sessions (
        id_hash TEXT PRIMARY KEY,
        reviewer TEXT NOT NULL,
        csrf TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
    `);
    const rsCols = this.db.prepare('PRAGMA table_info(reviewer_sessions)').all() as { name: string }[];
    if (!rsCols.some((c) => c.name === 'role')) this.db.exec("ALTER TABLE reviewer_sessions ADD COLUMN role TEXT NOT NULL DEFAULT 'reviewer'");
    // Older databases (before revisions): add the column if missing.
    const cols = this.db.prepare('PRAGMA table_info(sessions)').all() as { name: string }[];
    if (!cols.some((c) => c.name === 'rev')) this.db.exec('ALTER TABLE sessions ADD COLUMN rev INTEGER NOT NULL DEFAULT 0');
  }

  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // ---------- sessions ----------

  saveSession(id: string, value: { rev?: number }, expectedRev: number): number {
    return this.tx(() => {
      const row = this.db.prepare('SELECT rev FROM sessions WHERE id = ?').get(id) as { rev: number } | undefined;
      const current = row?.rev ?? 0;
      if (current !== expectedRev) {
        throw new ConcurrentModificationError(`session ${id} was modified elsewhere (rev ${current}, expected ${expectedRev})`);
      }
      const next = current + 1;
      const json = JSON.stringify({ ...value, rev: next });
      this.db
        .prepare('INSERT INTO sessions (id, rev, json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET rev = excluded.rev, json = excluded.json, updated_at = excluded.updated_at')
        .run(id, next, json, new Date().toISOString());
      return next;
    });
  }

  loadSession<T extends { rev?: number }>(id: string): T | undefined {
    const row = this.db.prepare('SELECT json FROM sessions WHERE id = ?').get(id) as { json: string } | undefined;
    return row ? (JSON.parse(row.json) as T) : undefined;
  }

  loadSessions<T>(): T[] {
    const rows = this.db.prepare('SELECT json FROM sessions ORDER BY updated_at ASC').all() as { json: string }[];
    return rows.map((r) => JSON.parse(r.json) as T);
  }

  // ---------- locks (leases) ----------

  acquireLock(name: string, owner: string, ttlMs: number): boolean {
    return this.tx(() => {
      const now = Date.now();
      const row = this.db.prepare('SELECT owner, expires_at FROM locks WHERE name = ?').get(name) as { owner: string; expires_at: number } | undefined;
      if (row && row.expires_at > now && row.owner !== owner) return false;
      this.db
        .prepare('INSERT INTO locks (name, owner, expires_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at')
        .run(name, owner, now + ttlMs);
      return true;
    });
  }

  releaseLock(name: string, owner: string): void {
    this.db.prepare('DELETE FROM locks WHERE name = ? AND owner = ?').run(name, owner);
  }

  // ---------- reviewer sessions ----------

  createReviewerSession(idHash: string, reviewer: string, csrf: string, expiresAt: number, role: 'reviewer' | 'viewer' = 'reviewer'): void {
    this.db.prepare('DELETE FROM reviewer_sessions WHERE expires_at < ?').run(Date.now());
    this.db.prepare('INSERT INTO reviewer_sessions (id_hash, reviewer, csrf, expires_at, role) VALUES (?, ?, ?, ?, ?)').run(idHash, reviewer, csrf, expiresAt, role);
  }

  getReviewerSession(idHash: string): { reviewer: string; csrf: string; expiresAt: number; role: 'reviewer' | 'viewer' } | undefined {
    const row = this.db.prepare('SELECT reviewer, csrf, expires_at, role FROM reviewer_sessions WHERE id_hash = ?').get(idHash) as
      | { reviewer: string; csrf: string; expires_at: number; role: string }
      | undefined;
    return row ? { reviewer: row.reviewer, csrf: row.csrf, expiresAt: row.expires_at, role: row.role === 'viewer' ? 'viewer' : 'reviewer' } : undefined;
  }

  deleteReviewerSession(idHash: string): void {
    this.db.prepare('DELETE FROM reviewer_sessions WHERE id_hash = ?').run(idHash);
  }

  // ---------- kv ----------

  get(k: string): string | undefined {
    const row = this.db.prepare('SELECT v FROM kv WHERE k = ?').get(k) as { v: string } | undefined;
    return row?.v;
  }

  /** All kv entries whose key starts with `prefix`. */
  list(prefix: string): { k: string; v: string }[] {
    return (this.db.prepare('SELECT k, v FROM kv').all() as { k: string; v: string }[]).filter((r) => r.k.startsWith(prefix));
  }

  set(k: string, v: string): void {
    this.db.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, v);
  }

  close(): void {
    this.db.close();
  }
}
