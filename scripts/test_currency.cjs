/**
 * Phase I — multi-currency maths, timezone and document snapshots.
 *
 * The original implementation divided where it should multiply: 100 USD
 * became 0.36 PKR and USD->AED became 0.0047. This suite pins the corrected
 * rules to real numbers, proves inverse-rate fallback, checks the shop timezone
 * is used for the rate date, and proves new documents write their currency
 * snapshot columns.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-currency-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'currency.db');
app.setPath('userData', path.join(tmpDir, 'userdata'));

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
const near = (a, b, eps = 0.01) => Math.abs(Number(a) - Number(b)) <= eps;

async function run() {
  const { initDatabase, getDb } = require('../dist/main/db.js');
  await initDatabase();
  const db = getDb();
  const admin = require('../dist/main/services/admin.js');
  const auth = require('../dist/main/services/auth.js');
  const currency = require('../dist/main/services/currency.js');
  const settings = require('../dist/main/services/settings.js');
  const inventory = require('../dist/main/services/inventory.js');
  const sales = require('../dist/main/services/sales.js');
  const expenses = require('../dist/main/services/expenses.js');
  const shifts = require('../dist/main/services/shifts.js');

  const owner = db.prepare("SELECT id FROM users WHERE role = 'owner' ORDER BY id LIMIT 1").get();
  auth.setSessionUser(owner.id);
  settings.setSetting('license_lifetime', '1');
  settings.setSetting('license_expires', '2099-12-31');

  section('1 - currencies and rates');
  check('multi-currency starts OFF', currency.isMultiCurrencyEnabled() === false);
  check('the base is PKR', currency.getBaseCurrency() === 'PKR');
  check('USD is seeded inactive', currency.listCurrencies().find((c) => c.code === 'USD')?.is_active === 0);

  const usd = currency.updateCurrency('USD', { is_active: 1 });
  const aed = currency.updateCurrency('AED', { is_active: 1 });
  const gbp = currency.updateCurrency('GBP', { is_active: 1 });
  check('USD/AED/GBP can be activated', usd.ok && aed.ok && gbp.ok);
  check(
    'a 3-letter invalid code is refused',
    currency.createCurrency({ code: 'US', name: 'Bad', symbol: '$' }).ok === false
  );
  check(
    'a rate with from = to is refused',
    currency.setExchangeRate({ from_code: 'USD', to_code: 'USD', rate: 1, date: '2026-01-01' }).ok === false
  );

  currency.setExchangeRate({ from_code: 'USD', to_code: 'PKR', rate: 278, date: '2026-01-01' });
  currency.setExchangeRate({ from_code: 'PKR', to_code: 'USD', rate: 0.0036, date: '2026-01-01' });
  currency.setExchangeRate({ from_code: 'PKR', to_code: 'AED', rate: 0.0131, date: '2026-01-01' });
  // GBP has only one direction: inverse fallback must still work.
  currency.setExchangeRate({ from_code: 'GBP', to_code: 'PKR', rate: 350, date: '2026-01-01' });

  section('2 - conversion maths');
  const usdToPkr = currency.convertCurrency(100, 'USD', 'PKR', '2026-02-01');
  check('100 USD = 27,800 PKR (multiply, not divide)', usdToPkr && near(usdToPkr.amount, 27800), JSON.stringify(usdToPkr));
  const usdToAed = currency.convertCurrency(100, 'USD', 'AED', '2026-02-01');
  check('100 USD = 364.18 AED (both legs multiply)', usdToAed && near(usdToAed.amount, 364.18), JSON.stringify(usdToAed));
  const pkrToUsd = currency.convertCurrency(10000, 'PKR', 'USD', '2026-02-01');
  check('10,000 PKR = 36 USD (direct base->foreign rate)', pkrToUsd && near(pkrToUsd.amount, 36), JSON.stringify(pkrToUsd));
  const pkrToGbp = currency.convertCurrency(35000, 'PKR', 'GBP', '2026-02-01');
  check('35,000 PKR = 100 GBP (inverse rate fallback)', pkrToGbp && near(pkrToGbp.amount, 100), JSON.stringify(pkrToGbp));
  const same = currency.convertCurrency(42, 'USD', 'USD', '2026-02-01');
  check('same currency is an identity', same && same.amount === 42 && same.rate === 1);
  const noRate = currency.convertCurrency(1, 'USD', 'SAR', '2026-02-01');
  check('a missing rate returns null (never a guessed number)', noRate === null);
  const beforeRate = currency.convertCurrency(1, 'USD', 'PKR', '2025-12-31');
  check('a future rate is not used for an earlier date', beforeRate === null);
  const latest = currency.convertCurrency(1, 'USD', 'PKR', '2026-02-01');
  check('the latest rate on/before the date is used', latest && near(latest.rate, 278));

  section('3 - shop timezone');
  admin.setAdminSetting('shop_timezone', 'Pacific/Kiritimati');
  check(
    'the conversion date follows the shop timezone, not UTC',
    currency.getShopDate(new Date('2026-01-01T10:00:00Z')) === '2026-01-02',
    currency.getShopDate(new Date('2026-01-01T10:00:00Z'))
  );
  admin.setAdminSetting('shop_timezone', 'Not/AZone');
  check(
    'an invalid timezone falls back safely',
    currency.getShopDate(new Date('2026-01-01T10:00:00Z')) === '2026-01-01'
  );
  admin.setAdminSetting('shop_timezone', 'Asia/Karachi');

  section('4 - document snapshots');
  const baseSnapshot = currency.documentCurrencySnapshot(null, '2026-02-01');
  check('the base snapshot is explicit PKR/1', baseSnapshot.currency_code === 'PKR' && baseSnapshot.exchange_rate === 1);
  const usdSnapshot = currency.documentCurrencySnapshot('USD', '2026-02-01');
  check('a foreign snapshot stores the document->base rate', usdSnapshot.currency_code === 'USD' && near(usdSnapshot.exchange_rate, 278));

  const cat = db.prepare("SELECT id FROM expense_categories ORDER BY id LIMIT 1").get();
  const expense = expenses.createExpense({
    category_id: cat.id,
    user_id: owner.id,
    title: 'Currency snapshot test',
    description: '',
    amount: 500,
    expense_date: '2026-02-01',
  });
  check('an expense is created', expense.ok === true, expense.message);
  const expenseRow = db.prepare('SELECT * FROM expenses WHERE id = ?').get(expense.id);
  check('the expense stores currency_code', expenseRow.currency_code === 'PKR', String(expenseRow.currency_code));
  check('the expense stores exchange_rate 1', Number(expenseRow.exchange_rate) === 1, String(expenseRow.exchange_rate));
  check('the expense stores base_amount', Number(expenseRow.base_amount) === 500, String(expenseRow.base_amount));

  shifts.openShift(0);
  const product = inventory.createProduct({
    name: 'Currency test item',
    sku: 'CUR-1',
    sale_price: 100,
    cost_price: 50,
    stock_qty: 10,
    tax_rate: 0,
  });
  const sale = sales.createSale({
    items: [{ product_id: product.id, qty: 2, price: 100, line_discount: 0, tax_rate: 0 }],
    payments: [{ mode: 'Cash', amount: 200 }],
  });
  check('a sale is created', sale && sale.sale && sale.sale.id > 0, JSON.stringify(sale));
  const saleRow = db.prepare('SELECT * FROM sales WHERE id = ?').get(sale.sale.id);
  check('the sale stores currency_code', saleRow.currency_code === 'PKR', String(saleRow.currency_code));
  check('the sale stores exchange_rate 1', Number(saleRow.exchange_rate) === 1, String(saleRow.exchange_rate));
  check('the sale stores base_total_amount', Number(saleRow.base_total_amount) === 200, String(saleRow.base_total_amount));

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All currency checks passed.');
  app.exit(0);
}

run().catch((e) => {
  console.error('Currency suite crashed:', e);
  app.exit(1);
});
