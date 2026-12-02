import { getDb } from '../db';
import { getAdminSetting } from './admin';
import { logActivity } from './activity';
import { newUuid } from '../../shared/uuidv7';
import { resolveConflict, type SyncStamp } from '../../shared/syncConflict';

/**
 * The cloud sync foundation — Phase K.
 *
 * **Everything here is OFF until the owner switches `sync_enabled` on.** With
 * the switch off:
 *   - `recordOutbound()` queues NOTHING (the shop's database is untouched),
 *   - `applySync()` refuses the whole batch,
 *   - no network call is ever made.
 *
 * There is no live two-way sync in this phase: there is no scheduler, no
 * server client and no authentication. What exists is the part that can be
 * built and proven safely — the queue, the id strategy, the conflict rules
 * and the idempotent applier.
 *
 * See `docs/SYNC_DESIGN.md` for the design and for what still has to be built.
 */

/** The operation kinds the queue holds. */
export type SyncOp = 'upsert' | 'delete';

/** The entities this phase knows how to apply. */
export type SyncEntity = 'product' | 'customer' | 'purchase_order';

export interface SyncOperation {
  /** The UUIDv7 of the operation — the idempotency key. */
  op_id: string;
  entity: string;
  entity_id: string;
  op: SyncOp;
  payload: Record<string, unknown> | null;
  /** The server's timestamp — the time authority. */
  server_time?: string | null;
}

export interface SyncApplyResult {
  /** The operations that were written. */
  applied: number;
  /** The operations that were already applied (or that the local copy won). */
  skipped: number;
  /** The operations that were refused. */
  failed: number;
  /** Why they were refused. */
  errors: string[];
  /** True when the whole batch was refused because sync is switched off. */
  refused?: boolean;
}

/**
 * What the sync may write for each entity.
 *
 * The allow-list is the point: a synced payload can NEVER touch the stock
 * (`stock_qty` — the stock comes from the stock movements), the customer
 * ledger balance (it comes from the ledger) or anything else that is not
 * listed here.
 */
interface EntitySpec {
  table: string;
  columns: string[];
  /** An entity with history is never deleted by a sync. */
  hasHistory?: (db: any, id: number) => boolean;
}

const ENTITY_SPECS: Record<string, EntitySpec> = {
  product: {
    table: 'products',
    columns: [
      'name',
      'sku',
      'barcode',
      'sale_price',
      'wholesale_price',
      'cost_price',
      'category_id',
      'unit_id',
      'tax_rate',
      'tax_group_id',
      'active',
      'shelf_location',
      'low_stock_threshold',
      'expiry_date',
    ],
    hasHistory: (db, id) =>
      !!db.prepare('SELECT 1 FROM sale_items WHERE product_id = ? LIMIT 1').get(id) ||
      !!db.prepare('SELECT 1 FROM stock_movements WHERE product_id = ? LIMIT 1').get(id),
  },
  customer: {
    table: 'customers',
    columns: ['name', 'phone', 'address'],
    hasHistory: (db, id) =>
      !!db.prepare('SELECT 1 FROM customer_transactions WHERE customer_id = ? LIMIT 1').get(id),
  },
  purchase_order: {
    table: 'purchase_orders',
    columns: ['supplier_id', 'status', 'total_amount', 'expected_date', 'notes'],
    hasHistory: (db, id) =>
      !!db.prepare('SELECT 1 FROM purchase_items WHERE purchase_order_id = ? LIMIT 1').get(id),
  },
};

/** Is the sync switched on for this shop? */
export function isSyncEnabled(): boolean {
  return getAdminSetting('sync_enabled') === 'true';
}

/** The shop's client id — the device the operations came from. */
function clientId(): string | null {
  const id = getAdminSetting('device_uuid');
  return id && id.trim() ? id.trim() : null;
}

/** The stored clock offset (ms): the local clock + this = the server's clock. */
export function clockOffsetMs(): number {
  const raw = getAdminSetting('sync_clock_offset_ms');
  const value = Number(raw);
  return Number.isFinite(value) ? value : 0;
}

/**
 * Queue one operation.
 *
 * A NO-OP while the switch is off — that is the whole point of "disabled by
 * default": a shop that never touches the sync has an untouched database.
 *
 * The payload may be a function: it is only called when the operation is
 * really queued, so the hot paths pay nothing while the sync is off.
 */
export function recordOutbound(
  entity: string,
  entityId: string | number,
  op: SyncOp,
  payload: Record<string, unknown> | null | (() => Record<string, unknown> | null)
): { queued: boolean; op_id?: string; reason?: string } {
  if (!isSyncEnabled()) return { queued: false, reason: 'The sync is switched off.' };
  const body = typeof payload === 'function' ? payload() : payload;
  if (!body) return { queued: false, reason: 'There was nothing to queue.' };
  try {
    const db = getDb();
    const opId = newUuid();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO sync_log (op_id, direction, entity, entity_id, op, payload, client_id, created_at, applied_at)
       VALUES (?, 'out', ?, ?, ?, ?, ?, ?, NULL)`
    ).run(opId, entity, String(entityId), op, JSON.stringify(body), clientId(), now);
    return { queued: true, op_id: opId };
  } catch (e) {
    logActivity('sync_queue_failed', 'sync', null, `${entity}: ${e instanceof Error ? e.message : String(e)}`);
    return { queued: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

/** The queued operations that have not been sent yet — oldest first. */
export function pendingOperations(limit = 100): SyncOperation[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT op_id, entity, entity_id, op, payload, server_time
         FROM sync_log
        WHERE direction = 'out' AND applied_at IS NULL
        ORDER BY id ASC
        LIMIT ?`
    )
    .all(Math.max(1, Math.min(1000, Number(limit) || 100))) as Record<string, any>[];
  return rows.map((row) => ({
    op_id: String(row.op_id),
    entity: String(row.entity),
    entity_id: String(row.entity_id),
    op: row.op === 'delete' ? 'delete' : 'upsert',
    payload: row.payload ? safeJson(row.payload) : null,
    server_time: row.server_time ?? null,
  }));
}

/** Mark the sent operations as sent (they leave the queue). */
export function markSent(opIds: string[], serverTime?: string | null): number {
  const ids = (opIds || []).filter((id) => typeof id === 'string' && id.length > 0);
  if (ids.length === 0) return 0;
  const db = getDb();
  const now = new Date().toISOString();
  const stmt = db.prepare(
    `UPDATE sync_log SET applied_at = ?, server_time = COALESCE(?, server_time) WHERE op_id = ? AND direction = 'out'`
  );
  let done = 0;
  for (const id of ids) {
    const res = stmt.run(now, serverTime ?? null, id);
    done += Number(res.changes ?? 0);
  }
  return done;
}

/** How many operations are waiting, and how many came in. */
export function syncStatus(): { enabled: boolean; pending: number; applied: number; queued_total: number } {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT
         SUM(CASE WHEN direction = 'out' AND applied_at IS NULL THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN direction = 'in' THEN 1 ELSE 0 END) AS applied,
         COUNT(*) AS total
       FROM sync_log`
    )
    .get() as { pending: number | null; applied: number | null; total: number | null };
  return {
    enabled: isSyncEnabled(),
    pending: Number(row?.pending ?? 0),
    applied: Number(row?.applied ?? 0),
    queued_total: Number(row?.total ?? 0),
  };
}

/**
 * Apply the operations that came from the server.
 *
 * **Idempotent**: an operation whose `op_id` is already in `sync_log` is
 * skipped, so running the same batch twice changes nothing the second time.
 *
 * **Atomic**: the whole batch is one transaction. A database error rolls the
 * whole batch back — the shop never sees half a batch.
 *
 * An operation that is simply invalid (an unknown entity, no id) is refused
 * and reported, and the rest of the batch still goes through.
 */
export function applySync(operations: SyncOperation[]): SyncApplyResult {
  const result: SyncApplyResult = { applied: 0, skipped: 0, failed: 0, errors: [] };
  if (!isSyncEnabled()) {
    result.refused = true;
    result.failed = Array.isArray(operations) ? operations.length : 0;
    result.errors.push('The sync is switched off (sync_enabled = false).');
    return result;
  }
  if (!Array.isArray(operations) || operations.length === 0) return result;

  const db = getDb();
  let began = false;
  try {
    try {
      db.exec('BEGIN');
      began = true;
    } catch {
      // Already inside a transaction — the caller owns it, so join it.
    }
    for (const op of operations) {
      const problem = validateOperation(op);
      if (problem) {
        result.failed++;
        result.errors.push(problem);
        continue;
      }
      const seen = db.prepare('SELECT 1 FROM sync_log WHERE op_id = ?').get(op.op_id);
      if (seen) {
        // ALREADY APPLIED — this is what makes the batch idempotent.
        result.skipped++;
        continue;
      }
      const outcome = applyOne(db, op);
      if (outcome.status === 'skipped') {
        result.skipped++;
        if (outcome.reason) result.errors.push(outcome.reason);
        continue;
      }
      if (outcome.status === 'failed') {
        result.failed++;
        result.errors.push(outcome.reason);
        continue;
      }
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO sync_log (op_id, direction, entity, entity_id, op, payload, client_id, created_at, server_time, applied_at)
         VALUES (?, 'in', ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(op.op_id, op.entity, op.entity_id, op.op, JSON.stringify(op.payload ?? {}), null, now, op.server_time ?? null, now);
      result.applied++;
    }
    if (began) db.exec('COMMIT');
  } catch (e) {
    if (began) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // the transaction was already gone
      }
    }
    result.applied = 0;
    result.skipped = 0;
    result.failed = operations.length;
    result.errors = [e instanceof Error ? e.message : String(e)];
    return result;
  }
  return result;
}

/** Why an operation cannot be applied (empty = it is fine). */
function validateOperation(op: SyncOperation): string {
  if (!op || typeof op !== 'object') return 'The operation is not an object.';
  if (typeof op.op_id !== 'string' || op.op_id.trim().length === 0) {
    return 'The operation has no op_id.';
  }
  if (typeof op.entity !== 'string' || !ENTITY_SPECS[op.entity]) {
    return `Unknown sync entity: ${String(op.entity)}`;
  }
  if (op.op !== 'upsert' && op.op !== 'delete') {
    return `Unknown sync operation: ${String(op.op)}`;
  }
  if (typeof op.entity_id !== 'string' || op.entity_id.trim().length === 0) {
    return 'The operation has no entity_id.';
  }
  if (op.op === 'upsert' && (!op.payload || typeof op.payload !== 'object')) {
    return 'The upsert carries no payload.';
  }
  return '';
}

/**
 * When did THIS shop last change the entity? (the local clock)
 *
 * The row's own `updated_at` when it has one, and the newest queued
 * operation for it — whichever is later. A shop that changed a row while the
 * sync was off has no queued operation, so its `updated_at` is the only sign.
 */
function localStampFor(db: any, entity: string, entityId: string): SyncStamp {
  const spec = ENTITY_SPECS[entity];
  const row = spec
    ? (db.prepare(`SELECT * FROM ${spec.table} WHERE id = ? OR sync_uuid = ? LIMIT 1`).get(
        Number(entityId) || -1,
        entityId
      ) as Record<string, any> | undefined)
    : undefined;
  const stamps: number[] = [];
  if (row?.updated_at) {
    const ms = Date.parse(String(row.updated_at));
    if (Number.isFinite(ms)) stamps.push(ms);
  }
  const queued = db
    .prepare(
      `SELECT created_at FROM sync_log
        WHERE direction = 'out' AND entity = ? AND (entity_id = ? OR entity_id = ?)
        ORDER BY id DESC LIMIT 1`
    )
    .get(entity, entityId, String(row?.id ?? '')) as { created_at: string } | undefined;
  if (queued?.created_at) {
    const ms = Date.parse(String(queued.created_at));
    if (Number.isFinite(ms)) stamps.push(ms);
  }
  if (stamps.length === 0) return {};
  return { updated_at: new Date(Math.max(...stamps)).toISOString() };
}

/** What one operation did. */
type ApplyOutcome =
  | { status: 'applied' }
  | { status: 'skipped'; reason: string }
  | { status: 'failed'; reason: string };

/**
 * Write one operation into the shop's database.
 *
 * A SOFT refusal (the local copy is newer, the entity has history, the
 * payload carries nothing writable) is reported and the batch carries on. A
 * real DATABASE error is thrown, and the whole batch is rolled back.
 */
function applyOne(db: any, op: SyncOperation): ApplyOutcome {
  const spec = ENTITY_SPECS[op.entity];
  const payload = (op.payload ?? {}) as Record<string, unknown>;
  const uuid = typeof payload.sync_uuid === 'string' ? payload.sync_uuid : '';
  const numericId = Number(op.entity_id);

  let row: Record<string, any> | undefined;
  if (uuid) {
    row = db.prepare(`SELECT * FROM ${spec.table} WHERE sync_uuid = ? LIMIT 1`).get(uuid) as
      | Record<string, any>
      | undefined;
  }
  if (!row && Number.isFinite(numericId) && numericId > 0) {
    row = db.prepare(`SELECT * FROM ${spec.table} WHERE id = ? LIMIT 1`).get(numericId) as
      | Record<string, any>
      | undefined;
  }

  // The conflict rule: the server's clock decides. The local side keeps what
  // it has when it is newer; a sale or a stock movement always waits for a
  // human (the manual merge UI).
  const decision = resolveConflict(
    op.entity,
    row ? localStampFor(db, op.entity, op.entity_id) : null,
    { server_time: op.server_time ?? null },
    { clockOffsetMs: clockOffsetMs() }
  );
  if (decision.winner === 'local') {
    return { status: 'skipped', reason: `The local ${op.entity} is newer — the local copy was kept.` };
  }
  if (decision.winner === 'manual') {
    return { status: 'skipped', reason: `The ${op.entity} needs a manual merge.` };
  }

  if (op.op === 'delete') {
    if (!row) return { status: 'applied' }; // already gone — deleting twice is harmless
    const id = Number(row.id);
    if (spec.hasHistory && spec.hasHistory(db, id)) {
      return { status: 'failed', reason: `The ${op.entity} has history and cannot be deleted by a sync.` };
    }
    db.prepare(`DELETE FROM ${spec.table} WHERE id = ?`).run(id);
    return { status: 'applied' };
  }

  const columns = db.prepare(`PRAGMA table_info(${spec.table})`).all() as { name: string }[];
  const names = columns.map((c) => c.name);
  const keys = Object.keys(payload).filter((k) => spec.columns.includes(k) && names.includes(k));
  if (keys.length === 0) {
    return { status: 'failed', reason: `The ${op.entity} operation carries no writable field.` };
  }

  if (!row) {
    const insertColumns = ['sync_uuid', ...keys].filter((c) => names.includes(c));
    const placeholders = insertColumns.map(() => '?').join(', ');
    const values = insertColumns.map((c) => (c === 'sync_uuid' ? uuid || null : payload[c]));
    db.prepare(`INSERT INTO ${spec.table} (${insertColumns.join(', ')}) VALUES (${placeholders})`).run(
      ...values
    );
    return { status: 'applied' };
  }

  const id = Number(row.id);
  const sets = keys.map((k) => `${k} = ?`);
  if (names.includes('updated_at')) sets.push('updated_at = CURRENT_TIMESTAMP');
  db.prepare(`UPDATE ${spec.table} SET ${sets.join(', ')} WHERE id = ?`).run(
    ...keys.map((k) => payload[k]),
    id
  );
  return { status: 'applied' };
}

/** The tables whose rows carry a sync uuid. */
export type SyncTable = 'products' | 'customers' | 'purchase_orders';

/**
 * Give a row its sync uuid — the ID strategy.
 *
 * EVERY new row gets one, even while the sync is switched off, so the rows
 * are ready the day the owner turns it on. A row that already has one keeps
 * it (the uuid is the row's identity forever).
 */
export function assignSyncUuid(table: SyncTable, id: number): string | null {
  try {
    const db = getDb();
    const uuid = newUuid();
    const res = db.prepare(`UPDATE ${table} SET sync_uuid = ? WHERE id = ? AND sync_uuid IS NULL`).run(
      uuid,
      id
    );
    if (Number(res.changes ?? 0) > 0) return uuid;
    const row = db.prepare(`SELECT sync_uuid FROM ${table} WHERE id = ?`).get(id) as
      | { sync_uuid: string | null }
      | undefined;
    return row?.sync_uuid ?? null;
  } catch {
    // A shop whose database predates migration 104 simply has no uuid.
    return null;
  }
}

/**
 * The payload of an entity — its master fields only.
 *
 * The allow-list decides: the stock, the ledger balance and everything else
 * that is DERIVED never travels with the entity.
 */
export function entityPayload(entity: string, id: number): Record<string, unknown> | null {
  const spec = ENTITY_SPECS[entity];
  if (!spec) return null;
  try {
    const db = getDb();
    const row = db.prepare(`SELECT * FROM ${spec.table} WHERE id = ?`).get(id) as
      | Record<string, any>
      | undefined;
    if (!row) return null;
    const payload: Record<string, unknown> = { sync_uuid: row.sync_uuid ?? null };
    for (const column of spec.columns) {
      if (row[column] !== undefined) payload[column] = row[column];
    }
    return payload;
  } catch {
    return null;
  }
}

/**
 * Queue an entity's current state.
 *
 * A no-op while the sync is switched off — and the payload is only built when
 * the operation is really queued.
 */
export function recordEntity(entity: string, id: number, op: SyncOp = 'upsert'): { queued: boolean; op_id?: string; reason?: string } {
  return recordOutbound(entity, id, op, () => entityPayload(entity, id));
}

/** JSON that never throws. */
function safeJson(text: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
