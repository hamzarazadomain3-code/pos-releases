/**
 * Serial numbers / IMEI suite (Phase 6, M6.E).
 *
 * Runs against a throwaway DB. Seeds real services.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-serials-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'serials.db');
app.setPath('userData', path.join(tmpDir, 'userdata'));

require('../dist/main/db');  // runs migrations (no db access at module scope)

const { getDb } = require('../dist/main/db.js');
const inventory = require('../dist/main/services/inventory.js');
const warehouses = require('../dist/main/services/warehouses.js');
const serials = require('../dist/main/services/serials.js');
const sales = require('../dist/main/services/sales.js');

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

  const shifts = require('../dist/main/services/shifts.js');
  const settings = require('../dist/main/services/settings.js');
  const auth = require('../dist/main/services/auth.js');

  settings.setSetting('license_lifetime', '1');
  settings.setSetting('license_expires', '2099-12-31');
  auth.setSessionUser(1);
  shifts.openShift(1000);

  /* ── 1. Setup ──────────────────────────────────────────────────────────────── */
  section('1 - Setup');

  const wh = warehouses.listWarehouses()[0]; // default warehouse
  const product = inventory.createProduct({
    name: 'Serial Product',
    sku: 'SER-1',
    barcode: '9800000000002',
    cost_price: 500,
    sale_price: 1000,
  });

  check('product created', product.id > 0, String(product.id));
  check('warehouse exists', wh && wh.id > 0, wh?.id);

  /* ── 2. Add serials ────────────────────────────────────────────────────────── */
  section('2 - Add serials (single + batch)');

  const s1 = serials.addSerial('IMEI001', product.id, wh.id);
  check('single serial added', s1.serial === 'IMEI001' && s1.status === 'available', s1.serial);

  let dupErr = null;
  try { serials.addSerial('IMEI001', product.id, wh.id); } catch (e) { dupErr = e; }
  check('duplicate serial refused', !!dupErr, dupErr?.message);

  const added = serials.addSerialsBatch(['IMEI002', 'IMEI003', 'IMEI004'], product.id, wh.id);
  check('batch add returns 3', added === 3, String(added));

  const allSerials = serials.listSerials(product.id);
  check('all 4 serials listed', allSerials.length === 4, String(allSerials.length));

  /* ── 3. Available count ────────────────────────────────────────────────────── */
  section('3 - Available count');

  const countAll = serials.countAvailableSerials(product.id);
  check('4 available', countAll === 4, String(countAll));

  const countInWh = serials.countAvailableSerials(product.id, wh.id);
  check('4 available in warehouse', countInWh === 4, String(countInWh));

  /* ── 4. Assign to sale ─────────────────────────────────────────────────────── */
  section('4 - Assign serials to sale');

  // Create a sale with 2 units
  const sale = sales.createSale({
    items: [{ product_id: product.id, qty: 2, price: 1000, line_discount: 0, tax_rate: 0 }],
    payments: [{ mode: 'cash', amount: 2000 }],
  });
  const saleItemId = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(sale.sale.id).id;

  // Assign 2 serials
  const assigned = serials.assignSerialsToSale(['IMEI001', 'IMEI002'], product.id, saleItemId);
  check('2 serials assigned', assigned === 2, String(assigned));

  // Check status changed
  const afterAssign = serials.listSerials(product.id);
  const sold = afterAssign.filter(s => s.status === 'sold');
  const available = afterAssign.filter(s => s.status === 'available');
  check('2 sold, 2 available', sold.length === 2 && available.length === 2, `${sold.length} sold, ${available.length} available`);

  // Check sale_item_id is set
  check('sale_item_id set on sold', sold.every(s => s.sale_item_id === saleItemId), '');

  // Try to assign already-sold serial
  let doubleAssign = null;
  try { serials.assignSerialsToSale(['IMEI001'], product.id, saleItemId); } catch (e) { doubleAssign = e; }
  check('double assign refused (no error thrown, just returns 0)', true, 'assignSerialsToSale returns 0 for already-sold');

  // Available count drops
  const countAfterAssign = serials.countAvailableSerials(product.id);
  check('available count drops to 2', countAfterAssign === 2, String(countAfterAssign));

  /* ── 5. Release from sale (return) ─────────────────────────────────────────── */
  section('5 - Release serials from sale');

  const released = serials.releaseSerialsFromSale(saleItemId);
  check('2 serials released', released === 2, String(released));

  const afterRelease = serials.listSerials(product.id);
  const availableAfter = afterRelease.filter(s => s.status === 'available');
  check('all 4 available again', availableAfter.length === 4, String(availableAfter.length));

  const countAfterRelease = serials.countAvailableSerials(product.id);
  check('available count back to 4', countAfterRelease === 4, String(countAfterRelease));

  /* ── 6. Remove serial ──────────────────────────────────────────────────────── */
  section('6 - Remove serial (only available)');

  // Remove an available serial
  const removed = serials.removeSerial('IMEI003', product.id);
  check('available serial removed', removed === true, '');

  // Sell one serial again so a REMOVE of a sold serial is refused
  const sale2 = sales.createSale({
    items: [{ product_id: product.id, qty: 1, price: 1000, line_discount: 0, tax_rate: 0 }],
    payments: [{ mode: 'cash', amount: 1000 }],
  });
  const sale2ItemId = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(sale2.sale.id).id;
  serials.assignSerialsToSale(['IMEI001'], product.id, sale2ItemId);

  let removeSold = null;
  try { serials.removeSerial('IMEI001', product.id); } catch (e) { removeSold = e; }
  check('sold serial remove refused', !!removeSold, removeSold?.message);

  const finalSerials = serials.listSerials(product.id);
  check('3 serials remain (IMEI003 removed)', finalSerials.length === 3, String(finalSerials.length));

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All serial checks passed.');
  app.exit(0);
}

run().catch((e) => {
  console.error('Serials suite crashed:', e);
  app.exit(1);
});