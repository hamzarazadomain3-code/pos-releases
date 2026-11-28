#!/usr/bin/env node
/**
 * Phase 6, M6.C — the BULK PAYMENT IN (collecting from a whole AREA).
 *
 * The suite runs the REAL services against a throwaway database and asserts the
 * rules a collection round has to hold:
 *
 *   1. the AREA is a master and a customer is linked to it (`customers.area_id`);
 *   2. the shop's OWN free-text `customers.area` names are back-filled into the
 *      master, so the owner does not have to type them again;
 *   3. ONE payment mode applies to the whole round;
 *   4. the amount is CAPPED at what each customer actually owes — a round can
 *      never take more money than the ledger says is there;
 *   5. every collection lands in the customer's own ledger AND in the ONE
 *      payments table (`ref_type = 'payment_in'`), and the customer's balance
 *      drops by exactly what was collected;
 *   6. the round is saved under ONE NAME (the batch) with its items;
 *   7. the cash that came back joins the drawer's expected cash;
 *   8. the whole round is ONE transaction — a failure leaves every balance
 *      exactly where it was.
 *
 * Usage (after `npm run build:main`):
 *   npx electron scripts/test_bulkPaymentIn.cjs
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-bulk-payment-in-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'bulk-payment-in-test.db');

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

  const customers = require('../dist/main/services/customers.js');
  const paymentIn = require('../dist/main/services/paymentIn.js').paymentIn;
  const shifts = require('../dist/main/services/shifts.js');
  const auth = require('../dist/main/services/auth.js');
  const settings = require('../dist/main/services/settings.js');

  settings.setSetting('license_lifetime', '1');
  settings.setSetting('license_expires', '2099-12-31');
  auth.setSessionUser(1);

  const shift = shifts.openShift(1000);
  const shiftId = shift.id;
  const expectedOf = () => shifts.shiftTotals(shiftId).expected;

  const balanceOf = (id) =>
    Number((db.prepare('SELECT balance FROM customers WHERE id = ?').get(id) || {}).balance || 0);

  const makeCustomer = (name, balance, area) => {
    const res = customers.saveCustomer({
      name,
      phone: '0300-' + String(1000000 + Math.floor(Math.random() * 8999999)),
      opening_balance: balance,
      area: area ?? null,
    });
    if (!res.ok) throw new Error('could not create the customer: ' + res.message);
    return res.customer.id;
  };

  /* ── 1. the area master ─────────────────────────────────────────────────── */
  section('1 - the area master');

  const modelTown = paymentIn.createArea('Model Town');
  check('the area was created', modelTown.id > 0, String(modelTown.id));
  check('the area starts empty', modelTown.customer_count === 0, String(modelTown.customer_count));

  let dupe = null;
  try {
    paymentIn.createArea('model town');
  } catch (e) {
    dupe = e;
  }
  check('the same area cannot be created twice', !!dupe, dupe ? dupe.message : 'no error');

  let empty = null;
  try {
    paymentIn.createArea('   ');
  } catch (e) {
    empty = e;
  }
  check('an area needs a name', !!empty, empty ? empty.message : 'no error');

  const renamed = paymentIn.renameArea(modelTown.id, 'Model Town North');
  check('the area can be renamed', renamed.name === 'Model Town North', renamed.name);

  /* ── 2. the customers ───────────────────────────────────────────────────── */
  section('2 - the customers of an area');

  const ali = makeCustomer('Ali', 500, 'Model Town North');
  const sana = makeCustomer('Sana', 300, 'Model Town North');
  const kashif = makeCustomer('Kashif', 0, 'Model Town North');
  const outsider = makeCustomer('Outside', 900, 'Gulberg');

  check('Ali has an opening balance of 500', near(balanceOf(ali), 500), String(balanceOf(ali)));
  check(
    "the opening balance is a REAL ledger row (type 'opening_balance')",
    !!db
      .prepare("SELECT id FROM customer_transactions WHERE customer_id = ? AND type = 'opening_balance'")
      .get(ali),
    'no row'
  );

  paymentIn.setCustomerArea(ali, modelTown.id);
  paymentIn.setCustomerArea(sana, modelTown.id);
  paymentIn.setCustomerArea(kashif, modelTown.id);

  const areaCustomers = paymentIn.listAreaCustomers(modelTown.id);
  check('the area has 3 customers', areaCustomers.length === 3, String(areaCustomers.length));
  check(
    'the area outstanding is 800',
    near(areaCustomers.reduce((s, c) => s + c.balance, 0), 800),
    String(areaCustomers.reduce((s, c) => s + c.balance, 0))
  );
  check('the customer with nothing to pay is still listed', areaCustomers.some((c) => c.customer_id === kashif), 'missing');

  const areas = paymentIn.listAreas();
  const areaRow = areas.find((a) => a.id === modelTown.id);
  check('the area master counts its customers', areaRow && areaRow.customer_count === 3, areaRow && String(areaRow.customer_count));
  check('the area master totals what they owe', areaRow && near(areaRow.total_outstanding, 800), areaRow && String(areaRow.total_outstanding));

  let deleteLinked = null;
  try {
    paymentIn.deleteArea(modelTown.id);
  } catch (e) {
    deleteLinked = e;
  }
  check('an area with customers cannot be deleted', !!deleteLinked, deleteLinked ? deleteLinked.message : 'no error');

  /* ── 3. the back-fill of the shop's own area names ─────────────────────── */
  section('3 - the shop\'s own area names become the master');

  // "Gulberg" was typed in the customer's own free-text `area` column. The
  // migration turns those names into areas and links the customers.
  const migration = require(path.join(PROJECT_ROOT, 'migrations', '093_purchase_returns.js'));
  const gulbergBefore = db.prepare('SELECT area, area_id FROM customers WHERE id = ?').get(outsider);
  check('the customer carries the free-text area', gulbergBefore.area === 'Gulberg', JSON.stringify(gulbergBefore));
  migration.up(db);
  const gulbergAfter = db.prepare('SELECT area, area_id FROM customers WHERE id = ?').get(outsider);
  check('the customer is now linked to an area', gulbergAfter.area_id != null, JSON.stringify(gulbergAfter));
  const gulberg = db.prepare('SELECT id, name FROM areas WHERE name = ? COLLATE NOCASE').get('Gulberg');
  check('the area master has "Gulberg"', !!gulberg, JSON.stringify(gulberg));
  check(
    'the customer is linked to THAT area',
    gulberg && Number(gulbergAfter.area_id) === Number(gulberg.id),
    JSON.stringify({ area_id: gulbergAfter.area_id, gulberg })
  );
  check('the owner\'s own free-text area was not touched', gulbergAfter.area === 'Gulberg', gulbergAfter.area);

  /* ── 4. the bulk round ──────────────────────────────────────────────────── */
  section('4 - a bulk round moves every ledger');

  const drawerBefore = expectedOf();
  const round = paymentIn.collect({
    area_id: modelTown.id,
    mode: 'Cash',
    amount: 'full',
    name: 'Tuesday round',
  });

  check('the round has a batch', round.batch_id > 0, String(round.batch_id));
  check('the round has the name the owner gave', round.name === 'Tuesday round', round.name);
  check('the round collected 800', near(round.total_amount, 800), String(round.total_amount));
  check('the round collected from 2 customers (the one with nothing was skipped)', round.customer_count === 2, String(round.customer_count));
  check('the round carries the shift (the drawer has to know)', round.shift_id === shiftId, String(round.shift_id));

  check("Ali's balance is 0", near(balanceOf(ali), 0), String(balanceOf(ali)));
  check("Sana's balance is 0", near(balanceOf(sana), 0), String(balanceOf(sana)));
  check("Kashif's balance is still 0", near(balanceOf(kashif), 0), String(balanceOf(kashif)));
  check('the customer outside the area was NOT touched', near(balanceOf(outsider), 900), String(balanceOf(outsider)));

  const payRows = db.prepare("SELECT * FROM payments WHERE ref_type = 'payment_in' ORDER BY id").all();
  check('the ONE payments table has 2 rows', payRows.length === 2, String(payRows.length));
  check('the payment rows have NO sale', payRows.every((p) => p.sale_id === null), JSON.stringify(payRows.map((p) => p.sale_id)));
  check('the payment rows are 500 and 300', payRows.map((p) => Number(p.amount)).sort((a, b) => b - a).join(',') === '500,300', payRows.map((p) => p.amount).join(','));
  check('the payment rows are all in ONE mode', payRows.every((p) => String(p.mode).toLowerCase() === 'cash'), JSON.stringify(payRows.map((p) => p.mode)));
  check('the payment rows carry the shift', payRows.every((p) => Number(p.shift_id) === shiftId), JSON.stringify(payRows.map((p) => p.shift_id)));

  const ledgerRows = db
    .prepare("SELECT * FROM customer_transactions WHERE type LIKE 'payment:cash%' ORDER BY id")
    .all();
  check("the customers' own ledgers have the rows", ledgerRows.length === 2, String(ledgerRows.length));
  check('the ledger rows are NEGATIVE', ledgerRows.every((r) => Number(r.amount) < 0), JSON.stringify(ledgerRows.map((r) => r.amount)));
  check(
    'the ledger rows point at the payment rows',
    ledgerRows.every((r) => payRows.some((p) => p.id === r.payment_id)),
    JSON.stringify(ledgerRows.map((r) => r.payment_id))
  );
  const running = db
    .prepare(
      `SELECT SUM(amount) OVER (ORDER BY id) AS running FROM customer_transactions WHERE customer_id = ?`
    )
    .all(ali)
    .pop();
  check("Ali's running ledger ends at 0", near(running.running, 0), String(running.running));

  const batches = paymentIn.listPaymentBatches();
  const batch = batches.find((b) => b.id === round.batch_id);
  check('the batch is in the list', !!batch, JSON.stringify(batch));
  check('the batch carries the total', batch && near(batch.total_amount, 800), batch && String(batch.total_amount));
  check('the batch counts the customers', batch && batch.customer_count === 2, batch && String(batch.customer_count));
  check('the batch knows the area', batch && batch.area_id === modelTown.id, batch && String(batch.area_id));

  const items = paymentIn.listBatchItems(round.batch_id);
  check('the batch has 2 items', items.length === 2, String(items.length));
  check('the items carry the customer names', items.every((i) => !!i.customer_name), JSON.stringify(items.map((i) => i.customer_name)));
  check('the items carry the amounts', items.map((i) => Number(i.amount)).sort((a, b) => b - a).join(',') === '500,300', items.map((i) => i.amount).join(','));

  check(
    'the cash that came back JOINED the drawer',
    near(expectedOf(), drawerBefore + 800),
    `${drawerBefore} -> ${expectedOf()}`
  );

  /* ── 5. the amount is capped ────────────────────────────────────────────── */
  section('5 - the amount is capped at what each customer owes');

  const ali2 = makeCustomer('Ali Second', 150, 'Model Town North');
  const round2 = paymentIn.collect({
    area_id: modelTown.id,
    mode: 'Bank',
    amount: 500,
    customer_ids: [ali2],
    name: 'Capped round',
  });
  check('the round collected only what the customer owed', near(round2.total_amount, 150), String(round2.total_amount));
  check("the customer's balance is 0", near(balanceOf(ali2), 0), String(balanceOf(ali2)));
  const bankPay = db
    .prepare("SELECT * FROM payments WHERE ref_type = 'payment_in' AND LOWER(mode) = 'bank'")
    .get();
  check('the bank collection has no shift (it never touched the drawer)', bankPay && bankPay.shift_id === null, bankPay && String(bankPay.shift_id));
  check(
    'the drawer did not move for the bank collection',
    near(expectedOf(), drawerBefore + 800),
    String(expectedOf())
  );

  /* ── 6. the guards ──────────────────────────────────────────────────────── */
  section('6 - the guards');

  let noArea = null;
  try {
    paymentIn.collect({ area_id: 999999, mode: 'Cash', amount: 'full' });
  } catch (e) {
    noArea = e;
  }
  check('an unknown area is refused', !!noArea, noArea ? noArea.message : 'no error');

  let nobody = null;
  try {
    paymentIn.collect({ area_id: modelTown.id, mode: 'Cash', amount: 'full', customer_ids: [999999] });
  } catch (e) {
    nobody = e;
  }
  check('an empty round is refused', !!nobody, nobody ? nobody.message : 'no error');

  let zero = null;
  try {
    paymentIn.collect({ area_id: modelTown.id, mode: 'Cash', amount: 0 });
  } catch (e) {
    zero = e;
  }
  check('a zero amount is refused', !!zero, zero ? zero.message : 'no error');

  // The round is atomic: a failure leaves every balance where it was.
  const balancesBefore = [ali, sana, kashif, outsider].map(balanceOf).join(',');
  let failed = null;
  try {
    paymentIn.collect({ area_id: modelTown.id, mode: 'Cash', amount: 'full', customer_ids: [ali, sana] });
  } catch (e) {
    failed = e;
  }
  check('a round with nobody to pay is refused', !!failed, failed ? failed.message : 'no error');
  check(
    'the refused round left every balance where it was',
    [ali, sana, kashif, outsider].map(balanceOf).join(',') === balancesBefore,
    [ali, sana, kashif, outsider].map(balanceOf).join(',')
  );
  check(
    'the refused round wrote no batch',
    Number((db.prepare('SELECT COUNT(*) AS c FROM payment_batches').get() || {}).c || 0) === 2,
    String((db.prepare('SELECT COUNT(*) AS c FROM payment_batches').get() || {}).c || 0)
  );

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All bulk-payment-in checks passed.');
  app.exit(0);
}

run().catch((e) => {
  console.error('bulk payment in suite crashed:', e);
  app.exit(1);
});
