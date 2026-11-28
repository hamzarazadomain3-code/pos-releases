#!/usr/bin/env node
/**
 * Phase 6, M6.C — the PURCHASE RETURN + the BULK COLLECTION screens, driven in
 * the REAL renderer.
 *
 * This suite boots the REAL built renderer (`dist/renderer`) in a real
 * BrowserWindow with the real preload and the real IPC handlers, then drives
 * the two new money screens:
 *
 *   1. the Purchases page has a RETURNS tab (the ONE menu, no new page);
 *   2. the returnable purchase lines are on screen with the right numbers;
 *   3. the Return dialog opens, takes a quantity, a reason and a refund, and
 *      really creates the return (the stock drops, the supplier's payable
 *      drops, the "Returns made" table grows);
 *   4. the Udhaar page has a BULK COLLECT button;
 *   5. the Bulk collection dialog lists the customers of the area and collects
 *      from them in one round (their balances drop to zero);
 *   6. the customer's own AREA NAME becomes an area (the customer is linked
 *      without the owner picking the area twice).
 *
 * Screenshots of both screens are written to the proof folder as evidence.
 *
 * Usage (after `npm run build` — it loads dist/renderer):
 *   npx electron scripts/test_m6cUi.cjs
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-m6c-ui-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'm6c-ui.db');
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

// A suite that throws while LOADING never reaches its own `app.exit`, and the
// Electron process would sit there forever. This watchdog closes it.
const watchdog = setTimeout(() => {
  console.error('The M6.C UI suite timed out after 10 minutes — killing it.');
  app.exit(1);
}, 10 * 60 * 1000);
watchdog.unref?.();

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
  modalTitle: () => {
    // The title is a plain text node inside the h3 (the modal-title-text span
    // only exists while the dialog is docked/minimized).
    const el = document.querySelector('.modal-header h3');
    return el ? el.textContent.trim() : null;
  },
  modalOpen: () => !!document.querySelector('.modal-header'),
  tableRows: (sel) => Array.from(document.querySelectorAll(sel + ' tbody tr')).map((tr) =>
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
 * `capturePage()` can hand back the previous screen. So we take a BASELINE
 * capture before the step and only accept a frame whose hash DIFFERS from it.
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
  const file = path.join(PROOF_DIR, `p6_m6c_${name}.png`);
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
  const purchases = require('../dist/main/services/purchases.js');
  const customers = require('../dist/main/services/customers.js');
  const shifts = require('../dist/main/services/shifts.js');

  await initDatabase();
  const db = getDb();
  settings.setSetting('license_lifetime', '1');
  settings.setSetting('license_expires', '2099-12-31');
  settings.setSetting('shop_name', 'M6C Shop');
  auth.setSessionUser(1);

  /* ── the fixture ────────────────────────────────────────────────────────── */
  const supplier = purchases.createSupplier('UI Return Supplier', '0300-7777777', 'Lahore');
  const product = inventory.createProduct({
    name: 'UI Return Biscuit',
    sku: 'UIR-1',
    barcode: '9600000000001',
    cost_price: 20,
    sale_price: 30,
    low_stock_threshold: 5,
    tax_rate: 0,
  });
  const po = purchases.createPurchaseOrder(
    supplier.id,
    [{ product_id: product.id, qty: 10, unit_cost: 20 }],
    { status: 'ordered' }
  );
  purchases.receivePurchaseOrder(po.id);
  shifts.openShift(1000);

  // The customer's own AREA NAME (the free-text column the shop already had).
  const customer = customers.saveCustomer({
    name: 'UI Area Customer',
    phone: '0300-9999999',
    opening_balance: 750,
    area: 'UI Model Town',
  });
  if (!customer.ok) throw new Error('could not seed the customer: ' + customer.message);
  const customerId = customer.customer.id;

  registerIpcHandlers();
  ipcMain.handle('app:get-version', () => app.getVersion());
  ipcMain.handle('app:quit', () => true);
  ipcMain.handle('updater:getState', () => 'idle');
  ipcMain.handle('updater:check', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('updater:install', () => true);
  ipcMain.handle('licensing:activate', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('licensing:check', () => ({ valid: true, activated: true }));

  console.log('=== Rokar POS - the purchase return + bulk collection screens (end-to-end) ===');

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

  /* ── 1. the area master took the customer's own area name ───────────────── */
  section("1 - the customer's own area name became an area");
  const areaRow = db.prepare('SELECT area, area_id FROM customers WHERE id = ?').get(customerId);
  check('the customer carries the free-text area', areaRow.area === 'UI Model Town', JSON.stringify(areaRow));
  check('the customer is LINKED to an area', areaRow.area_id != null, JSON.stringify(areaRow));
  const areas = db.prepare('SELECT id, name FROM areas').all();
  check(
    'the area master has "UI Model Town"',
    areas.some((a) => a.name === 'UI Model Town'),
    JSON.stringify(areas)
  );

  /* ── 2. the Purchases page has a Returns tab ────────────────────────────── */
  section('2 - the Purchases page has a Returns tab');
  await js("window.__ui.nav('purchases')");
  await waitUntil("window.__ui.exists('.page-head')", 'the purchases page', 25000);
  const tabLabels = await js("window.__ui.allText('.page-head .tab-btn')");
  check(
    'the tabs are Suppliers, Purchase Orders, Returns',
    tabLabels.join('|') === 'Suppliers|Purchase Orders|Returns',
    tabLabels.join('|')
  );

  const baselineHash = await captureHash();
  await js("window.__ui.clickText('.page-head .tab-btn', 'Returns')");
  await waitUntil(
    "/Returnable purchase lines/.test(window.__ui.text())",
    'the returns tab',
    20000
  );
  check('the Returns tab mounted', true);

  /* ── 3. the returnable lines ────────────────────────────────────────────── */
  section('3 - the returnable purchase lines are on screen');
  const linesText = await js('window.__ui.text()');
  check('the product is listed', /UI Return Biscuit/.test(linesText), 'missing');
  check('the supplier is listed', /UI Return Supplier/.test(linesText), 'missing');
  check('the returnable quantity is 10', /\b10\b/.test(linesText), 'missing');

  let hash = await shot('returns_tab', baselineHash);

  /* ── 4. the Return dialog ───────────────────────────────────────────────── */
  section('4 - the Return dialog creates a real return');
  await js("window.__ui.clickGuide('purchases.returnLine')");
  await waitUntil('window.__ui.modalOpen()', 'the return dialog', 15000);
  const modalTitle = await js('window.__ui.modalTitle()');
  check('the dialog is titled for the supplier', /Return to supplier/.test(modalTitle || ''), String(modalTitle));
  check('the quantity field is prefilled with 10', (await js("window.__ui.guideValue('return.form.qty')")) === '10', String(await js("window.__ui.guideValue('return.form.qty')")));
  await js("window.__ui.setVal('[data-guide-id=\"return.form.qty\"]', '4')");
  await js("window.__ui.setVal('[data-guide-id=\"return.form.reason\"]', 'Damaged in the shop')");
  await js("window.__ui.setVal('[data-guide-id=\"return.form.refund\"]', '80')");

  hash = await shot('return_dialog', hash);

  await js("window.__ui.clickGuide('return.form.save')");
  await waitUntil('!window.__ui.modalOpen()', 'the return dialog to close', 20000);

  // The REAL effect, read from the database.
  const stock = Number(inventory.getProduct(product.id).stock_qty);
  check('the stock dropped by 4', stock === 6, String(stock));
  const balance = Number((db.prepare('SELECT balance FROM suppliers WHERE id = ?').get(supplier.id) || {}).balance || 0);
  check('the supplier payable dropped by 80', balance === 120, String(balance));
  const returnRow = db.prepare('SELECT * FROM purchase_returns ORDER BY id DESC LIMIT 1').get();
  check('the return row was written', !!returnRow, 'missing');
  check('the return is 80', returnRow && Number(returnRow.total) === 80, returnRow && String(returnRow.total));
  check('the return has an invoice number', !!(returnRow && /^PRET-/.test(returnRow.invoice_no || '')), returnRow && returnRow.invoice_no);
  const refundRow = db.prepare("SELECT * FROM payments WHERE ref_type = 'purchase_return'").get();
  check('the refund is a payments row with no sale', !!refundRow && refundRow.sale_id === null, JSON.stringify(refundRow));

  // The tab RE-LOADS the returns after the save — so wait for the NEW return
  // to be on screen (waiting for the heading alone would pass on the first
  // render, before the reload finished).
  await waitUntil("/PRET-/.test(window.__ui.text())", 'the new return in the table', 20000);
  const afterText = await js('window.__ui.text()');
  check('the returns table shows the new return', /PRET-/.test(afterText), 'missing');
  check('the returnable quantity dropped to 6', /\b6\b/.test(afterText), 'missing');

  hash = await shot('return_created', hash);

  /* ── 5. the Udhaar page has a Bulk Collect button ────────────────────────── */
  section('5 - the Udhaar page has a Bulk Collect button');
  await js("window.__ui.nav('udhaar')");
  await waitUntil("window.__ui.exists('[data-guide-id=\"udhaar.bulkCollect\"]')", 'the bulk collect button', 25000);
  check('the Bulk Collect button is on the page', true);

  const bulkBaseline = await captureHash();
  await js("window.__ui.clickGuide('udhaar.bulkCollect')");
  await waitUntil('window.__ui.modalOpen()', 'the bulk collection dialog', 15000);
  const bulkTitle = await js('window.__ui.modalTitle()');
  check('the dialog is titled for the bulk collection', /Bulk collection/i.test(bulkTitle || ''), String(bulkTitle));

  await waitUntil(
    "/UI Area Customer/.test(window.__ui.text())",
    'the customer of the area in the dialog',
    15000
  );
  check('the customer of the area is listed', true);
  const areaValue = await js("window.__ui.guideValue('bulk.form.area')");
  check('the area is picked', !!areaValue && areaValue !== '', String(areaValue));

  hash = await shot('bulk_collect_dialog', bulkBaseline);

  /* ── 6. the round really collects ────────────────────────────────────────── */
  section('6 - the round really collects');
  await js("window.__ui.setVal('[data-guide-id=\"bulk.form.name\"]', 'UI Tuesday round')");
  await js("window.__ui.clickGuide('bulk.form.save')");
  await waitUntil('!window.__ui.modalOpen()', 'the bulk collection dialog to close', 20000);

  const afterCollect = Number((db.prepare('SELECT balance FROM customers WHERE id = ?').get(customerId) || {}).balance || 0);
  check("the customer's balance is 0", afterCollect === 0, String(afterCollect));
  const batch = db.prepare("SELECT * FROM payment_batches ORDER BY id DESC LIMIT 1").get();
  check('the round is saved under its name', !!batch && batch.name === 'UI Tuesday round', JSON.stringify(batch));
  check('the round collected 750', batch && Number(batch.total_amount) === 750, batch && String(batch.total_amount));
  const paymentRow = db.prepare("SELECT * FROM payments WHERE ref_type = 'payment_in' ORDER BY id DESC LIMIT 1").get();
  check('the collection is a payments row with no sale', !!paymentRow && paymentRow.sale_id === null, JSON.stringify(paymentRow));
  check('the collection is 750', paymentRow && Number(paymentRow.amount) === 750, paymentRow && String(paymentRow.amount));
  const ledgerRow = db
    .prepare("SELECT * FROM customer_transactions WHERE customer_id = ? AND type LIKE 'payment:cash%'")
    .get(customerId);
  check("the customer's own ledger has the collection", !!ledgerRow && Number(ledgerRow.amount) === -750, JSON.stringify(ledgerRow));

  hash = await shot('bulk_collected', hash);

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  clearTimeout(watchdog);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All M6.C UI checks passed.');
  app.exit(0);
}

run().catch((e) => {
  clearTimeout(watchdog);
  console.error('M6.C UI suite crashed:', e);
  app.exit(1);
});
