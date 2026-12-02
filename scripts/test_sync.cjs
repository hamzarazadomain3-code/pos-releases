/**
 * Cloud sync foundation suite — Phase K.
 *
 * The sync is OFF by default, so this suite proves the SAFE half first:
 *   1. the id strategy (UUIDv7) and the conflict rules (pure, no database);
 *   2. the migration (the queue table, the uuid columns, the switch = false);
 *   3. with the switch off NOTHING is queued and NOTHING is applied;
 *   4. with the switch on the write paths queue their operations, in order;
 *   5. `applySync()` is idempotent (the same batch twice = the same result)
 *      and atomic (a database error rolls the whole batch back);
 *   6. the conflict rules really decide: the newer side wins, a sale waits
 *      for a human, and the stock is never taken from a sync.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-sync-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'sync.db');
app.setPath('userData', path.join(tmpDir, 'userdata'));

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

const nowIso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();

async function run() {
  const { initDatabase, getDb } = require('../dist/main/db.js');
  await initDatabase();
  const db = getDb();

  const sync = require('../dist/main/services/sync.js');
  const inventory = require('../dist/main/services/inventory.js');
  const sales = require('../dist/main/services/sales.js');
  const purchases = require('../dist/main/services/purchases.js');
  const auth = require('../dist/main/services/auth.js');
  const uuid = require('../dist/shared/uuidv7.js');
  const conflict = require('../dist/shared/syncConflict.js');

  const owner = db.prepare("SELECT id FROM users WHERE role = 'owner' ORDER BY id LIMIT 1").get();
  if (owner) auth.setSessionUser(owner.id);

  /* ── 1. The id strategy ──────────────────────────────────────────────────── */
  section('1 - the id strategy (UUIDv7)');

  const fixed = uuid.uuidv7(1700000000000, () => 0.5);
  check(
    'the id has the UUIDv7 shape',
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(fixed),
    fixed
  );
  check('the version nibble is 7', fixed[14] === '7', fixed);
  check('the variant bits are 10', '89ab'.includes(fixed[19]), fixed);
  check('the timestamp is the first 48 bits', uuid.uuidv7Timestamp(fixed) === 1700000000000, String(uuid.uuidv7Timestamp(fixed)));
  check('the same instant and randomness give the same id', uuid.uuidv7(1700000000000, () => 0.5) === fixed);
  check('a different instant gives a different id', uuid.uuidv7(1700000000001, () => 0.5) !== fixed);

  const many = new Set();
  for (let i = 0; i < 2000; i++) many.add(uuid.newUuid());
  check('2000 ids are all different', many.size === 2000, String(many.size));
  check('every id is a valid UUIDv7', [...many].every((id) => uuid.isUuidv7(id)));

  const sequence = [];
  for (let i = 0; i < 50; i++) sequence.push(uuid.newUuid());
  const increasing = sequence.every((id, i) => i === 0 || id > sequence[i - 1]);
  check('the ids always grow (the timestamp is in the id)', increasing);

  /* ── 2. The conflict rules ───────────────────────────────────────────────── */
  section('2 - the conflict rules');

  const older = '2026-01-01T00:00:00.000Z';
  const newer = '2026-01-02T00:00:00.000Z';
  check(
    'only the local side exists - the local wins',
    conflict.resolveConflict('product', { updated_at: older }, null).winner === 'local'
  );
  check(
    'only the remote side exists - the remote wins',
    conflict.resolveConflict('product', null, { server_time: newer }).winner === 'remote'
  );
  check(
    'the newer remote wins (last-writer-wins)',
    conflict.resolveConflict('product', { updated_at: older }, { server_time: newer }).winner === 'remote'
  );
  check(
    'the newer local wins (last-writer-wins)',
    conflict.resolveConflict('product', { updated_at: newer }, { server_time: older }).winner === 'local'
  );
  check(
    'equal stamps keep the local copy (no churn)',
    conflict.resolveConflict('product', { updated_at: older }, { server_time: older }).winner === 'local'
  );
  check(
    'a sale always waits for a human',
    conflict.resolveConflict('sale', { updated_at: older }, { server_time: newer }).winner === 'manual' &&
      conflict.resolveConflict('sale', { updated_at: older }, { server_time: newer }).needs_manual_merge === true
  );
  check(
    'a stock movement always waits for a human',
    conflict.resolveConflict('stock_movement', { updated_at: older }, { server_time: newer }).needs_manual_merge === true
  );
  check(
    'a product never waits for a human',
    conflict.resolveConflict('product', { updated_at: older }, { server_time: newer }).needs_manual_merge === false
  );

  // The clock skew: the server's clock is the authority.
  const skew = conflict.clockOffsetMs('2026-01-01T12:00:00.000Z', Date.parse('2026-01-01T10:00:00.000Z'));
  check('the clock offset is the difference between the clocks', skew === 7200000, String(skew));
  const withOffset = conflict.resolveConflict(
    'product',
    { updated_at: '2026-01-01T10:00:00.000Z' },
    { server_time: '2026-01-01T12:00:00.000Z' },
    { clockOffsetMs: 3600000 }
  );
  check(
    'the offset moves the local stamp into the server clock',
    withOffset.winner === 'remote',
    JSON.stringify(withOffset)
  );
  const withoutOffset = conflict.resolveConflict(
    'product',
    { updated_at: '2026-01-01T10:00:00.000Z' },
    { server_time: '2026-01-01T10:30:00.000Z' }
  );
  const skewed = conflict.resolveConflict(
    'product',
    { updated_at: '2026-01-01T10:00:00.000Z' },
    { server_time: '2026-01-01T10:30:00.000Z' },
    { clockOffsetMs: 3600000 }
  );
  check(
    'a wrong clock changes the answer - which is why the offset is stored',
    withoutOffset.winner !== skewed.winner,
    `${withoutOffset.winner} vs ${skewed.winner}`
  );

  /* ── 3. The migration ────────────────────────────────────────────────────── */
  section('3 - the migration');

  check(
    'the sync_log table exists',
    !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sync_log'").get()
  );
  check(
    'the switch is OFF on a fresh shop',
    db.prepare("SELECT value FROM admin_settings WHERE key = 'sync_enabled'").get()?.value === 'false'
  );
  check(
    'the server url setting is seeded (empty)',
    db.prepare("SELECT value FROM admin_settings WHERE key = 'sync_server_url'").get()?.value === ''
  );
  check(
    'the clock offset setting is seeded (0)',
    db.prepare("SELECT value FROM admin_settings WHERE key = 'sync_clock_offset_ms'").get()?.value === '0'
  );
  for (const table of ['products', 'customers', 'purchase_orders']) {
    const col = db.prepare(`PRAGMA table_info(${table})`).all().find((r) => r.name === 'sync_uuid');
    check(`${table} carries a nullable sync_uuid`, !!col && col.notnull === 0);
  }
  check('the queue is empty on a fresh shop', Number(db.prepare('SELECT COUNT(*) AS c FROM sync_log').get().c) === 0);

  /* ── 4. The sync is off by default ───────────────────────────────────────── */
  section('4 - the sync is off by default');

  check('the service reports itself as disabled', sync.isSyncEnabled() === false);

  const product = inventory.createProduct({
    name: 'Sync Product',
    sku: 'SYNC-1',
    sale_price: 100,
    cost_price: 40,
    stock_qty: 5,
    tax_rate: 0,
  });
  const productRow = db.prepare('SELECT sync_uuid FROM products WHERE id = ?').get(product.id);
  check('a new product still gets its sync uuid', typeof productRow?.sync_uuid === 'string' && productRow.sync_uuid.length > 0, String(productRow?.sync_uuid));
  check('the uuid is a UUIDv7', uuid.isUuidv7(productRow?.sync_uuid), String(productRow?.sync_uuid));
  check(
    'nothing is queued while the sync is off',
    Number(db.prepare('SELECT COUNT(*) AS c FROM sync_log').get().c) === 0
  );

  const refused = sync.applySync([
    {
      op_id: uuid.newUuid(),
      entity: 'product',
      entity_id: String(product.id),
      op: 'upsert',
      payload: { name: 'Should not happen' },
      server_time: nowIso(),
    },
  ]);
  check('applySync refuses the whole batch while the sync is off', refused.refused === true && refused.applied === 0, JSON.stringify(refused));
  check(
    'the refused batch changed nothing',
    db.prepare('SELECT name FROM products WHERE id = ?').get(product.id).name === 'Sync Product'
  );

  /* ── 5. The queue ────────────────────────────────────────────────────────── */
  section('5 - the queue');

  db.prepare("UPDATE admin_settings SET value = 'true' WHERE key = 'sync_enabled'").run();
  check('the service reports itself as enabled', sync.isSyncEnabled() === true);

  const customer = sales.createCustomer('Sync Customer', '0300-1234567');
  const pending = sync.pendingOperations();
  check('the customer write is queued', pending.some((op) => op.entity === 'customer'), JSON.stringify(pending.map((o) => o.entity)));
  const queued = pending.find((op) => op.entity === 'customer');
  check('the queued operation has a UUIDv7 op_id', uuid.isUuidv7(queued?.op_id), String(queued?.op_id));
  check('the queued payload carries the name', queued?.payload?.name === 'Sync Customer', JSON.stringify(queued?.payload));
  check('the queued payload never carries the ledger balance', queued?.payload?.balance === undefined);
  check('the queued payload carries the uuid', uuid.isUuidv7(queued?.payload?.sync_uuid));

  const supplier = purchases.createSupplier('Sync Supplier');
  const po = purchases.createPurchaseOrder(supplier.id, [{ product_id: product.id, qty: 1, unit_cost: 40 }]);
  const pending2 = sync.pendingOperations();
  check('the purchase order is queued', pending2.some((op) => op.entity === 'purchase_order'), JSON.stringify(pending2.map((o) => o.entity)));
  check('the queue keeps the order it was written in', pending2[0].op_id === pending[0].op_id);

  const sent = sync.markSent([queued.op_id]);
  check('the sent operation leaves the queue', sent === 1 && sync.pendingOperations().every((op) => op.op_id !== queued.op_id));
  check('the sent operation is kept in the log', Number(db.prepare('SELECT COUNT(*) AS c FROM sync_log WHERE op_id = ?').get(queued.op_id).c) === 1);

  const status = sync.syncStatus();
  check('the status counts the waiting operations', status.pending >= 1 && status.enabled === true, JSON.stringify(status));

  /* ── 6. Applying the operations that came from the server ───────────────── */
  section('6 - applying the operations that came from the server');

  const opId = uuid.newUuid();
  const batch = [
    {
      op_id: opId,
      entity: 'product',
      entity_id: String(product.id),
      op: 'upsert',
      payload: { sync_uuid: productRow.sync_uuid, name: 'Renamed by the server', sale_price: 120 },
      server_time: nowIso(60000),
    },
  ];
  const applied = sync.applySync(batch);
  check('the operation is applied', applied.applied === 1 && applied.failed === 0, JSON.stringify(applied));
  const renamed = db.prepare('SELECT name, sale_price FROM products WHERE id = ?').get(product.id);
  check('the row carries the remote name', renamed.name === 'Renamed by the server', String(renamed.name));
  check('the row carries the remote price', Number(renamed.sale_price) === 120);

  const again = sync.applySync(batch);
  check('the same operation is skipped the second time (idempotent)', again.applied === 0 && again.skipped === 1, JSON.stringify(again));
  check(
    'the row was not written twice',
    Number(db.prepare('SELECT COUNT(*) AS c FROM products WHERE id = ?').get(product.id).c) === 1
  );
  check(
    'the applied operation is in the log',
    Number(db.prepare("SELECT COUNT(*) AS c FROM sync_log WHERE op_id = ? AND direction = 'in'").get(opId).c) === 1
  );

  // The stock is DERIVED - it never travels with the product.
  const stockOp = sync.applySync([
    {
      op_id: uuid.newUuid(),
      entity: 'product',
      entity_id: String(product.id),
      op: 'upsert',
      payload: { stock_qty: 9999 },
      server_time: nowIso(120000),
    },
  ]);
  check('an operation with nothing writable is refused', stockOp.failed === 1, JSON.stringify(stockOp));
  check(
    'the stock is never taken from a sync',
    Number(db.prepare('SELECT stock_qty FROM products WHERE id = ?').get(product.id).stock_qty) === 5
  );

  // A batch with one bad operation: the bad one is refused, the rest applies.
  const mixed = sync.applySync([
    {
      op_id: uuid.newUuid(),
      entity: 'product',
      entity_id: String(product.id),
      op: 'upsert',
      payload: { name: 'Applied anyway' },
      server_time: nowIso(180000),
    },
    {
      op_id: uuid.newUuid(),
      entity: 'not_an_entity',
      entity_id: '1',
      op: 'upsert',
      payload: { name: 'Nope' },
      server_time: nowIso(180000),
    },
  ]);
  check('the good operation in a mixed batch applies', mixed.applied === 1, JSON.stringify(mixed));
  check('the bad operation in a mixed batch is refused', mixed.failed === 1, JSON.stringify(mixed));
  check(
    'the good operation really landed',
    db.prepare('SELECT name FROM products WHERE id = ?').get(product.id).name === 'Applied anyway'
  );

  // A DATABASE error rolls the WHOLE batch back.
  const other = inventory.createProduct({
    name: 'Other Product',
    sku: 'SYNC-2',
    sale_price: 50,
    cost_price: 20,
    stock_qty: 1,
    tax_rate: 0,
  });
  const before = db.prepare('SELECT name FROM products WHERE id = ?').get(product.id).name;
  const broken = sync.applySync([
    {
      op_id: uuid.newUuid(),
      entity: 'product',
      entity_id: String(other.id),
      op: 'upsert',
      payload: { name: 'Should be rolled back' },
      server_time: nowIso(240000),
    },
    {
      op_id: uuid.newUuid(),
      entity: 'product',
      entity_id: String(product.id),
      op: 'upsert',
      payload: { sku: other.sku }, // the UNIQUE constraint fails
      server_time: nowIso(240000),
    },
  ]);
  check('a database error fails the whole batch', broken.applied === 0 && broken.failed === 2, JSON.stringify(broken));
  check(
    'the batch was rolled back (the first operation did not land)',
    db.prepare('SELECT name FROM products WHERE id = ?').get(other.id).name === 'Other Product'
  );
  check('the earlier row is untouched', db.prepare('SELECT name FROM products WHERE id = ?').get(product.id).name === before);

  /* ── 7. The conflict rules in the applier ────────────────────────────────── */
  section('7 - the conflict rules in the applier');

  const localProduct = inventory.createProduct({
    name: 'Conflict Product',
    sku: 'SYNC-3',
    sale_price: 30,
    cost_price: 10,
    stock_qty: 1,
    tax_rate: 0,
  });
  db.prepare('UPDATE products SET name = ?, updated_at = ? WHERE id = ?').run(
    'Changed here',
    nowIso(300000),
    localProduct.id
  );
  const localWins = sync.applySync([
    {
      op_id: uuid.newUuid(),
      entity: 'product',
      entity_id: String(localProduct.id),
      op: 'upsert',
      payload: { name: 'Changed there' },
      server_time: nowIso(60000),
    },
  ]);
  check('the newer local copy wins', localWins.applied === 0 && localWins.skipped === 1, JSON.stringify(localWins));
  check(
    'the local name survives',
    db.prepare('SELECT name FROM products WHERE id = ?').get(localProduct.id).name === 'Changed here'
  );

  const remoteWins = sync.applySync([
    {
      op_id: uuid.newUuid(),
      entity: 'product',
      entity_id: String(localProduct.id),
      op: 'upsert',
      payload: { name: 'Changed there, later' },
      server_time: nowIso(600000),
    },
  ]);
  check('the newer remote copy wins', remoteWins.applied === 1, JSON.stringify(remoteWins));
  check(
    'the remote name landed',
    db.prepare('SELECT name FROM products WHERE id = ?').get(localProduct.id).name === 'Changed there, later'
  );

  // A delete never removes an entity that has history.
  const customerWithLedger = sales.createCustomer('Customer With Ledger');
  db.prepare("INSERT INTO customer_transactions (customer_id, amount, type, sale_id) VALUES (?, 100, 'opening_balance', NULL)").run(
    customerWithLedger.id
  );
  const refusedDelete = sync.applySync([
    {
      op_id: uuid.newUuid(),
      entity: 'customer',
      entity_id: String(customerWithLedger.id),
      op: 'delete',
      payload: {},
      server_time: nowIso(600000),
    },
  ]);
  check('a customer with a ledger is not deleted by a sync', refusedDelete.failed === 1, JSON.stringify(refusedDelete));
  check(
    'the customer is still there',
    !!db.prepare('SELECT 1 FROM customers WHERE id = ?').get(customerWithLedger.id)
  );

  // A delete of an entity without history applies.
  const lonely = sales.createCustomer('Customer Without Ledger');
  const deleted = sync.applySync([
    {
      op_id: uuid.newUuid(),
      entity: 'customer',
      entity_id: String(lonely.id),
      op: 'delete',
      payload: {},
      server_time: nowIso(600000),
    },
  ]);
  check('a customer without history is deleted by a sync', deleted.applied === 1, JSON.stringify(deleted));
  check('the customer is gone', !db.prepare('SELECT 1 FROM customers WHERE id = ?').get(lonely.id));

  /* ── 8. Retail billing is untouched ──────────────────────────────────────── */
  section('8 - retail billing does not regress');

  const settings = require('../dist/main/services/settings.js');
  const shifts = require('../dist/main/services/shifts.js');
  // A retail sale needs a licence and an open shift.
  settings.setSetting('license_lifetime', '1');
  settings.setSetting('license_expires', '2099-12-31');
  shifts.openShift(1000);

  const retailProduct = inventory.createProduct({
    name: 'Retail Product',
    sku: 'SYNC-RETAIL',
    sale_price: 100,
    cost_price: 40,
    stock_qty: 5,
    tax_rate: 0,
  });
  const sale = sales.createSale({
    items: [{ product_id: retailProduct.id, qty: 1, price: 100, line_discount: 0, tax_rate: 0 }],
    payments: [{ mode: 'cash', amount: 100 }],
  });
  check('a normal sale still works with the sync on', !!sale?.sale, JSON.stringify(sale?.sale?.invoice_no));
  check('the sale keeps its money', Number(sale?.sale?.total_amount) === 100, String(sale?.sale?.total_amount));
  check(
    'the stock still moved',
    Number(inventory.getProduct(retailProduct.id).stock_qty) === 4,
    String(inventory.getProduct(retailProduct.id).stock_qty)
  );
  check(
    'the retail sale was not written into the sync queue (the sales path is not hooked yet)',
    !sync.pendingOperations().some((op) => op.entity === 'sale')
  );
  check(
    'the product stock was never taken from the queue',
    Number(db.prepare('SELECT stock_qty FROM products WHERE id = ?').get(retailProduct.id).stock_qty) === 4
  );

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All sync checks passed.');
  app.exit(0);
}

run().catch((e) => {
  console.error('CRASH: Error: Script failed to execute, this normally means an error was thrown. Check the renderer console for the error.');
  console.error(e);
  app.exit(1);
});
