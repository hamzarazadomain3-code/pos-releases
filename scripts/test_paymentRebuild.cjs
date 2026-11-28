#!/usr/bin/env node
/**
 * Phase 6, M6.C — the `payments` TABLE REBUILD safety suite.
 *
 * Migration 093 rebuilds the ONE payments table so `sale_id` can be NULL (a
 * payment-out, a supplier refund and a bulk collection have NO sale). A table
 * rebuild is the riskiest thing a migration can do to a shop's money, so this
 * suite proves it end to end:
 *
 *   1. the database is built at the PRE-093 state (the migrations folder is
 *      copied without migration 093), and the payments table really has
 *      `sale_id NOT NULL`;
 *   2. real bills are written through the real sales service (so the payment
 *      rows are REAL rows, not hand-made ones);
 *   3. migration 093 runs and EVERY row survives with its id, sale, mode,
 *      amount, reference and created_at untouched;
 *   4. the old rows read exactly as before (`ref_type = 'sale'`,
 *      `ref_id` = the sale id, `shift_id` back-filled from the sale);
 *   5. the `payments_set_created_at` trigger survived (a new row still gets a
 *      created_at) and the foreign key to `sales` is still enforced;
 *   6. a payment with NO sale can now be written (that is the whole point);
 *   7. running migration 093 AGAIN changes nothing (the app's own migration
 *      runner calls it on a shop that already has it — it must be a no-op).
 *
 * Usage (after `npm run build:main`):
 *   npx electron scripts/test_paymentRebuild.cjs
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-payment-rebuild-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'payment-rebuild-test.db');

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
  // ── the migrations folder WITHOUT migration 093 ──────────────────────────
  const oldMigrations = path.join(tmpDir, 'migrations-old');
  fs.mkdirSync(oldMigrations, { recursive: true });
  for (const file of fs.readdirSync(path.join(PROJECT_ROOT, 'migrations'))) {
    if (!file.endsWith('.js')) continue;
    if (file === '093_purchase_returns.js') continue; // the one under test
    fs.copyFileSync(
      path.join(PROJECT_ROOT, 'migrations', file),
      path.join(oldMigrations, file)
    );
  }
  process.env.POS_MIGRATIONS_DIR = oldMigrations;

  const { initDatabase, getDb } = require('../dist/main/db.js');
  await initDatabase();
  const db = getDb();

  const sales = require('../dist/main/services/sales.js');
  const inventory = require('../dist/main/services/inventory.js');
  const shifts = require('../dist/main/services/shifts.js');
  const auth = require('../dist/main/services/auth.js');
  const settings = require('../dist/main/services/settings.js');

  settings.setSetting('license_lifetime', '1');
  settings.setSetting('license_expires', '2099-12-31');
  auth.setSessionUser(1);

  /* ── 1. the PRE-093 shape ───────────────────────────────────────────────── */
  section('1 - the database is at the PRE-093 state');

  const oldInfo = db.prepare('PRAGMA table_info(payments)').all();
  const oldSaleId = oldInfo.find((r) => r.name === 'sale_id');
  check('the payments table exists', oldInfo.length > 0, String(oldInfo.length));
  check(
    'the OLD table has sale_id NOT NULL (this is why it had to be rebuilt)',
    oldSaleId && Number(oldSaleId.notnull) === 1,
    oldSaleId ? `notnull=${oldSaleId.notnull}` : 'no sale_id'
  );
  check(
    'the OLD table has no ref_type column',
    !oldInfo.some((r) => r.name === 'ref_type'),
    oldInfo.map((r) => r.name).join(',')
  );
  check(
    'migration 093 was NOT applied',
    !db.prepare('SELECT name FROM migrations WHERE name = ?').get('093_purchase_returns.js'),
    'it was applied'
  );

  /* ── 2. real bills through the real service ─────────────────────────────── */
  section('2 - real bills write real payment rows');

  const shift = shifts.openShift(1000);
  const product = inventory.createProduct({
    name: 'Rebuild Item',
    sku: 'RB-1',
    barcode: '9500000000001',
    cost_price: 50,
    sale_price: 100,
    low_stock_threshold: 5,
    tax_rate: 0,
  });

  const sale1 = sales.createSale({
    items: [{ product_id: product.id, qty: 2, price: 100, line_discount: 0, tax_rate: 0 }],
    payments: [
      { mode: 'cash', amount: 120 },
      { mode: 'card', amount: 80 },
    ],
  });
  const sale2 = sales.createSale({
    items: [{ product_id: product.id, qty: 1, price: 100, line_discount: 0, tax_rate: 0 }],
    payments: [{ mode: 'cash', amount: 100 }],
  });

  check('the first bill was written', !!sale1?.sale?.id, String(sale1?.sale?.id));
  check('the second bill was written', !!sale2?.sale?.id, String(sale2?.sale?.id));

  const before = db.prepare('SELECT * FROM payments ORDER BY id').all();
  check('there are 3 payment rows', before.length === 3, String(before.length));
  check(
    'every row has a sale (the old table demands one)',
    before.every((p) => p.sale_id != null),
    JSON.stringify(before.map((p) => p.sale_id))
  );
  const beforeJson = JSON.stringify(before);

  /* ── 3. the rebuild ─────────────────────────────────────────────────────── */
  section('3 - migration 093 runs');

  const migration = require(path.join(PROJECT_ROOT, 'migrations', '093_purchase_returns.js'));
  migration.up(db);

  const after = db.prepare('SELECT * FROM payments ORDER BY id').all();
  check('every payment row survived', after.length === before.length, `${before.length} -> ${after.length}`);

  // The row that matters: same id, same sale, same mode, same amount, same
  // reference, same created_at.
  for (const old of before) {
    const now = after.find((p) => p.id === old.id);
    check(`the row #${old.id} survived`, !!now, 'missing');
    if (!now) continue;
    check(`the row #${old.id} kept its sale`, now.sale_id === old.sale_id, `${old.sale_id} -> ${now.sale_id}`);
    check(`the row #${old.id} kept its mode`, now.mode === old.mode, `${old.mode} -> ${now.mode}`);
    check(`the row #${old.id} kept its amount`, near(now.amount, old.amount), `${old.amount} -> ${now.amount}`);
    check(`the row #${old.id} kept its reference`, (now.reference ?? null) === (old.reference ?? null), `${old.reference} -> ${now.reference}`);
    check(
      `the row #${old.id} kept its created_at`,
      String(now.created_at) === String(old.created_at),
      `${old.created_at} -> ${now.created_at}`
    );
    check(`the row #${old.id} reads as a SALE payment`, now.ref_type === 'sale', String(now.ref_type));
    check(`the row #${old.id} points at its sale`, Number(now.ref_id) === Number(old.sale_id), `${now.ref_id} vs ${old.sale_id}`);
    check(
      `the row #${old.id} inherited the sale's shift`,
      Number(now.shift_id) === Number(shift.id),
      `${now.shift_id} vs ${shift.id}`
    );
  }

  /* ── 4. the NEW shape ───────────────────────────────────────────────────── */
  section('4 - the new table shape');

  const newInfo = db.prepare('PRAGMA table_info(payments)').all();
  const newSaleId = newInfo.find((r) => r.name === 'sale_id');
  check('sale_id is NULLABLE now', newSaleId && Number(newSaleId.notnull) === 0, newSaleId ? `notnull=${newSaleId.notnull}` : 'missing');
  check('ref_type exists', newInfo.some((r) => r.name === 'ref_type'), 'missing');
  check('ref_id exists', newInfo.some((r) => r.name === 'ref_id'), 'missing');
  check('shift_id exists', newInfo.some((r) => r.name === 'shift_id'), 'missing');
  check(
    'the old rows are byte-for-byte the same data',
    JSON.stringify(after.map((p) => ({ id: p.id, sale_id: p.sale_id, mode: p.mode, amount: p.amount, reference: p.reference, created_at: p.created_at }))) ===
      JSON.stringify(before.map((p) => ({ id: p.id, sale_id: p.sale_id, mode: p.mode, amount: p.amount, reference: p.reference, created_at: p.created_at }))),
    'the data changed'
  );
  check('the old snapshot is still valid JSON', beforeJson.length > 0, 'empty');

  /* ── 5. the trigger + the foreign key ───────────────────────────────────── */
  section('5 - the trigger and the foreign key survived');

  const triggers = db
    .prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='payments'")
    .all();
  check(
    'the created_at trigger is back',
    triggers.some((t) => t.name === 'payments_set_created_at'),
    JSON.stringify(triggers.map((t) => t.name))
  );

  const fresh = db
    .prepare(
      "INSERT INTO payments (sale_id, mode, amount, reference, ref_type, ref_id) VALUES (?, 'Cash', 50, 'trigger test', 'sale', ?)"
    )
    .run(sale1.sale.id);
  const freshRow = db.prepare('SELECT * FROM payments WHERE id = ?').get(fresh.lastInsertRowid);
  check('a new row still gets a created_at', !!freshRow.created_at && freshRow.created_at !== '', String(freshRow.created_at));

  let fkError = null;
  try {
    db
      .prepare("INSERT INTO payments (sale_id, mode, amount, ref_type, ref_id) VALUES (999999, 'Cash', 10, 'sale', 1)")
      .run();
  } catch (e) {
    fkError = e;
  }
  check('the foreign key to sales is still enforced', !!fkError, fkError ? fkError.message : 'no error');

  /* ── 6. a payment with NO sale ──────────────────────────────────────────── */
  section('6 - a payment with no sale can now be written');

  let noSaleError = null;
  try {
    db
      .prepare(
        "INSERT INTO payments (sale_id, mode, amount, reference, ref_type, ref_id, shift_id) VALUES (NULL, 'Cash', 75, 'payment out', 'payment_out', 5, ?)"
      )
      .run(shift.id);
  } catch (e) {
    noSaleError = e;
  }
  check('a payment with a NULL sale is accepted', !noSaleError, noSaleError ? noSaleError.message : 'no error');
  const noSaleRow = db
    .prepare("SELECT * FROM payments WHERE ref_type = 'payment_out' ORDER BY id DESC LIMIT 1")
    .get();
  check('the row was written', !!noSaleRow, 'missing');
  check('it really has no sale', noSaleRow && noSaleRow.sale_id === null, noSaleRow && String(noSaleRow.sale_id));

  /* ── 7. the migration is a NO-OP the second time ────────────────────────── */
  section('7 - running migration 093 again changes nothing');

  const countBefore = Number((db.prepare('SELECT COUNT(*) AS c FROM payments').get() || {}).c || 0);
  migration.up(db);
  const countAfter = Number((db.prepare('SELECT COUNT(*) AS c FROM payments').get() || {}).c || 0);
  check('the row count did not change', countBefore === countAfter, `${countBefore} -> ${countAfter}`);

  const shapeAfter = db.prepare('PRAGMA table_info(payments)').all();
  check('the shape did not change', shapeAfter.length === newInfo.length, `${newInfo.length} -> ${shapeAfter.length}`);
  check(
    'the rows did not change',
    JSON.stringify(db.prepare('SELECT * FROM payments ORDER BY id').all()) === JSON.stringify(after.concat(freshRow).concat(noSaleRow ? [noSaleRow] : []).sort((a, b) => a.id - b.id)),
    'the data changed'
  );

  // The APP's own runner: a shop that already has the migration must not be
  // touched when the app starts again.
  process.env.POS_MIGRATIONS_DIR = path.join(PROJECT_ROOT, 'migrations');
  await initDatabase();
  const countAfterRunner = Number((db.prepare('SELECT COUNT(*) AS c FROM payments').get() || {}).c || 0);
  check('the migration runner did not add or lose a row', countAfterRunner === countAfter, `${countAfter} -> ${countAfterRunner}`);
  check(
    'the migration is recorded as applied',
    !!db.prepare('SELECT name FROM migrations WHERE name = ?').get('093_purchase_returns.js'),
    'not recorded'
  );

  /* ── 8. the money still reads right ─────────────────────────────────────── */
  section('8 - the money still reads right');

  const totals = shifts.shiftTotals(shift.id);
  // 220 of cash from the two real bills + the 50 of the trigger-test row (it
  // carries a REAL sale id, so the drawer counts it — that is correct). The
  // 75 of the payment-out has NO sale, so it never joins the cash-sales
  // query (it is not a sale) — but it is a cash payment-OUT, so it is not in
  // the drawer either.
  check('the drawer still counts the cash sales', near(totals.cash_sales, 270), String(totals.cash_sales));
  check(
    'the drawer expected cash is right',
    near(totals.expected, 1000 + 270),
    String(totals.expected)
  );
  check(
    'the payment-out with no sale did NOT change the drawer',
    near(totals.expected, 1270),
    String(totals.expected)
  );

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All payment-rebuild checks passed.');
  app.exit(0);
}

run().catch((e) => {
  console.error('payment rebuild suite crashed:', e);
  app.exit(1);
});
