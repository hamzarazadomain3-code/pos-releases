/**
 * Migration 098 — Phase D: Automatic Backup settings.
 *
 * The new settings live in the `settings` table (no schema change). Only the
 * keys with NO legacy equivalent are seeded:
 *
 *   - `backup_enabled` / `backup_time` are deliberately NOT seeded, so an
 *     existing install keeps honouring its `auto_backup_enabled` /
 *     `backup_time` admin settings (readSchedule() falls back to them).
 *   - `backup_cloud_enabled` is not seeded either: with a configured
 *     `cloud_backup_folder` the old behaviour (mirror every backup) stays on
 *     until the owner explicitly turns it off.
 *   - daily retention starts from the legacy `backup_retention_days` when it
 *     exists (old default 30), so an upgrade never prunes backups early.
 *
 * Idempotent and non-destructive.
 */
exports.up = function (db) {
  const hasTable = (table) =>
    !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table);

  if (!hasTable('settings')) return;

  let legacyDaily = 30;
  if (hasTable('admin_settings')) {
    const row = db
      .prepare("SELECT value FROM admin_settings WHERE key = 'backup_retention_days'")
      .get();
    const parsed = row ? parseInt(row.value, 10) : NaN;
    if (Number.isFinite(parsed) && parsed > 0) legacyDaily = Math.min(365, Math.max(1, parsed));
  }

  const insert = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');

  // Keep 30 daily + 4 weekly backups; encryption is opt-in.
  insert.run('backup_retention_daily', String(legacyDaily));
  insert.run('backup_retention_weekly', '4');
  insert.run('backup_encrypt', 'false');
  insert.run('backup_usb_path', '');

  console.log('[migration 098] Seeded automatic backup defaults');
};

exports.down = function () {
  // Non-destructive — settings are managed from the Admin UI.
};
