import { getDb } from '../db';
import {
  getProduct,
  recordMovement,
  getProductBatches,
  deductStockFIFO,
  recordFIFOAllocations,
  roundStock,
  batchStockState,
  currentBranchId,
} from './inventory';
import { getSetting } from './settings';
import { logActivity } from './activity';
import { can, getSessionUserId } from './auth';
import * as licensing from './licensing';
import { currentShift } from './shifts';
import { resolvePromotions } from './promotions';
import {
  bundleCost,
  expandBundleLines,
  getProductGroup,
  resolveProductTaxRate,
} from './productDimensions';
import { recordSaleEvent, getBusinessDayStartHour, getShopTimezone } from './salesHistory';
import { businessDayWhere } from '../../shared/salesHistory';
import { summarizeHeldBill } from '../../shared/cartMath';
import { todayIso } from '../../shared/calendarGrid';
import { assignSyncUuid, recordEntity } from './sync';
import { documentCurrencySnapshot } from './currency';
import { isExpiredOn } from '../../shared/expiry';
import { effectiveBillState, type BillAmendPaymentRow, type BillAmendRecord, type BillAmendState } from '../../shared/billAmend';
import type {
  BillLineInput,
  Customer,
  HeldBill,
  Payment,
  PaymentInput,
  Sale,
  SaleCreateResult,
  SaleInput,
  SaleItem,
} from '../../shared/types';

interface ComputedLine {
  product_id: number;
  qty: number;
  price: number;
  line_discount: number;
  tax_rate: number;
  /** Phase 6, M6.D — the tax is inside the price. */
  tax_inclusive?: boolean;
  /** Phase 6, M6.D — the bundle this line came from. */
  bundle_group_id?: number | null;
  /** Phase 6, M6.D — how many bundles the line is worth. */
  bundle_qty?: number | null;
  line_taxable: number;
  line_tax: number;
  line_total: number;
}

function pad(n: number, w: number): string {
  return String(n).padStart(w, '0');
}

export function nextInvoiceNo(): string {
  const db = getDb();
  const d = new Date();
  const ymd = `${d.getFullYear()}${pad(d.getMonth() + 1, 2)}${pad(d.getDate(), 2)}`;
  const prefix = `INV-${ymd}-`;
  const row = db
    .prepare("SELECT COUNT(*) AS c FROM sales WHERE invoice_no LIKE ?")
    .get(prefix + '%') as { c: number };
  return prefix + pad(row.c + 1, 4);
}

export function computeLines(items: BillLineInput[]): ComputedLine[] {
  return items.map((it) => {
    const line_taxable = Math.max(0, it.price * it.qty - it.line_discount);
    const rate = Number(it.tax_rate) || 0;
    // Phase 6, M6.D — an INCLUSIVE tax is already inside the price (it is
    // extracted from it), an EXCLUSIVE one is added on top. A line with no
    // flag is exclusive, which is what every bill has always been.
    const line_tax = it.tax_inclusive
      ? (line_taxable * rate) / (100 + rate)
      : (line_taxable * rate) / 100;
    const line_total = it.tax_inclusive ? line_taxable : line_taxable + line_tax;
    return { ...it, line_taxable, line_tax, line_total };
  });
}

export function computeTotals(
  items: BillLineInput[],
  billDiscount = 0,
  discountType: 'amount' | 'percent' = 'amount'
): {
  lines: ComputedLine[];
  subtotal: number;
  tax_amount: number;
  discount_amount: number;
  bill_discount_amount: number;
  total: number;
} {
  const lines = computeLines(items);
  const subtotal = lines.reduce((s, l) => s + l.line_total, 0);
  const billDiscountAmount =
    discountType === 'percent' ? (subtotal * billDiscount) / 100 : Math.min(billDiscount, subtotal);
  const taxAmount = lines.reduce((s, l) => s + l.line_tax, 0);
  const lineDiscounts = lines.reduce((s, l) => s + l.line_discount, 0);
  const total = Math.max(0, subtotal - billDiscountAmount);
  return {
    lines,
    subtotal,
    tax_amount: taxAmount,
    discount_amount: lineDiscounts + billDiscountAmount,
    bill_discount_amount: Math.round(billDiscountAmount * 100) / 100,
    total,
  };
}

export function createSale(input: SaleInput): SaleCreateResult {
  // Ensure license is still valid (offline check). Throws if beyond grace period.
  licensing.ensureLicenseValidSync();
  const db = getDb();
  const resolved = resolvePromotions(
    input.items.map((it) => ({ product_id: it.product_id, qty: it.qty, price: it.price }))
  );
  const promoOf = new Map(resolved.filter((r) => r.promo_id !== null).map((r) => [r.product_id, r]));
  const effectiveItems = input.items.map((it) => {
    const promo = promoOf.get(it.product_id);
    return promo ? { ...it, price: promo.effective_price } : it;
  });

  // ── Phase 6, M6.D — the price floor is checked on the BILL's own lines ──
  // A bundle is ONE line on the bill and it is compared with ITS cost (the
  // components' cost added up), never with one component's cost.
  const billLines = computeLines(effectiveItems);
  const belowCostLines = billLines.filter((l) => {
    if (l.bundle_group_id) {
      return l.price < bundleCost(Number(l.bundle_group_id));
    }
    const p = getProduct(l.product_id);
    if (!p) return false;
    return l.price < (p.cost_price ?? 0);
  });

  // ── Phase 6, M6.D — a bundle line expands into its component lines ───────
  // This runs BEFORE anything else (the totals, the stock checks, the FIFO
  // deduction and the receipt), so the whole sale only ever sees real
  // products. The bundle's trace stays on every component line, so a report
  // can still see the bundle header.
  const expandedItems = expandBundleLines(effectiveItems);

  // ── Phase 6, M6.D — a product's TAX GROUP overrides its own tax rate ────
  // The group is only consulted when it is set. A bundle's components keep the
  // bundle's rate: a bundle is ONE thing with ONE tax rate.
  const taxAdjustedItems = expandedItems.map((it) => {
    if (it.bundle_group_id) return it;
    const p = getProduct(it.product_id);
    if (!p || !p.tax_group_id) return it;
    const rate = resolveProductTaxRate(p);
    return rate === it.tax_rate ? it : { ...it, tax_rate: rate };
  });

  const { lines, tax_amount, discount_amount, bill_discount_amount, total } = computeTotals(
    taxAdjustedItems,
    input.bill_discount ?? 0,
    input.discount_type ?? 'amount'
  );

  // Service charge handling (amount or percent)
  const serviceCharge = input.service_charge ?? 0;
  const serviceChargeType = input.service_charge_type ?? 'amount';
  const serviceChargeAmt = serviceChargeType === 'percent' ? (total * serviceCharge) / 100 : serviceCharge;
  const freight = input.freight ?? 0;
  const finalTotal = total + serviceChargeAmt + freight;

  // Price floor protection (prevent selling below cost unless overridden)
  const priceFloorEnabled = getSetting('price_floor_enabled') !== '0';
  if (priceFloorEnabled && !input.price_floor_override && belowCostLines.length > 0) {
    const names = belowCostLines
      .map((l) => {
        // A bundle is named by the bundle, not by one of its components.
        if (l.bundle_group_id) {
          return getProductGroup(Number(l.bundle_group_id))?.name ?? `bundle #${l.bundle_group_id}`;
        }
        const prod = getProduct(l.product_id);
        return prod?.name ?? `#${l.product_id}`;
      })
      .join(', ');
    throw new Error(`Below cost items: ${names}`);
  }

  // Expired stock: hard block (item 0.9). Same-day expiry is still sellable;
  // only a date BEFORE today is expired. A manager (PIN verified by the UI) may
  // override; the approval is written to the activity log after the sale.
  //
  // Phase 1, item 1.5 — the rule now comes from ONE place (`shared/expiry.ts`).
  // It used to be a string comparison written out in this file, in Billing.tsx
  // and in cartMath.ts, while reports.ts used a different rule (`<= 0 days`),
  // so the till could sell what the report called EXPIRED.
  //
  // Phase 1, item 1.6 — the BATCH is checked too. A product whose own expiry
  // date is past is still blocked (unchanged), and now a product whose only
  // stock sits in expired batches is blocked as well: the batch that would
  // actually leave the shelf is the batch that has to be fresh.
  const businessToday = todayIso();
  const expiredLines = lines.filter((l) => {
    const p = getProduct(l.product_id);
    if (!p) return false;
    // The product's own expiry (the rule that was already there).
    if (isExpiredOn(p.expiry_date, businessToday)) return true;
    // The batch that would be sold.
    const state = batchStockState(l.product_id, businessToday);
    if (!state.hasBatches) return false;
    const wanted = roundStock(l.qty);
    return state.freshQty < wanted && state.expiredQty > 0;
  });
  let expiredApprover: { id: number; username: string; role: string } | null = null;
  if (expiredLines.length > 0) {
    const names = expiredLines
      .map((l) => getProduct(l.product_id)?.name ?? `#${l.product_id}`)
      .join(', ');
    if (!input.expired_override) {
      throw new Error(`Expired items: ${names}`);
    }
    const approverId = Number(input.expired_approved_by) || 0;
    const row = approverId
      ? (db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(approverId) as
          | { id: number; username: string; role: string }
          | undefined)
      : undefined;
    if (!row || !['owner', 'manager'].includes(String(row.role))) {
      throw new Error('Expired stock needs a manager approval');
    }
    expiredApprover = row;
  }

  // Determine if any price was overridden (compared to standard retail/wholesale)
  const priceOverridden = input.items.some((it) => {
    // Phase 6, M6.D — a bundle is compared with its OWN price.
    if (it.bundle_group_id) {
      const group = getProductGroup(Number(it.bundle_group_id));
      if (!group) return false;
      return it.price !== group.sale_price;
    }
    const product = getProduct(it.product_id);
    if (!product) return false;
    const expected = input.price_mode === 'wholesale' && product.wholesale_price != null ? product.wholesale_price : product.sale_price;
    return it.price !== expected;
  });

  if (lines.length === 0) throw new Error('Bill has no items');


  const allowNegativeStock = getSetting("allow_negative_stock") ?? "warn";
  // Phase 1: `can_sell_negative_stock` permission (roles UI). Owner/manager rank may
  // always override a "No" policy; cashiers keep the old hard block unless the
  // policy itself allows overselling.
  const mayOverrideNegativeBlock = can('manager');
  for (const l of lines) {
    const p = getProduct(l.product_id);
    if (!p) throw new Error(`Product ${l.product_id} not found`);
    const requestedQty = roundStock(l.qty);
    const available = p.stock_qty;
    if (available < requestedQty) {
      if (allowNegativeStock === "no" && !mayOverrideNegativeBlock) {
        throw new Error(`Insufficient stock: ${p.name} (${available} available)`);
      }
      if (allowNegativeStock === "warn" || (allowNegativeStock === "no" && mayOverrideNegativeBlock)) {
        console.log(`[Stock Warning] Sale would make ${p.name} negative: ${available} - ${requestedQty} = ${available - requestedQty}`);
      }
    }
    const maxNegative = parseFloat(getSetting("max_negative_qty") ?? "0") || 0;
    if (maxNegative > 0 && available - requestedQty < -maxNegative) {
      throw new Error(`Cannot sell ${p.name}: would exceed max negative qty of ${maxNegative} (would be ${available - requestedQty})`);
    }
  }

  // Pre-validate stock (no mutation) before opening the transaction
  const payments = input.payments.filter((p) => p.amount > 0);
  const paid = payments.reduce((s, p) => s + p.amount, 0);
  const balance = Math.max(0, finalTotal - paid);
  const change = Math.max(0, paid - finalTotal);
  if (balance > 0 && !input.customer_id) {
    throw new Error('Unpaid balance requires a customer (Udhaar)');
  }

  const openShift = currentShift();
  if (!openShift) {
    throw new Error('No open shift — please open a shift before billing');
  }

  db.exec('BEGIN');
  try {
    // FIFO batch deduction (mutates batches + product stock, rolled back on error)
    //
    // Phase 1, item 1.2 — the allocations are kept PER LINE, not per product.
    // They used to live in a `Map<product_id, ...>`, so a bill with two lines
    // of the SAME product made the second line overwrite the first: both
    // `sale_items` rows were then written with the LAST allocation and the
    // `fifo_allocations` rows pointed at the wrong sale items. The stock ledger
    // said a different batch had been consumed than the one that really was.
    const lineAllocations: { batchId: number; qty: number }[][] = [];
    const effectiveAllowNegative = allowNegativeStock !== 'no' || mayOverrideNegativeBlock;
    const sessionUserId = getSessionUserId();
    const branchId = currentBranchId();
    for (const l of lines) {
      // Phase 1, item 1.6 — an expired line that a manager approved is sold as
      // it is (the expired batch must NOT be skipped). Every other line only
      // ever consumes a fresh batch.
      const isExpiredLine = expiredLines.some((e) => e.product_id === l.product_id);
      const allocation = deductStockFIFO(l.product_id, roundStock(l.qty), effectiveAllowNegative, {
        today: businessToday,
        skipExpired: !isExpiredLine,
      });
      lineAllocations.push(allocation);
    }
    const invoiceNo = nextInvoiceNo();
    const nowIso = new Date().toISOString();
    // Phase I: every sale stores an explicit currency snapshot. The till is
    // base-currency today, so this is base/1; the columns no longer rely on
    // nullable legacy defaults and reports can always read a real value.
    const currencySnapshot = documentCurrencySnapshot(null, businessToday);
    const saleInfo = db
      .prepare(
        `INSERT INTO sales (invoice_no, customer_id, user_id, shift_id, subtotal, tax_amount, discount_amount, total_amount, service_charge, service_charge_type, freight, price_overridden, bill_discount, discount_type, discount_source, customer_discount_amount, bill_discount_amount, status, notes, created_at, branch_id, currency_code, exchange_rate, base_total_amount)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?)`
      )
      .run(
        invoiceNo,
        input.customer_id ?? null,
        getSessionUserId() ?? 1,
        openShift.id,
        lines.reduce((s, l) => s + l.line_taxable, 0),
        tax_amount,
        discount_amount,
        finalTotal,
        serviceChargeAmt,
        serviceChargeType,
        freight,
        priceOverridden ? 1 : 0,
        input.bill_discount ?? 0,
        input.discount_type ?? 'amount',
        input.discount_source ?? null,
        input.discount_source === 'customer_percent' || input.discount_source === 'customer_fixed'
          ? bill_discount_amount
          : 0,
        bill_discount_amount,
        input.notes ?? null,
        nowIso,
        // Phase E — attribute the sale to the branch it was rung up in, so the
        // dashboard's branch filter can scope the sales cards.
        branchId,
        currencySnapshot.currency_code,
        currencySnapshot.exchange_rate,
        finalTotal
      );
    const saleId = Number(saleInfo.lastInsertRowid);

    const insItem = db.prepare(
      `INSERT INTO sale_items (sale_id, product_id, qty, unit_price, discount, tax_rate, line_total, promo_id, promo_name, batch_id, box_qty, unit_name, display_qty, bundle_group_id, bundle_qty, tax_inclusive)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    // The sale item ids of every line, in the order the line was written.
    // They line up with the line's batch allocations (the shortfall row has no
    // allocation, so it gets none).
    const saleItemIdsPerLine: number[][] = [];
    
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const l = lines[lineIndex];
      const promo = promoOf.get(l.product_id);
      const allocation = lineAllocations[lineIndex] || [];
      const boxQty = (l as any).box_qty ?? null;
      const unitName = (l as any).unit_name ?? null;
      const displayQty = (l as any).display_qty ?? null;
      // Phase 6, M6.D — the bundle's trace, so a report can still see the
      // bundle header even though the stock came off the components.
      const bundleGroupId = l.bundle_group_id ?? null;
      const bundleQty = l.bundle_qty ?? null;
      const taxInclusive = l.tax_inclusive ? 1 : 0;
      const lineItemIds: number[] = [];

      // Phase 1: insert one sale_items row per batch allocation, plus an extra
      // NULL-batch row for any shortfall (stock went negative). This keeps the
      // line total honest when stock was partially available.
      const allocTotal = allocation.reduce((s, a) => s + a.qty, 0);
      const shortfall = roundStock(l.qty - allocTotal);
      const parts: { qty: number; batchId: number | null }[] = allocation.map((a) => ({ qty: a.qty, batchId: a.batchId as number }));
      if (shortfall > 0) parts.push({ qty: shortfall, batchId: null });
      if (parts.length === 0) parts.push({ qty: l.qty, batchId: null });

      const lineQtySafe = l.qty > 0 ? l.qty : 1; // guard division below (no NaN)

      if (parts.length === 1) {
        // Single row - simple case (covers both full-batch and pure negative sale)
        const part = parts[0];
        const res = insItem.run(
          saleId,
          l.product_id,
          part.qty,
          l.price,
          l.line_discount,
          l.tax_rate,
          l.line_total,
          promo?.promo_id ?? null,
          promo?.promo_name ?? null,
          part.batchId,
          boxQty,
          unitName,
          displayQty,
          bundleGroupId,
          bundleQty,
          taxInclusive
        );
        const saleItemId = Number(res.lastInsertRowid);
        lineItemIds.push(saleItemId);
        recordMovement(l.product_id, -part.qty, 'Sale', 'sale', saleId, part.batchId, sessionUserId, branchId);
      } else {
        // Multiple rows - need to split sale_items rows per batch (and shortfall)
        for (const part of parts) {
          const allocQty = part.qty;
          const allocLineTotal = (l.price * allocQty) + ((l.price * allocQty - l.line_discount * (allocQty / lineQtySafe)) * l.tax_rate / 100);
          const res = insItem.run(
            saleId,
            l.product_id,
            allocQty,
            l.price,
            l.line_discount * (allocQty / lineQtySafe),
            l.tax_rate,
            allocLineTotal,
            promo?.promo_id ?? null,
            promo?.promo_name ?? null,
            part.batchId,
            boxQty,
            unitName,
            displayQty != null ? (allocQty / lineQtySafe) * displayQty : null,
            bundleGroupId,
            bundleQty,
            taxInclusive
          );
          const saleItemId = Number(res.lastInsertRowid);
          lineItemIds.push(saleItemId);
          recordMovement(l.product_id, -allocQty, 'Sale', 'sale', saleId, part.batchId, sessionUserId, branchId);
        }
      }
      saleItemIdsPerLine.push(lineItemIds);
    }

    // Record FIFO allocations for each sale item.
    // Phase 1, item 1.2 — per line, so two lines of the same product each get
    // THEIR OWN allocation (the old per-product map mixed them up).
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const allocation = lineAllocations[lineIndex] || [];
      const ids = saleItemIdsPerLine[lineIndex] || [];
      for (let j = 0; j < ids.length && j < allocation.length; j++) {
        recordFIFOAllocations(ids[j], lines[lineIndex].product_id, [allocation[j]]);
      }
    }

    // Phase 1: audit-log every product this sale pushed below zero (once per product)
    {
      const seenNegative = new Set<number>();
      for (const l of lines) {
        if (seenNegative.has(l.product_id)) continue;
        seenNegative.add(l.product_id);
        const after = getProduct(l.product_id);
        if (after && roundStock(after.stock_qty) < 0) {
          logActivity(
            'stock_negative',
            'product',
            l.product_id,
            `Sale ${invoiceNo} pushed "${after.name}" stock to ${roundStock(after.stock_qty)}`
          );
        }
      }
    }

    // Item 0.9: an expired-stock sale only happens with a manager approval.
    if (expiredLines.length > 0 && expiredApprover) {
      logActivity(
        'expired_override',
        'sale',
        Number(saleInfo.lastInsertRowid),
        `invoice=${invoiceNo} | items=${expiredLines
          .map((l) => getProduct(l.product_id)?.name ?? `#${l.product_id}`)
          .join(', ')} | approved_by=${expiredApprover.username} | reason=${input.expired_reason ?? ''}`
      );
    }

    const insPay = db.prepare(
      `INSERT INTO payments (sale_id, mode, amount, reference, created_at) VALUES (?, ?, ?, ?, ?)`
    );
    const payRows: Payment[] = [];
    for (const p of payments) {
      insPay.run(saleId, p.mode, p.amount, p.reference ?? null, nowIso);
      payRows.push({ id: 0, sale_id: saleId, mode: p.mode, amount: p.amount, reference: p.reference ?? null, created_at: nowIso });
    }

    if (balance > 0 && input.customer_id) {
      const cust = db.prepare('SELECT id, balance, credit_limit FROM customers WHERE id = ?').get(
        input.customer_id
      ) as { id: number; balance: number; credit_limit: number | null } | undefined;
      if (!cust) throw new Error('Customer not found');
      const limit = cust.credit_limit ?? 0;
      if (limit > 0 && cust.balance + balance > limit) {
        throw new Error(
          `Credit limit exceeded — balance would reach ${(cust.balance + balance).toFixed(2)} (limit ${limit.toFixed(2)})`
        );
      }
      db.prepare('UPDATE customers SET balance = balance + ? WHERE id = ?').run(balance, input.customer_id);
      db.prepare(
        'INSERT INTO customer_transactions (customer_id, sale_id, amount, type, currency_code, exchange_rate, base_amount) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(
        input.customer_id,
        saleId,
        balance,
        'sale',
        currencySnapshot.currency_code,
        currencySnapshot.exchange_rate,
        balance
      );
    }

    // PHASE 3d: the sale is a timeline event, written in the SAME transaction
    // as the sale itself. A later void adds a second, separate event.
    const customerName = input.customer_id
      ? ((db.prepare('SELECT name FROM customers WHERE id = ?').get(input.customer_id) as
          | { name: string }
          | undefined)?.name ?? null)
      : null;
    recordSaleEvent({
      event_type: 'sale',
      sale_id: saleId,
      invoice_no: invoiceNo,
      user_id: getSessionUserId() ?? 1,
      amount: finalTotal,
      reason: input.notes ?? null,
      snapshot: {
        state: 'completed',
        customer_id: input.customer_id ?? null,
        customer_name: customerName,
        payment_mode: payments.map((p) => p.mode).join(', '),
        subtotal: lines.reduce((s, l) => s + l.line_taxable, 0),
        discount_amount,
        tax_amount,
        total: finalTotal,
        bill_discount: input.bill_discount ?? 0,
        discount_type: input.discount_type ?? 'amount',
        discount_source: input.discount_source ?? null,
        customer_discount_amount:
          input.discount_source === 'customer_percent' || input.discount_source === 'customer_fixed'
            ? bill_discount_amount
            : 0,
        lines: lines.map((l) => ({
          product_id: l.product_id,
          qty: l.qty,
          unit_price: l.price,
          line_total: l.line_total,
        })),
      },
      created_at: nowIso,
    });

    db.exec('COMMIT');

    const sale = getSale(saleId);
    if (!sale) throw new Error('Failed to load created sale');
      logActivity(
        'sale_created',
        'sale',
        saleId,
        `${invoiceNo} | total=${finalTotal} | discount=${discount_amount} | paid=${paid} | balance=${balance} | promos=${promoOf.size}`
      );
    return { sale, items: sale.items, payments: payRows, change, balance };
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

/**
 * The amendments of a bill, as the pure chain the calculators understand.
 *
 * Read straight from the table (and never through the amendment service) so
 * `sales.ts` keeps its one-way dependency and the service can use `getSale`
 * without a cycle. A database without the table (an install that has not run
 * migration 089 yet) simply has no amendments.
 */
function saleAmendmentChain(saleId: number): BillAmendRecord[] {
  const db = getDb();
  try {
    const rows = db
      .prepare(
        `SELECT id, sale_id, user_id, reason, kind, before_json, after_json,
                cash_effect, credit_effect, shift_id, created_at
         FROM sale_amendments WHERE sale_id = ? ORDER BY id`
      )
      .all(saleId) as unknown as Array<Record<string, unknown>>;
    const parse = (value: unknown): BillAmendState | null => {
      if (value == null) return null;
      if (typeof value !== 'string') return value as BillAmendState;
      try {
        return JSON.parse(value) as BillAmendState;
      } catch {
        return null;
      }
    };
    return rows.map((r) => ({
      id: Number(r.id),
      saleId: Number(r.sale_id),
      userId: r.user_id == null ? null : Number(r.user_id),
      reason: String(r.reason ?? ''),
      kind: String(r.kind ?? ''),
      before: parse(r.before_json),
      after: parse(r.after_json),
      cashEffect: Number(r.cash_effect ?? 0),
      creditEffect: Number(r.credit_effect ?? 0),
      shiftId: r.shift_id == null ? null : Number(r.shift_id),
      createdAt: String(r.created_at ?? ''),
    }));
  } catch {
    return [];
  }
}

export function getSale(id: number): (Sale & { items: SaleItem[]; payments: Payment[] }) | null {
  const db = getDb();
  const sale = db
    .prepare(
      `SELECT s.*, c.name AS customer_name, c.phone AS customer_phone
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.id = ?`
    )
    .get(id) as unknown as Sale | undefined;
  if (!sale) return null;
  const items = db
    .prepare(
      `SELECT i.*, p.name AS product_name
       FROM sale_items i LEFT JOIN products p ON p.id = i.product_id
       WHERE i.sale_id = ?`
    )
    .all(id) as unknown as SaleItem[];
  const payments = db
    .prepare('SELECT * FROM payments WHERE sale_id = ?')
    .all(id) as unknown as Payment[];
  // An amended bill shows its CURRENT payment split: the original rows are
  // kept untouched (so a closed shift's totals never move), and the last
  // amendment's split is what the bill means now.
  const chain = saleAmendmentChain(id);
  if (chain.length > 0) {
    const original: BillAmendState = {
      invoiceNo: sale.invoice_no,
      total: Number(sale.total_amount ?? 0),
      customerId: sale.customer_id ?? null,
      customerName: (sale as unknown as { customer_name?: string | null }).customer_name ?? null,
      notes: sale.notes ?? null,
      payments: payments.map((p) => ({ mode: p.mode, amount: Number(p.amount ?? 0) })),
      credit: 0,
    };
    const effective = effectiveBillState(original, chain);
    const rows: BillAmendPaymentRow[] = effective.payments;
    return {
      ...sale,
      items,
      payments: rows.map((row, i) => ({
        id: payments[i]?.id ?? 0,
        sale_id: id,
        mode: row.mode,
        amount: row.amount,
        reference: payments[i]?.reference ?? null,
        created_at: payments[i]?.created_at ?? '',
      })),
    };
  }
  return { ...sale, items, payments };
}

/**
 * The two period totals the dashboard's older KPI cards need (Phase E).
 *
 * The dashboard used to pull EVERY sale row of the period into the renderer
 * just to add them up in JavaScript — twice (once for the returns, once for
 * the cash). These two queries do the same arithmetic in the database.
 *
 * `returned` is the total of the returned bills (a negative number; a return
 * is its own negative sale).
 *
 * `cash` is the cash actually COLLECTED in the period: the cash payment rows
 * of the bills that were not voided or returned. (The old card summed the
 * WHOLE bill value of every cash-paid bill, so a bill paid half in cash and
 * half by card showed its full value under "Cash In". The card now shows the
 * cash that really came in.)
 *
 * The cash query is driven by the payments index (`idx_payments_mode_dt`) and
 * only then checks the small set of voided/returned bills — so it never walks
 * every sale.
 */
export interface PeriodCashAndReturns {
  /** The total of the returned bills in the period (negative). */
  returned: number;
  /** The cash collected in the period. */
  cash: number;
}

export function getPeriodCashAndReturns(from: string, to: string): PeriodCashAndReturns {
  const db = getDb();
  const startHour = getBusinessDayStartHour();
  const timezone = getShopTimezone();
  const { where, fromUtc, toUtc } = businessDayWhere(from, to, startHour, timezone, 's.created_at');

  const returned = db
    .prepare(
      `SELECT COALESCE(SUM(s.total_amount), 0) AS t
       FROM sales s
       WHERE s.status = 'returned' AND ${where}`
    )
    .get(fromUtc, toUtc) as { t: number };

  const cash = db
    .prepare(
      `SELECT COALESCE(SUM(p.amount), 0) AS t
       FROM payments p
       WHERE p.mode = 'Cash'
         AND datetime(p.created_at) >= datetime(?) AND datetime(p.created_at) < datetime(?)
         AND p.sale_id NOT IN (SELECT id FROM sales WHERE status IN ('voided', 'returned'))`
    )
    .get(fromUtc, toUtc) as { t: number };

  return { returned: Number(returned?.t) || 0, cash: Number(cash?.t) || 0 };
}

export function listSales(
  from?: string,
  to?: string,
  includeVoided = false,
  customerId?: number,
  userId?: number,
  paymentMode?: string,
  productId?: number,
  minAmount?: number,
  maxAmount?: number,
  saleNo?: string,
  sortBy?: 'date' | 'amount' | 'saleNo',
  sortOrder?: 'asc' | 'desc',
  onlyMySales?: boolean,
  status?: 'completed' | 'voided' | 'held' | 'returned' | 'all',
  useBusinessDayRange = false
): Sale[] {
  const db = getDb();
  let sql = `
    SELECT s.*, c.name AS customer_name, u.username AS cashier_name
    FROM sales s
    LEFT JOIN customers c ON c.id = s.customer_id
    LEFT JOIN users u ON u.id = s.user_id
    WHERE 1=1
  `;
  const params: (string | number)[] = [];

  if (status === 'held') {
    sql = `
      SELECT hb.*, c.name AS customer_name, u.username AS cashier_name
      FROM held_bills hb
      LEFT JOIN customers c ON c.id = hb.customer_id
      LEFT JOIN users u ON u.id = hb.user_id
      WHERE 1=1
    `;
  } else {
    if (!includeVoided && status !== 'voided') {
      sql += " AND s.status != 'voided'";
    }
    if (status === 'voided') {
      sql += " AND s.status = 'voided'";
    }
    if (status === 'returned') {
      sql += " AND s.status = 'returned'";
    } else if (!status || status === 'completed' || status === 'all') {
      // By default show completed sales; 'all' shows everything except held
      // (held bills come from a separate table)
      sql += " AND s.status NOT IN ('voided', 'returned', 'held')";
    }
  }

  if (from && to && useBusinessDayRange) {
    const startHour = getBusinessDayStartHour();
    const timezone = getShopTimezone();
    const { where, fromUtc: fu, toUtc: tu } = businessDayWhere(from, to, startHour, timezone, 's.created_at');
    sql += ' AND ' + where;
    params.push(fu, tu);
  } else {
    if (from) {
      sql += ' AND date(s.created_at) >= date(?)';
      params.push(from);
    }
    if (to) {
      sql += ' AND date(s.created_at) <= date(?)';
      params.push(to);
    }
  }
  if (customerId) {
    sql += ' AND s.customer_id = ?';
    params.push(customerId);
  }
  if (userId) {
    sql += ' AND s.user_id = ?';
    params.push(userId);
  }
  if (paymentMode) {
    sql += ` AND EXISTS (
      SELECT 1 FROM payments p WHERE p.sale_id = s.id AND p.mode = ?
    )`;
    params.push(paymentMode);
  }
  if (productId) {
    sql += ` AND EXISTS (
      SELECT 1 FROM sale_items si WHERE si.sale_id = s.id AND si.product_id = ?
    )`;
    params.push(productId);
  }
  if (minAmount !== undefined) {
    sql += ' AND s.total_amount >= ?';
    params.push(minAmount);
  }
  if (maxAmount !== undefined) {
    sql += ' AND s.total_amount <= ?';
    params.push(maxAmount);
  }
  if (saleNo) {
    sql += ' AND s.invoice_no LIKE ?';
    params.push(`%${saleNo}%`);
  }
  if (onlyMySales) {
    const currentUserId = getSessionUserId();
    if (currentUserId) {
      sql += ' AND s.user_id = ?';
      params.push(currentUserId);
    }
  }
  
  const orderBy = sortBy === 'amount' ? 's.total_amount' : sortBy === 'saleNo' ? 's.invoice_no' : 's.created_at';
  sql += ` ORDER BY ${orderBy} ${sortOrder?.toUpperCase() || 'DESC'}, s.id DESC LIMIT 500`;
  
  return db.prepare(sql).all(...params) as unknown as Sale[];
}

export function voidSale(id: number, reason: string): boolean {
  const db = getDb();
  const sale = getSale(id);
  if (!sale) throw new Error('Sale not found');
  if (sale.status !== 'completed') throw new Error('Only completed sales can be voided');
  const cleanReason = String(reason ?? '').trim();
  if (!cleanReason) throw new Error('A void reason is required');

  db.exec('BEGIN');
  try {
    db.prepare("UPDATE sales SET status = 'voided', notes = ? WHERE id = ?").run(
      (sale.notes ? sale.notes + ' | ' : '') + 'VOID: ' + cleanReason,
      id
    );
    for (const it of sale.items) {
      const batchId = (it as any).batch_id;
      if (batchId) {
        // Restore to specific batch
        db.prepare('UPDATE product_batches SET quantity = quantity + ? WHERE id = ?')
          .run(roundStock(it.qty), batchId);
        db.prepare('UPDATE products SET stock_qty = stock_qty + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
          .run(roundStock(it.qty), it.product_id);
        db.prepare(
          `INSERT INTO stock_movements (product_id, change_qty, reason, ref_type, ref_id, batch_id, user_id, branch_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          it.product_id,
          roundStock(it.qty),
          'Voided sale',
          'sale',
          id,
          batchId,
          getSessionUserId(),
          currentBranchId()
        );
      } else {
        // Legacy: no batch tracking
        recordMovement(it.product_id, it.qty, 'Voided sale', 'sale', id, null, getSessionUserId(), currentBranchId());
      }
    }
    // Release FIFO allocations
    db.prepare(`DELETE FROM fifo_allocations WHERE sale_item_id IN (
      SELECT id FROM sale_items WHERE sale_id = ?
    )`).run(id);
    if (sale.customer_id) {
      const paid = sale.payments.reduce((s, p) => s + p.amount, 0);
      const saleBalance = Math.max(0, sale.total_amount - paid);
      const current = db.prepare('SELECT balance FROM customers WHERE id = ?').get(sale.customer_id) as { balance: number };
      const reverse = Math.min(saleBalance, Math.max(0, current.balance));
      if (reverse > 0) {
        db.prepare('UPDATE customers SET balance = balance - ? WHERE id = ?').run(reverse, sale.customer_id);
        db.prepare(
          'INSERT INTO customer_transactions (customer_id, sale_id, amount, type) VALUES (?, ?, ?, ?)'
        ).run(sale.customer_id, id, -reverse, 'void');
      }
    }
    // PHASE 3d: the void is its own timeline event with the void's timestamp,
    // user and reason — the original sale event is left untouched.
    recordSaleEvent({
      event_type: 'void',
      sale_id: id,
      invoice_no: sale.invoice_no,
      user_id: getSessionUserId() ?? 1,
      amount: -Math.abs(sale.total_amount),
      reason: cleanReason,
      snapshot: {
        state: 'voided',
        original_invoice: sale.invoice_no,
        customer_id: sale.customer_id,
        customer_name: sale.customer_name ?? null,
        total: sale.total_amount,
        lines: sale.items.map((it) => ({
          product_id: it.product_id,
          name: it.product_name ?? null,
          qty: it.qty,
          unit_price: it.unit_price,
          line_total: it.line_total,
        })),
      },
    });

    db.exec('COMMIT');
    logActivity('sale_voided', 'sale', id, `invoice=${sale.invoice_no} | reason=${cleanReason}`);
    return true;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

function heldPayload(data: unknown): unknown {
  if (typeof data === 'string') {
    try {
      return JSON.parse(data);
    } catch {
      return data;
    }
  }
  return data;
}

function heldTotal(data: unknown): number {
  try {
    return Math.abs(Number(summarizeHeldBill(heldPayload(data)).total) || 0);
  } catch {
    return 0;
  }
}

export function holdBill(kind: 'held' | 'quotation', label: string, data: unknown): HeldBill {
  const db = getDb();
  const json = JSON.stringify(data);
  db.exec('BEGIN');
  try {
    const info = db
      .prepare('INSERT INTO held_bills (kind, label, data) VALUES (?, ?, ?)')
      .run(kind, label, json);
    const id = Number(info.lastInsertRowid);
    const heldCreatedAt =
      ((db.prepare('SELECT created_at FROM held_bills WHERE id = ?').get(id) as
        | { created_at: string }
        | undefined)?.created_at) ?? undefined;
    recordSaleEvent({
      event_type: 'hold_created',
      held_bill_id: id,
      invoice_no: `HOLD-${id}`,
      user_id: getSessionUserId() ?? 1,
      amount: heldTotal(data),
      snapshot: { ...(typeof heldPayload(data) === 'object' ? (heldPayload(data) as object) : {}), state: 'open', label },
      created_at: heldCreatedAt,
    });
    db.exec('COMMIT');
    return { id, kind, label, data: json };
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function listHeldBills(kind?: 'held' | 'quotation'): HeldBill[] {
  const db = getDb();
  const params: string[] = [];
  let sql = 'SELECT * FROM held_bills WHERE deleted_at IS NULL';
  if (kind) {
    sql += ' AND kind = ?';
    params.push(kind);
  }
  sql += ' ORDER BY id DESC LIMIT 100';
  return db.prepare(sql).all(...params) as unknown as HeldBill[];
}

export function getHeldBill(id: number): HeldBill | null {
  const db = getDb();
  return (db.prepare('SELECT * FROM held_bills WHERE id = ?').get(id) as unknown as HeldBill | undefined) ?? null;
}

/**
 * Resume is a real timeline event (not just "read the row"): the cashier did
 * something, and the event carries its own timestamp/user.
 */
export function resumeHeldBill(id: number): HeldBill | null {
  const db = getDb();
  const hb = getHeldBill(id);
  if (!hb) return null;
  if (hb.deleted_at) throw new Error('This held bill was deleted');
  db.exec('BEGIN');
  try {
    recordSaleEvent({
      event_type: 'hold_resumed',
      held_bill_id: id,
      invoice_no: `HOLD-${id}`,
      user_id: getSessionUserId() ?? 1,
      amount: 0,
      snapshot: { ...(typeof heldPayload(hb.data) === 'object' ? (heldPayload(hb.data) as object) : {}), state: 'resumed', label: hb.label },
    });
    db.exec('COMMIT');
    return hb;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

/**
 * Soft delete: the row and its payload stay in the database, so the timeline can
 * still show exactly what was deleted and by whom. The list filters it out.
 */
export function deleteHeldBill(id: number, reason?: string): boolean {
  const db = getDb();
  const hb = getHeldBill(id);
  if (!hb) return false;
  if (hb.deleted_at) return false;
  const cleanReason = String(reason ?? '').trim();
  if (!cleanReason) throw new Error('A delete reason is required');

  db.exec('BEGIN');
  try {
    db.prepare("UPDATE held_bills SET deleted_at = datetime('now', 'utc') || 'Z' WHERE id = ? AND deleted_at IS NULL").run(id);
    recordSaleEvent({
      event_type: 'hold_deleted',
      held_bill_id: id,
      invoice_no: `HOLD-${id}`,
      user_id: getSessionUserId() ?? 1,
      amount: -heldTotal(hb.data),
      reason: cleanReason,
      snapshot: {
        ...(typeof heldPayload(hb.data) === 'object' ? (heldPayload(hb.data) as object) : {}),
        state: 'deleted',
        label: hb.label,
        deleted_bill_id: id,
      },
    });
    db.exec('COMMIT');
    return true;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function listCustomers(status?: 'paid' | 'pending' | 'all', from?: string, to?: string): Customer[] {
  const db = getDb();
  let sql = 'SELECT * FROM customers WHERE 1=1';
  const params: (string | number)[] = [];
  
  if (status === 'paid') {
    sql += ' AND balance <= 0';
  } else if (status === 'pending') {
    sql += ' AND balance > 0';
  }
  
  if (from) {
    sql += ' AND date(created_at) >= date(?)';
    params.push(from);
  }
  if (to) {
    sql += ' AND date(created_at) <= date(?)';
    params.push(to);
  }
  
  sql += ' ORDER BY name COLLATE NOCASE';
  return db.prepare(sql).all(...params) as unknown as Customer[];
}

export function createCustomer(name: string, phone?: string, openingBalance = 0): Customer {
  const db = getDb();
  if (typeof openingBalance !== 'number' || !Number.isFinite(openingBalance) || openingBalance < 0) {
    throw new Error('Opening balance must be a valid non-negative amount');
  }
  db.exec('BEGIN');
  try {
    const info = db
      .prepare('INSERT INTO customers (name, phone, balance) VALUES (?, ?, ?)')
      .run(name.trim(), phone?.trim() || null, openingBalance);
    const id = Number(info.lastInsertRowid);
    if (openingBalance > 0) {
      db.prepare(
        'INSERT INTO customer_transactions (customer_id, amount, type, sale_id) VALUES (?, ?, ?, NULL)'
      ).run(id, openingBalance, 'opening_balance');
    }
    db.exec('COMMIT');
    logActivity('customer_created', 'customer', id, `opening_balance=${openingBalance}`);
    // Phase K — the sync uuid (the ID strategy) and the queued operation.
    // Both are harmless while the sync is off.
    assignSyncUuid('customers', id);
    recordEntity('customer', id, 'upsert');
    return {
      id,
      name: name.trim(),
      phone: phone?.trim() || null,
      address: null,
      balance: openingBalance,
    };
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function setCreditLimit(customerId: number, limit: number): Customer {
  const db = getDb();
  if (limit < 0) throw new Error('Limit cannot be negative');
  db.prepare('UPDATE customers SET credit_limit = ? WHERE id = ?').run(limit, customerId);
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId) as unknown as Customer;
}

export interface CustomerTransaction {
  id: number;
  customer_id: number;
  sale_id: number | null;
  payment_id: number | null;
  amount: number;
  type: string;
  created_at?: string;
  running: number;
}

export function customerLedger(customerId: number): CustomerTransaction[] {
  const db = getDb();
  return db
    .prepare(
      `SELECT id, customer_id, sale_id, payment_id, amount, type, created_at,
              SUM(amount) OVER (ORDER BY id) AS running
       FROM customer_transactions
       WHERE customer_id = ?
       ORDER BY id`
    )
    .all(customerId) as unknown as CustomerTransaction[];
}

export function receivePayment(customerId: number, amount: number, mode: string, note?: string): Customer {
  const db = getDb();
  const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId) as
    | (Customer & { id: number })
    | undefined;
  if (!cust) throw new Error('Customer not found');
  if (amount <= 0) throw new Error('Payment amount must be positive');
  if (amount > cust.balance) throw new Error(`Amount exceeds outstanding balance (${cust.balance})`);

  db.exec('BEGIN');
  try {
    db.prepare(
      'INSERT INTO customer_transactions (customer_id, amount, type, sale_id) VALUES (?, ?, ?, NULL)'
    ).run(customerId, -amount, `payment:${mode}` + (note ? `:${note}` : ''));
    db.prepare('UPDATE customers SET balance = balance - ? WHERE id = ?').run(amount, customerId);
    db.exec('COMMIT');
    logActivity('payment_received', 'customer', customerId, `amount=${amount} | mode=${mode}${note ? ' | note=' + note : ''}`);
    const updated = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId) as unknown as Customer;
    return updated;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}