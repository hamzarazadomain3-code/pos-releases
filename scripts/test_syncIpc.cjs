#!/usr/bin/env node
/**
 * The cloud sync foundation's IPC surface — Phase K (the web-parity slice).
 *
 * Phase K shipped the foundation as a SERVICE only (D151): no channel, no
 * screen, no user-facing text. The web parity needs the foundation to be
 * REACHABLE, otherwise the web app can neither drive nor prove it. This suite
 * pins the EIGHT channels that surface exposes, end to end:
 *
 *   dist/main/ipc/sync.js      (the handlers)
 *   dist/preload/preload.js    (the bridge, through a real hidden window)
 *   dist/main/services/sync.js (the queue + the applier)
 *
 * What it proves:
 *   1. the switch is OFF by default (migration 104) and the queue is empty;
 *   2. the permission surface — a cashier AND a manager are refused every
 *      management channel, and only `sync:enabled` stays readable;
 *   3. the owner turns the switch on and the write path queues an operation;
 *   4. the queued payload carries the master fields and NEVER the stock;
 *   5. `sync:apply` applies an inbound operation, is idempotent, and never
 *      takes the stock from a sync;
 *   6. `sync:markSent` empties the queue but keeps the ledger;
 *   7. with the switch off again nothing is queued and the applier refuses.
 *
 * Usage (after `npm run build:main`):
 *   npx electron scripts/test_syncIpc.cjs
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-sync-ipc-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'sync-ipc.db');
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

async function run() {
  const { initDatabase, getDb } = require('../dist/main/db.js');
  const { registerIpcHandlers } = require('../dist/main/ipc.js');
  const auth = require('../dist/main/services/auth.js');
  const { newUuid } = require('../dist/shared/uuidv7.js');

  await initDatabase();
  registerIpcHandlers();

  const db = getDb();
  const readSetting = (key) => {
    const row = db.prepare('SELECT value FROM admin_settings WHERE key = ?').get(key);
    return row ? row.value : null;
  };

  // The REAL preload in a hidden window — the same bridge the desktop app and
  // the web build use.
  const win = new BrowserWindow({
    show: false,
    webPreferences: { preload: path.join(PROJECT_ROOT, 'dist', 'preload', 'preload.js') },
  });
  await win.loadURL('data:text/html,<html><body>sync ipc test</body></html>');
  const js = (code) => win.webContents.executeJavaScript(code, true);
  /** Call an expression; a rejection comes back as { ok: false, error }. */
  const attempt = async (code) => {
    try {
      return { ok: true, data: await js(code) };
    } catch (e) {
      return { ok: false, error: String(e && e.message ? e.message : e) };
    }
  };

  const login = await attempt('window.api.auth.login("admin","admin123")');
  check('the owner signs in', login.ok === true && login.data && login.data.ok === true, JSON.stringify(login.data || login.error));

  /* ── 1. the switch is off by default ─────────────────────────────────────── */
  section('1 - the switch is off by default');

  check('migration 104 seeded sync_enabled=false', readSetting('sync_enabled') === 'false', String(readSetting('sync_enabled')));
  check('migration 104 seeded sync_clock_offset_ms=0', readSetting('sync_clock_offset_ms') === '0', String(readSetting('sync_clock_offset_ms')));

  const off = await attempt('window.api.sync.enabled()');
  check('sync:enabled says the sync is off', off.ok === true && off.data && off.data.enabled === false, JSON.stringify(off.data || off.error));

  const offStatus = await attempt('window.api.sync.status()');
  check(
    'sync:status is empty and off',
    offStatus.ok === true &&
      offStatus.data &&
      offStatus.data.enabled === false &&
      offStatus.data.pending === 0 &&
      offStatus.data.applied === 0 &&
      offStatus.data.queued_total === 0 &&
      offStatus.data.clock_offset_ms === 0,
    JSON.stringify(offStatus.data || offStatus.error)
  );

  /* ── 2. the permission surface ───────────────────────────────────────────── */
  section('2 - the permission surface (a cashier and a manager are refused)');

  const cashier = auth.createUser({ username: 'sync-cashier', password: 'CashierPass1', pin: '1234', role: 'cashier' });
  const manager = auth.createUser({ username: 'sync-manager', password: 'ManagerPass1', pin: '1234', role: 'manager' });
  check('the cashier and the manager exist', !!cashier && !!manager, `cashier=${cashier && cashier.id} manager=${manager && manager.id}`);

  const managementCalls = [
    ['sync:status', 'window.api.sync.status()'],
    ['sync:pending', 'window.api.sync.pending()'],
    ['sync:record', 'window.api.sync.record("product", 1)'],
    ['sync:apply', 'window.api.sync.apply([])'],
    ['sync:markSent', 'window.api.sync.markSent([])'],
    ['sync:setEnabled', 'window.api.sync.setEnabled(true)'],
    ['sync:setClockOffset', 'window.api.sync.setClockOffset(1000)'],
  ];

  for (const [who, user] of [
    ['a cashier', cashier],
    ['a manager', manager],
  ]) {
    auth.setSessionUser(user.id);
    for (const [channel, code] of managementCalls) {
      const res = await attempt(code);
      check(
        `${who} is refused by ${channel}`,
        res.ok === false && /owner/i.test(res.error || ''),
        res.error || 'no error'
      );
    }
    const readable = await attempt('window.api.sync.enabled()');
    check(`${who} may still read sync:enabled`, readable.ok === true && readable.data && readable.data.enabled === false, JSON.stringify(readable.data || readable.error));
  }

  // The refusals must not have changed anything.
  check('the refused calls did not switch the sync on', readSetting('sync_enabled') === 'false', String(readSetting('sync_enabled')));

  // Back to the owner.
  const ownerRow = db.prepare("SELECT id FROM users WHERE role = 'owner' ORDER BY id LIMIT 1").get();
  auth.setSessionUser(ownerRow.id);

  /* ── 3. the owner switches it on ─────────────────────────────────────────── */
  section('3 - the owner switches the sync on');

  const on = await attempt('window.api.sync.setEnabled(true)');
  check('sync:setEnabled turns it on', on.ok === true && on.data && on.data.ok === true && on.data.enabled === true, JSON.stringify(on.data || on.error));
  check('the switch landed in admin_settings', readSetting('sync_enabled') === 'true', String(readSetting('sync_enabled')));
  const nowOn = await attempt('window.api.sync.enabled()');
  check('sync:enabled says the sync is on', nowOn.ok === true && nowOn.data && nowOn.data.enabled === true, JSON.stringify(nowOn.data || nowOn.error));

  /* ── 4. the write path queues an operation ───────────────────────────────── */
  section('4 - the write path queues an operation');

  const created = await attempt(
    'window.api.inventory.create(' +
      JSON.stringify({
        name: 'Sync Test Milk',
        cost_price: 120,
        sale_price: 150,
        stock_qty: 20,
        low_stock_threshold: 5,
        units: [{ level: 0, name: 'Bottle', quantity_in_base_units: 1, is_base: true }],
      }) +
      ')'
  );
  check('the product is created', created.ok === true && created.data && created.data.id > 0, JSON.stringify(created.data || created.error));
  const pid = created.data ? created.data.id : 0;

  const pending = await attempt('window.api.sync.pending()');
  check('the queue holds the operation', pending.ok === true && Array.isArray(pending.data) && pending.data.length === 1, JSON.stringify(pending.data || pending.error));

  const op = Array.isArray(pending.data) ? pending.data[0] : null;
  check('the operation is the product', !!op && op.entity === 'product' && op.entity_id === String(pid), op ? `${op.entity}/${op.entity_id}` : 'no operation');
  check('the operation is an upsert', !!op && op.op === 'upsert', op ? op.op : 'no operation');
  check('the op_id is a UUIDv7', !!op && /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(op.op_id), op ? op.op_id : 'no operation');
  check(
    'the payload carries the master fields',
    !!op && op.payload && op.payload.name === 'Sync Test Milk' && op.payload.sale_price === 150 && typeof op.payload.sync_uuid === 'string',
    op ? JSON.stringify(op.payload) : 'no payload'
  );
  check(
    'the payload NEVER carries the stock',
    !!op && op.payload && op.payload.stock_qty === undefined,
    op ? JSON.stringify(op.payload) : 'no payload'
  );

  const status1 = await attempt('window.api.sync.status()');
  check('the status counts the pending operation', status1.ok === true && status1.data && status1.data.pending === 1 && status1.data.enabled === true, JSON.stringify(status1.data || status1.error));

  /* ── 5. sync:record ──────────────────────────────────────────────────────── */
  section('5 - sync:record queues an entity');

  const recorded = await attempt(`window.api.sync.record("product", ${pid})`);
  check('sync:record queues the product', recorded.ok === true && recorded.data && recorded.data.queued === true && !!recorded.data.op_id, JSON.stringify(recorded.data || recorded.error));

  const unknown = await attempt('window.api.sync.record("not_an_entity", 1)');
  check('sync:record refuses an unknown entity', unknown.ok === true && unknown.data && unknown.data.queued === false && !!unknown.data.reason, JSON.stringify(unknown.data || unknown.error));

  const status2 = await attempt('window.api.sync.status()');
  check('the queue now holds two operations', status2.ok === true && status2.data && status2.data.pending === 2, JSON.stringify(status2.data || status2.error));

  /* ── 6. sync:apply ────────────────────────────────────────────────────────── */
  section('6 - sync:apply (idempotent, atomic, the stock is never taken)');

  const productRow = db.prepare('SELECT id, sync_uuid, name, stock_qty FROM products WHERE id = ?').get(pid);
  const serverTime = new Date(Date.now() + 60_000).toISOString();
  const inbound = {
    op_id: newUuid(),
    entity: 'product',
    entity_id: String(pid),
    op: 'upsert',
    payload: { name: 'Synced From The Server', sale_price: 175, stock_qty: 999, sync_uuid: productRow ? productRow.sync_uuid : null },
    server_time: serverTime,
  };

  const applied = await attempt('window.api.sync.apply(' + JSON.stringify([inbound]) + ')');
  check(
    'the inbound operation is applied',
    applied.ok === true && applied.data && applied.data.applied === 1 && applied.data.failed === 0,
    JSON.stringify(applied.data || applied.error)
  );

  const afterApply = db.prepare('SELECT name, sale_price, stock_qty FROM products WHERE id = ?').get(pid);
  check('the remote name landed', !!afterApply && afterApply.name === 'Synced From The Server', afterApply ? afterApply.name : 'no row');
  check('the remote price landed', !!afterApply && afterApply.sale_price === 175, afterApply ? String(afterApply.sale_price) : 'no row');
  check('the STOCK was NOT taken from the sync', !!afterApply && afterApply.stock_qty === 20, afterApply ? String(afterApply.stock_qty) : 'no row');

  const again = await attempt('window.api.sync.apply(' + JSON.stringify([inbound]) + ')');
  check(
    'the same batch twice is idempotent (skipped, not applied again)',
    again.ok === true && again.data && again.data.applied === 0 && again.data.skipped === 1,
    JSON.stringify(again.data || again.error)
  );
  const afterAgain = db.prepare('SELECT name FROM products WHERE id = ?').get(pid);
  check('the row was not written twice', !!afterAgain && afterAgain.name === 'Synced From The Server', afterAgain ? afterAgain.name : 'no row');

  const invalid = await attempt('window.api.sync.apply(' + JSON.stringify([{ op_id: newUuid(), entity: 'nope', entity_id: '1', op: 'upsert', payload: {} }]) + ')');
  check(
    'an invalid operation is refused and reported (the batch carries on)',
    invalid.ok === true && invalid.data && invalid.data.failed === 1 && invalid.data.errors.length === 1,
    JSON.stringify(invalid.data || invalid.error)
  );

  /* ── 7. sync:markSent ────────────────────────────────────────────────────── */
  section('7 - sync:markSent empties the queue but keeps the ledger');

  const queued = await attempt('window.api.sync.pending()');
  const firstOpId = Array.isArray(queued.data) && queued.data[0] ? queued.data[0].op_id : '';
  const sent = await attempt(`window.api.sync.markSent(${JSON.stringify([firstOpId])}, ${JSON.stringify(serverTime)})`);
  check('the sent operation leaves the queue', sent.ok === true && sent.data === 1, JSON.stringify(sent.data || sent.error));

  const status3 = await attempt('window.api.sync.status()');
  check('one operation is left in the queue', status3.ok === true && status3.data && status3.data.pending === 1, JSON.stringify(status3.data || status3.error));
  check('the ledger keeps every row', status3.ok === true && status3.data && status3.data.queued_total >= 3, JSON.stringify(status3.data || status3.error));
  check('the applied operation is counted', status3.ok === true && status3.data && status3.data.applied === 1, JSON.stringify(status3.data || status3.error));

  /* ── 8. the clock offset ─────────────────────────────────────────────────── */
  section('8 - the clock offset');

  const offset = await attempt('window.api.sync.setClockOffset(5000)');
  check('the offset is stored', offset.ok === true && offset.data && offset.data.ok === true && offset.data.offset_ms === 5000, JSON.stringify(offset.data || offset.error));
  check('the offset landed in admin_settings', readSetting('sync_clock_offset_ms') === '5000', String(readSetting('sync_clock_offset_ms')));
  const status4 = await attempt('window.api.sync.status()');
  check('the status reports the offset', status4.ok === true && status4.data && status4.data.clock_offset_ms === 5000, JSON.stringify(status4.data || status4.error));
  const badOffset = await attempt('window.api.sync.setClockOffset("not a number")');
  check('a broken offset becomes 0', badOffset.ok === true && badOffset.data && badOffset.data.offset_ms === 0, JSON.stringify(badOffset.data || badOffset.error));

  /* ── 9. the switch off again ─────────────────────────────────────────────── */
  section('9 - the switch off again (the safe half)');

  const offAgain = await attempt('window.api.sync.setEnabled(false)');
  check('the owner switches it off', offAgain.ok === true && offAgain.data && offAgain.data.enabled === false, JSON.stringify(offAgain.data || offAgain.error));

  const pendingBefore = (await attempt('window.api.sync.status()')).data.pending;
  const created2 = await attempt(
    'window.api.inventory.create(' +
      JSON.stringify({
        name: 'Sync Test Tea',
        cost_price: 80,
        sale_price: 100,
        stock_qty: 5,
        units: [{ level: 0, name: 'Packet', quantity_in_base_units: 1, is_base: true }],
      }) +
      ')'
  );
  check('the second product is created', created2.ok === true && created2.data && created2.data.id > 0, JSON.stringify(created2.data || created2.error));

  const pendingAfter = (await attempt('window.api.sync.status()')).data.pending;
  check('nothing is queued while the sync is off', pendingAfter === pendingBefore, `${pendingBefore} -> ${pendingAfter}`);

  const refused = await attempt('window.api.sync.apply(' + JSON.stringify([inbound]) + ')');
  check(
    'the applier refuses the whole batch while the sync is off',
    refused.ok === true && refused.data && refused.data.refused === true && refused.data.applied === 0 && refused.data.failed === 1,
    JSON.stringify(refused.data || refused.error)
  );

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('ALL PASSED');
  app.exit(0);
}

app.whenReady().then(run).catch((e) => {
  console.error(e);
  app.exit(1);
});
