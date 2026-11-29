#!/usr/bin/env node
/**
 * Phase 6, M6.D — the TAX GROUP.
 *
 * The suite runs the REAL services against a throwaway database and asserts the
 * rules a tax group has to hold:
 *
 *   1. the group keeps SEVERAL rates (the legacy `taxes` table could only keep
 *      one), and they survive a round-trip through the database;
 *   2. a group with no rate is refused;
 *   3. the product's OWN tax rate stays the primary — the group OVERRIDES it,
 *      but only when the group is set on the product;
 *   4. the SALE uses the group's rate, even when the caller sends the legacy
 *      rate (a direct IPC call cannot sell with the wrong tax);
 *   5. deleting the group leaves the product's own rate exactly as it was;
 *   6. the rate list is never trusted blindly — junk in, nothing out.
 *
 * Usage (after `npm run build:main`):
 *   npx electron scripts/test_taxGroups.cjs
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-tax-groups-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'tax-groups-test.db');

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
  const dims = require('../dist/main/services/productDimensions.js');
  const sales = require('../dist/main/services/sales.js');
  const shifts = require('../dist/main/services/shifts.js');
  const settings = require('../dist/main/services/settings.js');
  const auth = require('../dist/main/services/auth.js');

  settings.setSetting('license_lifetime', '1');
  settings.setSetting('license_expires', '2099-12-31');
  auth.setSessionUser(1);
  shifts.openShift(1000);

  console.log('=== Rokar POS - the tax group (M6.D) ===');

  /* ── 1. the group keeps several rates ─────────────────────────────────── */
  section('1 - the tax group keeps several rates');

  const group = dims.createTaxGroup('Standard FMCG', [
    { rate_name: 'GST', rate: 18, inclusive: false },
    { rate_name: 'VAT', rate: 5, inclusive: false },
  ]);
  check('the group was created', group.id > 0, String(group.id));
  check('it kept both rates', group.rates.length === 2, JSON.stringify(group.rates));
  check('the first rate is the GST', group.rates[0].rate_name === 'GST', JSON.stringify(group.rates[0]));
  check('the rate is the number', group.rates[0].rate === 18, String(group.rates[0].rate));

  const readBack = dims.getTaxGroup(group.id);
  check('the rates survive the database', readBack && readBack.rates.length === 2, JSON.stringify(readBack && readBack.rates));
  check('the rates are in the list', dims.listTaxGroups().some((g) => g.id === group.id), '');

  let noRates = null;
  try {
    dims.createTaxGroup('Empty Group', []);
  } catch (e) {
    noRates = e;
  }
  check('a group with no rate is refused', !!noRates, noRates ? noRates.message : 'no error');

  let duplicate = null;
  try {
    dims.createTaxGroup('standard fmcg', [{ rate_name: 'GST', rate: 10, inclusive: false }]);
  } catch (e) {
    duplicate = e;
  }
  check('the same group name (any case) is refused', !!duplicate, duplicate ? duplicate.message : 'no error');

  const updated = dims.updateTaxGroup(group.id, 'Standard FMCG 2026', [
    { rate_name: 'GST', rate: 18, inclusive: false },
  ]);
  check('the group was updated', updated.name === 'Standard FMCG 2026' && updated.rates.length === 1, JSON.stringify(updated));

  /* ── 2. the product's own rate stays the primary ──────────────────────── */
  section('2 - the group overrides the product rate — only when it is set');

  const plain = inventory.createProduct({
    name: 'Plain Tax Product',
    sku: 'TAX-1',
    barcode: '9710000000001',
    cost_price: 100,
    sale_price: 100,
    tax_rate: 5,
  });
  check(
    'a product with no group keeps its own rate',
    dims.resolveProductTaxRate(plain) === 5,
    String(dims.resolveProductTaxRate(plain))
  );

  const grouped = inventory.createProduct({
    name: 'Grouped Tax Product',
    sku: 'TAX-2',
    barcode: '9710000000002',
    cost_price: 100,
    sale_price: 100,
    tax_rate: 5,
    tax_group_id: group.id,
  });
  check(
    "the group's rate wins",
    dims.resolveProductTaxRate(grouped) === 18,
    String(dims.resolveProductTaxRate(grouped))
  );
  check(
    'the whole rate list is available',
    dims.resolveProductTaxRates(grouped).length === 1,
    JSON.stringify(dims.resolveProductTaxRates(grouped))
  );

  /* ── 3. the SALE uses the group's rate ─────────────────────────────────── */
  section('3 - the sale uses the group rate');

  const sale = sales.createSale({
    items: [{ product_id: grouped.id, qty: 1, price: 100, line_discount: 0, tax_rate: 5 }],
    payments: [{ mode: 'cash', amount: 118 }],
  });
  const saleRow = db.prepare('SELECT * FROM sales WHERE id = ?').get(sale.sale.id);
  check('the tax is the group rate (18%), not the line rate (5%)', near(saleRow.tax_amount, 18), String(saleRow.tax_amount));
  check('the total carries the tax', near(saleRow.total_amount, 118), String(saleRow.total_amount));
  const itemRow = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').get(sale.sale.id);
  check('the line keeps the group rate', near(itemRow.tax_rate, 18), String(itemRow.tax_rate));

  const plainSale = sales.createSale({
    items: [{ product_id: plain.id, qty: 1, price: 100, line_discount: 0, tax_rate: 5 }],
    payments: [{ mode: 'cash', amount: 105 }],
  });
  const plainSaleRow = db.prepare('SELECT * FROM sales WHERE id = ?').get(plainSale.sale.id);
  check('a product with no group is taxed exactly as before', near(plainSaleRow.tax_amount, 5), String(plainSaleRow.tax_amount));

  /* ── 4. deleting the group ────────────────────────────────────────────── */
  section('4 - deleting the group leaves the product alone');

  check('the group was deleted', dims.deleteTaxGroup(group.id), '');
  const afterDelete = db.prepare('SELECT * FROM products WHERE id = ?').get(grouped.id);
  check('the product is still there', !!afterDelete, '');
  check('the product has no group now', afterDelete.tax_group_id === null, String(afterDelete.tax_group_id));
  check('the product keeps its own rate', Number(afterDelete.tax_rate) === 5, String(afterDelete.tax_rate));
  // `Product.tax_rate` is the EFFECTIVE rate (the group's rate while the group
  // is set), so the deleted-group check must read the product back — the
  // in-memory object still carries the old group's 18.
  const groupedAfter = inventory.getProduct(grouped.id);
  check(
    'the product is taxed by its own rate again',
    dims.resolveProductTaxRate(groupedAfter) === 5,
    String(dims.resolveProductTaxRate(groupedAfter))
  );

  const afterSale = sales.createSale({
    items: [{ product_id: grouped.id, qty: 1, price: 100, line_discount: 0, tax_rate: 5 }],
    payments: [{ mode: 'cash', amount: 105 }],
  });
  const afterSaleRow = db.prepare('SELECT * FROM sales WHERE id = ?').get(afterSale.sale.id);
  check('the sale is taxed by the product rate again', near(afterSaleRow.tax_amount, 5), String(afterSaleRow.tax_amount));

  /* ── 5. the rate list is never trusted blindly ─────────────────────────── */
  section('5 - the rate list is never trusted blindly');

  check('junk is dropped', dims.normalizeTaxRates(null).length === 0, '');
  check('a broken JSON string is dropped', dims.normalizeTaxRates('{not json').length === 0, '');
  check('a number is dropped', dims.normalizeTaxRates(42).length === 0, '');
  check('a rate without a number is dropped', dims.normalizeTaxRates([{ rate_name: 'X' }]).length === 0, '');
  check(
    'a good rate survives',
    dims.normalizeTaxRates([{ rate_name: 'GST', rate: 18 }])[0].rate === 18,
    JSON.stringify(dims.normalizeTaxRates([{ rate_name: 'GST', rate: 18 }]))
  );
  check(
    'the inclusive flag is read',
    dims.normalizeTaxRates([{ rate_name: 'GST', rate: 18, inclusive: 1 }])[0].inclusive === true,
    ''
  );

  /* ── 6. INCLUSIVE vs EXCLUSIVE ────────────────────────────────────────── */
  section('6 - an inclusive tax is inside the price, an exclusive one is added');

  const salesService = require('../dist/main/services/sales.js');
  const cartMath = require('../dist/shared/cartMath.js');

  const exclusiveGroup = dims.createTaxGroup('Exclusive GST', [
    { rate_name: 'GST', rate: 18, inclusive: false },
  ]);
  const inclusiveGroup = dims.createTaxGroup('Inclusive GST', [
    { rate_name: 'GST', rate: 18, inclusive: true },
  ]);

  const exclusiveTotals = salesService.computeTotals([
    { product_id: 1, qty: 1, price: 100, line_discount: 0, tax_rate: 18, tax_inclusive: false },
  ]);
  check('an exclusive tax is ADDED to the price', near(exclusiveTotals.total, 118), String(exclusiveTotals.total));
  check('the exclusive tax is reported', near(exclusiveTotals.tax_amount, 18), String(exclusiveTotals.tax_amount));

  const inclusiveTotals = salesService.computeTotals([
    { product_id: 1, qty: 1, price: 100, line_discount: 0, tax_rate: 18, tax_inclusive: true },
  ]);
  check('an inclusive tax is INSIDE the price', near(inclusiveTotals.total, 100), String(inclusiveTotals.total));
  check(
    'the inclusive tax is still reported (extracted from the price)',
    near(inclusiveTotals.tax_amount, (100 * 18) / 118),
    String(inclusiveTotals.tax_amount)
  );

  // The CART must agree with the bill, or the cashier sees one number and the
  // shop gets another.
  const cartLine = {
    product_id: 1,
    name: 'Cart line',
    qty: 1,
    price: 100,
    retail_price: 100,
    wholesale_price: null,
    cost_price: 0,
    line_discount: 0,
    tax_rate: 18,
    tax_inclusive: true,
    expired: false,
    shelf_location: null,
    stock_qty: 0,
    units: [],
    selected_unit_level: 0,
  };
  const cartTotals = cartMath.lineTotals([cartLine], 0, 'amount', {});
  check('the cart agrees with the bill (inclusive)', near(cartTotals.total, inclusiveTotals.total), String(cartTotals.total));
  check('the cart agrees with the bill (exclusive)', near(
    cartMath.lineTotals([{ ...cartLine, tax_inclusive: false }], 0, 'amount', {}).total,
    exclusiveTotals.total
  ), '');

  /* ── 7. the RECEIPT carries the tax ───────────────────────────────────── */
  section('7 - the receipt carries the tax');

  const receiptTemplates = require('../dist/main/services/receiptTemplates.js');
  const taxProduct = inventory.createProduct({
    name: 'Receipt Tax Product',
    sku: 'TAX-3',
    barcode: '9710000000003',
    cost_price: 100,
    sale_price: 100,
    tax_rate: 18,
  });
  const taxSale = sales.createSale({
    items: [{ product_id: taxProduct.id, qty: 1, price: 100, line_discount: 0, tax_rate: 18 }],
    payments: [{ mode: 'cash', amount: 118 }],
  });
  const receiptHtml = receiptTemplates.buildReceiptHtml(taxSale.sale.id);
  check('the receipt was built', typeof receiptHtml === 'string' && receiptHtml.length > 200, String(receiptHtml?.length));
  check('the receipt has a tax line', /tax/i.test(receiptHtml), 'no tax on the receipt');
  check('the receipt shows the tax amount', receiptHtml.includes('18'), 'no 18 on the receipt');

  /* ── 8. the group drives the receipt's tax too ────────────────────────── */
  section('8 - a grouped product is taxed on the receipt as well');

  const receiptGroup = dims.createTaxGroup('Receipt GST', [
    { rate_name: 'GST', rate: 18, inclusive: false },
  ]);
  const receiptProduct = inventory.createProduct({
    name: 'Receipt Grouped Product',
    sku: 'TAX-4',
    barcode: '9710000000004',
    cost_price: 100,
    sale_price: 100,
    tax_rate: 5,
    tax_group_id: receiptGroup.id,
  });
  const groupedSale = sales.createSale({
    items: [{ product_id: receiptProduct.id, qty: 1, price: 100, line_discount: 0, tax_rate: 5 }],
    payments: [{ mode: 'cash', amount: 118 }],
  });
  const groupedRow = db.prepare('SELECT * FROM sales WHERE id = ?').get(groupedSale.sale.id);
  check("the group's rate was used", near(groupedRow.tax_amount, 18), String(groupedRow.tax_amount));
  const groupedReceipt = receiptTemplates.buildReceiptHtml(groupedSale.sale.id);
  check('the receipt has the tax line', /tax/i.test(groupedReceipt), 'no tax on the receipt');

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All tax-group checks passed.');
  app.exit(0);
}

run().catch((e) => {
  console.error('tax groups suite crashed:', e);
  app.exit(1);
});
