#!/usr/bin/env node
/**
 * Phase C — the shortcut ADMIN rules (the permanent guard).
 *
 * Runs the REAL admin service against a throwaway database:
 *   - migration 097 seeds the two new Billing actions;
 *   - an owner remap persists and reset restores the default;
 *   - disable/enable is a flag, not a delete, and a disabled binding is
 *     carried as an EMPTY key (which `resolveCombos` treats as no combo);
 *   - a duplicate active binding is refused;
 *   - reset re-adds an action row that a newer version introduced;
 *   - a cashier cannot change or disable anything;
 *   - migration 097 upgrades a populated pre-097 `shortcuts` table.
 *
 * Run: npm run test:shortcutAdmin   (after build:main)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');
const { DatabaseSync } = require('node:sqlite');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-shortcut-admin-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'shortcut-admin.db');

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

function throws(fn) {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

async function run() {
  const { initDatabase, getDb } = require('../dist/main/db.js');
  await initDatabase();
  const db = getDb();

  const auth = require('../dist/main/services/auth.js');
  const admin = require('../dist/main/services/admin.js');
  const settings = require('../dist/main/services/settings.js');
  const { resolveCombos } = require('../dist/shared/shortcuts.js');

  settings.setSetting('license_lifetime', '1');
  settings.setSetting('license_expires', '2099-12-31');
  auth.setSessionUser(1); // seeded owner

  const ensureUser = (username, role, pin, password) => {
    const existing = db.prepare('SELECT id, role FROM users WHERE username = ?').get(username);
    if (existing) return existing;
    return auth.createUser({ username, role, pin, password });
  };
  const cashier = ensureUser('pc_cashier', 'cashier', '4321');
  auth.setSessionUser(1);

  const row = (action) =>
    db.prepare('SELECT * FROM shortcuts WHERE action = ?').get(action);

  section('1 - migration 097 seeds the new Billing rows');

  const quick = row('billing_quick_sale');
  const discount = row('billing_discount');
  check('billing_quick_sale exists', !!quick);
  check('billing_quick_sale defaults to F10', quick && quick.shortcut_key === 'F10');
  check('billing_discount exists', !!discount);
  check('billing_discount defaults to Alt+D', discount && discount.shortcut_key === 'Alt+D');
  check('both rows start active', quick?.is_active === 1 && discount?.is_active === 1);

  section('2 - owner remap persists, reset restores');

  const remapped = admin.updateShortcut('billing_discount', 'Alt+Shift+D');
  check('the update returns the new binding', remapped.shortcut_key === 'Alt+Shift+D');
  check(
    'the binding survives a fresh read',
    admin.getAllShortcuts().find((r) => r.action === 'billing_discount')?.shortcut_key ===
      'Alt+Shift+D',
  );
  admin.resetShortcuts();
  check(
    'reset restores Alt+D',
    admin.getAllShortcuts().find((r) => r.action === 'billing_discount')?.shortcut_key === 'Alt+D',
  );

  section('3 - disable / enable is a flag, not a delete');

  const disabled = admin.setShortcutActive('billing_discount', false);
  check('the row stays but is inactive', disabled.is_active === 0 && !!row('billing_discount'));
  check(
    'the renderer would receive an EMPTY binding for it',
    disabled.is_active === 0 &&
      resolveCombos('billing_discount', { billing_discount: '' }).length === 0,
  );
  const enabled = admin.setShortcutActive('billing_discount', true);
  check('it can be enabled again', enabled.is_active === 1);
  check(
    'the unknown action is refused',
    !!throws(() => admin.setShortcutActive('no_such_action', false)),
  );

  section('4 - a duplicate ACTIVE binding is refused');

  const duplicate = throws(() => admin.updateShortcut('billing_quick_sale', 'Alt+D'));
  check('a remap onto another active key is refused', !!duplicate, duplicate ?? '');
  admin.setShortcutActive('billing_discount', false);
  check(
    'an INACTIVE key may be reused',
    !!admin.updateShortcut('billing_quick_sale', 'Alt+D'),
  );
  const reEnable = throws(() => admin.setShortcutActive('billing_discount', true));
  check('re-enabling onto a duplicate is refused', !!reEnable, reEnable ?? '');
  admin.updateShortcut('billing_quick_sale', 'F10');
  admin.setShortcutActive('billing_discount', true);
  check(
    'both are back to their own keys',
    row('billing_quick_sale').shortcut_key === 'F10' &&
      row('billing_discount').shortcut_key === 'Alt+D' &&
      row('billing_discount').is_active === 1,
  );

  section('5 - reset re-adds an action a newer version introduced');

  db.prepare("DELETE FROM shortcuts WHERE action = 'billing_quick_sale'").run();
  check('the row is gone', !row('billing_quick_sale'));
  admin.resetShortcuts();
  check('reset puts the row back', !!row('billing_quick_sale'));
  check('with its registry default', row('billing_quick_sale')?.shortcut_key === 'F10');

  section('6 - a cashier cannot change anything');

  auth.setSessionUser(cashier.id);
  check('read-only listing still works', admin.getAllShortcuts().length > 0);
  check('update is refused', !!throws(() => admin.updateShortcut('billing_discount', 'Alt+X')));
  check('disable is refused', !!throws(() => admin.setShortcutActive('billing_discount', false)));
  check('add is refused', !!throws(() => admin.createShortcut('made_up_action', 'Alt+M')));
  check('reset is refused', !!throws(() => admin.resetShortcuts()));
  auth.setSessionUser(1);

  section('7 - migration 097 upgrades a populated pre-097 database');

  const upgradeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-shortcut-upgrade-'));
  const upgradeDb = new DatabaseSync(path.join(upgradeDir, 'pre097.db'));
  upgradeDb.exec(`
    CREATE TABLE shortcuts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT UNIQUE NOT NULL,
      shortcut_key TEXT NOT NULL,
      description TEXT,
      is_active INTEGER DEFAULT 1,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO shortcuts (action, shortcut_key, is_active) VALUES ('save', 'Ctrl+S', 1);
  `);

  const migration = require('../migrations/097_phase_c_shortcuts.js');
  migration.up(upgradeDb);
  check(
    'the old save binding survives',
    upgradeDb.prepare("SELECT shortcut_key FROM shortcuts WHERE action = 'save'").get()
      ?.shortcut_key === 'Ctrl+S',
  );
  check(
    'the new rows were added',
    upgradeDb.prepare("SELECT COUNT(*) AS c FROM shortcuts WHERE action IN ('billing_quick_sale','billing_discount')").get().c === 2,
  );
  migration.up(upgradeDb);
  check(
    'a second run is a no-op',
    upgradeDb.prepare("SELECT COUNT(*) AS c FROM shortcuts WHERE action IN ('billing_quick_sale','billing_discount')").get().c === 2,
  );
  upgradeDb.close();

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All shortcut-admin checks passed.');
  app.exit(0);
}

run().catch((error) => {
  console.error('Shortcut-admin suite crashed:', error);
  app.exit(1);
});
