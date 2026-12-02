/**
 * Migration 104 — Phase K: Cloud Sync Foundation (DISABLED by default).
 *
 * Adds:
 *   - `sync_log`: the append-only queue of every operation the shop makes
 *     (`direction = 'out'`) and of every operation applied from the server
 *     (`direction = 'in'`). The `op_id` is UNIQUE — it is the idempotency key
 *     that makes `applySync()` safe to run twice.
 *   - `sync_uuid` on the entities that sync (products, customers, purchase
 *     orders): the UUIDv7 the ID strategy uses, so two shops never fight over
 *     the same row id. NULLABLE — an old row simply has none yet.
 *   - the settings: `sync_enabled` = 'false' (THE switch — sync is OFF until
 *     the owner turns it on), `sync_server_url` = '' and
 *     `sync_clock_offset_ms` = '0' (the server's clock is the authority).
 *
 * Idempotent and non-destructive. No existing row is modified or removed.
 */
exports.up = function (db) {
  const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
  const hasColumn = (t, c) => !!db.prepare(`PRAGMA table_info(${t})`).all().find((r) => r.name === c);

  // 1. The append-only sync_log (the offline queue + the applied-operations ledger).
  if (!hasTable('sync_log')) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS sync_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        op_id TEXT NOT NULL UNIQUE,            -- the UUIDv7 of the operation (the idempotency key)
        direction TEXT NOT NULL DEFAULT 'out', -- 'out' = queued here, 'in' = applied from the server
        entity TEXT NOT NULL,                  -- 'product' | 'customer' | 'purchase_order' | ...
        entity_id TEXT NOT NULL,               -- the entity's id or uuid
        op TEXT NOT NULL,                      -- 'upsert' | 'delete'
        payload TEXT,                          -- the JSON snapshot
        client_id TEXT,                        -- the shop/device that wrote it
        created_at TEXT NOT NULL,              -- the local timestamp (the queue's order)
        server_time TEXT,                      -- the server's timestamp (the time authority)
        applied_at TEXT                        -- set when it was sent (out) or applied (in)
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_sync_log_pending ON sync_log(direction, applied_at, id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_sync_log_entity ON sync_log(entity, entity_id)');
  }

  // 2. The UUIDv7 column on the entities that sync.
  //    NULLABLE, so an old row keeps working — it simply has no uuid yet.
  for (const table of ['products', 'customers', 'purchase_orders']) {
    if (hasTable(table) && !hasColumn(table, 'sync_uuid')) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN sync_uuid TEXT`);
    }
  }
  // A uuid must be unique — but only for the rows that HAVE one (SQLite
  // allows any number of NULLs in a unique index).
  for (const table of ['products', 'customers', 'purchase_orders']) {
    if (hasTable(table) && hasColumn(table, 'sync_uuid')) {
      db.exec(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_${table}_sync_uuid ON ${table}(sync_uuid) WHERE sync_uuid IS NOT NULL`
      );
    }
  }

  // 3. The settings. `sync_enabled` is THE switch — sync stays off until the
  //    owner turns it on, and an existing value is never overwritten.
  if (hasTable('admin_settings')) {
    const settings = [
      { key: 'sync_enabled', value: 'false' },
      { key: 'sync_server_url', value: '' },
      { key: 'sync_clock_offset_ms', value: '0' },
    ];
    for (const s of settings) {
      const row = db.prepare('SELECT 1 FROM admin_settings WHERE key = ?').get(s.key);
      if (!row) {
        db.prepare('INSERT INTO admin_settings (key, value) VALUES (?, ?)').run(s.key, s.value);
      }
    }
  }
};

exports.down = function (db) {
  const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);

  if (hasTable('sync_log')) db.exec('DROP TABLE IF EXISTS sync_log');

  // The `sync_uuid` columns stay: SQLite cannot drop a column safely on
  // every supported version, and an unused nullable column is harmless.
};
