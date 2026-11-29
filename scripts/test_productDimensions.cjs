#!/usr/bin/env node
/**
 * Phase 6, M6.D — the deeper PRODUCT DATA MODEL.
 *
 * The suite runs the REAL services against a throwaway database and asserts the
 * rules the new masters have to hold:
 *
 *   1. the migration is ADDITIVE — the old tables are untouched and the old
 *      product rows keep working (their new columns are simply NULL);
 *   2. the COMPANY master (create, rename, the duplicate refused, and deleting
 *      it leaves the products alone);
 *   3. the SUB-CATEGORY master (the same name in another category is fine,
 *      the same name in the SAME category is refused);
 *   4. the product's new columns are stored and read back;
 *   5. the PRODUCT GROUP (a bundle): the barcode belongs to ONE thing, the
 *      availability is the scarcest component, and the money split adds up
 *      EXACTLY;
 *   6. a bundle SALE really expands: the stock comes off each component, the
 *      bill is the bundle's price, and the sale keeps the bundle's trace;
 *   7. a normal (non-bundle) sale is untouched.
 *
 * Usage (after `npm run build:main`):
 *   npx electron scripts/test_productDimensions.cjs
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-product-dimensions-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'product-dimensions-test.db');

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
  const bundleMath = require('../dist/shared/bundleMath.js');

  settings.setSetting('license_lifetime', '1');
  settings.setSetting('license_expires', '2099-12-31');
  auth.setSessionUser(1);
  shifts.openShift(1000);

  console.log('=== Rokar POS - the deeper product data model (M6.D) ===');

  /* ── 1. the migration is additive ─────────────────────────────────────── */
  section('1 - the migration only adds');

  const productCols = db.prepare('PRAGMA table_info(products)').all().map((r) => r.name);
  check('products has company_id', productCols.includes('company_id'), productCols.join(','));
  check('products has sub_category_id', productCols.includes('sub_category_id'), '');
  check('products has tax_group_id', productCols.includes('tax_group_id'), '');
  check('products keeps its old columns', productCols.includes('tax_rate') && productCols.includes('category_id'), '');

  const saleItemCols = db.prepare('PRAGMA table_info(sale_items)').all().map((r) => r.name);
  check('sale_items has bundle_group_id', saleItemCols.includes('bundle_group_id'), saleItemCols.join(','));
  check('sale_items has bundle_qty', saleItemCols.includes('bundle_qty'), '');

  const taxCols = db.prepare('PRAGMA table_info(taxes)').all().map((r) => r.name);
  check(
    'the legacy taxes table is untouched',
    taxCols.join(',') === 'id,name,rate,inclusive',
    taxCols.join(',')
  );

  const legacy = inventory.createProduct({
    name: 'Legacy Product',
    sku: 'LEG-1',
    barcode: '9700000000001',
    cost_price: 10,
    sale_price: 20,
  });
  const legacyRow = db.prepare('SELECT * FROM products WHERE id = ?').get(legacy.id);
  check('an old-style product still works', legacyRow && legacyRow.name === 'Legacy Product', '');
  check('it has no company', legacyRow.company_id === null, String(legacyRow.company_id));
  check('it has no tax group', legacyRow.tax_group_id === null, String(legacyRow.tax_group_id));
  check('it keeps its own tax rate', Number(legacyRow.tax_rate) === 0, String(legacyRow.tax_rate));

  /* ── 2. the COMPANY master ────────────────────────────────────────────── */
  section('2 - the company master');

  const company = dims.createCompany('Nestle Pakistan');
  check('the company was created', company.id > 0, String(company.id));
  check('it is in the list', dims.listCompanies().some((c) => c.id === company.id), '');

  let duplicateCompany = null;
  try {
    dims.createCompany('nestle pakistan');
  } catch (e) {
    duplicateCompany = e;
  }
  check('the same name (any case) is refused', !!duplicateCompany, duplicateCompany ? duplicateCompany.message : 'no error');

  const renamed = dims.renameCompany(company.id, 'Nestle PK');
  check('the company was renamed', renamed.name === 'Nestle PK', renamed.name);
  check('the old name is gone', !dims.listCompanies().some((c) => c.name === 'Nestle Pakistan'), '');

  const withCompany = inventory.createProduct({
    name: 'Product With A Company',
    sku: 'CMP-1',
    barcode: '9700000000002',
    cost_price: 10,
    sale_price: 20,
    company_id: company.id,
  });
  check(
    "the product carries its company",
    Number(db.prepare('SELECT company_id FROM products WHERE id = ?').get(withCompany.id).company_id) === company.id,
    ''
  );
  check(
    'the company counts its products',
    dims.listCompanies().find((c) => c.id === company.id).product_count === 1,
    ''
  );

  check('the company was deleted', dims.deleteCompany(company.id), '');
  check(
    'the product is still there (it just has no company now)',
    !!inventory.getProduct(withCompany.id) &&
      db.prepare('SELECT company_id FROM products WHERE id = ?').get(withCompany.id).company_id === null,
    ''
  );

  /* ── 3. the SUB-CATEGORY master ───────────────────────────────────────── */
  section('3 - the sub-category master');

  const catA = inventory.createCategory('Drinks');
  const catB = inventory.createCategory('Snacks');
  const subA = dims.createSubCategory(catA.id, 'Soft Drinks');
  const subB = dims.createSubCategory(catB.id, 'Soft Drinks');
  check('the sub-category was created', subA.id > 0, String(subA.id));
  check('the same name in another category is fine', subB.id > 0 && subB.id !== subA.id, '');

  let duplicateSub = null;
  try {
    dims.createSubCategory(catA.id, 'soft drinks');
  } catch (e) {
    duplicateSub = e;
  }
  check('the same name in the same category is refused', !!duplicateSub, duplicateSub ? duplicateSub.message : 'no error');

  const withSub = inventory.createProduct({
    name: 'Product With A Sub-Category',
    sku: 'SUB-1',
    barcode: '9700000000003',
    cost_price: 10,
    sale_price: 20,
    category_id: catA.id,
    sub_category_id: subA.id,
  });
  check(
    'the product carries its sub-category',
    Number(db.prepare('SELECT sub_category_id FROM products WHERE id = ?').get(withSub.id).sub_category_id) === subA.id,
    ''
  );
  const subList = dims.listSubCategories(catA.id);
  check('the sub-category knows its category', subList[0] && subList[0].category_name === 'Drinks', JSON.stringify(subList[0]));
  check('the sub-category counts its products', subList[0] && Number(subList[0].product_count) === 1, '');

  check('the sub-category was deleted', dims.deleteSubCategory(subA.id), '');
  check(
    'the product is still there (it just has no sub-category now)',
    !!inventory.getProduct(withSub.id) &&
      db.prepare('SELECT sub_category_id FROM products WHERE id = ?').get(withSub.id).sub_category_id === null,
    ''
  );

  /* ── 4. the product's new columns ─────────────────────────────────────── */
  section('4 - the product carries the new masters');

  const catC = inventory.createCategory('Groceries');
  const subC = dims.createSubCategory(catC.id, 'Oils');
  const companyC = dims.createCompany('Dalda');
  const taxGroup = dims.createTaxGroup('Standard', [
    { rate_name: 'GST', rate: 18, inclusive: false },
    { rate_name: 'VAT', rate: 5, inclusive: false },
  ]);

  const full = inventory.createProduct({
    name: 'Fully Equipped Product',
    sku: 'FULL-1',
    barcode: '9700000000004',
    cost_price: 100,
    sale_price: 150,
    category_id: catC.id,
    sub_category_id: subC.id,
    company_id: companyC.id,
    tax_group_id: taxGroup.id,
  });
  const fullRow = db.prepare('SELECT * FROM products WHERE id = ?').get(full.id);
  check('the company was stored', Number(fullRow.company_id) === companyC.id, String(fullRow.company_id));
  check('the sub-category was stored', Number(fullRow.sub_category_id) === subC.id, String(fullRow.sub_category_id));
  check('the tax group was stored', Number(fullRow.tax_group_id) === taxGroup.id, String(fullRow.tax_group_id));

  inventory.updateProduct(full.id, {
    name: 'Fully Equipped Product',
    company_id: null,
    sub_category_id: subC.id,
    tax_group_id: null,
  });
  const afterUpdate = db.prepare('SELECT * FROM products WHERE id = ?').get(full.id);
  check('the company was cleared', afterUpdate.company_id === null, String(afterUpdate.company_id));
  check('the sub-category was kept', Number(afterUpdate.sub_category_id) === subC.id, '');
  check('the tax group was cleared', afterUpdate.tax_group_id === null, '');

  /* ── 5. the bundle ─────────────────────────────────────────────────────── */
  section('5 - the product group (the bundle)');

  const milk = inventory.createProduct({
    name: 'Milk 1L',
    sku: 'BUN-1',
    barcode: '9700000000010',
    cost_price: 100,
    sale_price: 130,
  });
  const tea = inventory.createProduct({
    name: 'Tea 250g',
    sku: 'BUN-2',
    barcode: '9700000000011',
    cost_price: 200,
    sale_price: 260,
  });
  // Give them stock through the real service so the FIFO engine has batches.
  inventory.adjustStock(milk.id, 10, 'Opening stock');
  inventory.adjustStock(tea.id, 10, 'Opening stock');

  const bundle = dims.createProductGroup({
    name: 'Morning Combo',
    barcode: '9800000000001',
    sale_price: 500,
  });
  check('the bundle was created', bundle.id > 0, String(bundle.id));
  dims.addGroupItem(bundle.id, milk.id, 1);
  dims.addGroupItem(bundle.id, tea.id, 2);

  const items = dims.listGroupItems(bundle.id);
  check('the bundle holds two products', items.length === 2, String(items.length));
  check('the quantities are kept', items.find((i) => i.product_id === tea.id).qty === 2, '');

  check('the barcode finds the bundle', dims.getProductGroupByBarcode('9800000000001')?.id === bundle.id, '');
  check('an unknown barcode finds nothing', dims.getProductGroupByBarcode('0000000000000') === null, '');
  check(
    'the bundle can be sold 5 times (the scarcest component decides)',
    dims.getProductGroup(bundle.id).available === 5,
    String(dims.getProductGroup(bundle.id).available)
  );

  // A barcode belongs to ONE thing.
  let barcodeClash = null;
  try {
    dims.createProductGroup({ name: 'Clash Bundle', barcode: '9700000000010', sale_price: 100 });
  } catch (e) {
    barcodeClash = e;
  }
  check('a bundle cannot take a product barcode', !!barcodeClash, barcodeClash ? barcodeClash.message : 'no error');

  let nameClash = null;
  try {
    dims.createProductGroup({ name: 'morning combo', barcode: null, sale_price: 100 });
  } catch (e) {
    nameClash = e;
  }
  check('the same bundle name (any case) is refused', !!nameClash, nameClash ? nameClash.message : 'no error');

  // The expansion.
  const expansion = dims.expandBundle(bundle.id, 1, 500, 0, 0);
  check('the bundle expands into two lines', expansion.lines.length === 2, String(expansion.lines.length));
  check('the first component keeps its quantity', expansion.lines[0].qty === 1, String(expansion.lines[0].qty));
  check('the second component is doubled', expansion.lines[1].qty === 2, String(expansion.lines[1].qty));
  const expandedTotal = expansion.lines.reduce((s, l) => s + l.price * l.qty, 0);
  check("the components' money adds up to the bundle's money", near(expandedTotal, 500), String(expandedTotal));
  check('the component names are carried', expansion.lines[0].product_name === 'Milk 1L', String(expansion.lines[0].product_name));

  // The pure maths, with numbers you can check by hand.
  const allocation = bundleMath.allocateBundleMoney(1, 500, 0, 0, [
    { product_id: 1, qty: 1, cost_price: 100 },
    { product_id: 2, qty: 2, cost_price: 200 },
  ]);
  check('the money is split by cost', near(allocation[0].price, 500 / 3), String(allocation[0].price));
  check('the second component carries two of them', near(allocation[1].price, (500 * 2) / 3 / 2), String(allocation[1].price));
  check(
    'the split adds up exactly',
    near(allocation.reduce((s, l) => s + l.price * l.qty, 0), 500),
    String(allocation.reduce((s, l) => s + l.price * l.qty, 0))
  );

  const withTax = bundleMath.allocateBundleMoney(2, 500, 50, 10, [
    { product_id: 1, qty: 1, cost_price: 100 },
    { product_id: 2, qty: 2, cost_price: 200 },
  ]);
  check(
    "the discount is split too",
    near(withTax.reduce((s, l) => s + l.line_discount, 0), 50),
    String(withTax.reduce((s, l) => s + l.line_discount, 0))
  );
  check(
    'every component keeps the bundle tax rate',
    withTax.every((l) => l.tax_rate === 10),
    ''
  );
  check(
    'the components still add up to the bundle money',
    near(withTax.reduce((s, l) => s + l.price * l.qty, 0), 1000),
    String(withTax.reduce((s, l) => s + l.price * l.qty, 0))
  );

  let emptyBundleError = null;
  try {
    bundleMath.allocateBundleMoney(1, 100, 0, 0, []);
  } catch (e) {
    emptyBundleError = e;
  }
  check('a bundle with no products is refused', !!emptyBundleError, emptyBundleError ? emptyBundleError.message : 'no error');

  /* ── 6. the bundle SALE ────────────────────────────────────────────────── */
  section('6 - a bundle sale really expands');

  const stockBefore = {
    milk: Number(inventory.getProduct(milk.id).stock_qty),
    tea: Number(inventory.getProduct(tea.id).stock_qty),
  };

  const sale = sales.createSale({
    items: [
      {
        product_id: bundle.id,
        qty: 1,
        price: 500,
        line_discount: 0,
        tax_rate: 0,
        bundle_group_id: bundle.id,
      },
    ],
    payments: [{ mode: 'cash', amount: 500 }],
  });

  check('the sale was written', !!sale?.sale?.id, String(sale?.sale?.id));
  const saleRow = db.prepare('SELECT * FROM sales WHERE id = ?').get(sale.sale.id);
  check("the bill is the bundle's price", near(saleRow.total_amount, 500), String(saleRow.total_amount));

  const stockAfter = {
    milk: Number(inventory.getProduct(milk.id).stock_qty),
    tea: Number(inventory.getProduct(tea.id).stock_qty),
  };
  check('the milk came off the shelf', near(stockBefore.milk - stockAfter.milk, 1), `${stockBefore.milk} -> ${stockAfter.milk}`);
  check('both teas came off the shelf', near(stockBefore.tea - stockAfter.tea, 2), `${stockBefore.tea} -> ${stockAfter.tea}`);

  const saleItems = db.prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id').all(sale.sale.id);
  check('the sale has two component lines', saleItems.length === 2, String(saleItems.length));
  check('every line knows its bundle', saleItems.every((r) => Number(r.bundle_group_id) === bundle.id), '');
  check('every line knows how many bundles', saleItems.every((r) => Number(r.bundle_qty) === 1), '');
  check(
    "the lines' money adds up to the bundle's price",
    near(saleItems.reduce((s, r) => s + Number(r.line_total), 0), 500),
    String(saleItems.reduce((s, r) => s + Number(r.line_total), 0))
  );

  const movements = db
    .prepare("SELECT * FROM stock_movements WHERE ref_type = 'sale' AND ref_id = ? ORDER BY id")
    .all(sale.sale.id);
  check('the ledger has one row per component', movements.length === 2, String(movements.length));
  check(
    'the ledger took both components down',
    movements.every((m) => Number(m.change_qty) < 0),
    JSON.stringify(movements.map((m) => m.change_qty))
  );

  /* ── 7. the legacy path is untouched ──────────────────────────────────── */
  section('7 - a normal sale is untouched');

  const normal = sales.createSale({
    items: [{ product_id: legacy.id, qty: 1, price: 20, line_discount: 0, tax_rate: 0 }],
    payments: [{ mode: 'cash', amount: 20 }],
  });
  const normalItems = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(normal.sale.id);
  check('the normal sale was written', normalItems.length === 1, String(normalItems.length));
  check('the normal line has no bundle', normalItems[0].bundle_group_id === null, String(normalItems[0].bundle_group_id));

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All product-dimension checks passed.');
  app.exit(0);
}

run().catch((e) => {
  console.error('product dimensions suite crashed:', e);
  app.exit(1);
});
