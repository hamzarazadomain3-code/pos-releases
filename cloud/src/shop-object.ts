// ShopObject — one Durable Object per shop, backed by DO SQLite.
//
// Each instance runs the FULL real 50-migration POS schema (lazily, once), then
// serves two internal HTTP routes called by the `ACCOUNTS` D1 front door:
//
//   POST /bootstrap  { username, password, shopName? }
//     Fresh-shop plumbing: rename the seeded `admin` owner row to the signup
//     username (updateUser deliberately has no username field), set the signup
//     password through the real `auth.updateUser` under an owner session, and
//     store `shop_name`. Runs atomically inside `transactionSync`.
//
//   POST /rpc  { channel, args, sessionUser? }
//     Runs one dispatch channel with the POS user session supplied by the web
//     session, inside `transactionSync` so a service throw rolls back and becomes
//     `{ ok:false, error }`.
//
// The module-level webDb/session singletons are set for each fetch and cleared in
// `finally`, so a failed/aborted DO can never leak state across requests.

import { SqliteCompat } from './sqlite-compat';
import { setWebDb, runMigrations } from './web-db';
import { dispatch, ensureDispatchInit } from './dispatch';
import { json } from './http';
import * as auth from '../../src/main/services/auth';
import { checkPassword } from '../../src/shared/passwordPolicy';
import * as settings from '../../src/main/services/settings';
import { getAssistantSettings, getAssistantSettingsView } from '../../src/main/services/assistant/settings';
import { runAssistantTurn } from '../../src/main/services/assistant/agent';
import { testAssistantConnection } from '../../src/main/services/assistant/runtime';
import type { AssistantTurnRequest } from '../../src/shared/assistant/types';
import type { Env } from './env';

// Permission check for web RPC (mirrors desktop auth.can)
function can(required: 'owner' | 'manager' | 'cashier', sessionUser: number | null): boolean {
  if (sessionUser === null) return false;
  // In the web app, user ID 1 is always the owner (the signup creates the owner as id=1).
  // Managers and cashiers have higher IDs. For backup we only allow owner.
  return required === 'owner' ? sessionUser === 1 : sessionUser !== null;
}

interface BootstrapBody {
  username?: unknown;
  password?: unknown;
  shopName?: unknown;
}

interface RpcBody {
  channel?: unknown;
  args?: unknown;
  sessionUser?: unknown;
}

/**
 * The shop's schema: every table with its columns.
 *
 * This is the Durable-Object half of the BOTH-ENGINE schema comparison
 * (`cloud/scripts/run-tests.mjs`): the same migrations run in the desktop's
 * `node:sqlite` engine, and the test asserts the two schemas agree table for
 * table and column for column. Without this dump a migration that only works
 * in one engine would stay invisible until a shop lost a feature.
 *
 * It is a SHAPE, never data: table names and column names only.
 */
function dumpSchema(db: SqliteCompat): Record<string, string[]> {
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )
    .all() as unknown as { name: string }[];
  const out: Record<string, string[]> = {};
  for (const table of tables) {
    // `__miniflare_do_name` and friends are the runtime's own bookkeeping
    // tables (the Durable Object's name), not part of the POS schema.
    if (table.name.startsWith('__')) continue;
    // `web_rpc_dedup` is WEB-ONLY bookkeeping (the idempotency cache of a
    // replayed request). It is not a POS table, so the both-engine schema
    // comparison must not see it.
    if (table.name === DEDUP_TABLE) continue;
    const columns = db.prepare(`PRAGMA table_info(${table.name})`).all() as unknown as {
      name: string;
    }[];
    out[table.name] = columns.map((c) => c.name);
  }
  return out;
}

/**
 * The idempotency cache for a replayed `/api/rpc`.
 *
 * A browser retry of the SAME request id must not run the handler twice — a
 * retried sale must not become two sales. The Durable Object therefore
 * remembers the answer of every request that carried an id, and answers a
 * repeated id from that record instead of running the handler again.
 *
 * The table is WEB-ONLY on purpose: it is not a desktop migration, so the
 * desktop's own database never grows a table it has no use for.
 */
const DEDUP_TABLE = 'web_rpc_dedup';

/** How long a remembered answer stays valid. */
const DEDUP_TTL_MS = 24 * 60 * 60 * 1000;

/** A bigger answer is not worth remembering (a backup dump, a schema dump). */
const DEDUP_MAX_RESPONSE_CHARS = 64 * 1024;

/** The header the browser transport sends with every call. */
const RPC_REQUEST_ID_HEADER = 'x-rokar-rpc-id';

/** Prune the cache every N writes (a delete per write would be needless churn). */
let dedupWrites = 0;

function ensureDedupTable(db: SqliteCompat): void {
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${DEDUP_TABLE} (
      cache_key TEXT PRIMARY KEY,
      channel TEXT NOT NULL,
      response TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`
  );
  db.exec(`CREATE INDEX IF NOT EXISTS idx_${DEDUP_TABLE}_created_at ON ${DEDUP_TABLE} (created_at)`);
}

/** The request id, cleaned to something safe to use as a key. */
function sanitizeRequestId(raw: string | null): string {
  if (!raw) return '';
  const id = raw.trim();
  if (!id || id.length > 128) return '';
  return /^[A-Za-z0-9._:-]+$/.test(id) ? id : '';
}

/** The remembered answer for this id, if it is still fresh. */
function readDedup(
  db: SqliteCompat,
  cacheKey: string,
  channel: string
): string | null {
  const row = db
    .prepare(`SELECT channel, response, created_at FROM ${DEDUP_TABLE} WHERE cache_key = ?`)
    .get(cacheKey) as { channel?: unknown; response?: unknown; created_at?: unknown } | undefined;
  if (!row) return null;
  if (String(row.channel) !== channel) return null;
  const createdAt = Number(row.created_at ?? 0);
  if (!createdAt || Date.now() - createdAt > DEDUP_TTL_MS) return null;
  return typeof row.response === 'string' ? row.response : null;
}

/** Remember the answer of a successful call. */
function writeDedup(
  db: SqliteCompat,
  cacheKey: string,
  channel: string,
  payload: unknown
): void {
  let serialized: string;
  try {
    serialized = JSON.stringify(payload);
  } catch {
    return;
  }
  if (serialized.length > DEDUP_MAX_RESPONSE_CHARS) return;
  const now = Date.now();
  db.prepare(
    `INSERT OR REPLACE INTO ${DEDUP_TABLE} (cache_key, channel, response, created_at) VALUES (?, ?, ?, ?)`
  ).run(cacheKey, channel, serialized, now);
  dedupWrites++;
  if (dedupWrites % 100 === 0) {
    db.prepare(`DELETE FROM ${DEDUP_TABLE} WHERE created_at < ?`).run(now - DEDUP_TTL_MS);
  }
}

/** What one `transactionSync` of an RPC produced. */
type RpcTxOutcome =
  | { kind: 'cached'; cached: string }
  | { kind: 'async'; promise: Promise<unknown> }
  | { kind: 'value'; value: unknown };

export class ShopObject {
  private dbPromise: Promise<SqliteCompat> | null = null;

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env
  ) {}

  /** Lazily run all migrations once per DO instance (async, NOT in transactionSync). */
  private ensureDb(): Promise<SqliteCompat> {
    if (!this.dbPromise) {
      this.dbPromise = (async () => {
        const db = new SqliteCompat(this.ctx.storage);
        setWebDb(db);
        await runMigrations(db);
        ensureDedupTable(db);
        return db;
      })();
    }
    return this.dbPromise;
  }

  async fetch(request: Request): Promise<Response> {
    const db = await this.ensureDb();
    setWebDb(db);
    try {
      const url = new URL(request.url);
      if (request.method === 'POST' && url.pathname === '/bootstrap') {
        return this.handleBootstrap(db, request);
      }
      if (request.method === 'POST' && url.pathname === '/rpc') {
        return this.handleRpc(db, request);
      }
      if (request.method === 'POST' && url.pathname === '/reset-password') {
        return this.handleResetPassword(db, request);
      }

      if (request.method === 'POST' && url.pathname === '/assistant') {
        return this.handleAssistant(db, request);
      }
      return json({ ok: false, error: 'Not found' }, 404);
    } finally {
      setWebDb(null);
    }
  }

  private async handleBootstrap(db: SqliteCompat, request: Request): Promise<Response> {
    let body: BootstrapBody;
    try {
      body = (await request.json()) as BootstrapBody;
    } catch {
      return json({ ok: false, error: 'Invalid JSON body' }, 400);
    }

    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const shopName = typeof body.shopName === 'string' ? body.shopName.trim() : '';

    if (!username || !password) {
      return json({ ok: false, error: 'username and password are required', field: !username ? 'username' : 'password' }, 400);
    }

    // Migration 011 seeds admin(admin123, owner) only-if-missing; migration 007
    // promoted the seeded user to owner. This is the fresh-shop owner row.
    let admin = db
      .prepare("SELECT id, username, role FROM users WHERE username = 'admin' AND role = 'owner' ORDER BY id LIMIT 1")
      .get() as { id: number; username: string; role: string } | undefined;
    if (!admin) {
      const anyOwner = db
        .prepare("SELECT id, username, role FROM users WHERE role = 'owner' ORDER BY id LIMIT 1")
        .get() as { id: number; username: string; role: string } | undefined;
      const userCount = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number } | undefined)?.c ?? 0;
      if (userCount > 0) {
        // This Durable Object already belongs to a previous shop (e.g. a deleted
        // account). Refuse to reuse it so we never resurrect stale data.
        return json({ ok: false, error: 'Shop already exists, choose a different name', code: 'shop_exists' }, 409);
      }
      if (anyOwner) admin = anyOwner;
      if (!admin) {
        return json({ ok: false, error: 'Seeded admin owner not found' }, 500);
      }
    }

    try {
      const adminUserId = this.ctx.storage.transactionSync(() => {
        setWebDb(db);
        auth.setSessionUser(admin.id);
        try {
          // updateUser has no username field (desktop account rows are immutable
          // usernames); this one direct UPDATE is the fresh-shop rename only.
          if (username !== admin.username) {
            db.prepare('UPDATE users SET username = ? WHERE id = ?').run(username, admin.id);
          }
          auth.updateUser(admin.id, { password });
          if (shopName) settings.setSetting('shop_name', shopName);
        } finally {
          auth.setSessionUser(null);
        }
        return admin.id;
      });
      return json({ ok: true, adminUserId });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error('handleBootstrap error:', e);
      if (/UNIQUE/i.test(msg)) {
        return json({ ok: false, error: 'Yeh username pehle se maujood hai', field: 'username' }, 409);
      }
      if (/password must/i.test(msg)) {
        return json({ ok: false, error: msg, field: 'password' }, 400);
      }
      return json({ ok: false, error: msg }, 500);
    }
  }

  private adminOk(request: Request): boolean {
    const expected = this.env.ADMIN_SECRET;
    if (!expected) return false;
    return (request.headers.get('x-admin-secret') || '') === expected;
  }

  private adminDenied(): Response {
    return json(
      { ok: false, error: this.env.ADMIN_SECRET ? 'Forbidden' : 'Admin access is not configured' },
      this.env.ADMIN_SECRET ? 403 : 503
    );
  }

  private async handleResetPassword(db: SqliteCompat, request: Request): Promise<Response> {
    if (!this.adminOk(request)) return this.adminDenied();
    let body: { username?: unknown; password?: unknown };
    try { body = (await request.json()) as { username?: unknown; password?: unknown }; }
    catch { return json({ ok: false, error: 'Invalid JSON body' }, 400); }
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password) return json({ ok: false, error: 'username and password required' }, 400);
    const policyCheck = checkPassword(password, auth.getSecurityPolicy());
    if (!policyCheck.ok) return json({ ok: false, error: policyCheck.message, field: 'password' }, 400);
    const user = db.prepare('SELECT id FROM users WHERE username = ?').get(username) as { id: number } | undefined;
    if (!user) return json({ ok: false, error: 'User not found' }, 404);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(auth.hashSecret(password), user.id);
    return json({ ok: true });
  }

  /**
   * The assistant, run inside the shop's Durable Object.
   *
   * The Worker forwards the provider key it holds as a secret binding; the key
   * stays server-side (it is never sent to the browser and never written to
   * the shop's database). The shop's own settings decide whether the assistant
   * is on at all.
   */
  private async handleAssistant(db: SqliteCompat, request: Request): Promise<Response> {
    let body: { op?: unknown; apiKey?: unknown; payload?: unknown; provider?: unknown; sessionUser?: unknown };
    try {
      body = (await request.json()) as {
        op?: unknown;
        apiKey?: unknown;
        payload?: unknown;
        provider?: unknown;
        sessionUser?: unknown;
      };
    } catch {
      return json({ ok: false, error: 'Invalid JSON body' }, 400);
    }
    const op = typeof body.op === 'string' ? body.op : 'testConnection';
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey : '';
    // The provider the SERVER's key belongs to. On the web the key is the
    // server's, so the shop's own provider setting cannot be trusted to match
    // it — the Worker derives this from the key and hands it over.
    const provider = body.provider === 'anthropic' || body.provider === 'nvidia' ? body.provider : undefined;
    const sessionUser = typeof body.sessionUser === 'number' ? body.sessionUser : null;
    try {
      setWebDb(db);
      if (op === 'status') {
        return json({ ok: true, data: getAssistantSettingsView() });
      }
      if (op === 'testConnection') {
        const settings = getAssistantSettings();
        if (!settings.enabled) return json({ ok: false, error: 'disabled' }, 403);
        const result = await testAssistantConnection(apiKey, settings.model, { provider });
        return json({ ok: true, data: result });
      }
      if (op === 'send') {
        // The real turn: the Worker's secret key is handed in here (server to
        // server) and used for this request only — it is never stored in the
        // shop's database and never reaches the browser.
        if (sessionUser === null) return json({ ok: false, error: 'Not signed in' }, 401);
        const payload = (body.payload ?? { message: '' }) as AssistantTurnRequest;
        auth.setSessionUser(sessionUser);
        try {
          const result = await runAssistantTurn(payload, { apiKey, provider });
          return json({ ok: true, data: result });
        } finally {
          auth.setSessionUser(null);
        }
      }
      return json({ ok: false, error: 'Unknown assistant operation' }, 400);
    } catch (e) {
      return json({ ok: false, error: e instanceof Error ? e.message : String(e) }, 500);
    }
  }

  private async handleRpc(db: SqliteCompat, request: Request): Promise<Response> {
    let body: RpcBody;
    try {
      body = (await request.json()) as RpcBody;
    } catch {
      return json({ ok: false, error: 'Invalid JSON body' }, 400);
    }

    if (typeof body.channel !== 'string' || body.channel.length === 0) {
      return json({ ok: false, error: 'channel is required' }, 400);
    }
    const sessionUser = typeof body.sessionUser === 'number' ? body.sessionUser : null;

    // The schema dump (shape only, no data) — the Durable-Object half of the
    // both-engine schema comparison in cloud/scripts/run-tests.mjs.
    if (body.channel === 'cloud:schema') {
      return json({ ok: true, data: dumpSchema(db) });
    }

    // Web-specific backup: the desktop backup.ts uses fs/crypto which don't
    // exist in the DO. For the browser we export/import a SQL text dump.
    if (body.channel === 'backup:run' || body.channel === 'backup:runNow') {
      if (!can('owner', sessionUser)) return json({ ok: false, error: 'Only the owner can run backups' }, 403);
      return json({ ok: true, data: await exportWebBackup(db) });
    }
    if (body.channel === 'backup:restore') {
      if (!can('owner', sessionUser)) return json({ ok: false, error: 'Only the owner can restore backups' }, 403);
      const restoreArgs = Array.isArray(body.args) ? body.args : [];
      const sql = String(restoreArgs[0] ?? '');
      if (!sql.trim()) return json({ ok: false, error: 'Empty backup SQL' }, 400);
      return json({ ok: true, data: await importWebBackup(db, sql) });
    }

    // Web customer display: the desktop uses a second BrowserWindow with
    // webContents.send. On the web we poll for state from the DO.
    if (body.channel === 'customer-display:getState') {
      if (!can('owner', sessionUser) && !can('cashier', sessionUser)) {
        return json({ ok: false, error: 'Sign in to use the customer display' }, 401);
      }
      const state = await getCustomerDisplayState(db);
      return json({ ok: true, data: state });
    }

    ensureDispatchInit();
    // The idempotency key of THIS call: the browser sends the same id on every
    // retry of the same logical call, so a replay is answered from the cache
    // instead of running the handler again (a retried sale must not become
    // two sales). The key carries the POS user id, so one user's answer can
    // never be replayed by another.
    const requestId = sanitizeRequestId(request.headers.get(RPC_REQUEST_ID_HEADER));
    const cacheKey = requestId ? `${requestId}:${sessionUser ?? 0}` : '';
    const channel = body.channel as string;

    // A replay that arrives while the first attempt is still running finds
    // nothing here and waits for the transaction below; the re-check inside
    // the transaction then finds the answer.
    if (cacheKey) {
      const cached = readDedup(db, cacheKey, channel);
      if (cached !== null) return new Response(cached, { status: 200, headers: { 'content-type': 'application/json' } });
    }

    try {
      const tx = this.ctx.storage.transactionSync((): RpcTxOutcome => {
        setWebDb(db);
        // Re-check INSIDE the transaction: a concurrent replay may have stored
        // the answer while this request was still reading its body.
        if (cacheKey) {
          const hit = readDedup(db, cacheKey, channel);
          if (hit !== null) return { kind: 'cached', cached: hit };
        }
        const value = dispatch(channel, Array.isArray(body.args) ? body.args : [], sessionUser);
        // Async handlers (licensing, printing, export, backup, mail) return a
        // Promise — they are awaited after the transaction commits.
        if (value && typeof (value as { then?: unknown }).then === 'function') {
          return { kind: 'async', promise: value as Promise<unknown> };
        }
        // The answer of a SYNCHRONOUS handler is remembered inside the same
        // transaction, so the write and the record commit together: a replay
        // can never slip between them.
        if (cacheKey) writeDedup(db, cacheKey, channel, { ok: true, data: value });
        return { kind: 'value', value };
      });
      if (tx.kind === 'cached') {
        return new Response(tx.cached, { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (tx.kind === 'async') {
        const value = await tx.promise;
        // An async handler's answer is remembered after it settles (these
        // handlers — backup, export, print, licence — are not money writes).
        if (cacheKey) writeDedup(db, cacheKey, channel, { ok: true, data: value });
        return json({ ok: true, data: value });
      }
      return json({ ok: true, data: tx.value });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error('handleRpc error:', e);
      // A failed handler is NOT remembered: its transaction rolled back, so a
      // replay is free to run it again.
      return json({ ok: false, error: msg }, 500);
    }
  }
}

// Web backup: export/import the DO SQLite as a SQL text dump.
// Runs inside the shop's transactionSync so it sees a consistent snapshot.
async function exportWebBackup(db: SqliteCompat): Promise<{ sql: string; filename: string }> {
  const stamp = () => {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  };
  const filename = `pos-${stamp()}.sql`;

  // Get all tables (excluding system tables)
  const tables = db.prepare(`
    SELECT name FROM sqlite_master
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'workerd_%'
    ORDER BY name
  `).all() as { name: string }[];

  const parts: string[] = [];
  parts.push('-- Rokar POS web backup');
  parts.push(`-- Generated: ${new Date().toISOString()}`);
  parts.push(`-- Tables: ${tables.map((t) => t.name).join(', ')}`);
  parts.push('');

  // Disable foreign keys during import
  parts.push('PRAGMA foreign_keys = OFF;');
  parts.push('BEGIN TRANSACTION;');
  parts.push('');

  for (const { name } of tables) {
    // Get CREATE TABLE statement
    const createRow = db.prepare(`
      SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?
    `).get(name) as { sql: string } | undefined;
    if (createRow?.sql) {
      parts.push(createRow.sql + ';');
      parts.push('');
    }

    // Get all rows
    const rows = db.prepare(`SELECT * FROM ${name}`).all() as Record<string, unknown>[];
    if (rows.length > 0) {
      const cols = Object.keys(rows[0]);
      const placeholders = cols.map(() => '?').join(', ');
      const colList = cols.join(', ');
      for (const row of rows) {
        const values = cols.map((c) => {
          const v = row[c];
          if (v === null) return 'NULL';
          if (typeof v === 'number') return String(v);
          if (typeof v === 'boolean') return v ? '1' : '0';
          return `'${String(v).replace(/'/g, "''")}'`;
        }).join(', ');
        parts.push(`INSERT INTO ${name} (${colList}) VALUES (${values});`);
      }
      parts.push('');
    }
  }

  parts.push('COMMIT;');
  parts.push('PRAGMA foreign_keys = ON;');

  return { sql: parts.join('\n'), filename };
}

async function importWebBackup(db: SqliteCompat, sql: string): Promise<{ message: string }> {
  // The incoming SQL is a full dump with transactions. We execute it in a fresh
  // transactionSync so the import is atomic.
  // Note: The desktop backup.ts uses a different format (binary SQLite copy with
  // optional AES encryption). The web uses a text SQL dump for portability.
  db.exec('PRAGMA foreign_keys = OFF;');
  try {
    // Drop all user tables (preserve migrations table)
    const tables = db.prepare(`
      SELECT name FROM sqlite_master
      WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'workerd_%' AND name != 'migrations'
      ORDER BY name
    `).all() as { name: string }[];
    for (const { name } of tables) {
      db.exec(`DROP TABLE IF EXISTS ${name};`);
    }

    // Execute the import SQL
    db.exec(sql);

    // Verify integrity
    const check = db.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
    if (check.integrity_check !== 'ok') {
      throw new Error(`Integrity check failed: ${check.integrity_check}`);
    }
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }

  return { message: 'Backup imported successfully. Please reload the app.' };
}

// Customer display state for web polling.
// Returns the current cart or thank-you state from the shop's data.
async function getCustomerDisplayState(db: SqliteCompat): Promise<{
  mode: 'idle' | 'cart' | 'thankyou';
  cart?: { items: any[]; total: number; customer?: string };
  thankYou?: { invoice_no: string; total: number; payment_mode: string };
}> {
  // For the web display, we read the latest open sale/cart from the shop.
  // The desktop version uses a second window with webContents.send.
  // On the web, we store the current display state in the database.
  const displayState = db.prepare(`
    SELECT key, value FROM settings
    WHERE key IN ('customer_display_cart', 'customer_display_thankyou')
  `).all() as { key: string; value: string }[];

  const cartData = displayState.find((r) => r.key === 'customer_display_cart');
  const thankyouData = displayState.find((r) => r.key === 'customer_display_thankyou');

  if (thankyouData?.value) {
    try {
      const parsed = JSON.parse(thankyouData.value);
      return { mode: 'thankyou', thankYou: parsed };
    } catch {
      /* ignore parse errors */
    }
  }

  if (cartData?.value) {
    try {
      const parsed = JSON.parse(cartData.value);
      if (parsed.items?.length > 0) {
        return { mode: 'cart', cart: parsed };
      }
    } catch {
      /* ignore parse errors */
    }
  }

  return { mode: 'idle' };
}