/**
 * Phase B — Smart Reorder service suite.
 *
 * Runs the REAL `reorder` service against a throwaway database, with real
 * suppliers, products, sales, an open purchase order and a near-expiry batch.
 * It also proves the service-level manager permission and that migration 096
 * upgrades a populated pre-096 database without touching old rows.
 *
 * Run: npm run test:reorder
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-reorder-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'reorder.db');
app.setPath('userData', path.join(tmpDir, 'userdata'));

const { DatabaseSync } = require('node:sqlite');
const { initDatabase, getDb } = require('../dist/main/db.js');
const auth = require('../dist/main/services/auth.js');
const reorder = require('../dist/main/services/reorder.js');
const purchases = require('../dist/main/services/purchases.js');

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

function throws(fn, expected) {
  try {
    fn();
    return false;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return expected ? message.toLowerCase().includes(expected.toLowerCase()) : true;
  }
}

async function run() {
  await initDatabase();
  const db = getDb();
  auth.setSessionUser(1); // seeded owner

  section('1 - settings and schema');

  const settings = reorder.getReorderSettings();
  check('window defaults to 30 days', settings.window_days === 30, String(settings.window_days));
  check('safety defaults to 7 days', settings.safety_days === 7);
  check('cover defaults to 14 days', settings.cover_days === 14);
  check('default lead time is 7 days', settings.default_lead_days === 7);

  const productCols = db
    .prepare('PRAGMA table_info(products)')
    .all()
    .map((row) => row.name);
  const supplierCols = db
    .prepare('PRAGMA table_info(suppliers)')
    .all()
    .map((row) => row.name);
  check('products.lead_time_days was added', productCols.includes('lead_time_days'));
  check('suppliers.lead_time_days was added', supplierCols.includes('lead_time_days'));
  check(
    'the sale_items product index exists',
    !!db
      .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_sale_items_product'")
      .get()
  );

  section('2 - fixtures');

  const set = db.prepare('INSERT OR REPLACE INTO admin_settings (key, value) VALUES (?, ?)');
  set.run('reorder_window_days', '30');
  set.run('reorder_safety_days', '7');
  set.run('reorder_cover_days', '14');
  set.run('reorder_default_lead_days', '7');

  const supplierA = Number(
    db
      .prepare("INSERT INTO suppliers (name, phone, balance) VALUES ('Alpha Traders', '0300-1', 0)")
      .run().lastInsertRowid
  );
  const supplierB = Number(
    db
      .prepare("INSERT INTO suppliers (name, phone, balance) VALUES ('Beta Supplies', '0300-2', 0)")
      .run().lastInsertRowid
  );

  const addProduct = (name, stock, minStock, supplierId, lead) =>
    Number(
      db
        .prepare(
          `INSERT INTO products
             (name, stock_qty, min_stock_level, cost_price, sale_price, last_supplier_id, lead_time_days, active)
           VALUES (?, ?, ?, 10, 15, ?, ?, 1)`
        )
        .run(name, stock, minStock, supplierId, lead).lastInsertRowid
    );

  let invoiceSeq = 0;
  const addSale = (productId, qty, daysAgo = 5) => {
    invoiceSeq += 1;
    const saleId = Number(
      db
        .prepare(
          `INSERT INTO sales
             (invoice_no, user_id, subtotal, tax_amount, discount_amount, total_amount, status, created_at)
           VALUES (?, 1, ?, 0, 0, ?, 'completed', datetime('now', ?))`
        )
        .run(`R-${invoiceSeq}`, qty * 10, qty * 10, `-${daysAgo} days`).lastInsertRowid
    );
    db.prepare(
      `INSERT INTO sale_items (sale_id, product_id, qty, unit_price, discount, tax_rate, line_total)
       VALUES (?, ?, ?, 10, 0, 0, ?)`
    ).run(saleId, productId, qty, qty * 10);
  };

  const highSales = addProduct('High Sales', 10, 0, supplierA, null);
  addSale(highSales, 60); // 60 / 30 days = 2 per day

  const onOrder = addProduct('On Order', 10, 0, supplierA, null);
  addSale(onOrder, 60);

  const expiring = addProduct('Expiring', 100, 0, supplierB, null);
  addSale(expiring, 60);
  db.prepare(
    `INSERT INTO product_batches (product_id, batch_number, quantity, cost_price, expiry_date)
     VALUES (?, 'EXP-1', 80, 10, date('now', '+3 days'))`
  ).run(expiring);

  const noData = addProduct('No Data', 5, 10, null, null);

  const negative = addProduct('Negative Stock', -5, 0, supplierA, null);
  addSale(negative, 30); // 1 per day

  const pack = addProduct('Pack of 12', 0, 0, supplierB, null);
  addSale(pack, 30); // 1 per day → target 21 → rounds to 24
  db.prepare(
    `INSERT INTO product_units (product_id, level, name, quantity_in_base_units, is_base)
     VALUES (?, 1, 'Box', 12, 0)`
  ).run(pack);

  const healthy = addProduct('Healthy', 1000, 0, supplierB, null);
  addSale(healthy, 30);

  // An OPEN order (20 units) for `On Order` — it must reduce the suggestion.
  const openPo = purchases.createPurchaseOrder(
    supplierA,
    [{ product_id: onOrder, qty: 20, unit_cost: 10 }],
    { status: 'ordered' }
  );
  check('the open purchase order exists', Number(openPo.id) > 0);

  section('3 - suggestions');

  const rows = reorder.listReorderSuggestions({ windowDays: 30, limit: 100 });
  const byName = Object.fromEntries(rows.map((row) => [row.name, row]));

  check('all six demand products are listed', rows.length === 7, `${rows.length} rows`);

  check('High Sales avg is 2/day', near(byName['High Sales'].avg_daily_sales, 2));
  check('High Sales reorder point is 28', near(byName['High Sales'].reorder_point, 28));
  check('High Sales target is 42', near(byName['High Sales'].target_stock, 42));
  check('High Sales suggests 32', near(byName['High Sales'].suggested_qty, 32));
  check('High Sales days left is 5', near(byName['High Sales'].days_left, 5));
  check('High Sales is flagged', byName['High Sales'].needs_reorder === true);
  check('High Sales supplier is Alpha', byName['High Sales'].supplier_name === 'Alpha Traders');

  check('On Order carries 20 on order', near(byName['On Order'].on_order_qty, 20));
  check('On Order suggests 12 (42 - 10 - 20)', near(byName['On Order'].suggested_qty, 12));

  check('Expiring carries 80 expiring', near(byName['Expiring'].expiring_qty, 80));
  check(
    'Expiring usable stock is 20 (100 - 80)',
    near(byName['Expiring'].stock_qty - byName['Expiring'].expiring_qty, 20)
  );
  check('Expiring suggests 22 (42 - 20)', near(byName['Expiring'].suggested_qty, 22));
  check('Expiring reason is expiring_soon', byName['Expiring'].reason === 'expiring_soon');

  check('No Data suggests 0', byName['No Data'].suggested_qty === 0);
  check('No Data reason is no_data', byName['No Data'].reason === 'no_data');
  check('No Data below the manual minimum still flags', byName['No Data'].needs_reorder === true);
  check('No Data below_min_stock is true', byName['No Data'].below_min_stock === true);

  check('Negative stock suggests 21', near(byName['Negative Stock'].suggested_qty, 21));
  check('Negative stock reason is negative', byName['Negative Stock'].reason === 'negative');
  check(
    'Negative stock floors usable stock at 0',
    byName['Negative Stock'].suggested_qty === byName['Negative Stock'].target_stock
  );

  check('Pack of 12 rounds 21 up to 24', near(byName['Pack of 12'].suggested_qty, 24));
  check('Healthy is not flagged', byName['Healthy'].needs_reorder === false);

  const onlyBelow = reorder.listReorderSuggestions({ onlyBelow: true, limit: 100 });
  check('onlyBelow returns only flagged rows', onlyBelow.every((row) => row.needs_reorder));
  check('onlyBelow includes the no-data manual-minimum row', onlyBelow.some((r) => r.name === 'No Data'));

  const supplierRows = reorder.listReorderSuggestions({ supplierId: supplierB, limit: 100 });
  check(
    'the supplier filter returns only that supplier',
    supplierRows.length > 0 && supplierRows.every((row) => row.supplier_id === supplierB)
  );

  const searchRows = reorder.listReorderSuggestions({ search: 'pack', limit: 100 });
  check('the search filter matches by name', searchRows.length === 1 && searchRows[0].name === 'Pack of 12');

  check('the dashboard count sees the suggested rows', reorder.countReorderSuggestions() >= 4);

  section('4 - draft purchase order grouping');

  const created = reorder.createReorderPurchaseOrders(
    [
      { product_id: highSales, qty: 5 },
      { product_id: negative, qty: 3 },
      { product_id: noData, qty: 2 }, // no supplier -> skipped
      { product_id: highSales, qty: 1 }, // duplicate line -> merged to 6
    ],
    { status: 'draft' }
  );

  check('one purchase order is created (one supplier)', created.created.length === 1);
  check('the order belongs to Alpha Traders', created.created[0].supplier_id === supplierA);
  check('it carries two lines', created.created[0].item_count === 2);
  check(
    'a draft stores no money until it is sent (existing purchase rule)',
    created.created[0].total === 0,
    `draft total=${created.created[0].total}`
  );
  check('the no-supplier row is skipped', created.skipped.length === 1 && created.skipped[0].reason === 'no_supplier');
  check('nothing failed', created.failed.length === 0);

  const po = purchases.getPurchaseOrder(created.created[0].po_id);
  check('the purchase order is a draft', po && po.status === 'draft');
  check('the draft has two items', po && po.items.length === 2);
  const highLine = po.items.find((item) => Number(item.product_id) === highSales);
  const negativeLine = po.items.find((item) => Number(item.product_id) === negative);
  check('the High Sales line is 6 units', highLine && near(highLine.qty, 6), highLine ? String(highLine.qty) : 'missing');
  check('the duplicate product lines were merged into it', !!highLine && near(highLine.qty, 6));
  check('the Negative Stock line is 3 units', negativeLine && near(negativeLine.qty, 3));

  const afterCreate = reorder.listReorderSuggestions({ limit: 100 });
  const afterHigh = afterCreate.find((row) => row.product_id === highSales);
  check('the new draft is counted as on order', afterHigh && near(afterHigh.on_order_qty, 6));

  const ordered = reorder.createReorderPurchaseOrders([{ product_id: highSales, qty: 2 }], {
    status: 'ordered',
  });
  check(
    'an ordered reorder PO carries the real money total',
    ordered.created.length === 1 && near(ordered.created[0].total, 20),
    `total=${ordered.created[0]?.total}`
  );

  section('5 - manager permission is enforced in the service');

  const cashier = auth.createUser({
    username: 'reorder_cashier',
    role: 'cashier',
    pin: '4321',
    password: 'Cashier@123',
  });
  auth.setSessionUser(Number(cashier.id));
  check('a cashier cannot list suggestions', throws(() => reorder.listReorderSuggestions(), 'permission'));
  check(
    'a cashier cannot create reorder purchase orders',
    throws(() => reorder.createReorderPurchaseOrders([{ product_id: highSales, qty: 1 }]), 'permission')
  );
  auth.setSessionUser(1);
  check('the owner can list again', reorder.listReorderSuggestions({ limit: 1 }).length === 1);

  section('6 - migration 096 upgrades a populated pre-096 database');

  const upgradeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-reorder-upgrade-'));
  const upgradeDb = new DatabaseSync(path.join(upgradeDir, 'pre096.db'));
  upgradeDb.exec(`
    CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT NOT NULL, stock_qty REAL DEFAULT 0);
    CREATE TABLE suppliers (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE admin_settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE sale_items (id INTEGER PRIMARY KEY, product_id INTEGER);
    CREATE TABLE purchase_items (id INTEGER PRIMARY KEY, product_id INTEGER);
    INSERT INTO products (name, stock_qty) VALUES ('Old Product', 7);
    INSERT INTO suppliers (name) VALUES ('Old Supplier');
    INSERT INTO admin_settings (key, value) VALUES ('reorder_window_days', '45');
  `);
  const migration = require('../migrations/096_smart_reorder.js');

  migration.up(upgradeDb);
  const oldProduct = upgradeDb.prepare("SELECT name, stock_qty FROM products WHERE name = 'Old Product'").get();
  check('the old product row survives', oldProduct && near(oldProduct.stock_qty, 7));
  check(
    'the old product gained the new column',
    upgradeDb
      .prepare('PRAGMA table_info(products)')
      .all()
      .some((row) => row.name === 'lead_time_days')
  );
  const keptWindow = upgradeDb
    .prepare("SELECT value FROM admin_settings WHERE key = 'reorder_window_days'")
    .get();
  check('an existing setting is not overwritten', keptWindow && keptWindow.value === '45');

  migration.up(upgradeDb); // idempotent second run
  check(
    'a second run is a no-op',
    upgradeDb.prepare("SELECT COUNT(*) AS c FROM products WHERE name = 'Old Product'").get().c === 1
  );
  upgradeDb.close();

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All reorder checks passed.');
  app.exit(0);
}

run().catch((error) => {
  console.error('Reorder suite crashed:', error);
  app.exit(1);
});
