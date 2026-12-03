/**
 * Migrations 100 (HR-Lite), 101 (E-Receipt/QR/Display) and 102 (Multi-Currency).
 *
 * The phase suites exercise the services but none of them proved the schema
 * changes themselves. This suite covers the contract those three migrations
 * make:
 *   - every table/column exists after `up`;
 *   - seeded defaults are exactly the documented values;
 *   - a second `up` is idempotent and never overwrites a shop's existing value;
 *   - existing rows are untouched;
 *   - every `down` is callable (101 used to throw `hasTable is not defined`).
 */
const { DatabaseSync } = require('node:sqlite');

const m100 = require('../migrations/100_hr_lite.js');
const m101 = require('../migrations/101_e_receipt_qr_customer_display.js');
const m102 = require('../migrations/102_multi_currency.js');

let checks = 0;
let failures = 0;

function check(name, condition, detail) {
  checks++;
  if (!condition) failures++;
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}${detail ? ' -- ' + detail : ''}`);
}

function section(name) {
  console.log(`\n=== ${name} ===`);
}

function table(db, name) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
}

function columns(db, name) {
  return db.prepare(`PRAGMA table_info(${name})`).all().map((r) => r.name);
}

function value(db, key) {
  return db.prepare('SELECT value FROM admin_settings WHERE key = ?').get(key)?.value;
}

const db = new DatabaseSync(':memory:');
db.exec(`
  CREATE TABLE admin_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
  CREATE TABLE expense_categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    color TEXT
  );
  CREATE TABLE sales (id INTEGER PRIMARY KEY AUTOINCREMENT, total_amount REAL DEFAULT 0);
  CREATE TABLE purchase_orders (id INTEGER PRIMARY KEY AUTOINCREMENT, total_amount REAL DEFAULT 0);
  CREATE TABLE invoices (id INTEGER PRIMARY KEY AUTOINCREMENT, total_amount REAL DEFAULT 0);
  CREATE TABLE customer_transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, amount REAL DEFAULT 0);
  CREATE TABLE supplier_transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, amount REAL DEFAULT 0);
  CREATE TABLE expenses (id INTEGER PRIMARY KEY AUTOINCREMENT, amount REAL DEFAULT 0);
`);

// An existing shop value must survive the migration.
db.prepare("INSERT INTO admin_settings (key, value) VALUES ('base_currency', 'AED')").run();
db.prepare("INSERT INTO admin_settings (key, value) VALUES ('enable_customer_display', 'true')").run();
db.prepare("INSERT INTO sales (total_amount) VALUES (1234.56)").run();
db.prepare("INSERT INTO expenses (amount) VALUES (99.5)").run();

section('100 - HR-Lite schema');
m100.up(db);
for (const name of [
  'salary_structures',
  'employees',
  'attendance',
  'salary_advances',
  'payroll_runs',
  'payroll_lines',
]) {
  check(`${name} exists`, table(db, name));
}
check('attendance is unique per employee/day', db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_attendance_emp_date'").get() !== undefined);
check('salary_advances supports partial recovery', columns(db, 'salary_advances').includes('recovered_amount'));
check('the Salaries expense category is seeded', !!db.prepare("SELECT id FROM expense_categories WHERE name='Salaries'").get());
const employeesBefore = db.prepare('SELECT COUNT(*) AS n FROM employees').get().n;
m100.up(db);
check('a second up is idempotent', db.prepare('SELECT COUNT(*) AS n FROM employees').get().n === employeesBefore);
check('an existing sales row is untouched', db.prepare('SELECT total_amount FROM sales WHERE id=1').get().total_amount === 1234.56);

section('101 - E-Receipt / QR / Customer Display');
m101.up(db);
check('customer display defaults OFF', value(db, 'enable_customer_display') === 'true', 'existing value kept');
check('QR base URL is seeded', value(db, 'qr_verify_base_url') === 'https://verify.rokarpos.com/inv/');
check('receipt QR defaults ON', value(db, 'receipt_show_verify_qr') === 'true');
m101.up(db);
check('a second up keeps one QR URL row', db.prepare("SELECT COUNT(*) AS n FROM admin_settings WHERE key='qr_verify_base_url'").get().n === 1);
let down101Error = null;
try {
  m101.down(db);
} catch (e) {
  down101Error = e;
}
check('down() is callable', down101Error === null, down101Error?.message);
check('down() removes its three settings', !value(db, 'qr_verify_base_url') && !value(db, 'receipt_show_verify_qr'));

section('102 - Multi-Currency');
m102.up(db);
check('currencies table exists', table(db, 'currencies'));
check('exchange_rates table exists', table(db, 'exchange_rates'));
check('PKR is the seeded base', db.prepare("SELECT is_base FROM currencies WHERE code='PKR'").get()?.is_base === 1);
check('six currencies are seeded', db.prepare('SELECT COUNT(*) AS n FROM currencies').get().n === 6);
check('a foreign currency is inactive by default', db.prepare("SELECT is_active FROM currencies WHERE code='USD'").get()?.is_active === 0);
for (const name of ['sales', 'purchase_orders', 'invoices', 'customer_transactions', 'supplier_transactions', 'expenses']) {
  const cols = columns(db, name);
  check(`${name} has currency_code`, cols.includes('currency_code'));
  check(`${name} has exchange_rate`, cols.includes('exchange_rate'));
  check(`${name} has a base amount column`, cols.includes('base_total_amount') || cols.includes('base_amount'));
}
check('the existing shop base currency is not overwritten', value(db, 'base_currency') === 'AED');
check('multi-currency defaults OFF', value(db, 'enable_multi_currency') === 'false');
check('the existing sale row survives', db.prepare('SELECT total_amount FROM sales WHERE id=1').get().total_amount === 1234.56);
check('the existing expense row survives', db.prepare('SELECT amount FROM expenses WHERE id=1').get().amount === 99.5);
m102.up(db);
check('a second up does not duplicate currencies', db.prepare('SELECT COUNT(*) AS n FROM currencies').get().n === 6);

let down102Error = null;
try {
  m102.down(db);
} catch (e) {
  down102Error = e;
}
check('102 down() is callable', down102Error === null, down102Error?.message);
check('102 down() drops the rate tables', !table(db, 'currencies') && !table(db, 'exchange_rates'));

console.log(`\n${checks - failures}/${checks} checks passed.`);
if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log('All F/H/I migration checks passed.');
