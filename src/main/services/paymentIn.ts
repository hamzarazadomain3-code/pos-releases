import { getDb } from '../db';
import { logActivity } from './activity';
import { currentShift } from './shifts';
import { getSessionUserId } from './auth';
import {
  listAreas,
  createArea,
  renameArea,
  deleteArea,
  setCustomerArea,
  listAreaCustomers,
  ensureAreaByName,
  findAreaByName,
  linkCustomerByAreaName,
} from './areas';
import type { AreaRow, AreaCustomerRow } from './areas';

/**
 * Bulk Payment IN — collecting from a whole AREA of customers in one round
 * (Phase 6, M6.C).
 *
 * The rules this service holds:
 *
 *   1. the AREA is a master (`areas`, owned by `areas.ts`), and a customer is
 *      linked to it through `customers.area_id` (migration 093). The shop's
 *      existing free-text `customers.area` names are back-filled into the
 *      master, so the owner does not have to type them again;
 *   2. ONE payment mode applies to the whole round (the collector does not
 *      carry three different methods);
 *   3. the amount is CAPPED at what each customer actually owes — a round can
 *      never take more money than the customer has on the ledger;
 *   4. the whole round is ONE transaction: either every customer is collected
 *      or nobody is;
 *   5. every collection lands in the SAME two ledgers a single collection
 *      uses:
 *        - `customer_transactions` — the customer's own ledger (their balance
 *          drops by exactly what was collected);
 *        - `payments` with `ref_type = 'payment_in'` — the ONE payments table,
 *          so the money reports and the cash drawer can see it;
 *   6. the round is saved under ONE NAME (`payment_batches`), so the owner can
 *      find "the Tuesday round" again instead of seeing 40 anonymous payments.
 */

export interface BulkCollectItem {
  customer_id: number;
  customer_name: string;
  amount: number;
  balance_before: number;
  balance_after: number;
}

export interface BulkCollectResult {
  batch_id: number;
  name: string;
  area_id: number | null;
  area_name: string | null;
  mode: string;
  total_amount: number;
  customer_count: number;
  shift_id: number | null;
  items: BulkCollectItem[];
}

export interface BulkCollectInput {
  area_id?: number | null;
  /** the customers to collect from (default: everyone in the area) */
  customer_ids?: number[] | null;
  /** 'Cash' | 'Bank' | ... — ONE mode for the whole round */
  mode: string;
  /** a fixed amount per customer, or 'full' for each customer's whole balance */
  amount: number | 'full';
  /** the name of the round (default: the area name + the date) */
  name?: string | null;
  note?: string | null;
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

// ── the bulk round ───────────────────────────────────────────────────────────

/**
 * Collect from a whole area in one round.
 *
 * The amount is capped at what each customer owes, so a round can never take
 * more money than the ledger says is there. Customers with nothing to pay are
 * skipped (they are not errors — the collector simply did not get money from
 * them).
 */
export function bulkCollect(input: BulkCollectInput): BulkCollectResult {
  const db = getDb();
  const mode = String(input.mode || 'Cash').trim() || 'Cash';
  const isCash = mode.toLowerCase() === 'cash';
  const userId = getSessionUserId();

  let areaName: string | null = null;
  if (input.area_id != null) {
    const area = db.prepare('SELECT id, name FROM areas WHERE id = ?').get(input.area_id) as
      | { id: number; name: string }
      | undefined;
    if (!area) throw new Error('Area not found');
    areaName = area.name;
  }

  // Who is in this round?
  const all = listAreaCustomers(input.area_id ?? null);
  const wanted =
    Array.isArray(input.customer_ids) && input.customer_ids.length
      ? new Set(input.customer_ids.map(Number))
      : null;
  const targets = all.filter((c) => (wanted ? wanted.has(c.customer_id) : true));
  if (targets.length === 0) throw new Error('There is nobody to collect from');

  // The amount per customer.
  const fixed = input.amount === 'full' ? null : round2(Number(input.amount));
  if (fixed !== null && !(fixed > 0)) throw new Error('The collection amount must be positive');

  // The shift the money lands in (a cash round joins the open shift's drawer).
  const shift = isCash ? currentShift() : null;
  const shiftId = shift?.id ?? null;

  const nowIso = new Date().toISOString();
  const batchName =
    String(input.name || '').trim() || `${areaName || 'Collection'} ${nowIso.slice(0, 10)}`;

  const items: BulkCollectItem[] = [];

  db.exec('BEGIN');
  try {
    // The named batch.
    const batchInfo = db
      .prepare(
        `INSERT INTO payment_batches (name, kind, mode, area_id, total_amount, customer_count, user_id, shift_id)
         VALUES (?, 'payment_in', ?, ?, 0, 0, ?, ?)`
      )
      .run(batchName, mode, input.area_id ?? null, userId, shiftId);
    const batchId = Number(batchInfo.lastInsertRowid);

    for (const c of targets) {
      const balance = Number(c.balance) || 0;
      if (balance <= 0) continue; // nothing to collect — not an error
      const take = round2(fixed === null ? balance : Math.min(fixed, balance));
      if (!(take > 0)) continue;

      // The ONE payments table (a collection has no sale).
      const payInfo = db
        .prepare(
          `INSERT INTO payments (sale_id, mode, amount, reference, ref_type, ref_id, shift_id)
           VALUES (NULL, ?, ?, ?, 'payment_in', ?, ?)`
        )
        .run(mode, take, batchName, c.customer_id, shiftId);
      const paymentId = Number(payInfo.lastInsertRowid);

      // The customer's own ledger — the same table `receivePayment` writes.
      const txInfo = db
        .prepare(
          `INSERT INTO customer_transactions (customer_id, amount, type, sale_id, payment_id)
           VALUES (?, ?, ?, NULL, ?)`
        )
        .run(
          c.customer_id,
          -take,
          `payment:${mode}` + (input.note ? `:${input.note}` : ''),
          paymentId
        );
      const txId = Number(txInfo.lastInsertRowid);

      db.prepare('UPDATE customers SET balance = balance - ? WHERE id = ?').run(take, c.customer_id);

      db.prepare(
        `INSERT INTO payment_batch_items
           (batch_id, customer_id, amount, mode, note, customer_transaction_id, payment_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(batchId, c.customer_id, take, mode, input.note ?? null, txId, paymentId);

      items.push({
        customer_id: c.customer_id,
        customer_name: c.name,
        amount: take,
        balance_before: balance,
        balance_after: round2(balance - take),
      });
    }

    if (items.length === 0) throw new Error('Nobody in this round had anything to pay');

    const total = round2(items.reduce((s, i) => s + i.amount, 0));
    db.prepare('UPDATE payment_batches SET total_amount = ?, customer_count = ? WHERE id = ?').run(
      total,
      items.length,
      batchId
    );

    db.exec('COMMIT');
    logActivity(
      'payment_in_bulk',
      'payment_batch',
      batchId,
      `area=${input.area_id ?? '-'} | mode=${mode} | total=${total} | customers=${items.length} | at=${nowIso}`
    );
    return {
      batch_id: batchId,
      name: batchName,
      area_id: input.area_id ?? null,
      area_name: areaName,
      mode,
      total_amount: total,
      customer_count: items.length,
      shift_id: shiftId,
      items,
    };
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw e;
  }
}

/** The rounds that were collected, newest first. */
export function listPaymentBatches(limit = 50) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT b.*, a.name AS area_name
         FROM payment_batches b
         LEFT JOIN areas a ON a.id = b.area_id
        ORDER BY b.id DESC
        LIMIT ?`
    )
    .all(Math.min(Math.max(Number(limit) || 50, 1), 500)) as unknown as {
    id: number;
    name: string | null;
    kind: string;
    mode: string | null;
    area_id: number | null;
    area_name: string | null;
    total_amount: number;
    customer_count: number;
    shift_id: number | null;
    created_at: string;
  }[];
  return rows.map((r) => ({
    id: Number(r.id),
    name: r.name ?? '',
    kind: r.kind,
    mode: r.mode ?? '',
    area_id: r.area_id ?? null,
    area_name: r.area_name ?? null,
    total_amount: Number(r.total_amount) || 0,
    customer_count: Number(r.customer_count) || 0,
    shift_id: r.shift_id ?? null,
    created_at: r.created_at,
  }));
}

/** The customers collected in one round. */
export function listBatchItems(batchId: number) {
  const db = getDb();
  return db
    .prepare(
      `SELECT pbi.*, c.name AS customer_name, c.phone
         FROM payment_batch_items pbi
         LEFT JOIN customers c ON c.id = pbi.customer_id
        WHERE pbi.batch_id = ?
        ORDER BY pbi.id`
    )
    .all(batchId) as unknown as {
    id: number;
    batch_id: number;
    customer_id: number;
    customer_name: string | null;
    phone: string | null;
    amount: number;
    mode: string | null;
    note: string | null;
    customer_transaction_id: number | null;
    payment_id: number | null;
    created_at: string;
  }[];
}

export const paymentInService = {
  // the area master (owned by areas.ts, re-exported here so the IPC surface
  // stays in one place)
  listAreas,
  createArea,
  renameArea,
  deleteArea,
  setCustomerArea,
  listAreaCustomers,
  ensureAreaByName,
  findAreaByName,
  linkCustomerByAreaName,
  // the rounds
  collect: bulkCollect,
  listBatches: listPaymentBatches,
  listPaymentBatches,
  listBatchItems,
};

/** The singleton the IPC layer talks to. */
export const paymentIn = paymentInService;

export { AreaRow, AreaCustomerRow };
