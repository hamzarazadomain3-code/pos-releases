#!/usr/bin/env node
/**
 * Phase 6, M6.C — the PAYMENT OUT (paying a supplier what the shop owes).
 *
 * The suite runs the REAL services against a throwaway database and asserts the
 * rules a payment-out has to hold:
 *
 *   1. the supplier's payable drops by exactly what was paid;
 *   2. the money lands in TWO ledgers that agree — the supplier's own ledger
 *      (`supplier_transactions`) and the ONE payments table
 *      (`ref_type = 'payment_out'`, and NO sale);
 *   3. a CASH payment leaves the drawer (the shift's expected cash drops by
 *      exactly the amount) — the OLD service forgot the shift id, so the drawer
 *      never heard about the money;
 *   4. a BANK payment does NOT touch the drawer;
 *   5. a cash payment without an open shift is refused;
 *   6. paying more than the supplier is owed is refused;
 *   7. the permission is checked in the SERVICE (a cashier is refused);
 *   8. the OLD `purchases.paySupplier` now tells the drawer too — there is ONE
 *      rule, not two.
 *
 * Usage (after `npm run build:main`):
 *   npx electron scripts/test_paymentOut.cjs
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-payment-out-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'payment-out-test.db');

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
  const paymentOut = require('../dist/main/services/paymentOut.js');
  const shifts = require('../dist/main/services/shifts.js');
  const auth = require('../dist/main/services/auth.js');
  const settings = require('../dist/main/services/settings.js');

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

  /* ── the fixture ────────────────────────────────────────────────────────── */
  section('the fixture - a supplier the shop owes 1000 to');

  const supplier = purchases.createSupplier('M6 Payable Supplier', '0300-5555555', 'Lahore');
  const product = inventory.createProduct({
    name: 'M6 Paid Item',
    sku: 'M6-PI',
    barcode: '9400000000001',
    cost_price: 100,
    sale_price: 150,
    low_stock_threshold: 5,
    tax_rate: 0,
  });

  const shift = shifts.openShift(1000);
  const shiftId = shift.id;

  const po = purchases.createPurchaseOrder(
    supplier.id,
    [{ product_id: product.id, qty: 10, unit_cost: 100 }],
    { status: 'ordered' }
  );
  purchases.receivePurchaseOrder(po.id);

  const balanceOf = (id) =>
    Number((db.prepare('SELECT balance FROM suppliers WHERE id = ?').get(id) || {}).balance || 0);
  const expectedOf = () => shifts.shiftTotals(shiftId).expected;

  check('the supplier is owed 1000', near(balanceOf(supplier.id), 1000), String(balanceOf(supplier.id)));
  check('the drawer starts at the opening cash', near(expectedOf(), 1000), String(expectedOf()));

  /* ── 1. a cash payment-out ──────────────────────────────────────────────── */
  section('1 - a cash payment-out');

  const paid = paymentOut.recordPaymentOut({
    supplier_id: supplier.id,
    amount: 400,
    mode: 'Cash',
    note: 'Cheque 123',
  });

  check('the payment was recorded', paid.id > 0, String(paid.id));
  check('the supplier payable dropped by 400', near(balanceOf(supplier.id), 600), String(balanceOf(supplier.id)));

  const ledgerRow = db
    .prepare("SELECT * FROM supplier_transactions WHERE type LIKE 'payment:cash%' ORDER BY id DESC LIMIT 1")
    .get();
  check('the supplier ledger has the payment row', !!ledgerRow, JSON.stringify(ledgerRow));
  check('the ledger row is NEGATIVE 400', ledgerRow && near(ledgerRow.amount, -400), ledgerRow && String(ledgerRow.amount));
  check('the ledger row carries the SHIFT', ledgerRow && Number(ledgerRow.shift_id) === shiftId, ledgerRow && String(ledgerRow.shift_id));
  check('the ledger row keeps the note', ledgerRow && /Cheque 123/.test(ledgerRow.type), ledgerRow && ledgerRow.type);

  const payRow = db
    .prepare("SELECT * FROM payments WHERE ref_type = 'payment_out' ORDER BY id DESC LIMIT 1")
    .get();
  check('the ONE payments table has the row', !!payRow, JSON.stringify(payRow));
  check('the payment row has NO sale', payRow && payRow.sale_id === null, payRow && String(payRow.sale_id));
  check('the payment row is 400', payRow && near(payRow.amount, 400), payRow && String(payRow.amount));
  check('the payment row points at the supplier', payRow && Number(payRow.ref_id) === supplier.id, payRow && String(payRow.ref_id));
  check('the payment row carries the shift', payRow && Number(payRow.shift_id) === shiftId, payRow && String(payRow.shift_id));

  check(
    'the CASH LEFT THE DRAWER (the expected cash dropped by 400)',
    near(expectedOf(), 600),
    String(expectedOf())
  );

  /* ── 2. a bank payment does NOT touch the drawer ────────────────────────── */
  section('2 - a bank payment does not touch the drawer');

  const bank = paymentOut.recordPaymentOut({
    supplier_id: supplier.id,
    amount: 200,
    mode: 'Bank',
    reference: 'IBAN 123',
  });
  check('the bank payment was recorded', bank.id > 0, String(bank.id));
  check('the supplier payable dropped by 200', near(balanceOf(supplier.id), 400), String(balanceOf(supplier.id)));
  check(
    'the drawer did NOT move for the bank payment',
    near(expectedOf(), 600),
    String(expectedOf())
  );
  const bankRow = db
    .prepare("SELECT * FROM payments WHERE ref_type = 'payment_out' AND LOWER(mode) = 'bank'")
    .get();
  check('the bank payment has no shift (it never touched the drawer)', bankRow && bankRow.shift_id === null, bankRow && String(bankRow.shift_id));

  /* ── 3. the guards ──────────────────────────────────────────────────────── */
  section('3 - the guards');

  let tooMuch = null;
  try {
    paymentOut.recordPaymentOut({ supplier_id: supplier.id, amount: 5000, mode: 'Cash' });
  } catch (e) {
    tooMuch = e;
  }
  check('paying more than the supplier is owed is refused', !!tooMuch, tooMuch ? tooMuch.message : 'no error');
  check(
    'the refusal names the outstanding balance',
    !!tooMuch && /exceeds outstanding balance/.test(tooMuch.message),
    tooMuch ? tooMuch.message : ''
  );
  check('the balance did not move', near(balanceOf(supplier.id), 400), String(balanceOf(supplier.id)));

  let zero = null;
  try {
    paymentOut.recordPaymentOut({ supplier_id: supplier.id, amount: 0, mode: 'Cash' });
  } catch (e) {
    zero = e;
  }
  check('paying zero is refused', !!zero, zero ? zero.message : 'no error');

  let noSupplier = null;
  try {
    paymentOut.recordPaymentOut({ supplier_id: 999999, amount: 10, mode: 'Cash' });
  } catch (e) {
    noSupplier = e;
  }
  check('paying an unknown supplier is refused', !!noSupplier, noSupplier ? noSupplier.message : 'no error');

  /* ── 4. the permission ──────────────────────────────────────────────────── */
  section('4 - the permission is checked in the SERVICE');

  auth.setSessionUser(cashierId);
  let cashierError = null;
  try {
    paymentOut.recordPaymentOut({ supplier_id: supplier.id, amount: 10, mode: 'Cash' });
  } catch (e) {
    cashierError = e;
  }
  check('a cashier cannot pay a supplier', !!cashierError, cashierError ? cashierError.message : 'no error');
  check(
    'the refusal names the permission',
    !!cashierError && /permission/i.test(cashierError.message),
    cashierError ? cashierError.message : ''
  );
  check('the balance did not move for the cashier', near(balanceOf(supplier.id), 400), String(balanceOf(supplier.id)));
  auth.setSessionUser(managerId);

  /* ── 5. the list ────────────────────────────────────────────────────────── */
  section('5 - the payments can be listed');

  const list = paymentOut.listSupplierPayments(supplier.id);
  check('the supplier has 2 payments', list.length === 2, String(list.length));
  check('the newest is first', list[0].mode === 'Bank', list[0].mode);
  check('the list carries the amounts', list.some((p) => near(p.amount, 400)), JSON.stringify(list.map((p) => p.amount)));

  /* ── 6. the OLD paySupplier tells the drawer too ────────────────────────── */
  section('6 - the old paySupplier now tells the drawer as well');

  const beforeLegacy = expectedOf();
  purchases.paySupplier(supplier.id, 100, 'Cash', 'legacy path');
  check('the legacy path paid the supplier', near(balanceOf(supplier.id), 300), String(balanceOf(supplier.id)));
  check(
    'the legacy path moved the drawer by 100 (ONE rule, not two)',
    near(expectedOf(), beforeLegacy - 100),
    `${beforeLegacy} -> ${expectedOf()}`
  );
  const legacyPayRow = db
    .prepare("SELECT * FROM payments WHERE ref_type = 'payment_out' AND amount = 100")
    .get();
  check('the legacy path wrote the payments row too', !!legacyPayRow, JSON.stringify(legacyPayRow));
  check('the legacy row carries the shift', legacyPayRow && legacyPayRow.shift_id != null, legacyPayRow && String(legacyPayRow.shift_id));

  /* ── 7. a cash payment without an open shift ────────────────────────────── */
  section('7 - a cash payment without an open shift is refused');

  shifts.closeShift(shiftId, 600);
  check('the shift is closed', shifts.currentShift() === null, 'still open');

  let noShift = null;
  try {
    paymentOut.recordPaymentOut({ supplier_id: supplier.id, amount: 10, mode: 'Cash' });
  } catch (e) {
    noShift = e;
  }
  check('the cash payment is refused', !!noShift, noShift ? noShift.message : 'no error');
  check(
    'the refusal asks for an open shift',
    !!noShift && /shift/i.test(noShift.message),
    noShift ? noShift.message : ''
  );
  check('the balance did not move', near(balanceOf(supplier.id), 300), String(balanceOf(supplier.id)));

  // A bank payment does not need a shift.
  const bankNoShift = paymentOut.recordPaymentOut({
    supplier_id: supplier.id,
    amount: 50,
    mode: 'Bank',
  });
  check('a bank payment works without a shift', bankNoShift.id > 0, String(bankNoShift.id));
  check('the balance dropped by 50', near(balanceOf(supplier.id), 250), String(balanceOf(supplier.id)));

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All payment-out checks passed.');
  app.exit(0);
}

run().catch((e) => {
  console.error('payment out suite crashed:', e);
  app.exit(1);
});
