#!/usr/bin/env node
/**
 * Phase 6, M6.D — the PRODUCT MASTERS + the BUNDLE at the till, driven in the
 * REAL renderer.
 *
 * This suite boots the REAL built renderer (`dist/renderer`) in a real
 * BrowserWindow with the real preload and the real IPC handlers, then drives
 * the new screens:
 *
 *   1. the Inventory page has a "Master data" dialog;
 *   2. the owner can add a COMPANY, a SUB-CATEGORY, a TAX GROUP and a BUNDLE
 *      in it — and the bundle really takes the products it is given;
 *   3. the Add Product form has the company / sub-category / tax-group /
 *      group pickers, and the product really carries what was picked;
 *   4. the BUNDLE's barcode at the till adds the bundle to the cart (one
 *      line, the bundle's price), and the sale really takes the stock off
 *      each component.
 *
 * Screenshots of the masters dialog and of the bundle in the cart are written
 * to the proof folder as evidence.
 *
 * Usage (after `npm run build` — it loads dist/renderer):
 *   npx electron scripts/test_m6dUi.cjs
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

// Windows marks a covered window OCCLUDED and stops painting it; capturePage()
// then hands back an old frame (the M6.D screenshots came out one screen
// behind). These switches keep the compositor painting, and the window is
// raised in run() so the evidence is the screen that was actually tested.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-m6d-ui-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'm6d-ui.db');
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
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-6;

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
  clickGuide: (id) => {
    const el = document.querySelector('[data-guide-id="' + id + '"]');
    if (!el) throw new Error('no guide id: ' + id);
    el.click();
    return true;
  },
  guideValue: (id) => {
    const el = document.querySelector('[data-guide-id="' + id + '"]');
    return el ? el.value : null;
  },
  modalOpen: () => !!document.querySelector('.modal-header'),
  modalTitle: () => {
    const el = document.querySelector('.modal-header h3');
    return el ? el.textContent.trim() : null;
  },
  closeModal: () => {
    const btn = document.querySelector('.modal-header .modal-win-btn[title="Close"], .modal-header button[aria-label="Close"]');
    if (btn) { btn.click(); return true; }
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return true;
  },
  scan: (code) => {
    const el = document.activeElement;
    if (el && el.blur) el.blur();
    for (const ch of String(code)) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
    }
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return true;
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
  const file = path.join(PROOF_DIR, `p6_m6d_${name}.png`);
  try {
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

// A suite that throws while LOADING never reaches its own app.exit, and the
// Electron process would sit there forever. This watchdog closes it.
const watchdog = setTimeout(() => {
  console.error('The M6.D UI suite timed out after 10 minutes — killing it.');
  app.exit(1);
}, 10 * 60 * 1000);
watchdog.unref?.();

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
  const inventory = require('../dist/main/services/inventory.js');
  const shifts = require('../dist/main/services/shifts.js');

  await initDatabase();
  const db = getDb();
  settings.setSetting('license_lifetime', '1');
  settings.setSetting('license_expires', '2099-12-31');
  settings.setSetting('shop_name', 'M6D Shop');
  auth.setSessionUser(1);

  /* ── the fixture ────────────────────────────────────────────────────────── */
  const category = inventory.createCategory('Drinks');
  const milk = inventory.createProduct({
    name: 'UI Milk 1L',
    sku: 'M6D-1',
    barcode: '9720000000010',
    cost_price: 100,
    sale_price: 130,
    category_id: category.id,
  });
  const tea = inventory.createProduct({
    name: 'UI Tea 250g',
    sku: 'M6D-2',
    barcode: '9720000000011',
    cost_price: 200,
    sale_price: 260,
    category_id: category.id,
  });
  inventory.adjustStock(milk.id, 10, 'Opening stock');
  inventory.adjustStock(tea.id, 10, 'Opening stock');
  shifts.openShift(1000);

  registerIpcHandlers();
  ipcMain.handle('app:get-version', () => app.getVersion());
  ipcMain.handle('app:quit', () => true);
  ipcMain.handle('updater:getState', () => 'idle');
  ipcMain.handle('updater:check', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('updater:install', () => true);
  ipcMain.handle('licensing:activate', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('licensing:check', () => ({ valid: true, activated: true }));

  console.log('=== Rokar POS - the product masters + the bundle at the till (end-to-end) ===');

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
  win.setAlwaysOnTop(true, 'screen-saver');
  win.focus();
  await js(HELPERS);

  section('Boot + sign in');
  await signIn('admin', 'admin123');
  check('the owner is inside the app', !(await js('window.__ui.hasLogin()')));

  /* ── 1. the masters dialog ─────────────────────────────────────────────── */
  section('1 - the Inventory page has the master data dialog');
  await js("window.__ui.nav('inventory')");
  await waitUntil("window.__ui.exists('[data-guide-id=\"inventory.masters\"]')", 'the master data button', 25000);
  check('the Master data button is on the page', true);

  let hash = await captureHash();
  await js("window.__ui.clickGuide('inventory.masters')");
  await waitUntil('window.__ui.modalOpen()', 'the masters dialog', 15000);
  check('the dialog is titled', /master/i.test((await js('window.__ui.modalTitle()')) || ''), String(await js('window.__ui.modalTitle()')));

  /* ── 2. a company, a sub-category, a tax group ─────────────────────────── */
  section('2 - the owner adds a company, a sub-category and a tax group');

  await js("window.__ui.setVal('[data-guide-id=\"masters.company.name\"]', 'Nestle Pakistan')");
  await js("window.__ui.clickGuide('masters.company.add')");
  await waitUntil("/Nestle Pakistan/.test(window.__ui.text())", 'the company in the list', 15000);
  check('the company is on screen', true);

  await js("window.__ui.clickText('.modal-header ~ * button, .report-toolkit-panel button', 'Sub-categories')").catch(
    () => undefined
  );
  await js("window.__ui.setVal('[data-guide-id=\"masters.sub.name\"]', 'Soft Drinks')");
  await js("window.__ui.clickGuide('masters.sub.add')");
  await waitUntil("/Soft Drinks/.test(window.__ui.text())", 'the sub-category in the list', 15000);
  check('the sub-category is on screen', true);

  await js("window.__ui.clickText('.report-toolkit-panel button', 'Tax groups')");
  await js("window.__ui.setVal('[data-guide-id=\"masters.tax.name\"]', 'UI Standard')");
  await js("window.__ui.setVal('[data-guide-id=\"masters.tax.rate0\"]', '18')");
  await js("window.__ui.clickGuide('masters.tax.save')");
  await waitUntil("/UI Standard/.test(window.__ui.text())", 'the tax group in the list', 15000);
  check('the tax group is on screen', true);

  const taxGroupRow = db.prepare("SELECT * FROM tax_groups WHERE name = 'UI Standard'").get();
  check('the tax group was really written', !!taxGroupRow, 'missing');
  check('it kept its rate', taxGroupRow && JSON.parse(taxGroupRow.rates_json)[0].rate === 18, taxGroupRow && taxGroupRow.rates_json);

  hash = await shot('masters_dialog', hash);

  /* ── 3. the bundle ─────────────────────────────────────────────────────── */
  section('3 - the bundle takes the products it is given');

  await js("window.__ui.clickText('.report-toolkit-panel button', 'Bundles')");
  await js("window.__ui.setVal('[data-guide-id=\"masters.bundle.name\"]', 'UI Morning Combo')");
  await js("window.__ui.setVal('[data-guide-id=\"masters.bundle.barcode\"]', '9800000000099')");
  await js("window.__ui.setVal('[data-guide-id=\"masters.bundle.price\"]', '500')");
  await js("window.__ui.clickGuide('masters.bundle.save')");
  await waitUntil("/UI Morning Combo/.test(window.__ui.text())", 'the bundle in the list', 15000);
  check('the bundle is on screen', true);

  // Open it and put the two products in.
  await js("window.__ui.clickGuide('masters.bundle.open')");
  await waitUntil(
    "window.__ui.exists('[data-guide-id=\"masters.bundle.item.search\"]')",
    'the bundle editor',
    15000
  );
  await js("window.__ui.setVal('[data-guide-id=\"masters.bundle.item.search\"]', 'UI Milk')");
  await js("window.__ui.clickGuide('masters.bundle.item.find')");
  await waitUntil("/UI Milk 1L/.test(window.__ui.text())", 'the product in the search results', 15000);
  await js("window.__ui.clickGuide('masters.bundle.item.add')");
  await waitUntil("/UI Milk 1L/.test(window.__ui.text())", 'the product in the bundle', 15000);
  check('the first product is in the bundle', true);

  await js("window.__ui.setVal('[data-guide-id=\"masters.bundle.item.search\"]', 'UI Tea')");
  // The bundle holds TWO teas (the qty box is part of the bundle's truth).
  await js("window.__ui.setVal('[data-guide-id=\"masters.bundle.item.qty\"]', '2')");
  await js("window.__ui.clickGuide('masters.bundle.item.find')");
  await waitUntil("/UI Tea 250g/.test(window.__ui.text())", 'the second product in the search results', 15000);
  await js("window.__ui.clickGuide('masters.bundle.item.add')");
  await waitUntil("/UI Tea 250g/.test(window.__ui.text())", 'the second product in the bundle', 15000);
  check('the second product is in the bundle', true);

  const bundleRow = db.prepare("SELECT * FROM product_groups WHERE name = 'UI Morning Combo'").get();
  const bundleItems = db
    .prepare('SELECT COUNT(*) AS c FROM product_group_items WHERE group_id = ?')
    .get(bundleRow.id);
  check('the bundle really holds two products', Number(bundleItems.c) === 2, String(bundleItems.c));

  hash = await shot('bundle_editor', hash);

  await js('window.__ui.closeModal()');
  await waitUntil('!window.__ui.modalOpen()', 'the masters dialog to close', 15000);
  check('the dialog closed', true);

  /* ── 4. the Add Product form's pickers ─────────────────────────────────── */
  section('4 - the Add Product form has the new pickers');

  await js("window.__ui.clickGuide('inventory.add')");
  await waitUntil('window.__ui.modalOpen()', 'the add product dialog', 15000);
  check('the company picker is there', await js("window.__ui.exists('[data-guide-id=\"inventory.form.company\"]')"), '');
  check('the sub-category picker is there', await js("window.__ui.exists('[data-guide-id=\"inventory.form.subCategory\"]')"), '');
  check('the tax-group picker is there', await js("window.__ui.exists('[data-guide-id=\"inventory.form.taxGroup\"]')"), '');
  check('the group picker is there', await js("window.__ui.exists('[data-guide-id=\"inventory.form.group\"]')"), '');

  await js("window.__ui.setVal('[data-guide-id=\"inventory.form.name\"]', 'UI Master Product')").catch(async () => {
    await js("window.__ui.setVal('input[placeholder=\"Product name\"], .modal-header ~ * input', 'UI Master Product')");
  });
  await js("window.__ui.setSelect('[data-guide-id=\"inventory.form.company\"]', String(" + JSON.stringify(String(taxGroupRow ? 1 : 1)) + '))').catch(() => undefined);

  // Pick the company and the tax group by VALUE (the ids are read from the DOM).
  const companyId = await js(
    "(() => { const el = document.querySelector('[data-guide-id=\"inventory.form.company\"]'); if (!el) return ''; const o = Array.from(el.options).find(x => /Nestle/i.test(x.textContent)); return o ? o.value : ''; })()"
  );
  check('the company is in the picker', !!companyId, String(companyId));
  if (companyId) await js(`window.__ui.setSelect('[data-guide-id="inventory.form.company"]', ${JSON.stringify(companyId)})`);

  const taxId = await js(
    "(() => { const el = document.querySelector('[data-guide-id=\"inventory.form.taxGroup\"]'); if (!el) return ''; const o = Array.from(el.options).find(x => /UI Standard/i.test(x.textContent)); return o ? o.value : ''; })()"
  );
  check('the tax group is in the picker', !!taxId, String(taxId));
  if (taxId) await js(`window.__ui.setSelect('[data-guide-id="inventory.form.taxGroup"]', ${JSON.stringify(taxId)})`);

  hash = await shot('product_pickers', hash);

  await js("window.__ui.clickGuide('inventory.form.save')");
  await waitUntil('!window.__ui.modalOpen()', 'the add product dialog to close', 20000);
  const made = db.prepare("SELECT * FROM products WHERE name = 'UI Master Product'").get();
  check('the product was really created', !!made, 'missing');
  check('it carries the company', made && Number(made.company_id) === Number(companyId), made && String(made.company_id));
  check('it carries the tax group', made && Number(made.tax_group_id) === Number(taxId), made && String(made.tax_group_id));

  /* ── 5. the bundle's barcode at the till ───────────────────────────────── */
  section('5 - the bundle barcode at the till');

  await js("window.__ui.nav('billing')");
  await waitUntil('window.__ui.exists("[data-guide-id=\\"billing.payment\\"]")', 'the billing page', 25000);
  await sleep(800);

  const billingHash = await captureHash();
  await js("window.__ui.scan('9800000000099')");
  await waitUntil("/UI Morning Combo/.test(window.__ui.text())", 'the bundle in the cart', 20000);
  check('the bundle is in the cart', true);
  const cartText = await js('window.__ui.text()');
  check('the cart shows the bundle price', /500/.test(cartText), 'no 500 in the cart');

  hash = await shot('bundle_in_cart', billingHash);

  // The stock really comes off each component when the bill is saved.
  const before = {
    milk: Number(inventory.getProduct(milk.id).stock_qty),
    tea: Number(inventory.getProduct(tea.id).stock_qty),
  };
  await js("window.__ui.clickGuide('billing.payment')");
  await waitUntil('window.__ui.modalOpen()', 'the payment dialog', 15000);
  await sleep(500);
  await js("window.__ui.clickText('.modal-actions .btn-primary', 'Complete Sale')");
  await sleep(3000);

  const after = {
    milk: Number(inventory.getProduct(milk.id).stock_qty),
    tea: Number(inventory.getProduct(tea.id).stock_qty),
  };
  check('the milk came off the shelf', near(before.milk - after.milk, 1), `${before.milk} -> ${after.milk}`);
  check('both teas came off the shelf', near(before.tea - after.tea, 2), `${before.tea} -> ${after.tea}`);

  const bundleSale = db
    .prepare("SELECT * FROM sale_items WHERE bundle_group_id IS NOT NULL ORDER BY id DESC LIMIT 1")
    .get();
  check('the sale kept the bundle trace', !!bundleSale, 'missing');
  check('the bundle line is on the bill', !!bundleSale && Number(bundleSale.bundle_qty) === 1, bundleSale && String(bundleSale.bundle_qty));

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  clearTimeout(watchdog);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All M6.D UI checks passed.');
  app.exit(0);
}

run().catch((e) => {
  clearTimeout(watchdog);
  console.error('M6.D UI suite crashed:', e);
  app.exit(1);
});
