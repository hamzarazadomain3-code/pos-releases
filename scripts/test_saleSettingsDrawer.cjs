/**
 * Sale settings drawer suite (Phase 6, M6.F) — pure Node.
 *
 * Verifies the settings store round-trips the toggle values.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-saledrawer-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'drawer.db');
app.setPath('userData', path.join(tmpDir, 'userdata'));

const { initDatabase, getDb } = require('../dist/main/db.js');
const settings = require('../dist/main/services/settings.js');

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
  await initDatabase();

  /* ── 1. Set and get a toggle ─────────────────────────────────────────────── */
  section('1 - Settings round-trip');

  await settings.setSetting('billing_show_discount_column', '1');
  const v1 = await settings.getSetting('billing_show_discount_column');
  check('set to "1" reads back "1"', v1 === '1', String(v1));

  await settings.setSetting('billing_show_discount_column', '0');
  const v2 = await settings.getSetting('billing_show_discount_column');
  check('set to "0" reads back "0"', v2 === '0', String(v2));

  /* ── 2. getAll returns all keys ───────────────────────────────────────────── */
  section('2 - getAll');

  const all = await settings.getAllSettings();
  check('getAll returns an object', typeof all === 'object' && all !== null, '');
  check('getAll contains our key', Object.prototype.hasOwnProperty.call(all, 'billing_show_discount_column'), '');

  /* ── 3. Multiple toggles ─────────────────────────────────────────────────── */
  section('3 - Multiple toggles');

  const keys = ['billing_show_tax_column', 'billing_show_unit_column', 'billing_show_stock_column'];
  for (const k of keys) {
    await settings.setSetting(k, '1');
  }
  const all2 = await settings.getAllSettings();
  let allSet = true;
  for (const k of keys) {
    if (all2[k] !== '1') { allSet = false; break; }
  }
  check('all toggles set and read back', allSet, '');

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All sale-settings-drawer checks passed.');
  app.exit(0);
}

run().catch((e) => {
  console.error('SaleSettingsDrawer suite crashed:', e);
  app.exit(1);
});