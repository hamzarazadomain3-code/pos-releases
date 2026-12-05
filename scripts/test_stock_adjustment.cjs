#!/usr/bin/env node
/**
 * Stock Adjustment — the service suite.
 *
 * Drives the REAL service (`dist/main/services/stockAdjustment.js`) and the
 * REAL shared rule book (`dist/shared/stockAdjustment.js`) against a
 * throwaway database, and checks the four things that matter:
 *
 *   1. the MIGRATION — the two new tables exist (and the old tables are
 *      untouched);
 *   2. the RULE BOOK — what a valid row is (pure, no database);
 *   3. the MANUAL adjustment — the stock, the batches, the ledger and the
 *      audit trail move together, and a refused adjustment changes NOTHING;
 *   4. the IMPORT — the preview shows the problems, the good rows are
 *      applied, the bad rows are reported, and the service re-checks every
 *      row (a tampered row cannot get through).
 *
 * The permission gate is checked too: a CASHIER cannot adjust the stock.
 *
 * Usage (after `npm run build:main`):
 *   npx electron scripts/test_stock_adjustment.cjs
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-stock-adjustment-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'stock-adjustment.db');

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

const near = (a, b, eps = 1e-6) => Math.abs(Number(a) - Number(b)) < eps;

const CSV = [
  'sku,barcode,product_id,qty_change,reason,batch_no,expiry,mfg_date',
  'DEMO-SKU-1,,,5,stock_count,B-1,2027-01-31,',
  'DEMO-SKU-2,,,-2,damage,,,',
  'NO-SUCH-SKU,,,3,stock_count,,,',
  'DEMO-SKU-1,,,not-a-number,stock_count,,,',
  'DEMO-SKU-1,,,0,stock_count,,,',
].join('\r\n');

async function run() {
  const { initDatabase, getDb } = require('../dist/main/db.js');
  await initDatabase();
  const db = getDb();

  const inventory = require('../dist/main/services/inventory.js');
  const auth = require('../dist/main/services/auth.js');
  const settings = require('../dist/main/services/settings.js');
  const rules = require('../dist/shared/stockAdjustment.js');
  const svc = require('../dist/main/services/stockAdjustment.js');
  const { toBase64Payload } = require('../dist/shared/binaryTransfer.js');

  settings.setSetting('license_lifetime', '1');

  // ── 1. the migration ───────────────────────────────────────────────────────
  section('1 - the migration');
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table'")
    .all()
    .map((r) => r.name);
  check('stock_adjustments exists', tables.includes('stock_adjustments'));
  check('stock_adjustment_imports exists', tables.includes('stock_adjustment_imports'));
  check(
    'the old stock tables are untouched',
    tables.includes('stock_movements') && tables.includes('product_batches') && tables.includes('products')
  );
  const adjCols = db
    .prepare('PRAGMA table_info(stock_adjustments)')
    .all()
    .map((r) => r.name);
  check(
    'the audit row carries the columns the screen shows',
    ['product_id', 'qty_change', 'stock_before', 'stock_after', 'reason', 'batch_no', 'source', 'import_id', 'user_id'].every(
      (c) => adjCols.includes(c)
    ),
    adjCols.join(',')
  );

  // ── 2. the rule book (pure) ────────────────────────────────────────────────
  section('2 - the shared rule book');
  const headers = rules.mapAdjustmentHeaders([
    'SKU',
    'Barcode',
    'Product ID',
    'Qty Change',
    'Reason',
    'Batch No',
    'Expiry',
    'Mfg Date',
    'A Note Column',
  ]);
  check('"Qty Change" lands on qty_change', headers.get('qty_change') === 3);
  check('"Product ID" lands on product_id', headers.get('product_id') === 2);
  check('"Batch No" lands on batch_no', headers.get('batch_no') === 5);
  check('an unknown header is ignored', !headers.has('note'));

  check('"1,200.50" parses as a number', rules.parseAdjustmentNumber('1,200.50') === 1200.5);
  check('"abc" is not a number', rules.parseAdjustmentNumber('abc') === null);
  check('an empty cell is not a number', rules.parseAdjustmentNumber('') === null);

  const product = { id: 7, name: 'Demo', sku: 'DEMO-SKU-1', barcode: '111' };
  const good = rules.validateAdjustmentRow({ sku: 'DEMO-SKU-1', qty_change: '5', reason: 'Damage' }, product);
  check('a good row is ok', good.ok === true, JSON.stringify(good.errors));
  check('the reason is lower-cased', good.reason === 'damage', good.reason);
  check('the change is a number', good.qty_change === 5);
  check('the row was matched by the sku', good.matched_by === 'sku', good.matched_by);

  const zero = rules.validateAdjustmentRow({ sku: 'DEMO-SKU-1', qty_change: '0' }, product);
  check('a zero change is refused', zero.ok === false && /zero/i.test(zero.errors.join(' ')), zero.errors.join('; '));

  const nan = rules.validateAdjustmentRow({ sku: 'DEMO-SKU-1', qty_change: 'x' }, product);
  check('a non-numeric change is refused', nan.ok === false && /quantity/i.test(nan.errors.join(' ')), nan.errors.join('; '));

  const noProduct = rules.validateAdjustmentRow({ qty_change: '5' }, null);
  check('a row without a product is refused', noProduct.ok === false, noProduct.errors.join('; '));

  const batchDown = rules.validateAdjustmentRow(
    { sku: 'DEMO-SKU-1', qty_change: '-2', batch_no: 'B-9' },
    product
  );
  check(
    'a batch number with a negative change is refused',
    batchDown.ok === false && /fifo/i.test(batchDown.errors.join(' ')),
    batchDown.errors.join('; ')
  );

  const badDate = rules.validateAdjustmentRow(
    { sku: 'DEMO-SKU-1', qty_change: '5', expiry: '31/02/2027' },
    product
  );
  check('an impossible date is refused', badDate.ok === false, badDate.errors.join('; '));

  const goodDate = rules.validateAdjustmentRow(
    { sku: 'DEMO-SKU-1', qty_change: '5', expiry: '31/01/2027' },
    product
  );
  check('a dd/mm/yyyy date is accepted and normalised', goodDate.ok === true && goodDate.expiry === '2027-01-31', String(goodDate.expiry));

  // ── 3. the manual adjustment ──────────────────────────────────────────────
  section('3 - the manual adjustment');
  const p1 = inventory.createProduct({
    name: 'Adjustment Item One',
    sku: 'DEMO-SKU-1',
    barcode: '1110001110001',
    sale_price: 100,
    cost_price: 60,
    stock_qty: 0,
  });
  const p2 = inventory.createProduct({
    name: 'Adjustment Item Two',
    sku: 'DEMO-SKU-2',
    barcode: '2220002220002',
    sale_price: 50,
    cost_price: 30,
    stock_qty: 10,
  });
  const stockOf = (id) => Number(inventory.getProduct(id).stock_qty);

  // a CASHIER may not adjust the stock.
  const cashier = db
    .prepare("INSERT INTO users (username, password_hash, role) VALUES ('sa_cashier', 'x', 'cashier')")
    .run();
  auth.setSessionUser(Number(cashier.lastInsertRowid));
  let cashierRefused = false;
  try {
    svc.applyStockAdjustment({ product_id: p1.id, qty_change: 5, reason: 'stock_count' });
  } catch (e) {
    cashierRefused = /owner or a manager/i.test(e instanceof Error ? e.message : String(e));
  }
  check('a cashier cannot adjust the stock', cashierRefused);
  check('the refused adjustment changed nothing', near(stockOf(p1.id), 0), String(stockOf(p1.id)));

  // a MANAGER may.
  const manager = db
    .prepare("INSERT INTO users (username, password_hash, role) VALUES ('sa_manager', 'x', 'manager')")
    .run();
  auth.setSessionUser(Number(manager.lastInsertRowid));
  let managerOk = false;
  try {
    svc.applyStockAdjustment({ product_id: p1.id, qty_change: 5, reason: 'stock_count' });
    managerOk = true;
  } catch (e) {
    console.log('    manager adjustment failed:', e && e.message);
  }
  check('a manager can adjust the stock', managerOk);
  check('the stock went up by 5', near(stockOf(p1.id), 5), String(stockOf(p1.id)));

  // the audit trail
  const trail = svc.listStockAdjustments({ limit: 10 });
  check('the audit trail has the row', trail.length === 1, String(trail.length));
  check('the audit row knows the product', trail[0].product_name === 'Adjustment Item One', trail[0].product_name);
  check('the audit row knows the stock before', near(trail[0].stock_before, 0), String(trail[0].stock_before));
  check('the audit row knows the stock after', near(trail[0].stock_after, 5), String(trail[0].stock_after));
  check('the audit row knows the reason', trail[0].reason === 'stock_count', trail[0].reason);
  check('the audit row knows the source', trail[0].source === 'manual', trail[0].source);
  check('the audit row knows the user', trail[0].username === 'sa_manager', String(trail[0].username));

  // the ledger
  const moves = inventory.listMovements(p1.id);
  check('the stock ledger has the movement', moves.length === 1, String(moves.length));
  check('the movement carries the reason', /stock adjustment/i.test(moves[0].reason || ''), moves[0].reason);
  check('the movement points at the adjustment', moves[0].ref_type === 'stock_adjustment', String(moves[0].ref_type));

  // the activity log
  const activity = db
    .prepare("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'stock_adjusted'")
    .get();
  check('the activity log has the row', Number(activity.n) === 1, String(activity.n));

  // a named batch
  const withBatch = svc.applyStockAdjustment({
    product_id: p1.id,
    qty_change: 4,
    reason: 'opening_stock',
    batch_no: 'B-OPEN',
    expiry_date: '2027-06-30',
    mfg_date: '2026-06-30',
  });
  check('the stock went up by 4 more', near(stockOf(p1.id), 9), String(stockOf(p1.id)));
  check('the audit row carries the batch', withBatch.batch_no === 'B-OPEN', String(withBatch.batch_no));
  const batches = inventory.getBatches(p1.id);
  const named = batches.find((b) => b.batch_number === 'B-OPEN');
  check('the named batch exists', !!named);
  check('the named batch holds the quantity', named && near(named.quantity, 4), String(named && named.quantity));
  check('the named batch keeps its expiry', named && named.expiry_date === '2027-06-30', String(named && named.expiry_date));
  check('the named batch counted what was received', named && near(named.quantity_received, 4), String(named && named.quantity_received));

  // the FIFO write-off (the oldest batch goes first)
  const beforeBatches = inventory.getBatches(p2.id);
  check('the second product starts with one batch of 10', beforeBatches.length === 1 && near(beforeBatches[0].quantity, 10));
  svc.applyStockAdjustment({ product_id: p2.id, qty_change: -2, reason: 'damage' });
  check('the stock went down by 2', near(stockOf(p2.id), 8), String(stockOf(p2.id)));
  const afterBatches = inventory.getBatches(p2.id);
  check('the batch lost the quantity', near(afterBatches[0].quantity, 8), String(afterBatches[0].quantity));
  const p2Moves = inventory.listMovements(p2.id);
  check('the write-off is on the ledger', p2Moves.some((m) => Number(m.change_qty) === -2), JSON.stringify(p2Moves.map((m) => m.change_qty)));

  // a write-off bigger than the batches is REFUSED, and changes nothing
  const stockBefore = stockOf(p2.id);
  const batchBefore = inventory.getBatches(p2.id)[0].quantity;
  let tooBigRefused = false;
  try {
    svc.applyStockAdjustment({ product_id: p2.id, qty_change: -999, reason: 'damage' });
  } catch {
    tooBigRefused = true;
  }
  check('a write-off bigger than the stock is refused', tooBigRefused);
  check('the refused write-off changed no stock', near(stockOf(p2.id), stockBefore), String(stockOf(p2.id)));
  check('the refused write-off changed no batch', near(inventory.getBatches(p2.id)[0].quantity, batchBefore));
  const p2Audit = db
    .prepare('SELECT COUNT(*) AS n FROM stock_adjustments WHERE product_id = ?')
    .get(p2.id);
  check('the refused write-off wrote no audit row', Number(p2Audit.n) === 1, String(p2Audit.n));

  // a zero change is refused
  let zeroRefused = false;
  try {
    svc.applyStockAdjustment({ product_id: p1.id, qty_change: 0, reason: 'stock_count' });
  } catch {
    zeroRefused = true;
  }
  check('a zero change is refused', zeroRefused);

  // a batch number with a negative change is refused
  let batchDownRefused = false;
  try {
    svc.applyStockAdjustment({ product_id: p1.id, qty_change: -1, reason: 'damage', batch_no: 'B-9' });
  } catch {
    batchDownRefused = true;
  }
  check('a batch number with a negative change is refused', batchDownRefused);

  // ── 4. the import ──────────────────────────────────────────────────────────
  section('4 - the import');
  const payload = toBase64Payload(new Uint8Array(Buffer.from(CSV, 'utf8')));
  const preview = svc.parseStockAdjustmentData('adjust.csv', payload);
  check('the file name is kept', preview.file_name === 'adjust.csv', preview.file_name);
  check('all 5 rows were read', preview.total === 5, String(preview.total));
  check('2 rows are ready', preview.valid === 2, String(preview.valid));
  check('3 rows have problems', preview.invalid === 3, String(preview.invalid));
  check(
    'the first row matched by sku',
    preview.rows[0].matched_by === 'sku' && preview.rows[0].ok === true,
    JSON.stringify(preview.rows[0].errors)
  );
  check(
    'the unknown product row is a problem',
    preview.rows[2].ok === false && /no matching product/i.test(preview.rows[2].errors.join(' ')),
    preview.rows[2].errors.join('; ')
  );
  check(
    'the bad quantity row is a problem',
    preview.rows[3].ok === false && /quantity/i.test(preview.rows[3].errors.join(' ')),
    preview.rows[3].errors.join('; ')
  );
  check(
    'the zero row is a problem',
    preview.rows[4].ok === false && /zero/i.test(preview.rows[4].errors.join(' ')),
    preview.rows[4].errors.join('; ')
  );

  // apply it
  const stockBeforeImport = stockOf(p1.id);
  const result = svc.importStockAdjustments({
    file_name: 'adjust.csv',
    rows: preview.rows.map((r) => ({ row: r.row, values: r.values })),
  });
  check('2 rows were applied', result.applied === 2, JSON.stringify(result));
  check('3 rows failed', result.failed === 3, JSON.stringify(result));
  check('the import has an id', !!result.import_id, String(result.import_id));
  check('the stock really changed', near(stockOf(p1.id), stockBeforeImport + 5), String(stockOf(p1.id)));
  check('the stock really went down', near(stockOf(p2.id), 6), String(stockOf(p2.id)));

  const imports = svc.listStockAdjustmentImports(10);
  check('the import log has the row', imports.length === 1, String(imports.length));
  check('the import log knows the file', imports[0].file_name === 'adjust.csv', String(imports[0].file_name));
  check('the import log counts the applied rows', Number(imports[0].applied_count) === 2, String(imports[0].applied_count));
  check('the import log counts the failed rows', Number(imports[0].failed_count) === 3, String(imports[0].failed_count));

  const importRows = db
    .prepare("SELECT COUNT(*) AS n FROM stock_adjustments WHERE source = 'import'")
    .get();
  check('the applied rows are on the audit trail', Number(importRows.n) === 2, String(importRows.n));
  const linked = db
    .prepare('SELECT COUNT(*) AS n FROM stock_adjustments WHERE import_id = ?')
    .get(result.import_id);
  check('the applied rows point at the import', Number(linked.n) === 2, String(linked.n));

  // a TAMPERED row cannot get through: the service re-checks every row.
  const tampered = svc.importStockAdjustments({
    file_name: 'tampered.csv',
    rows: [
      {
        row: 2,
        values: { sku: 'NO-SUCH-SKU', qty_change: '5', reason: 'stock_count' },
      },
    ],
  });
  check('a tampered row is refused', tampered.applied === 0 && tampered.failed === 1, JSON.stringify(tampered));
  check(
    'the tampered row is reported with its line',
    tampered.errors.length === 1 && tampered.errors[0].row === 2,
    JSON.stringify(tampered.errors)
  );

  // a tampered ZERO row cannot get through either.
  const tamperedZero = svc.importStockAdjustments({
    file_name: 'tampered2.csv',
    rows: [{ row: 2, values: { sku: 'DEMO-SKU-1', qty_change: '0', reason: 'stock_count' } }],
  });
  check('a tampered zero row is refused', tamperedZero.applied === 0 && tamperedZero.failed === 1);

  // ── 5. the template ────────────────────────────────────────────────────────
  section('5 - the template');
  const template = await svc.saveStockAdjustmentTemplate(null);
  check('the template comes back as bytes (the web path)', typeof template === 'string' && template.startsWith('base64:'));
  if (typeof template === 'string' && template.startsWith('base64:')) {
    const bytes = Buffer.from(template.slice('base64:'.length), 'base64');
    check('the template file is not empty', bytes.length > 1000, String(bytes.length));
    const XLSX = require('xlsx');
    const wb = XLSX.read(bytes, { type: 'buffer' });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true });
    check(
      'the template carries the canonical columns',
      rows[0].includes('qty_change') && rows[0].includes('reason') && rows[0].includes('batch_no'),
      JSON.stringify(rows[0])
    );
    check('the template carries a sample row', rows.length >= 2 && rows[1][3] === 5, JSON.stringify(rows[1] || []));
  }

  // ── 6. the CSV export ──────────────────────────────────────────────────────
  section('6 - the CSV export');
  const csv = await svc.exportStockAdjustmentsCsv(null, { limit: 100 });
  check('the export comes back as bytes (the web path)', typeof csv === 'string' && csv.startsWith('base64:'));
  if (typeof csv === 'string' && csv.startsWith('base64:')) {
    const text = Buffer.from(csv.slice('base64:'.length), 'base64').toString('utf8');
    check('the export names the product', text.includes('Adjustment Item One'), text.slice(0, 120));
    check('the export carries the reason', text.includes('stock_count'));
  }

  // ── summary ────────────────────────────────────────────────────────────────
  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.error(`${failures} check(s) FAILED`);
    app.exit(1);
  } else {
    console.log('All stock-adjustment checks passed.');
    app.exit(0);
  }
}

run().catch((e) => {
  console.error('Test crashed:', e);
  app.exit(1);
});
