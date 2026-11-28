import { getDb } from '../db';
import { logActivity } from './activity';
import { currentShift } from './shifts';
import { getSessionUserId } from './auth';
import { requirePurchasePermission } from './purchasePermission';

/**
 * Payment OUT — paying a supplier what the shop owes (Phase 6, M6.C).
 *
 * The rules this service holds:
 *
 *   1. the permission is checked IN THE SERVICE (manager+), so a direct IPC
 *      call cannot pay a supplier where the screen would refuse;
 *   2. the amount must be positive and can never exceed the supplier's
 *      outstanding balance;
 *   3. a CASH payment needs an OPEN SHIFT — the money leaves that shift's
 *      drawer, so the drawer has to know which shift it was;
 *   4. the money lands in TWO ledgers, and both have to agree:
 *        - `supplier_transactions` — the supplier's payable (the same ledger
 *          every purchase and every return writes to);
 *        - `payments` with `ref_type = 'payment_out'` — the ONE payments table
 *          (the same table a sale's payment writes to), so the money reports
 *          can see it.
 *
 * The drawer effect is the reason this service exists: the OLD `paySupplier`
 * wrote the supplier ledger row WITHOUT the shift id, so a cash payment-out
 * never came off the drawer's expected cash. This service carries the shift
 * id on both rows, so the drawer, the shift summary and the supplier ledger
 * agree.
 */

export interface PaymentOutInput {
  supplier_id: number;
  amount: number;
  /** 'Cash' | 'Bank' | 'Card' | ... */
  mode: string;
  /** a free note (the cheque number, the transfer id, ...) */
  note?: string | null;
  /** the purchase order the payment settles (optional) */
  purchase_order_id?: number | null;
  /** the invoice / reference the owner typed (optional) */
  reference?: string | null;
}

export interface PaymentOutRow {
  id: number;
  supplier_id: number;
  supplier_name?: string | null;
  amount: number;
  mode: string;
  reference: string | null;
  purchase_order_id: number | null;
  shift_id: number | null;
  created_at: string;
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/** The payment modes the shop can pay a supplier with. */
export const PAYMENT_OUT_MODES = ['Cash', 'Bank', 'Card', 'Cheque', 'Online'] as const;

export function listSupplierPayments(supplierId?: number): PaymentOutRow[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT p.id, p.sale_id, p.mode, p.amount, p.reference, p.ref_type, p.ref_id,
              p.shift_id, p.created_at
         FROM payments p
        WHERE p.ref_type = 'payment_out'
          ${supplierId ? 'AND p.ref_id = ?' : ''}
        ORDER BY p.id DESC`
    )
    .all(...(supplierId ? [supplierId] : [])) as unknown as (PaymentOutRow & {
    sale_id: number | null;
    ref_type: string | null;
    ref_id: number | null;
  })[];
  return rows.map((r) => ({
    id: r.id,
    supplier_id: Number(r.ref_id) || 0,
    amount: Number(r.amount) || 0,
    mode: r.mode,
    reference: r.reference,
    purchase_order_id: null,
    shift_id: r.shift_id ?? null,
    created_at: r.created_at,
  }));
}

/**
 * Pay a supplier.
 *
 * This is the ONE writer of a payment-out. The old `paySupplier` in
 * `purchases.ts` now calls this, so there is a single rule and a single place
 * where the drawer is told about the money.
 */
export function recordPaymentOut(input: PaymentOutInput): PaymentOutRow {
  requirePurchasePermission('pay a supplier');
  const db = getDb();
  const supplierId = Number(input.supplier_id);
  const amount = round2(Number(input.amount));
  const mode = String(input.mode || 'Cash').trim() || 'Cash';

  if (!Number.isFinite(supplierId) || supplierId <= 0) throw new Error('A supplier is required');
  const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplierId) as
    | { id: number; name: string; balance: number }
    | undefined;
  if (!supplier) throw new Error('Supplier not found');
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Payment amount must be positive');
  if (amount > Number(supplier.balance) + 1e-9) {
    throw new Error(`Amount exceeds outstanding balance (${supplier.balance})`);
  }

  const isCash = mode.toLowerCase() === 'cash';
  const shift = isCash ? currentShift() : null;
  if (isCash && !shift) throw new Error('Open a shift before paying a supplier in cash');
  const shiftId = shift?.id ?? null;

  db.exec('BEGIN');
  try {
    // The supplier's payable ledger (the SAME table every purchase writes to).
    const ledgerType = `payment:${mode.toLowerCase()}` + (input.note ? `:${input.note}` : '');
    db.prepare(
      `INSERT INTO supplier_transactions (supplier_id, amount, type, purchase_order_id, shift_id)
       VALUES (?, ?, ?, ?, ?)`
    ).run(supplierId, -amount, ledgerType, input.purchase_order_id ?? null, shiftId);
    db.prepare('UPDATE suppliers SET balance = balance - ? WHERE id = ?').run(amount, supplierId);

    // The ONE payments table (a payment-out has NO sale, so `sale_id` is NULL
    // and `ref_type` says what the row really is).
    const info = db
      .prepare(
        `INSERT INTO payments (sale_id, mode, amount, reference, ref_type, ref_id, shift_id)
         VALUES (NULL, ?, ?, ?, 'payment_out', ?, ?)`
      )
      .run(mode, amount, input.reference ?? input.note ?? null, supplierId, shiftId);
    const paymentId = Number(info.lastInsertRowid);

    db.exec('COMMIT');
    logActivity(
      'supplier_payment',
      'supplier',
      supplierId,
      `amount=${amount} | mode=${mode} | payment=${paymentId} | shift=${shiftId}`
    );
    return {
      id: paymentId,
      supplier_id: supplierId,
      supplier_name: supplier.name,
      amount,
      mode,
      reference: input.reference ?? input.note ?? null,
      purchase_order_id: input.purchase_order_id ?? null,
      shift_id: shiftId,
      created_at: new Date().toISOString(),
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

export const paymentOutService = {
  pay: recordPaymentOut,
  list: listSupplierPayments,
  modes: PAYMENT_OUT_MODES,
};

/** The singleton the IPC layer talks to. */
export const paymentOut = paymentOutService;
