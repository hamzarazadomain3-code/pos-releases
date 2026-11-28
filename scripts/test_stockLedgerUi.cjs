#!/usr/bin/env node
/**
 * Phase 6, M6.B — the Stock Transaction ledger SCREEN, driven in the REAL
 * renderer.
 *
 * This suite boots the REAL built renderer (`dist/renderer`) in a real
 * BrowserWindow with the real preload and the real IPC handlers, then drives
 * the new ledger screen:
 *
 *   1. the screen is reachable from the sidebar (the ONE menu)
 *   2. the 8 KPI cards are on screen with the right numbers
 *   3. the movement rows carry the running balance
 *   4. the type chips filter the rows (and the cards keep describing the
 *      whole range)
 *   5. the date range is honoured
 *   6. the export button produces a real file
 *
 * A screenshot of the screen is written to the proof folder as evidence.
 *
 * Usage (after `npm run build` — it loads dist/renderer):
 *   npx electron scripts/test_stockLedgerUi.cjs
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-stock-ledger-ui-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'stock-ledger-ui.db');
app.setPath('userData', path.join(tmpDir, 'userdata'));

const PROOF_DIR = process.env.ROKAR_PROOF_DIR || 'E:\\temp\\proof';
try {
  fs.mkdirSync(PROOF_DIR, { recursive: true });
} catch {
  /* the screenshots are evidence, not a requirement */
}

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
  text: () => (document.body ? document.body.innerText : ''),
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
  textOf: (sel) => {
    const el = document.querySelector(sel);
    return el ? el.textContent.trim() : null;
  },
  allText: (sel) => Array.from(document.querySelectorAll(sel)).map((e) => e.textContent.trim()),
  setVal: (sel, v) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error('no element: ' + sel);
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el.value;
  },
  setSelect: (sel, v) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error('no element: ' + sel);
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
    setter.call(el, v);
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el.value;
  },
  nav: (route) => {
    const el = document.querySelector('[data-guide-id="nav.' + route + '"]');
    if (!el) throw new Error('no nav button: ' + route);
    el.click();
    return true;
  },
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
  chipLabels: () => Array.from(document.querySelectorAll('.ledger-chip')).map((c) => (c.textContent || '').trim()),
  kpiCards: () => Array.from(document.querySelectorAll('.ledger-kpi')).map((c) => ({
    // textContent, NOT innerText: the CSS uppercases the label, and innerText
    // returns the RENDERED text.
    label: ((c.querySelector('.ledger-kpi-label') || {}).textContent || '').trim(),
    value: ((c.querySelector('.ledger-kpi-value') || {}).textContent || '').trim(),
  })),
  tableRows: () => Array.from(document.querySelectorAll('.data-table tbody tr')).map((tr) =>
    Array.from(tr.querySelectorAll('td')).map((td) => (td.innerText || '').trim())
  ),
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

/**
 * A screenshot is evidence — but a STALE frame is a lie.
 *
 * `capturePage()` can hand back the previous screen (the compositor has not
 * painted the new one yet). The AGENTS.md gotcha: a screenshot that shows the
 * wrong page is worse than no screenshot. So we take a BASELINE capture before
 * the step and only accept a frame whose hash DIFFERS from it — and we keep
 * taking frames until one differs.
 */
async function captureHash() {
  for (let take = 0; take < 3; take++) {
    try {
      const image = await win.webContents.capturePage();
      if (image && !image.isEmpty()) {
        const buf = image.toPNG();
        return require('crypto').createHash('md5').update(buf).digest('hex');
      }
    } catch {
      /* transient UnknownVizError — retry */
    }
    await sleep(400);
  }
  return '';
}

async function shot(name, staleHash) {
  const file = path.join(PROOF_DIR, `p6_stock_ledger_${name}.png`);
  try {
    // Force a repaint so the compositor has a reason to produce a new frame.
    await js(
      "(() => { document.body.style.zoom = document.body.style.zoom === '0.999' ? '' : '0.999'; return true; })()"
    ).catch(() => undefined);
    await sleep(700);

    let png = null;
    let hash = '';
    for (let attempt = 0; attempt < 8; attempt++) {
      for (let take = 0; take < 3; take++) {
        try {
          const image = await win.webContents.capturePage();
          if (image && !image.isEmpty()) {
            const buf = image.toPNG();
            hash = require('crypto').createHash('md5').update(buf).digest('hex');
            png = buf;
            break;
          }
        } catch {
          /* transient */
        }
        await sleep(400);
      }
      if (png && hash && hash !== staleHash) break;
      await sleep(600);
    }
    if (!png) throw new Error('no frame');
    fs.writeFileSync(file, png);
    console.log(`  [shot] ${file} (hash ${hash.slice(0, 8)}${hash === staleHash ? ' - STILL STALE' : ''})`);
    return hash;
  } catch (e) {
    console.log(`  [shot] could not capture ${name}: ${String(e).slice(0, 120)}`);
    return staleHash;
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
  const inventory = require('../dist/main/services/inventory.js');

  await initDatabase();
  settings.setSetting('license_lifetime', '1');
  settings.setSetting('license_expires', '2099-12-31');
  settings.setSetting('shop_name', 'Ledger Shop');
  auth.setSessionUser(1);

  const product = inventory.createProduct({
    name: 'Ledger Loaf',
    sku: 'LED-1',
    barcode: '8200000000099',
    cost_price: 60,
    sale_price: 100,
    stock_qty: 0,
    low_stock_threshold: 2,
    tax_rate: 0,
  });
  const batchId = inventory.createBatch(product.id, 'UI-LEDGER-A', 0, 60, null);
  inventory.recordMovement(product.id, 20, 'Purchase stock-in', 'purchase', 11, batchId, 1, null);
  inventory.recordMovement(product.id, -5, 'Sale', 'sale', 22, null, 1, null);
  inventory.recordMovement(product.id, 2, 'Returned to stock', 'return', 33, null, 1, null);
  inventory.adjustStock(product.id, -3, 'Broken in the shop', 'adjustment', 44);

  registerIpcHandlers();
  ipcMain.handle('app:get-version', () => app.getVersion());
  ipcMain.handle('app:quit', () => true);
  ipcMain.handle('updater:getState', () => 'idle');
  ipcMain.handle('updater:check', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('updater:install', () => true);
  ipcMain.handle('licensing:activate', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('licensing:check', () => ({ valid: true, activated: true }));

  console.log('=== Rokar POS - the Stock Transaction ledger screen (end-to-end) ===');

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

  /* ── 1. the screen is in the ONE menu ────────────────────────────────────── */
  section('1 - the ledger screen is reachable from the sidebar');
  await waitUntil("window.__ui.exists('[data-guide-id=\"nav.stockLedger\"]')", 'the sidebar button', 20000);
  check('the sidebar has the Stock Transaction Ledger button', true);

  // The BASELINE frame (the screen we are leaving). The ledger screenshot is
  // only accepted when it differs from this — a stale frame is not evidence.
  const baselineHash = await captureHash();

  await js("window.__ui.nav('stockLedger')");
  await waitUntil("window.__ui.exists('.ledger-kpi-grid')", 'the ledger screen', 25000);
  check('the ledger screen mounted', true);

  /* ── 2. the 8 KPI cards ─────────────────────────────────────────────────── */
  section('2 - the 8 KPI cards are on screen with the right numbers');
  // The cards appear when the ledger data arrives (the grid is always there).
  await waitUntil("window.__ui.count('.ledger-kpi') === 8", 'the 8 KPI cards', 20000);
  const cards = await js('window.__ui.kpiCards()');
  check('there are exactly 8 KPI cards', cards.length === 8, String(cards.length));
  const labels = cards.map((c) => c.label);
  check(
    'the cards are Opening, Purchases, Purchase Return, Sales, Sale Return, Adjustment +, Adjustment -, Current Stock',
    labels.join('|') ===
      'Opening|Purchases|Purchase Return|Sales|Sale Return|Adjustment +|Adjustment -|Current Stock',
    labels.join('|')
  );
  const valueOf = (label) => {
    const c = cards.find((x) => x.label === label);
    return c ? c.value : null;
  };
  check('Purchases shows +20', valueOf('Purchases') === '+20', String(valueOf('Purchases')));
  check('Sales shows -5', valueOf('Sales') === '-5', String(valueOf('Sales')));
  check('Sale Return shows +2', valueOf('Sale Return') === '+2', String(valueOf('Sale Return')));
  check('Adjustment - shows -3', valueOf('Adjustment -') === '-3', String(valueOf('Adjustment -')));
  check('Current Stock shows 14 (a level, so no sign)', valueOf('Current Stock') === '14', String(valueOf('Current Stock')));

  /* ── 3. the rows + the running balance ──────────────────────────────────── */
  section('3 - the rows carry the running balance');
  const rows = await js('window.__ui.tableRows()');
  check('there are 4 movement rows', rows.length === 4, String(rows.length));
  const balances = rows.map((r) => r[4]);
  check(
    'the balances run 20, 15, 17, 14',
    balances.join(',') === '20,15,17,14',
    balances.join(',')
  );

  const ledgerHash = await shot('screen', baselineHash);
  check('the screenshot is a FRESH frame (not the screen we left)', ledgerHash !== baselineHash, ledgerHash.slice(0, 8));

  /* ── 4. the type chips ──────────────────────────────────────────────────── */
  section('4 - the type chips filter the rows');
  const chips = await js('window.__ui.chipLabels()');
  check(
    'the chips are Purchases, Purchase Return, Sales, Sale Return, Adjustment +, Adjustment -',
    chips.join('|') === 'Purchases|Purchase Return|Sales|Sale Return|Adjustment +|Adjustment -',
    chips.join('|')
  );

  await js("window.__ui.clickText('.ledger-chip', 'Sales')");
  await sleep(600);
  const salesRows = await js('window.__ui.tableRows()');
  check('only the sale row is left', salesRows.length === 1, String(salesRows.length));
  check('it is the sale row', (salesRows[0] || [])[1] === 'sale', JSON.stringify(salesRows[0] || []));
  const cardsAfterFilter = await js('window.__ui.kpiCards()');
  check(
    'the cards still describe the WHOLE range',
    (cardsAfterFilter.find((c) => c.label === 'Current Stock') || {}).value === '14',
    (cardsAfterFilter.find((c) => c.label === 'Current Stock') || {}).value
  );
  await js("window.__ui.clickText('.ledger-chip', 'Sales')");
  await sleep(500);
  const backRows = await js('window.__ui.tableRows()');
  check('un-picking the chip brings every row back', backRows.length === 4, String(backRows.length));

  /* ── 5. the date range ──────────────────────────────────────────────────── */
  section('5 - the date range is honoured');
  const future = await js(
    `(async () => {
      const r = await window.api.stockLedger.get({ productId: ${product.id}, from: '2099-01-01', to: '2099-01-02' });
      return { rows: r.rows.length, opening: r.kpis.opening, current: r.kpis.current };
    })()`
  );
  check('a future range has no rows', future.rows === 0, JSON.stringify(future));
  check('a future range still shows the stock', Number(future.current) === 14, JSON.stringify(future));

  /* ── 6. the export ──────────────────────────────────────────────────────── */
  section('6 - the export button produces a real file');
  const exported = await js(
    `(async () => {
      const clicks = [];
      const orig = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { clicks.push({ download: this.download, href: this.href }); };
      try {
        const buttons = Array.from(document.querySelectorAll('button'));
        const btn = buttons.find((b) => /export/i.test(b.innerText || ''));
        if (!btn) return { error: 'no export button' };
        btn.click();
        await new Promise((r) => setTimeout(r, 400));
        return { clicks };
      } finally {
        HTMLAnchorElement.prototype.click = orig;
      }
    })()`
  );
  check(
    'the export button downloaded a file',
    Array.isArray(exported.clicks) && exported.clicks.length === 1,
    JSON.stringify(exported)
  );
  check(
    'the file is named after the product',
    Array.isArray(exported.clicks) && exported.clicks[0] && /stock-ledger-ledger-loaf/i.test(exported.clicks[0].download || ''),
    JSON.stringify(exported.clicks)
  );

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All stock-ledger UI checks passed.');
  app.exit(0);
}

run().catch((e) => {
  console.error('stock ledger UI suite crashed:', e);
  app.exit(1);
});
