#!/usr/bin/env node
/**
 * Phase 6, M6.B — the Billten report toolkit (the column picker) in the REAL
 * renderer.
 *
 * The suite boots the REAL built renderer (`dist/renderer`) and drives the
 * Reports screen:
 *
 *   1. the toolkit bar is on every report tab (columns + paper + export)
 *   2. the column picker opens and lists the tab's columns
 *   3. un-picking a column REMOVES it from the bills table (and the table's
 *      header + body stay in step)
 *   4. the pick survives a tab switch (it is per tab)
 *   5. the pick survives a reload (it is stored per user)
 *
 * Usage (after `npm run build` — it loads dist/renderer):
 *   npx electron scripts/test_reportToolkitUi.cjs
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-report-toolkit-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'report-toolkit.db');
app.setPath('userData', path.join(tmpDir, 'userdata'));

let checks = 0;
let failures = 0;
let win;

function check(name, condition, detail) {
  checks++;
  if (!condition) failures++;
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}${detail ? ' -- ' + detail : ''}`);
  return condition;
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
  exists: (sel) => !!document.querySelector(sel),
  count: (sel) => document.querySelectorAll(sel).length,
  clickText: (sel, text) => {
    const el = Array.from(document.querySelectorAll(sel)).find(
      (b) => (b.innerText || '').trim().toLowerCase() === String(text).toLowerCase()
    ) || Array.from(document.querySelectorAll(sel)).find(
      (b) => (b.innerText || '').trim().toLowerCase().includes(String(text).toLowerCase())
    );
    if (!el) throw new Error('no ' + sel + ' matching: ' + text);
    el.click();
    return true;
  },
  nav: (route) => {
    const el = document.querySelector('[data-guide-id="nav.' + route + '"]');
    if (!el) throw new Error('no nav button: ' + route);
    el.click();
    return true;
  },
  toolkitButtons: () => Array.from(document.querySelectorAll('.report-toolkit button, .report-toolkit select'))
    .map((b) => (b.innerText || b.value || '').trim()),
  pickerLabels: () => Array.from(document.querySelectorAll('.report-toolkit-check span')).map((s) => (s.textContent || '').trim()),
  pickerChecked: () => Array.from(document.querySelectorAll('.report-toolkit-check input')).map((i) => !!i.checked),
  billsHeaders: () => Array.from(document.querySelectorAll('.panel table.data-table thead th'))
    .map((th) => (th.textContent || '').trim()),
  billsRow: () => {
    const tr = document.querySelector('.panel table.data-table tbody tr');
    return tr ? Array.from(tr.querySelectorAll('td')).map((td) => (td.textContent || '').trim()) : [];
  },
  billsPanel: () => {
    const panels = Array.from(document.querySelectorAll('.panel'));
    const p = panels.find((x) => /Bills in this period/i.test(x.textContent || ''));
    return p || null;
  },
  billsHeadersOf: () => {
    const p = window.__ui.billsPanel();
    if (!p) return [];
    return Array.from(p.querySelectorAll('table.data-table thead th')).map((th) => (th.textContent || '').trim());
  },
  billsRowOf: () => {
    const p = window.__ui.billsPanel();
    if (!p) return [];
    const tr = p.querySelector('table.data-table tbody tr');
    return tr ? Array.from(tr.querySelectorAll('td')).map((td) => (td.textContent || '').trim()) : [];
  },
  storedToolkit: () => {
    try { return JSON.parse(localStorage.getItem('pos_report_toolkit') || 'null'); } catch (e) { return null; }
  },
};
true;
`;

const js = (code) => win.webContents.executeJavaScript(code, true);

async function ensureHelpers() {
  const present = await js('!!window.__ui').catch(() => false);
  if (!present) await js(HELPERS);
}

async function waitUntil(expr, desc, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      if (await js(expr)) return true;
    } catch {
      await ensureHelpers();
    }
    await sleep(120);
  }
  let extra = '';
  try {
    extra = `page: ${JSON.stringify((await js('document.body ? document.body.innerText.slice(0, 300) : ""')))}`;
  } catch {
    extra = 'page unavailable';
  }
  throw new Error(`timed out waiting for ${desc} (${extra})`);
}

async function signIn(username, password) {
  await ensureHelpers();
  await waitUntil('window.__ui.hasLogin()', 'the login screen', 25000);
  await js(`window.__ui.setLogin(0, ${JSON.stringify(username)})`);
  await js(`window.__ui.setLogin(1, ${JSON.stringify(password)})`);
  await js("window.__ui.clickLogin('Login')");
  await waitUntil(
    "!window.__ui.hasLogin() || /owner password/i.test(window.__ui.loginText())",
    `login as ${username}`,
    20000
  );
  const forced = await js('window.api.auth.defaultPasswordActive().catch(() => false)');
  if (forced) {
    await waitUntil("/owner password/i.test(window.__ui.loginText())", 'the forced password screen', 10000);
    await js("window.__ui.setLogin(0, 'OwnerPass1')");
    await js("window.__ui.setLogin(1, 'OwnerPass1')");
    await js("window.__ui.clickLogin('Save')");
    await waitUntil('!/owner password/i.test(window.__ui.loginText())', 'the forced password modal to close', 20000);
  }
}

async function run() {
  if (typeof app.whenReady === 'function') {
    try {
      await app.whenReady();
    } catch {
      /* already ready */
    }
  }
  const { initDatabase } = require('../dist/main/db.js');
  const { registerIpcHandlers } = require('../dist/main/ipc.js');
  const auth = require('../dist/main/services/auth.js');
  const settings = require('../dist/main/services/settings.js');
  const sales = require('../dist/main/services/sales.js');
  const shifts = require('../dist/main/services/shifts.js');
  const inventory = require('../dist/main/services/inventory.js');

  await initDatabase();
  settings.setSetting('license_lifetime', '1');
  settings.setSetting('license_expires', '2099-12-31');
  settings.setSetting('shop_name', 'Toolkit Shop');
  auth.setSessionUser(1);
  shifts.openShift(1000);

  const product = inventory.createProduct({
    name: 'Toolkit Bun',
    sku: 'TOOL-1',
    barcode: '8200000000077',
    cost_price: 40,
    sale_price: 90,
    stock_qty: 50,
    low_stock_threshold: 2,
    tax_rate: 0,
  });
  sales.createSale({
    items: [{ product_id: product.id, qty: 2, price: 90, line_discount: 0, tax_rate: 0 }],
    payments: [{ mode: 'Cash', amount: 180 }],
    price_mode: 'retail',
  });

  registerIpcHandlers();
  ipcMain.handle('app:get-version', () => app.getVersion());
  ipcMain.handle('app:quit', () => true);
  ipcMain.handle('updater:getState', () => 'idle');
  ipcMain.handle('updater:check', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('updater:install', () => true);
  ipcMain.handle('licensing:activate', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('licensing:check', () => ({ valid: true, activated: true }));

  console.log('=== Rokar POS - the report toolkit (the column picker) ===');

  win = new BrowserWindow({
    x: 0,
    y: 0,
    width: 1360,
    height: 900,
    show: true,
    frame: false,
    backgroundThrottling: false,
    webPreferences: { preload: path.join(PROJECT_ROOT, 'dist', 'preload', 'preload.js') },
  });
  await win.loadFile(path.join(PROJECT_ROOT, 'dist', 'renderer', 'index.html'));
  await js(HELPERS);

  section('Boot + sign in');
  await signIn('admin', 'admin123');
  check('the owner is inside the app', !(await js('window.__ui.hasLogin()')));
  await js('window.api.admin.shortcuts.reset()').catch(() => undefined);

  /* ── 1. the bar is on the Reports screen ────────────────────────────────── */
  section('1 - the toolkit bar is on every report tab');
  await js("window.__ui.nav('reports')");
  await waitUntil("window.__ui.exists('.report-toolkit')", 'the toolkit bar', 25000);
  check('the toolkit bar is on the Reports screen', true);

  const controls = await js('window.__ui.toolkitButtons()');
  const controlText = controls.join('|');
  check('the bar has a Columns button', controls.includes('Columns'), controlText);
  check('the bar has the paper choices', /A4/.test(controlText) && /58 mm/.test(controlText), controlText);
  check('the bar has the export choices', /Excel/.test(controlText) && /PDF/.test(controlText), controlText);

  /* ── 2. the picker opens ────────────────────────────────────────────────── */
  section('2 - the column picker lists the tab columns');
  await js("window.__ui.clickText('.report-toolkit button', 'Columns')");
  await waitUntil("window.__ui.count('.report-toolkit-check') > 0", 'the picker panel', 10000);
  const labels = await js('window.__ui.pickerLabels()');
  check('the picker lists the sales columns', labels.includes('Invoice #') && labels.includes('Total'), labels.join('|'));
  const checked = await js('window.__ui.pickerChecked()');
  check('the picker has a checkbox per column', checked.length === labels.length, `${checked.length} vs ${labels.length}`);

  /* ── 3. un-picking a column removes it ──────────────────────────────────── */
  section('3 - un-picking a column removes it from the table');
  const beforeHeaders = await js('window.__ui.billsHeadersOf()');
  check(
    'the bills table starts with Invoice, Date, Customer, Total, Status',
    beforeHeaders.slice(0, 5).join('|') === 'Invoice|Date|Customer|Total|Status',
    beforeHeaders.join('|')
  );
  const beforeRow = await js('window.__ui.billsRowOf()');
  check('the bills table has a row', beforeRow.length >= 4, JSON.stringify(beforeRow));

  // un-pick "Customer" (the 3rd label)
  const customerIndex = labels.indexOf('Customer');
  check('the Customer column is in the picker', customerIndex >= 0, String(customerIndex));
  await js(
    `(async () => {
      const inputs = Array.from(document.querySelectorAll('.report-toolkit-check input'));
      inputs[${customerIndex}].click();
      return true;
    })()`
  );
  await sleep(500);
  const afterHeaders = await js('window.__ui.billsHeadersOf()');
  check('the Customer column is gone from the header', !afterHeaders.includes('Customer'), afterHeaders.join('|'));
  check('the other columns are still there', afterHeaders.includes('Invoice') && afterHeaders.includes('Total'), afterHeaders.join('|'));
  const afterRow = await js('window.__ui.billsRowOf()');
  check(
    'the row lost exactly one cell (the header and the body stay in step)',
    afterRow.length === beforeRow.length - 1,
    `${beforeRow.length} -> ${afterRow.length}`
  );

  /* ── 4. the pick is per tab ─────────────────────────────────────────────── */
  section('4 - the pick is per tab');
  await js("window.__ui.clickText('.tab-btn', 'Tax (FBR)')");
  await sleep(700);
  const taxControls = await js('window.__ui.toolkitButtons()');
  check('the toolkit bar is on the Tax tab too', taxControls.includes('Columns'), taxControls.join('|'));
  // The picker may still be open from the previous tab — open it only if it is
  // closed (the button is a toggle).
  if ((await js("window.__ui.count('.report-toolkit-check')")) === 0) {
    await js("window.__ui.clickText('.report-toolkit button', 'Columns')");
    await sleep(300);
  }
  const taxLabels = await js('window.__ui.pickerLabels()');
  check(
    'the Tax tab has its OWN columns (not the sales ones)',
    taxLabels.includes('Category') && !taxLabels.includes('Invoice #'),
    taxLabels.join('|')
  );

  await js("window.__ui.clickText('.tab-btn', 'Sales')");
  await sleep(700);
  const backHeaders = await js('window.__ui.billsHeadersOf()');
  check('the sales pick is still in force after the tab switch', !backHeaders.includes('Customer'), backHeaders.join('|'));

  /* ── 5. the pick survives a reload ──────────────────────────────────────── */
  section('5 - the pick survives a reload');
  const stored = await js('window.__ui.storedToolkit()');
  check('the pick was stored per user', !!stored && !!stored.columns && Array.isArray(stored.columns.sales), JSON.stringify(stored));
  check(
    'the stored pick does NOT contain the Customer column',
    !!stored && Array.isArray(stored.columns.sales) && !stored.columns.sales.includes('customer'),
    JSON.stringify(stored && stored.columns && stored.columns.sales)
  );

  await win.reload();
  await sleep(2500);
  await ensureHelpers();
  // The app restores the session after a reload, so it comes back on the last
  // page (Billing) — wait for the SHELL, not for the login screen.
  await waitUntil('window.__ui.exists(".sidebar") || window.__ui.hasLogin()', 'the app shell after the reload', 25000);
  if (await js('window.__ui.hasLogin()')) {
    await signIn('admin', 'admin123');
  }
  await js("window.__ui.nav('reports')");
  await waitUntil("window.__ui.exists('.report-toolkit')", 'the toolkit bar after the reload', 25000);
  await sleep(900);
  const reloadHeaders = await js('window.__ui.billsHeadersOf()');
  check('the pick is still in force after the reload', !reloadHeaders.includes('Customer'), reloadHeaders.join('|'));

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All report-toolkit UI checks passed.');
  app.exit(0);
}

run().catch((e) => {
  console.error('report toolkit UI suite crashed:', e);
  app.exit(1);
});
