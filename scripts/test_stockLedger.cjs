#!/usr/bin/env node
/**
 * Phase 6, M6.B — the Stock Transaction ledger + the report toolkit model.
 *
 * The suite runs the REAL services against a throwaway database and asserts the
 * numbers the Billten ledger screen shows:
 *
 *   1. the 8 KPI cards (opening, purchase, purchase-return, sale, sale-return,
 *      adjustment +, adjustment -, current) are computed from the SAME
 *      `stock_movements` rows the Inventory screen reads — the cross-screen
 *      numbering rule of Phase 0.4
 *   2. the running balance of every row lands on the product's own `stock_qty`
 *      at the end of the range
 *   3. the type chips filter the rows without corrupting the balances
 *   4. the date range is honoured
 *   5. the report toolkit model (the shared, pure column-picker) is forward
 *      compatible: an unknown / corrupt saved pick never crashes a report
 *
 * Usage (after `npm run build:main`):
 *   npx electron scripts/test_stockLedger.cjs
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-stock-ledger-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'stock-ledger-test.db');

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

function localIso(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function run() {
  const { initDatabase, getDb } = require('../dist/main/db.js');
  await initDatabase();
  const db = getDb();

  const inventory = require('../dist/main/services/inventory.js');
  const shifts = require('../dist/main/services/shifts.js');
  const sales = require('../dist/main/services/sales.js');
  const settings = require('../dist/main/services/settings.js');
  const auth = require('../dist/main/services/auth.js');
  const returns = require('../dist/main/services/returns.js');
  const stockLedger = require('../dist/main/services/stockLedger.js');
  const toolkit = require('../dist/shared/reportToolkit.js');

  auth.setSessionUser(1);
  settings.setSetting('license_trial', '1');
  settings.setSetting('license_trial_started', new Date().toISOString());
  settings.setSetting('license_trial_expires', new Date(Date.now() + 15 * 864e5).toISOString());
  settings.setSetting('license_trial_offline', '0');
  settings.setSetting('price_floor_enabled', '0');
  settings.setSetting('allow_negative_stock', 'warn');

  shifts.openShift(1000);

  /* ── the fixture: one product with a purchase, a sale, a return, an adj ─── */
  section('the fixture - a product with a purchase, a sale, a return and an adjustment');

  const product = inventory.createProduct({
    name: 'Ledger Cake',
    sale_price: 100,
    cost_price: 50,
    stock_qty: 0,
    tax_rate: 0,
  });
  check('the product was created', product.id > 0, String(product.id));

  // A batch, so the FIFO engine can take the stock back off the shelf
  // (the ledger's adjustments go through the real FIFO deduction).
  const batchId = inventory.createBatch(product.id, 'LEDGER-A', 0, 50, null);

  // 1) purchase in 20 (stock +20)
  inventory.recordMovement(product.id, 20, 'Purchase stock-in', 'purchase', 11, batchId, 1, null);
  // 2) sale out 5 (stock -5)
  inventory.recordMovement(product.id, -5, 'Sale', 'sale', 22, null, 1, null);
  // 3) customer return in 2 (stock +2)
  inventory.recordMovement(product.id, 2, 'Returned to stock', 'return', 33, null, 1, null);
  // 4) manual adjustment out 3 (stock -3)
  inventory.adjustStock(product.id, -3, 'Broken in the shop', 'adjustment', 44);
  // 5) audit adjustment in 1 (stock +1)
  inventory.adjustStock(product.id, 1, 'Stock Audit Adjustment', 'audit', 55);

  const expectedStock = 20 - 5 + 2 - 3 + 1;
  const productStock = Number(inventory.getProduct(product.id).stock_qty);
  check(
    `the product's own stock is ${expectedStock} (the ledger must agree)`,
    near(productStock, expectedStock),
    String(productStock)
  );

  /* ── 1. the 8 KPI cards ─────────────────────────────────────────────────── */
  section('1 - the 8 KPI cards are computed from the same movements rows');

  const all = stockLedger.getStockLedger({ productId: product.id, pageSize: 500 });
  const k = all.kpis;

  check('the ledger returned every movement row', all.rows.length === 5, String(all.rows.length));
  check('opening is 0 (the product started empty)', near(k.opening, 0), String(k.opening));
  check('purchase is 20', near(k.purchase, 20), String(k.purchase));
  check('purchase-return is 0 (nothing returns to a supplier yet)', near(k.purchase_return, 0), String(k.purchase_return));
  check('sale is -5', near(k.sale, -5), String(k.sale));
  check('sale-return is 2', near(k.sale_return, 2), String(k.sale_return));
  check('adjustment + is 1', near(k.adjustment_plus, 1), String(k.adjustment_plus));
  check('adjustment - is -3', near(k.adjustment_minus, -3), String(k.adjustment_minus));
  check('current is the product stock', near(k.current, productStock), `${k.current} vs ${productStock}`);

  const sumOfBuckets =
    k.purchase + k.purchase_return + k.sale + k.sale_return + k.adjustment_plus + k.adjustment_minus;
  check(
    'opening + every bucket = current (the cards agree with each other)',
    near(k.opening + sumOfBuckets, k.current),
    `${k.opening} + ${sumOfBuckets} = ${k.opening + sumOfBuckets} vs ${k.current}`
  );

  /* ── 2. the running balance ─────────────────────────────────────────────── */
  section('2 - the running balance lands on the product stock');

  const last = all.rows[all.rows.length - 1];
  check(
    'the last row\'s balance is the product stock',
    near(last.balance, productStock),
    `${last.balance} vs ${productStock}`
  );

  let running = 0;
  let balanceOk = true;
  for (const r of all.rows) {
    running = near(running, 0) ? Number(r.change_qty) : running + Number(r.change_qty);
    if (!near(r.balance, running)) {
      balanceOk = false;
      console.log(`      row ${r.id}: balance=${r.balance} expected=${running}`);
    }
  }
  check('every row\'s balance is the previous balance + its own change', balanceOk);

  const dbSum = Number(
    db
      .prepare('SELECT COALESCE(SUM(change_qty), 0) AS s FROM stock_movements WHERE product_id = ?')
      .get(product.id).s
  );
  check(
    'the ledger total equals the raw SQL sum of the movement rows',
    near(k.current, dbSum),
    `${k.current} vs ${dbSum}`
  );

  /* ── 3. the type chips ──────────────────────────────────────────────────── */
  section('3 - the type chips filter the rows without corrupting the balances');

  const salesOnly = stockLedger.getStockLedger({
    productId: product.id,
    types: ['sale'],
    pageSize: 500,
  });
  check('only the sale row is shown', salesOnly.rows.length === 1, String(salesOnly.rows.length));
  check(
    'the filtered row keeps its own balance (not re-based)',
    near(salesOnly.rows[0].balance, 15),
    String(salesOnly.rows[0].balance)
  );
  check('the KPI cards still describe the WHOLE range', near(salesOnly.kpis.current, productStock), String(salesOnly.kpis.current));

  const adjustments = stockLedger.getStockLedger({
    productId: product.id,
    types: ['adjustment_plus', 'adjustment_minus'],
    pageSize: 500,
  });
  check('both adjustment rows are shown', adjustments.rows.length === 2, String(adjustments.rows.length));
  check(
    'the adjustments are the +1 and the -3',
    adjustments.rows.some((r) => near(r.change_qty, 1)) && adjustments.rows.some((r) => near(r.change_qty, -3))
  );

  const purchases = stockLedger.getStockLedger({
    productId: product.id,
    types: ['purchase'],
    pageSize: 500,
  });
  check('only the purchase row is shown', purchases.rows.length === 1, String(purchases.rows.length));

  const returnsOnly = stockLedger.getStockLedger({
    productId: product.id,
    types: ['sale_return'],
    pageSize: 500,
  });
  check('only the customer-return row is shown', returnsOnly.rows.length === 1, String(returnsOnly.rows.length));

  /* ── 4. the date range ──────────────────────────────────────────────────── */
  section('4 - the date range is honoured');

  const today = localIso(0);
  const yesterday = localIso(-1);

  const todayOnly = stockLedger.getStockLedger({
    productId: product.id,
    from: today,
    to: today,
    pageSize: 500,
  });
  check(
    "today's range shows only today's rows",
    todayOnly.rows.every((r) => String(r.date).slice(0, 10) === today),
    todayOnly.rows.map((r) => String(r.date).slice(0, 10)).join(',')
  );

  const yesterdayOnly = stockLedger.getStockLedger({
    productId: product.id,
    from: yesterday,
    to: yesterday,
    pageSize: 500,
  });
  check(
    "yesterday's range shows only yesterday's rows",
    yesterdayOnly.rows.every((r) => String(r.date).slice(0, 10) === yesterday)
  );

  // a range that starts AFTER every movement → the opening is the whole stock
  const future = stockLedger.getStockLedger({
    productId: product.id,
    from: localIso(5),
    to: localIso(6),
    pageSize: 500,
  });
  check('a future range has no rows', future.rows.length === 0, String(future.rows.length));
  check(
    'a future range\'s opening is the current stock (nothing happened in it)',
    near(future.kpis.opening, productStock),
    `${future.kpis.opening} vs ${productStock}`
  );
  check('a future range\'s current equals its opening', near(future.kpis.current, future.kpis.opening));

  /* ── 5. the report toolkit model (the pure column picker) ───────────────── */
  section('5 - the report toolkit model');

  const defs = toolkit.defaultColumnsFor('sales');
  check('the sales tab has column definitions', defs.length > 0, String(defs.length));
  check(
    'every column key is unique inside its tab',
    new Set(defs.map((d) => d.key)).size === defs.length
  );

  const visibleDefault = toolkit.visibleColumns('sales');
  check(
    'the default visible columns are the ones flagged visible',
    visibleDefault.every((d) => d.visible !== false) && visibleDefault.length > 0,
    String(visibleDefault.length)
  );

  const picked = toolkit.visibleColumns('sales', ['invoice_no', 'total', 'balance']);
  check(
    'a saved pick shows exactly the picked columns, in the tab order',
    picked.length === 3 && picked[0].key === 'invoice_no' && picked[2].key === 'balance',
    picked.map((d) => d.key).join(',')
  );

  const corrupt = toolkit.visibleColumns('sales', ['does_not_exist']);
  check(
    'a corrupt saved pick falls back to the defaults (it never shows an empty report)',
    corrupt.length > 0,
    String(corrupt.length)
  );

  const prefs = toolkit.normalizeToolkitPrefs({ paper: 'nonsense', export: 'pdf', enabled: false, columns: { sales: ['invoice_no', 5, 'total'] } });
  check('a nonsense paper falls back to a4', prefs.paper === 'a4', prefs.paper);
  check('a valid export survives', prefs.export === 'pdf', prefs.export);
  check('the enabled switch survives', prefs.enabled === false);
  check(
    'a corrupt column list keeps only the strings',
    Array.isArray(prefs.columns.sales) && prefs.columns.sales.length === 2 && prefs.columns.sales.every((k) => typeof k === 'string'),
    JSON.stringify(prefs.columns.sales)
  );

  const emptyPrefs = toolkit.normalizeToolkitPrefs(undefined);
  check('an empty prefs blob gives the shipped defaults', emptyPrefs.paper === 'a4' && emptyPrefs.export === 'excel' && emptyPrefs.enabled === true);

  /* ── the migration is additive + idempotent ─────────────────────────────── */
  section('6 - the migration is additive and idempotent');

  const migration = require(path.join(PROJECT_ROOT, 'migrations', '092_report_toolkit.js'));
  migration.up(db);
  migration.up(db);
  const indexes = db
    .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_stock_movements%'")
    .all()
    .map((r) => r.name);
  check('the ledger index exists', indexes.includes('idx_stock_movements_product_time'), indexes.join(','));
  const toolkitKeys = db
    .prepare("SELECT value FROM admin_settings WHERE key = 'report_toolkit_paper'")
    .get();
  check('the toolkit default paper is seeded', toolkitKeys?.value === 'a4', JSON.stringify(toolkitKeys));

  /* ── the new i18n namespaces carry the SAME keys in both languages ──────── */
  section('7 - the new strings exist in BOTH languages');

  const en = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'src', 'renderer', 'src', 'i18n', 'en.json'), 'utf8'));
  const ur = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'src', 'renderer', 'src', 'i18n', 'ur.json'), 'utf8'));
  const leafKeys = (obj, prefix = '') =>
    Object.entries(obj || {}).flatMap(([k, v]) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? leafKeys(v, prefix + k + '.')
        : [prefix + k]
    );
  for (const ns of ['stockLedger', 'reportToolkit']) {
    const enKeys = leafKeys(en[ns] || {});
    const urKeys = leafKeys(ur[ns] || {});
    check(`${ns} exists in en.json`, enKeys.length > 0, `${enKeys.length} keys`);
    check(`${ns} exists in ur.json`, urKeys.length > 0, `${urKeys.length} keys`);
    const missingInUr = enKeys.filter((k) => !urKeys.includes(k));
    const missingInEn = urKeys.filter((k) => !enKeys.includes(k));
    check(`${ns}: en.json and ur.json carry the SAME keys`, missingInUr.length === 0, missingInUr.join(', '));
    check(`${ns}: ur.json has no key en.json lacks`, missingInEn.length === 0, missingInEn.join(', '));
    const emptyUr = urKeys.filter((k) => {
      const v = k.split('.').reduce((acc, part) => (acc == null ? undefined : acc[part]), ur[ns]);
      return typeof v === 'string' && v.trim() === '';
    });
    check(`${ns}: no Urdu string is empty`, emptyUr.length === 0, emptyUr.join(', '));
  }

  // Every column the picker can show must have a label in both languages.
  const labelKeys = [];
  for (const tab of toolkit.REPORT_TABS) {
    for (const def of toolkit.defaultColumnsFor(tab)) labelKeys.push(def.key);
  }
  const missingLabels = labelKeys.filter(
    (k) => !en.reportToolkit?.column?.[k] || !ur.reportToolkit?.column?.[k]
  );
  check(
    'every picker column has a label in BOTH languages',
    missingLabels.length === 0,
    missingLabels.join(', ')
  );

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All stock-ledger checks passed.');
  app.exit(0);
}

run().catch((e) => {
  console.error('stock ledger suite crashed:', e);
  app.exit(1);
});
