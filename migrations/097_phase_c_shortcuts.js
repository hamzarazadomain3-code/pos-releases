/**
 * Migration 097 — Phase C shortcut rows.
 *
 * Two additive Billing shortcuts are admin-assignable, so an existing install
 * needs their rows in the `shortcuts` table. `INSERT OR IGNORE` leaves an
 * owner's own binding (and an owner's disabled row) untouched.
 *
 * Additive and idempotent.
 */
exports.up = function (db) {
  const hasTable = (table) =>
    !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table);
  if (!hasTable('shortcuts')) return;

  const insert = db.prepare(
    'INSERT OR IGNORE INTO shortcuts (action, shortcut_key, description) VALUES (?, ?, ?)',
  );
  insert.run('billing_quick_sale', 'F10', 'Open the Quick Sale screen');
  insert.run('billing_discount', 'Alt+D', 'Focus the bill discount');

  console.log('[migration 097] Added the Phase C shortcut rows');
};

exports.down = function () {
  // Non-destructive; the bindings are managed from the admin UI.
};
