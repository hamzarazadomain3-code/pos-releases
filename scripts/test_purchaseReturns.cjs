#!/usr/bin/env node
/**
 * Phase 6, M6.C — the PURCHASE RETURN.
 *
 * The suite runs the REAL services against a throwaway database and asserts the
 * rules a purchase return has to hold:
 *
 *   1. the received counter is read through the ONE expression the app uses
 *      (`RECEIVED_QTY_SQL`) — a row written before migration 064 still knows
 *      how much was received;
 *   2. you can NEVER return more than was received (the over-return is refused
 *      and the stock is not touched);
 *   3. the stock comes off the shelf over the real FIFO engine (the batch goes
 *      down with it);
 *   4. the supplier's payable drops by the returned amount;
 *   5. the refund lands in the ONE payments table with `ref_type =
 *      'purchase_return'` and a cash refund joins the drawer's expected cash;
 *   6. the ledger shows the return in its OWN bucket ('purchase return');
 *   7. a pack product is returned in PACKS (1 carton = 12 pieces);
 *   8. the permission is checked in the SERVICE (a cashier is refused).
 *
 * Usage (after `npm run build:main`):
 *   npx electron scripts/test_purchaseReturns.cjs
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-purchase-returns-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'purchase-returns-test.db');

let checks = 0;
let failures = 0;

function check(name, condition, detail) {
  checks++;
  if (!condition) failures++;
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}${detail ? ' -- ' + detail : ''}`);
  return condition;
}

function section(title) {
  console.log(`\n=== ${title} ===`);
}

const near = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-6;

async function run() {
  const { initDatabase, getDb } = require('../dist/main/db.js');
  await initDatabase();
  const db = getDb();

  const inventory = require('../dist/main/services/inventory.js');
  const purchases = require('../dist/main/services/purchases.js');
  const returns = require('../dist/main/services/purchaseReturns.js');
  const shifts = require('../dist/main/services/shifts.js');
  const auth = require('../dist/main/services/auth.js');
  const settings = require('../dist/main/services/settings.js');
  const stockLedger = require('../dist/main/services/stockLedger.js');

  settings.setSetting('license_lifetime', '1');
  settings.setSetting('license_expires', '2099-12-31');
  auth.setSessionUser(1);

  const ensureUser = (username, role, pin, password) => {
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existing) return existing.id;
    return auth.createUser({ username, role, pin, password }).id;
  };
  const cashierId = ensureUser('m6_cashier', 'cashier', '4321');
  const managerId = ensureUser('m6_manager', 'manager', undefined, 'Manager123');
  auth.setSessionUser(managerId);

  try {
    shifts.openShift(1000);
  } catch {
    /* a shift may already be open */
  }

  /* ── the fixture ────────────────────────────────────────────────────────── */
  section('the fixture - a supplier, two products and a received purchase order');

  const supplier = purchases.createSupplier('M6 Return Supplier', '0300-3333333', 'Lahore');
  const otherSupplier = purchases.createSupplier('M6 Other Supplier', '0300-4444444', 'Karachi');

  const biscuit = inventory.createProduct({
    name: 'M6 Biscuit',
    sku: 'M6-BIS',
    barcode: '9300000000001',
    cost_price: 20,
    sale_price: 30,
    low_stock_threshold: 5,
    tax_rate: 0,
  });

  // A product bought in CARTONS (1 carton = 12 pieces).
  const oil = inventory.createProduct({
    name: 'M6 Oil',
    sku: 'M6-OIL',
    barcode: '9300000000002',
    cost_price: 1200,
    sale_price: 1500,
    low_stock_threshold: 5,
    tax_rate: 0,
    units: [
      { level: 0, name: 'Piece', quantity_in_base_units: 1, is_base: true, price: null, barcode: null },
      { level: 1, name: 'Carton', quantity_in_base_units: 12, is_base: false, price: null, barcode: null },
    ],
  });

  const po = purchases.createPurchaseOrder(
    supplier.id,
    [
      { product_id: biscuit.id, qty: 10, unit_cost: 20 },
      { product_id: oil.id, qty: 2, unit_cost: 1100, units_in_base: 12, unit_name: 'Carton' },
    ],
    { status: 'ordered' }
  );
  const received = purchases.receivePurchaseOrder(po.id);
  check('the purchase order was received', received.status === 'received', received.status);

  const poFull = purchases.getPurchaseOrder(po.id);
  const biscuitLine = poFull.items.find((i) => i.product_id === biscuit.id);
  const oilLine = poFull.items.find((i) => i.product_id === oil.id);

  const stockOf = (id) => Number(inventory.getProduct(id).stock_qty);
  const balanceOf = (id) =>
    Number((db.prepare('SELECT balance FROM suppliers WHERE id = ?').get(id) || {}).balance || 0);
  const batchOf = (productId) =>
    db.prepare('SELECT * FROM product_batches WHERE product_id = ? ORDER BY id').all(productId);

  check('the biscuit is on the shelf (10 pieces)', near(stockOf(biscuit.id), 10), String(stockOf(biscuit.id)));
  check('the oil is on the shelf (2 cartons = 24 pieces)', near(stockOf(oil.id), 24), String(stockOf(oil.id)));
  check('the supplier is owed the order total', near(balanceOf(supplier.id), 10 * 20 + 2 * 1100), String(balanceOf(supplier.id)));

  /* ── 1. the received counter ────────────────────────────────────────────── */
  section('1 - the received counter is read through the ONE expression');

  check(
    'the biscuit line can return all 10',
    near(returns.returnableQty(biscuitLine.id), 10),
    String(returns.returnableQty(biscuitLine.id))
  );
  check(
    'the oil line can return all 2 cartons',
    near(returns.returnableQty(oilLine.id), 2),
    String(returns.returnableQty(oilLine.id))
  );

  // The LEGACY shape: a row written before migration 064 carries the truth
  // only in `quantity_received`. A plain COALESCE would read 0 here and would
  // tell the owner that nothing can be returned while the goods are on the
  // shelf.
  db.prepare(
    'UPDATE purchase_items SET received_qty = 0, quantity_received = ? WHERE id = ?'
  ).run(10, biscuitLine.id);
  check(
    'a legacy row (received_qty = 0) still knows what was received',
    near(returns.returnableQty(biscuitLine.id), 10),
    String(returns.returnableQty(biscuitLine.id))
  );
  // put it back
  db.prepare(
    'UPDATE purchase_items SET received_qty = ?, quantity_received = ? WHERE id = ?'
  ).run(10, 10, biscuitLine.id);

  /* ── 2. the over-return is refused ──────────────────────────────────────── */
  section('2 - you can never return more than was received');

  let overError = null;
  try {
    returns.createPurchaseReturn({
      supplier_id: supplier.id,
      purchase_order_id: po.id,
      lines: [{ purchase_item_id: biscuitLine.id, qty: 11 }],
    });
  } catch (e) {
    overError = e;
  }
  check('returning 11 of 10 is refused', !!overError, overError ? overError.message : 'no error');
  check(
    'the refusal names the returnable quantity',
    !!overError && /only 10/.test(overError.message),
    overError ? overError.message : ''
  );
  check('the stock did not move', near(stockOf(biscuit.id), 10), String(stockOf(biscuit.id)));
  check('the supplier balance did not move', near(balanceOf(supplier.id), 2400), String(balanceOf(supplier.id)));
  check(
    'no return row was written',
    Number((db.prepare('SELECT COUNT(*) AS c FROM purchase_returns').get() || {}).c || 0) === 0
  );

  // A line from another supplier is refused too.
  let wrongSupplier = null;
  try {
    returns.createPurchaseReturn({
      supplier_id: otherSupplier.id,
      purchase_order_id: po.id,
      lines: [{ purchase_item_id: biscuitLine.id, qty: 1 }],
    });
  } catch (e) {
    wrongSupplier = e;
  }
  check("a line of another supplier is refused", !!wrongSupplier, wrongSupplier ? wrongSupplier.message : 'no error');
  check('the other supplier was not charged', near(balanceOf(otherSupplier.id), 0), String(balanceOf(otherSupplier.id)));

  /* ── 3. a valid return ──────────────────────────────────────────────────── */
  section('3 - a valid return takes the goods off the shelf');

  const return1 = returns.createPurchaseReturn({
    supplier_id: supplier.id,
    purchase_order_id: po.id,
    lines: [{ purchase_item_id: biscuitLine.id, qty: 4 }],
    reason: 'Damaged in the shop',
    refund_mode: 'Cash',
    refund_amount: 80,
  });

  check('the return row was written', return1.id > 0, String(return1.id));
  check('the return has an invoice number', /^PRET-/.test(return1.invoice_no || ''), return1.invoice_no);
  check('the return total is 4 x 20 = 80', near(return1.total, 80), String(return1.total));
  check('the return has one line', return1.items.length === 1, String(return1.items.length));
  check('the line keeps the cost price', near(return1.items[0].cost_price, 20), String(return1.items[0].cost_price));

  check('the stock dropped by 4', near(stockOf(biscuit.id), 6), String(stockOf(biscuit.id)));
  const biscuitBatches = batchOf(biscuit.id);
  check(
    'the batch went down with the stock',
    biscuitBatches.every((b) => near(b.quantity, 6)),
    JSON.stringify(biscuitBatches.map((b) => b.quantity))
  );
  check('the supplier payable dropped by 80', near(balanceOf(supplier.id), 2320), String(balanceOf(supplier.id)));

  const movement = db
    .prepare(
      `SELECT * FROM stock_movements WHERE product_id = ? AND reason = 'Purchase return' ORDER BY id DESC LIMIT 1`
    )
    .get(biscuit.id);
  check('the ledger row is a NEGATIVE 4', movement && near(movement.change_qty, -4), JSON.stringify(movement));
  check('the ledger row points at the purchase ref', movement && movement.ref_type === 'purchase', movement && movement.ref_type);

  const ledgerRow = db
    .prepare('SELECT type FROM supplier_transactions WHERE purchase_order_id = ? AND type = ?')
    .get(po.id, 'purchase_return');
  check('the supplier ledger has the return row', !!ledgerRow, JSON.stringify(ledgerRow));

  /* ── 4. the ledger bucket ───────────────────────────────────────────────── */
  section("4 - the ledger shows the return in its OWN bucket");

  const ledger = stockLedger.getStockLedger({ productId: biscuit.id, pageSize: 500 });
  check(
    'the purchase-return bucket holds the returned 4',
    near(ledger.kpis.purchase_return, -4),
    String(ledger.kpis.purchase_return)
  );
  check(
    'the purchases bucket still holds the 10 that came in',
    near(ledger.kpis.purchase, 10),
    String(ledger.kpis.purchase)
  );
  check('the current stock is 6', near(ledger.kpis.current, 6), String(ledger.kpis.current));

  /* ── 5. the refund ──────────────────────────────────────────────────────── */
  section('5 - the refund lands in the ONE payments table and the drawer');

  const refundRow = db
    .prepare("SELECT * FROM payments WHERE ref_type = 'purchase_return'")
    .get();
  check('the refund is a payments row', !!refundRow, JSON.stringify(refundRow));
  check('the refund has NO sale (a supplier refund is not a bill)', refundRow && refundRow.sale_id === null, refundRow && String(refundRow.sale_id));
  check('the refund is 80', refundRow && near(refundRow.amount, 80), refundRow && String(refundRow.amount));
  check('the refund is in cash', refundRow && String(refundRow.mode).toLowerCase() === 'cash', refundRow && refundRow.mode);
  check('the refund points at the return', refundRow && Number(refundRow.ref_id) === return1.id, refundRow && String(refundRow.ref_id));
  check('the refund carries the shift (the drawer has to know)', refundRow && refundRow.shift_id != null, refundRow && String(refundRow.shift_id));

  const totals = shifts.shiftTotals(shiftIdOf(db));
  check(
    'the cash refund RAISED the drawer by 80',
    near(totals.expected, 1080),
    String(totals.expected)
  );

  /* ── 6. the second return is capped by what is left ─────────────────────── */
  section('6 - the second return is capped by what is left');

  let over2 = null;
  try {
    returns.createPurchaseReturn({
      supplier_id: supplier.id,
      purchase_order_id: po.id,
      lines: [{ purchase_item_id: biscuitLine.id, qty: 7 }],
    });
  } catch (e) {
    over2 = e;
  }
  check('returning 7 of the 6 that are left is refused', !!over2, over2 ? over2.message : 'no error');
  check(
    'the refusal names the 6 that are left',
    !!over2 && /only 6/.test(over2.message),
    over2 ? over2.message : ''
  );
  check('the stock still did not move', near(stockOf(biscuit.id), 6), String(stockOf(biscuit.id)));

  const return2 = returns.createPurchaseReturn({
    supplier_id: supplier.id,
    purchase_order_id: po.id,
    lines: [{ purchase_item_id: biscuitLine.id, qty: 6 }],
  });
  check('the remaining 6 can be returned', near(return2.total, 120), String(return2.total));
  check('the stock is now 0', near(stockOf(biscuit.id), 0), String(stockOf(biscuit.id)));
  check('nothing is returnable any more', near(returns.returnableQty(biscuitLine.id), 0), String(returns.returnableQty(biscuitLine.id)));

  /* ── 7. the pack product ────────────────────────────────────────────────── */
  section('7 - a pack product is returned in PACKS');

  const oilStockBefore = stockOf(oil.id);
  const return3 = returns.createPurchaseReturn({
    supplier_id: supplier.id,
    purchase_order_id: po.id,
    lines: [{ purchase_item_id: oilLine.id, qty: 1 }],
  });
  check('the return of 1 carton is 1100', near(return3.total, 1100), String(return3.total));
  check(
    'the shelf lost 12 PIECES (the pack conversion)',
    near(stockOf(oil.id), oilStockBefore - 12),
    `${oilStockBefore} -> ${stockOf(oil.id)}`
  );
  const oilMovement = db
    .prepare(
      "SELECT * FROM stock_movements WHERE product_id = ? AND reason = 'Purchase return' ORDER BY id DESC LIMIT 1"
    )
    .get(oil.id);
  check('the ledger row is -12 (base units)', oilMovement && near(oilMovement.change_qty, -12), oilMovement && String(oilMovement.change_qty));

  /* ── 8. the permission ──────────────────────────────────────────────────── */
  section('8 - the permission is checked in the SERVICE');

  auth.setSessionUser(cashierId);
  let cashierError = null;
  try {
    returns.createPurchaseReturn({
      supplier_id: supplier.id,
      purchase_order_id: po.id,
      lines: [{ purchase_item_id: oilLine.id, qty: 1 }],
    });
  } catch (e) {
    cashierError = e;
  }
  check('a cashier cannot create a purchase return', !!cashierError, cashierError ? cashierError.message : 'no error');
  check(
    'the refusal names the permission',
    !!cashierError && /permission/i.test(cashierError.message),
    cashierError ? cashierError.message : ''
  );
  check('the stock did not move for the cashier', near(stockOf(oil.id), 12), String(stockOf(oil.id)));
  auth.setSessionUser(managerId);

  /* ── 9. the list + the get ──────────────────────────────────────────────── */
  section('9 - the returns can be listed and read back');

  const list = returns.listPurchaseReturns(supplier.id);
  check('the supplier has 3 returns', list.length === 3, String(list.length));
  check('the newest return is first', list[0].id === return3.id, String(list[0].id));
  const one = returns.getPurchaseReturn(return1.id);
  check('a return can be read back', !!one && one.id === return1.id, one ? String(one.id) : 'null');
  check('the read-back carries the reason', one && one.reason === 'Damaged in the shop', one ? one.reason : '');
  check('the read-back carries the supplier name', one && one.supplier_name === 'M6 Return Supplier', one ? one.supplier_name : '');
  check('the read-back carries the product name', one && one.items[0].product_name === 'M6 Biscuit', one ? one.items[0].product_name : '');

  const lines = returns.returnableLines(po.id, supplier.id);
  check('the returnable lines list what is left', lines.length >= 1, String(lines.length));
  check(
    'the biscuit line has nothing left to return',
    lines.every((l) => l.purchase_item_id !== biscuitLine.id || near(l.returnable_qty, 0)),
    JSON.stringify(lines.map((l) => [l.purchase_item_id, l.returnable_qty]))
  );

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All purchase-return checks passed.');
  app.exit(0);
}

/** The shift the suite opened (the drawer maths needs its id). */
function shiftIdOf(db) {
  const row = db.prepare('SELECT id FROM shifts ORDER BY id DESC LIMIT 1').get();
  return Number(row?.id || 0);
}

run().catch((e) => {
  console.error('purchase return suite crashed:', e);
  app.exit(1);
});
