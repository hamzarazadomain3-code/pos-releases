/**
 * Migration 107 — cash-drawer expenses (v2.36.0)
 *
 * Links an expense to the shift it was paid from. Only expenses linked to a
 * shift are cash-drawer expenses; the existing Expenses page keeps its
 * unlinked, general-ledger rows. The column is nullable on purpose: old rows
 * were never tied to a shift and must not rewrite a historical drawer.
 */
exports.up = function (db) {
  const hasColumn = (table, column) =>
    db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .some((row) => row.name === column);

  if (!hasColumn('expenses', 'shift_id')) {
    db.exec('ALTER TABLE expenses ADD COLUMN shift_id INTEGER');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_expenses_shift ON expenses(shift_id)');
};

exports.down = function (db) {
  db.exec('DROP INDEX IF EXISTS idx_expenses_shift');
  try {
    db.exec('ALTER TABLE expenses DROP COLUMN shift_id');
  } catch {
    // Older SQLite builds cannot drop a column; leaving it is harmless.
  }
};
