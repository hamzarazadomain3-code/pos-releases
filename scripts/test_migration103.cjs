/**
 * Migration 103 test (Phase J — Restaurant module).
 *
 * Verifies:
 *   - the feature toggle `restaurant` is seeded OFF (the module is hidden)
 *   - the four restaurant tables are created
 *   - the four sales columns are added and NULLABLE (old sales are untouched)
 *   - the admin settings are seeded with their defaults
 *   - the default KOT template is seeded
 *   - idempotent: a second run changes nothing and breaks nothing
 *   - non-destructive: an existing row (a sale, a setting) is never touched
 */
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');

const migration = require('../migrations/103_restaurant.js');

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (!condition) throw new Error('Assertion failed: ' + message);
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message}: expected "${expected}", got "${actual}"`);
  }
}

function test(name, fn) {
  try {
    fn();
    console.log('  ok  ' + name);
    passed++;
  } catch (e) {
    console.error('FAIL  ' + name);
    console.error('      ' + (e instanceof Error ? e.message : String(e)));
    failed++;
  }
}

/** A database that already has the tables the migration touches. */
function makeDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      unit_id INTEGER
    );
    CREATE TABLE sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_no TEXT,
      total_amount REAL DEFAULT 0
    );
    CREATE TABLE admin_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE feature_toggles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      feature_name TEXT UNIQUE NOT NULL,
      is_enabled INTEGER DEFAULT 1,
      description TEXT,
      updated_by INTEGER,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);
  return db;
}

console.log('\n=== Migration 103 tests (Phase J) ===');

async function runTests() {
  test('the feature toggle is seeded OFF', () => {
    const db = makeDb();
    migration.up(db);
    const row = db.prepare("SELECT is_enabled FROM feature_toggles WHERE feature_name = 'restaurant'").get();
    assert(row, 'the restaurant toggle should exist');
    assertEqual(row.is_enabled, 0, 'the module starts OFF');
    db.close();
  });

  test('an existing toggle value is never overwritten', () => {
    const db = makeDb();
    db.prepare("INSERT INTO feature_toggles (feature_name, is_enabled) VALUES ('restaurant', 1)").run();
    migration.up(db);
    const row = db.prepare("SELECT is_enabled FROM feature_toggles WHERE feature_name = 'restaurant'").get();
    assertEqual(row.is_enabled, 1, 'the owner\'s own switch survives');
    db.close();
  });

  test('the four restaurant tables are created', () => {
    const db = makeDb();
    migration.up(db);
    for (const t of ['tables', 'table_orders', 'table_order_items', 'kot_templates']) {
      const row = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
      assert(row, `the ${t} table should exist`);
    }
    db.close();
  });

  test('the migration does NOT widen the sales table', () => {
    // A table order is not a sale: the restaurant money lives in `payments`
    // (ref_type='restaurant_order'). So the migration must leave `sales`
    // alone — four extra nullable columns widened every sale row and pushed
    // the dashboard's cold read on 100k sales from 472 ms to 1157 ms.
    const db = makeDb();
    db.prepare("INSERT INTO sales (invoice_no, total_amount) VALUES ('INV-1', 100)").run();
    const before = db.prepare('PRAGMA table_info(sales)').all().map((r) => r.name);
    migration.up(db);
    const after = db.prepare('PRAGMA table_info(sales)').all().map((r) => r.name);
    assertEqual(after.join(','), before.join(','), 'the sales columns must be untouched');
    for (const col of ['table_id', 'covers', 'service_charge_amount', 'tip_amount']) {
      assert(!after.includes(col), `sales.${col} must not exist`);
    }
    const sale = db.prepare("SELECT * FROM sales WHERE invoice_no = 'INV-1'").get();
    assertEqual(sale.total_amount, 100, 'the old sale keeps its money');
    db.close();
  });

  test('the order lines carry the inclusive-tax flag', () => {
    // An INCLUSIVE tax is already inside the price, so every line must know
    // which kind of tax it carries (the retail rule — shared/cartMath.ts).
    const db = makeDb();
    migration.up(db);
    const info = db.prepare('PRAGMA table_info(table_order_items)').all();
    const row = info.find((r) => r.name === 'tax_inclusive');
    assert(row, 'the table_order_items.tax_inclusive column should exist');
    assertEqual(row.notnull, 1, 'tax_inclusive must never be NULL');
    assertEqual(String(row.dflt_value), '0', 'an old line is an exclusive-tax line');
    db.close();
  });

  test('the restaurant settings are seeded with their defaults', () => {
    const db = makeDb();
    migration.up(db);
    const read = (key) => db.prepare('SELECT value FROM admin_settings WHERE key = ?').get(key)?.value;
    assertEqual(read('service_charge_percent'), '0', 'no service charge by default');
    assertEqual(read('tip_enabled'), 'true', 'tips are allowed by default');
    assertEqual(read('default_kot_template'), '1', 'the default template');
    assertEqual(read('kitchen_printer'), 'auto', 'the kitchen printer asks every time');
    db.close();
  });

  test('an existing setting is never overwritten', () => {
    const db = makeDb();
    db.prepare("INSERT INTO admin_settings (key, value) VALUES ('service_charge_percent', '10')").run();
    migration.up(db);
    const row = db.prepare("SELECT value FROM admin_settings WHERE key = 'service_charge_percent'").get();
    assertEqual(row.value, '10', 'the shop\'s own service charge survives');
    db.close();
  });

  test('the default KOT template is seeded', () => {
    const db = makeDb();
    migration.up(db);
    const row = db.prepare("SELECT * FROM kot_templates WHERE name = 'Default Kitchen'").get();
    assert(row, 'the default template should exist');
    assertEqual(row.printer_key, 'kitchen', 'the default template prints on the kitchen slot');
    assertEqual(row.copies, 1, 'one copy by default');
    db.close();
  });

  test('the migration is idempotent', () => {
    const db = makeDb();
    db.prepare("INSERT INTO sales (invoice_no, total_amount) VALUES ('INV-2', 55)").run();
    migration.up(db);
    migration.up(db);
    const templates = db.prepare('SELECT COUNT(*) AS c FROM kot_templates').get();
    assertEqual(templates.c, 1, 'the template is not seeded twice');
    const toggles = db.prepare("SELECT COUNT(*) AS c FROM feature_toggles WHERE feature_name = 'restaurant'").get();
    assertEqual(toggles.c, 1, 'the toggle is not seeded twice');
    const sale = db.prepare("SELECT * FROM sales WHERE invoice_no = 'INV-2'").get();
    assertEqual(sale.total_amount, 55, 'the sale is untouched');
    db.close();
  });

  test('the migration works on a database without the admin tables', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, unit_id INTEGER); CREATE TABLE sales (id INTEGER PRIMARY KEY, invoice_no TEXT, total_amount REAL);');
    migration.up(db);
    const row = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tables'").get();
    assert(row, 'the restaurant tables are still created');
    db.close();
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

runTests().catch((e) => {
  console.error('Migration 103 suite crashed:', e);
  process.exit(1);
});
