/**
 * Migration 104 test (Phase K — Cloud sync foundation).
 *
 * Verifies:
 *   - the `sync_log` table is created with the UNIQUE op_id (the idempotency key)
 *   - the `sync_uuid` columns are added and NULLABLE (old rows are untouched)
 *   - the settings are seeded: `sync_enabled` = 'false' (sync is OFF)
 *   - an existing setting is never overwritten
 *   - idempotent: a second run changes nothing and breaks nothing
 *   - non-destructive: an existing row (a product, a customer) keeps its data
 */
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');

const migration = require('../migrations/104_sync_log.js');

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
      sale_price REAL DEFAULT 0
    );
    CREATE TABLE customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT
    );
    CREATE TABLE purchase_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      supplier_id INTEGER NOT NULL,
      status TEXT DEFAULT 'pending'
    );
    CREATE TABLE admin_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);
  return db;
}

console.log('\n=== Migration 104 tests (Phase K) ===');

async function runTests() {
  test('the sync_log table is created', () => {
    const db = makeDb();
    migration.up(db);
    const row = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sync_log'")
      .get();
    assert(row, 'the sync_log table should exist');
    const info = db.prepare('PRAGMA table_info(sync_log)').all();
    const names = info.map((r) => r.name);
    for (const column of ['op_id', 'direction', 'entity', 'entity_id', 'op', 'payload', 'created_at']) {
      assert(names.includes(column), `the sync_log.${column} column should exist`);
    }
    db.close();
  });

  test('the op_id is UNIQUE (the idempotency key)', () => {
    const db = makeDb();
    migration.up(db);
    db.prepare(
      `INSERT INTO sync_log (op_id, direction, entity, entity_id, op, payload, created_at)
       VALUES ('op-1', 'out', 'product', '1', 'upsert', '{}', '2026-01-01T00:00:00.000Z')`
    ).run();
    let threw = false;
    try {
      db.prepare(
        `INSERT INTO sync_log (op_id, direction, entity, entity_id, op, payload, created_at)
         VALUES ('op-1', 'in', 'product', '1', 'upsert', '{}', '2026-01-01T00:00:00.000Z')`
      ).run();
    } catch {
      threw = true;
    }
    assert(threw, 'the same op_id must not be inserted twice');
    db.close();
  });

  test('the sync_uuid columns are added and nullable', () => {
    const db = makeDb();
    db.prepare("INSERT INTO products (name, sale_price) VALUES ('Old Product', 100)").run();
    migration.up(db);
    for (const table of ['products', 'customers', 'purchase_orders']) {
      const row = db.prepare(`PRAGMA table_info(${table})`).all().find((r) => r.name === 'sync_uuid');
      assert(row, `the ${table}.sync_uuid column should exist`);
      assertEqual(row.notnull, 0, `${table}.sync_uuid must stay nullable`);
    }
    const old = db.prepare("SELECT name, sale_price, sync_uuid FROM products WHERE name = 'Old Product'").get();
    assertEqual(old.name, 'Old Product', 'the old product keeps its name');
    assertEqual(old.sale_price, 100, 'the old product keeps its price');
    assertEqual(old.sync_uuid, null, 'the old product has no uuid yet');
    db.close();
  });

  test('the sync settings are seeded (the switch is OFF)', () => {
    const db = makeDb();
    migration.up(db);
    const row = db.prepare("SELECT value FROM admin_settings WHERE key = 'sync_enabled'").get();
    assert(row, 'the sync_enabled setting should exist');
    assertEqual(row.value, 'false', 'the sync starts OFF');
    const url = db.prepare("SELECT value FROM admin_settings WHERE key = 'sync_server_url'").get();
    assertEqual(url?.value, '', 'the server url starts empty');
    const offset = db.prepare("SELECT value FROM admin_settings WHERE key = 'sync_clock_offset_ms'").get();
    assertEqual(offset?.value, '0', 'the clock offset starts at 0');
    db.close();
  });

  test('an existing setting is never overwritten', () => {
    const db = makeDb();
    db.prepare("INSERT INTO admin_settings (key, value) VALUES ('sync_enabled', 'true')").run();
    migration.up(db);
    const row = db.prepare("SELECT value FROM admin_settings WHERE key = 'sync_enabled'").get();
    assertEqual(row.value, 'true', "the owner's own switch survives");
    db.close();
  });

  test('idempotent: a second run changes nothing', () => {
    const db = makeDb();
    db.prepare("INSERT INTO products (name, sale_price) VALUES ('Old Product', 100)").run();
    migration.up(db);
    db.prepare(
      `INSERT INTO sync_log (op_id, direction, entity, entity_id, op, payload, created_at)
       VALUES ('op-1', 'out', 'product', '1', 'upsert', '{}', '2026-01-01T00:00:00.000Z')`
    ).run();
    db.prepare('UPDATE products SET sync_uuid = ? WHERE id = 1').run('uuid-1');
    migration.up(db);
    const rows = Number(db.prepare('SELECT COUNT(*) AS c FROM sync_log').get().c);
    assertEqual(rows, 1, 'the queue row survives the second run');
    const uuid = db.prepare('SELECT sync_uuid FROM products WHERE id = 1').get().sync_uuid;
    assertEqual(uuid, 'uuid-1', 'the uuid survives the second run');
    db.close();
  });

  test('it runs on a database without the entity tables', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE admin_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    migration.up(db);
    const row = db.prepare("SELECT value FROM admin_settings WHERE key = 'sync_enabled'").get();
    assertEqual(row.value, 'false', 'the switch is still seeded');
    db.close();
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((e) => {
  console.error(e);
  process.exit(1);
});
