/**
 * Migration 101 — Phase H: E-Receipt, WhatsApp PDF, Invoice Verify QR.
 *
 * Adds:
 *   - `enable_customer_display` setting (default OFF)
 *   - `qr_secret` in secretVault (for HMAC signing)
 *   - `qr_verify_base_url` setting (default https://verify.rokarpos.com/inv/)
 *
 * Idempotent and non-destructive.
 */
exports.up = function (db) {
  const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
  const hasColumn = (t, c) => db.prepare(`PRAGMA table_info(${t})`).all().some((r) => r.name === c);

  // The settings are stored in admin_settings (key/value). No new tables needed.
  // We just seed default values if missing.

  // 1. Customer-facing display setting
  if (hasTable('admin_settings')) {
    const row = db.prepare("SELECT value FROM admin_settings WHERE key = 'enable_customer_display'").get();
    if (!row) {
      db.prepare("INSERT INTO admin_settings (key, value) VALUES ('enable_customer_display', 'false')").run();
    }
  }

  // 2. QR verify base URL setting
  if (hasTable('admin_settings')) {
    const row = db.prepare("SELECT value FROM admin_settings WHERE key = 'qr_verify_base_url'").get();
    if (!row) {
      db.prepare("INSERT INTO admin_settings (key, value) VALUES ('qr_verify_base_url', 'https://verify.rokarpos.com/inv/')").run();
    }
    const qrRow = db.prepare("SELECT value FROM admin_settings WHERE key = 'receipt_show_verify_qr'").get();
    if (!qrRow) {
      db.prepare("INSERT INTO admin_settings (key, value) VALUES ('receipt_show_verify_qr', 'true')").run();
    }
  }

  // 3. The QR secret goes in secretVault, not admin_settings (it's a secret).
  // The secretVault migration already exists; we just ensure the key is known.
  // The secret will be generated on first use if missing (see qr.ts).
};

exports.down = function (db) {
  const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
  if (hasTable('admin_settings')) {
    db.prepare(
      "DELETE FROM admin_settings WHERE key IN ('enable_customer_display', 'qr_verify_base_url', 'receipt_show_verify_qr')"
    ).run();
  }
  // Note: we don't delete the qr_secret from secretVault as it may be in use.
  // The secretVault is managed separately.
};