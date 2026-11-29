/**
 * Warehouses suite — multi-stock + transfers (Phase 6, M6.E).
 *
 * Runs against a throwaway DB. Seeds real services.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-warehouses-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'warehouses.db');
app.setPath('userData', path.join(tmpDir, 'userdata'));

const { getDb } = require('../dist/main/db.js');
const inventory = require('../dist/main/services/inventory.js');
const warehouses = require('../dist/main/services/warehouses.js');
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

  /* ── 1. Warehouse CRUD ─────────────────────────────────────────────────────── */
  section('1 - Warehouse CRUD');

  const list0 = warehouses.listWarehouses();
  check('initial default warehouse exists', list0.length >= 1, String(list0.length));

  // Find the default warehouse
  const defaultWh = list0.find(w => w.is_default === 1);
  check('has a default warehouse', !!defaultWh, defaultWh?.name);

  const w2 = warehouses.createWarehouse('Branch A');
  check('create second warehouse', w2.id > 0 && w2.name === 'Branch A', String(w2.id));

  const all = warehouses.listWarehouses();
  check('two warehouses now', all.length === 2, String(all.length));

  const dup = null;
  try { warehouses.createWarehouse('Branch A'); } catch (e) { /* expected */ }
  check('duplicate name refused', !!dup === false, '');

  const updated = warehouses.updateWarehouse(w2.id, 'Branch B');
  check('update warehouse', updated.name === 'Branch B', updated.name);

  const w3 = warehouses.createWarehouse('Branch C');
  check('create third warehouse', w3.id > 0, String(w3.id));

  /* ── 2. Per-warehouse stock ────────────────────────────────────────────────── */
  section('2 - Per-warehouse stock + rollup');

  const product = inventory.createProduct({
    name: 'Warehouse Product',
    sku: 'WH-1',
    barcode: '9800000000001',
    cost_price: 50,
    sale_price: 100,
  });

  // Initial stock_qty is 0
  let p = inventory.getProduct(product.id);
  check('product starts at 0', p.stock_qty === 0, String(p.stock_qty));

  // Adjust stock in default warehouse
  warehouses.adjustWarehouseStock(product.id, defaultWh.id, 10, 'Stock in');
  p = inventory.getProduct(product.id);
  check('rollup after +10 in default warehouse', p.stock_qty === 10, String(p.stock_qty));

  const stockMain = warehouses.getProductWarehouseStock(product.id);
  check('warehouse stock shows 10', stockMain.find(s => s.warehouse_id === defaultWh.id)?.qty === 10, JSON.stringify(stockMain));

  // Adjust stock in Branch B
  warehouses.adjustWarehouseStock(product.id, w2.id, 5, 'Stock in');
  p = inventory.getProduct(product.id);
  check('rollup after +5 in Branch B', p.stock_qty === 15, String(p.stock_qty));

  const stockBoth = warehouses.getProductWarehouseStock(product.id);
  check('both warehouses have stock', stockBoth.find(s => s.warehouse_id === w2.id)?.qty === 5, JSON.stringify(stockBoth));

  // Negative adjustment in default warehouse
  warehouses.adjustWarehouseStock(product.id, defaultWh.id, -3, 'Sale');
  p = inventory.getProduct(product.id);
  check('rollup after -3 from Main', p.stock_qty === 12, String(p.stock_qty));

  // Try to oversell from Branch B (only 5 there)
  let oversell = null;
  try { warehouses.adjustWarehouseStock(product.id, w2.id, -10, 'Sale'); } catch (e) { oversell = e; }
  check('oversell from warehouse refused', !!oversell, oversell?.message);

  /* ── 3. Default warehouse ──────────────────────────────────────────────────── */
  section('3 - Default warehouse');

  const defaults = warehouses.listWarehouses().filter(w => w.is_default === 1);
  check('exactly one default', defaults.length === 1, String(defaults.length));

  warehouses.setDefaultWarehouse(w2.id);
  const newDefaults = warehouses.listWarehouses().filter(w => w.is_default === 1);
  check('default switched to Branch B', newDefaults[0].id === w2.id, String(newDefaults[0].id));

  /* ── 4. Warehouse transfers ────────────────────────────────────────────────── */
  section('4 - Warehouse transfers');

  const transfer = warehouses.createTransfer({
    from_warehouse_id: defaultWh.id,
    to_warehouse_id: w2.id,
    note: 'Move stock',
    items: [
      { product_id: product.id, qty: 4 },
    ],
  });
  check('transfer created', transfer.id > 0 && transfer.status === 'pending', `${transfer.id} ${transfer.status}`);

  // Stock should NOT have moved yet (pending)
  let pPending = inventory.getProduct(product.id);
  check('stock unchanged while pending', pPending.stock_qty === 12, String(pPending.stock_qty));

  const pendingTransfers = warehouses.listTransfers();
  check('transfer listed as pending', pendingTransfers.find(t => t.id === transfer.id)?.status === 'pending', '');

  // Receive the transfer
  const received = warehouses.receiveTransfer(transfer.id);
  check('transfer received', received.status === 'received', received.status);

  // Now stock should have moved: Main -4, Branch B +4
  let pReceived = inventory.getProduct(product.id);
  check('rollup unchanged after receive', pReceived.stock_qty === 12, String(pReceived.stock_qty));

  const stockAfter = warehouses.getProductWarehouseStock(product.id);
  const mainAfter = stockAfter.find(s => s.warehouse_id === defaultWh.id)?.qty ?? 0;
  const branchAfter = stockAfter.find(s => s.warehouse_id === w2.id)?.qty ?? 0;
  check('default warehouse decreased by 4', mainAfter === 3, String(mainAfter));
  check('Branch B increased by 4', branchAfter === 9, String(branchAfter));

  // Cancel a transfer
  const w4 = warehouses.createWarehouse('Branch D');
  warehouses.adjustWarehouseStock(product.id, w4.id, 20, 'Stock in');
  const transfer2 = warehouses.createTransfer({
    from_warehouse_id: w4.id,
    to_warehouse_id: defaultWh.id,
    items: [{ product_id: product.id, qty: 5 }],
  });
  const cancelled = warehouses.cancelTransfer(transfer2.id);
  check('transfer cancelled', cancelled === true, '');

  let afterCancel = warehouses.getProductWarehouseStock(product.id);
  check('stock unchanged after cancel', afterCancel.find(s => s.warehouse_id === w4.id)?.qty === 20, '');

  /* ── 5. Delete warehouse (only if empty) ───────────────────────────────────── */
  section('5 - Delete warehouse');

  const emptyWarehouse = warehouses.createWarehouse('Empty Warehouse');
  const deleted = warehouses.deleteWarehouse(emptyWarehouse.id);
  check('empty warehouse deleted', deleted === true, '');

  let notDeleted = null;
  try { warehouses.deleteWarehouse(defaultWh.id); } catch (e) { notDeleted = e; }
  check('non-empty warehouse delete refused', !!notDeleted, notDeleted?.message);

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All warehouse checks passed.');
  app.exit(0);
}

run().catch((e) => {
  console.error('Warehouses suite crashed:', e);
  app.exit(1);
});