#!/usr/bin/env node
/**
 * Phase G/H/I — the Settings controls in the REAL renderer.
 *
 * Proves the gap found in verification is closed:
 *   - Settings uses the ThemeContext instead of writing body.class/localStorage;
 *   - theme, density and high-contrast actually change <html> attributes and
 *     survive a reload;
 *   - compact density has a visible effect;
 *   - the customer-display/QR card saves through the real IPC;
 *   - the currency card saves the feature flag and a real exchange rate.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-theme-ui-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'theme-ui.db');
app.setPath('userData', path.join(tmpDir, 'userdata'));

let checks = 0;
let failures = 0;
let win;

function check(name, condition, detail) {
  checks++;
  if (!condition) failures++;
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}${detail ? ' -- ' + detail : ''}`);
}
function section(title) {
  console.log(`\n=== ${title} ===`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const HELPERS = `
window.__ui = {
  loginRoot: () => {
    const boxes = Array.from(document.querySelectorAll('.lock-box'));
    return boxes.length ? boxes[boxes.length - 1] : null;
  },
  loginText: () => { const b = window.__ui.loginRoot(); return b ? b.innerText : ''; },
  hasLogin: () => {
    const b = window.__ui.loginRoot();
    if (!b) return false;
    const inputs = b.querySelectorAll('input');
    return inputs.length >= 2 && /sign in/i.test(b.innerText);
  },
  loginInputs: () => { const b = window.__ui.loginRoot(); return b ? Array.from(b.querySelectorAll('input')) : []; },
  setLogin: (i, v) => {
    const el = window.__ui.loginInputs()[i];
    if (!el) throw new Error('no login input at ' + i);
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return el.value;
  },
  clickLogin: (label) => {
    const b = window.__ui.loginRoot();
    const btn = b && Array.from(b.querySelectorAll('button'))
      .find((x) => (x.innerText || '').trim().toLowerCase().includes(label.toLowerCase()));
    if (!btn) throw new Error('no login button matching: ' + label);
    btn.click();
    return true;
  },
  nav: (route) => {
    const el = document.querySelector('[data-guide-id="nav.' + route + '"]');
    if (!el) throw new Error('no nav button: ' + route);
    el.click();
    return true;
  },
  test: (id) => document.querySelector('[data-testid="' + id + '"]'),
  exists: (id) => !!window.__ui.test(id),
  click: (id) => {
    const el = window.__ui.test(id);
    if (!el) throw new Error('no testid: ' + id);
    el.click();
    return true;
  },
  checked: (id) => {
    const el = window.__ui.test(id);
    return el ? !!el.checked : null;
  },
  setVal: (id, v) => {
    const el = window.__ui.test(id);
    if (!el) throw new Error('no testid: ' + id);
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el.value;
  },
  dataset: () => ({ ...document.documentElement.dataset }),
  bodyDark: () => document.body.classList.contains('theme-dark'),
  stored: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  panelPad: () => {
    const p = document.querySelector('[data-testid="settings-appearance"]');
    return p ? getComputedStyle(p).paddingTop : null;
  },
};
true;
`;

async function js(code) {
  return win.webContents.executeJavaScript(code, true);
}

async function ensureHelpers() {
  const has = await js('!!window.__ui');
  if (!has) await js(HELPERS);
}

async function waitUntil(expr, desc, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      if (await js(expr)) return true;
    } catch {
      /* page still loading */
    }
    await sleep(120);
  }
  throw new Error(`timed out waiting for ${desc}`);
}

async function signIn(username, password) {
  await ensureHelpers();
  await waitUntil('window.__ui.hasLogin()', 'the login screen', 25000);
  await js(`window.__ui.setLogin(0, ${JSON.stringify(username)})`);
  await js(`window.__ui.setLogin(1, ${JSON.stringify(password)})`);
  await js("window.__ui.clickLogin('Login')");
  await waitUntil("!window.__ui.hasLogin() || /owner password/i.test(window.__ui.loginText())", 'login', 20000);
  const forced = await js('window.api.auth.defaultPasswordActive().catch(() => false)');
  if (forced) {
    await waitUntil("/owner password/i.test(window.__ui.loginText())", 'forced password screen', 10000);
    await js("window.__ui.setLogin(0, 'OwnerPass1')");
    await js("window.__ui.setLogin(1, 'OwnerPass1')");
    await js("window.__ui.clickLogin('Save')");
    await waitUntil('!/owner password/i.test(window.__ui.loginText())', 'forced password screen to close', 20000);
  }
}

async function openSettings() {
  await waitUntil('window.__ui.hasLogin() || document.querySelector("[data-guide-id=\\"nav.settings\\"]")', 'the app shell', 25000);
  if (await js('window.__ui.hasLogin()')) await signIn('admin', 'OwnerPass1');
  await js("window.__ui.nav('settings')");
  await waitUntil('window.__ui.exists("settings-appearance")', 'the Appearance card', 25000);
}

async function run() {
  if (typeof app.whenReady === 'function') {
    try {
      await app.whenReady();
    } catch {
      /* already ready */
    }
  }
  const { initDatabase, getDb } = require('../dist/main/db.js');
  const { registerIpcHandlers } = require('../dist/main/ipc.js');
  const auth = require('../dist/main/services/auth.js');
  const settings = require('../dist/main/services/settings.js');
  const admin = require('../dist/main/services/admin.js');

  await initDatabase();
  settings.setSetting('license_lifetime', '1');
  settings.setSetting('license_expires', '2099-12-31');
  settings.setSetting('shop_name', 'Theme UI Shop');
  auth.setSessionUser(1);
  registerIpcHandlers();
  ipcMain.handle('app:get-version', () => app.getVersion());
  ipcMain.handle('app:quit', () => true);
  ipcMain.handle('updater:getState', () => 'idle');
  ipcMain.handle('updater:check', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('updater:install', () => true);
  ipcMain.handle('licensing:activate', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('licensing:check', () => ({ valid: true, activated: true }));

  win = new BrowserWindow({
    x: 0,
    y: 0,
    width: 1360,
    height: 900,
    show: false,
    frame: false,
    backgroundThrottling: false,
    webPreferences: { preload: path.join(PROJECT_ROOT, 'dist', 'preload', 'preload.js') },
  });
  await win.loadFile(path.join(PROJECT_ROOT, 'dist', 'renderer', 'index.html'));
  await js(HELPERS);

  section('1 - sign in and open Settings');
  await signIn('admin', 'admin123');
  check('the owner is inside the app', !(await js('window.__ui.hasLogin()')));
  await openSettings();
  check('the Appearance card exists', await js('window.__ui.exists("settings-appearance")'));
  check('the customer-display/QR card exists', await js('window.__ui.exists("settings-customer-display")'));
  check('the currency card exists', await js('window.__ui.exists("settings-currency")'));

  section('2 - theme, density and contrast');
  const comfortablePad = await js('window.__ui.panelPad()');
  await js('window.__ui.click("theme-dark")');
  await waitUntil('document.documentElement.dataset.theme === "dark"', 'dark theme', 5000);
  check('dark sets data-theme', (await js('window.__ui.dataset()')).theme === 'dark');
  check('dark keeps the legacy body class in sync', (await js('window.__ui.bodyDark()')) === true);
  check('dark is persisted', (await js('window.__ui.stored("user_theme")')) === 'dark');
  check('dark is not only a body class', (await js('window.__ui.stored("theme")')) === 'dark');

  await js('window.__ui.click("density-compact")');
  await waitUntil('document.documentElement.dataset.density === "compact"', 'compact density', 5000);
  await sleep(200);
  check('compact sets data-density', (await js('window.__ui.dataset()')).density === 'compact');
  check('compact is persisted', (await js('window.__ui.stored("user_density")')) === 'compact');
  const compactPad = await js('window.__ui.panelPad()');
  check('compact actually tightens the panel padding', parseFloat(compactPad) < parseFloat(comfortablePad), `${comfortablePad} -> ${compactPad}`);

  await js('window.__ui.click("high-contrast")');
  await waitUntil('document.documentElement.dataset.highContrast === "true"', 'high contrast', 5000);
  check('high contrast sets the attribute', (await js('window.__ui.dataset()')).highContrast === 'true');
  check('high contrast is persisted', (await js('window.__ui.stored("user_high_contrast")')) === 'true');

  section('3 - the choice survives a reload');
  await win.webContents.reload();
  await sleep(500);
  await ensureHelpers();
  await openSettings();
  const after = await js('window.__ui.dataset()');
  check('theme survives reload', after.theme === 'dark', JSON.stringify(after));
  check('density survives reload', after.density === 'compact', JSON.stringify(after));
  check('high contrast survives reload', after.highContrast === 'true', JSON.stringify(after));

  section('4 - customer display / QR card writes settings');
  // Keep the display disabled so saving does not open a second window.
  await js('window.__ui.click("receipt-verify-qr")'); // turn OFF
  await js('window.__ui.click("save-customer-display")');
  await sleep(500);
  check('receipt QR setting is saved OFF', admin.getAdminSetting('receipt_show_verify_qr') === 'false', admin.getAdminSetting('receipt_show_verify_qr'));
  await js('window.__ui.click("receipt-verify-qr")'); // restore ON
  await js('window.__ui.click("save-customer-display")');
  await sleep(500);
  check('receipt QR setting is saved ON again', admin.getAdminSetting('receipt_show_verify_qr') === 'true', admin.getAdminSetting('receipt_show_verify_qr'));

  section('5 - currency card calls the real IPC');
  await js('window.__ui.click("multi-currency-enabled")');
  await sleep(500);
  check('multi-currency is enabled through the UI', admin.getAdminSetting('enable_multi_currency') === 'true', admin.getAdminSetting('enable_multi_currency'));
  await js('window.__ui.setVal("rate-from", "USD")');
  await js('window.__ui.setVal("rate-to", "PKR")');
  await js('window.__ui.setVal("rate-value", "278")');
  // The rate date uses the shared DateInput (not a native date box); the
  // calendar component itself is covered by test:dateCalendarUi, so this card
  // simply saves for its default (today).
  await js('window.__ui.click("save-rate")');
  await sleep(700);
  const rate = getDb().prepare("SELECT * FROM exchange_rates WHERE from_code='USD' AND to_code='PKR' ORDER BY id DESC LIMIT 1").get();
  check('a rate is saved through the UI', !!rate && Number(rate.rate) === 278, JSON.stringify(rate));
  check('the saved rate carries an ISO date', !!rate && /^\d{4}-\d{2}-\d{2}$/.test(rate.date), rate && rate.date);
  await js('window.__ui.click("multi-currency-enabled")');
  await sleep(500);
  check('multi-currency can be switched back off', admin.getAdminSetting('enable_multi_currency') === 'false', admin.getAdminSetting('enable_multi_currency'));

  section('6 - Billing wiring is present');
  const billing = fs.readFileSync(path.join(PROJECT_ROOT, 'src/renderer/src/pages/Billing.tsx'), 'utf8');
  check('Billing pushes the cart to the customer display', billing.includes('customerDisplay.updateCart'));
  check('Billing shows the thank-you screen', billing.includes('showThankYou'));
  check('Billing has the e-receipt QR action', billing.includes('data-testid="e-receipt-qr"'));
  const settingsSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src/renderer/src/pages/Settings.tsx'), 'utf8');
  check('Settings no longer writes body.theme-dark directly', !settingsSource.includes("document.body.classList.add('theme-dark')"));
  check('Settings uses the ThemeContext', settingsSource.includes('useTheme()') && settingsSource.includes('setDensity('));
  check('Settings uses the shared DateInput for the rate date', settingsSource.includes("import { DateInput }") && settingsSource.includes('data-testid="rate-date"'));

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All theme / Settings wiring checks passed.');
  app.exit(0);
}

run().catch((e) => {
  console.error('Theme UI suite crashed:', e);
  app.exit(1);
});
