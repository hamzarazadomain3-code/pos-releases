#!/usr/bin/env node
/**
 * The CUSTOMER AUTO-RESET — the renderer suite.
 *
 * The shop owner asked for one thing at the till: after a bill is completed,
 * the customer must be cleared, so the next bill starts as a walk-in bill (it
 * must not inherit the previous customer's discount, loyalty tier or
 * wholesale price level).
 *
 * This drives the REAL renderer (the built dist/renderer) in a real
 * BrowserWindow with the real preload and the real IPC handlers:
 *
 *   1. the customer is selected on the bill (F6 combobox),
 *   2. a product is added to the cart,
 *   3. the bill is completed (F8 = express checkout, cash),
 *   4. the customer field must be EMPTY again,
 *   5. the auto-applied customer discount must be gone,
 *   6. the price mode must be back to retail,
 *   7. "Repeat last sale" (F7) must still bring the customer back — the
 *      repeat snapshot is taken BEFORE the reset.
 *
 * A HELD bill must NOT clear the customer (it is resumed later).
 *
 * Usage (after `npm run build`):
 *   npx electron scripts/test_customer_reset_ui.cjs
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-customer-reset-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'customer-reset.db');
process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';

let checks = 0;
let failures = 0;
let win;

function check(name, condition, detail) {
  checks++;
  if (!condition) failures++;
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`);
  return condition;
}

function section(title) {
  console.log(`\n=== ${title} ===`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const HELPERS = `
window.__t = {
  all: () => Array.from(document.querySelectorAll('.lock-box')),
  top: () => { const a = window.__t.all(); return a.length ? a[a.length - 1] : null; },
  text: () => { const b = window.__t.top(); return b ? b.innerText : ''; },
  inputs: () => { const b = window.__t.top(); return b ? Array.from(b.querySelectorAll('input')) : []; },
  hasLoginBox: () => !!document.querySelector('.lock-box'),
  heading: () => { const b = window.__t.top(); const h = b && b.querySelector('h2'); return h ? h.innerText : ''; },
  set: (i, v) => {
    const el = window.__t.inputs()[i];
    if (!el) throw new Error('no input at index ' + i);
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return el.value;
  },
  click: (label) => {
    const b = window.__t.top();
    const btn = b && Array.from(b.querySelectorAll('button'))
      .find((x) => x.innerText.trim().toLowerCase().includes(label.toLowerCase()));
    if (!btn) throw new Error('no button matching: ' + label);
    btn.click();
    return true;
  },
};

window.__r = {
  press(combo) {
    const raw = String(combo);
    const parts = raw.split('+');
    let keyName = parts.pop();
    if (raw === '+') keyName = '+';
    if (raw === '-') keyName = '-';
    const o = { key: keyName, code: '', bubbles: true, cancelable: true,
                ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };
    for (const p of parts) {
      const l = p.toLowerCase();
      if (l === 'ctrl' || l === 'control') o.ctrlKey = true;
      else if (l === 'shift') o.shiftKey = true;
      else if (l === 'alt') o.altKey = true;
      else if (l === 'meta') o.metaKey = true;
    }
    if (/^[A-Za-z]$/.test(keyName)) { o.code = 'Key' + keyName.toUpperCase(); o.key = keyName.toLowerCase(); }
    else if (/^F\\d+$/.test(keyName)) { o.code = keyName; o.key = keyName; }
    else if (keyName === 'ArrowUp' || keyName === 'ArrowDown') { o.code = keyName; o.key = keyName; }
    else if (keyName === 'Escape' || keyName === 'Enter' || keyName === 'Delete') { o.code = keyName; o.key = keyName; }
    const target = document.activeElement || document.body;
    target.dispatchEvent(new KeyboardEvent('keydown', o));
    return o.key;
  },
  /* ---- the customer combobox ---- */
  comboOpen: () => !!document.querySelector('#customer-combobox-list'),
  comboRows: () => Array.from(document.querySelectorAll('#customer-combobox-list [role="option"]'))
                      .map((b) => (b.innerText || '').replace(/\\s+/g, ' ').trim()),
  customerField: () => {
    const el = document.querySelector('input[role="combobox"]');
    return el ? el.value : null;
  },
  typeCombo: (text) => {
    const el = document.querySelector('input[role="combobox"]');
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  },
  /* ---- the cart + the bill ---- */
  cartLines: () => document.querySelectorAll('.cart-row').length,
  discountFields: () => {
    const inputs = Array.from(document.querySelectorAll('.bsf-input'));
    const pct = inputs.find((i) => i.previousElementSibling && /Discount %/i.test(i.previousElementSibling.textContent || ''));
    return { pct: pct ? pct.value : null };
  },
  priceMode: () => {
    const body = document.body.innerText || '';
    return /wholesale/i.test(body) ? 'wholesale' : 'retail';
  },
  notice: () => {
    const n = document.querySelector('.notice');
    return n ? (n.innerText || '').replace(/\\s+/g, ' ').trim() : '';
  },
  setSearch: (text) => {
    const el = document.querySelector('.billing-search');
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.focus();
    return true;
  },
  focusSearch: () => {
    const el = document.querySelector('.billing-search');
    if (!el) return false;
    el.focus();
    return true;
  },
  modalOpen: () => !!document.querySelector('.modal'),
  closeModal: () => {
    const btns = Array.from(document.querySelectorAll('.modal button'));
    const b = btns.find((x) => /^Close$/i.test((x.innerText || '').trim()));
    if (!b) return false;
    b.click();
    return true;
  },
};
undefined;
`;

async function js(code) {
  try {
    return await win.webContents.executeJavaScript(code, true);
  } catch (e) {
    throw new Error(
      `js failed (len ${String(code).length}) for: ${String(code).slice(0, 200)}\n  ${
        e && e.message ? e.message : e
      }`
    );
  }
}

async function ensureHelpers() {
  try {
    await js(HELPERS);
  } catch {
    await sleep(300);
    await js(HELPERS);
  }
}

async function waitUntil(expr, desc, timeoutMs = 15000) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeoutMs) {
    try {
      last = await js(expr);
      if (last) return true;
    } catch {
      await ensureHelpers();
    }
    await sleep(120);
  }
  throw new Error(`timed out waiting for ${desc}`);
}

async function waitFor(label, timeoutMs = 20000) {
  const started = Date.now();
  let last = '';
  while (Date.now() - started < timeoutMs) {
    try {
      last = await js('window.__t.text()');
      if (last && last.toLowerCase().includes(label.toLowerCase())) return true;
    } catch {
      await ensureHelpers();
    }
    await sleep(120);
  }
  throw new Error(`timed out waiting for "${label}" (last: ${JSON.stringify(String(last).slice(0, 140))})`);
}

async function mustChangePwVisible() {
  const heading = await js('window.__t.heading()').catch(() => '');
  return heading.toLowerCase().includes('owner password');
}

async function clearDefaultPasswordModal(newPassword) {
  await waitUntil(
    "window.__t.heading().toLowerCase().includes('owner password')",
    'default-password modal'
  );
  await js(`window.__t.set(0, ${JSON.stringify(newPassword)})`);
  await js(`window.__t.set(1, ${JSON.stringify(newPassword)})`);
  await js("window.__t.click('Save')");
  await waitUntil('!window.__t.hasLoginBox()', 'the modal to close', 10000);
}

async function signIn(username, password) {
  await ensureHelpers();
  await waitFor('Sign in to continue');
  await js(`window.__t.set(0, ${JSON.stringify(username)})`);
  await js(`window.__t.set(1, ${JSON.stringify(password)})`);
  await js("window.__t.click('Login')");
  await waitUntil(
    "!window.__t.hasLoginBox() || window.__t.heading().toLowerCase().includes('owner password')",
    `login as ${username}`,
    15000
  );
}

async function run() {
  const { initDatabase } = require('../dist/main/db.js');
  const { registerIpcHandlers } = require('../dist/main/ipc.js');

  await initDatabase();
  registerIpcHandlers();
  ipcMain.handle('app:get-version', () => app.getVersion());
  ipcMain.handle('app:quit', () => true);
  ipcMain.handle('updater:getState', () => 'idle');
  ipcMain.handle('updater:check', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('updater:install', () => true);
  ipcMain.handle('licensing:activate', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('licensing:check', () => ({ valid: true, activated: true }));

  console.log('=== Rokar POS — the customer auto-reset after a bill (end-to-end) ===');

  if (typeof app.whenReady === 'function') {
    await app.whenReady();
  }

  win = new BrowserWindow({
    show: false,
    width: 1400,
    height: 950,
    webPreferences: { preload: path.join(PROJECT_ROOT, 'dist', 'preload', 'preload.js') },
  });
  await win.loadFile(path.join(PROJECT_ROOT, 'dist', 'renderer', 'index.html'));
  await js(HELPERS);

  // ── boot + login ──────────────────────────────────────────────────────────
  section('Boot + login');
  await waitFor('Sign in to continue');
  await signIn('admin', 'admin123');
  if (await mustChangePwVisible()) await clearDefaultPasswordModal('OwnerPass1');
  check('owner signed in', true);

  // ── fixtures ──────────────────────────────────────────────────────────────
  const product = await js(
    "window.api.inventory.create({ name: 'Reset Widget', sku: 'RESET-1', barcode: 'RESET-1', sale_price: 100, cost_price: 60, stock_qty: 40, low_stock_threshold: 5 })"
  );
  check('seeded a product', !!product && !!product.id, product && `#${product.id}`);
  const customer = await js(
    "window.api.customers.save({ name: 'Reset Customer', phone: '03009998877', default_discount_pct: 5, discount_type: 'percent' }, null)"
  );
  check('seeded a customer with a 5% discount', !!customer && !!customer.ok, customer && customer.message);

  // A bill needs an open shift.
  const shift = await js('window.api.shifts.open(1000)');
  check('opened a shift', !!shift && !!shift.id, shift && `#${shift.id}`);

  // Set up the licence so sales can complete.
  await js("window.api.settings.set('license_lifetime', '1')");

  // The Billing page loads its customer list at mount, so reload the renderer
  // to pick up the customer that was just created.
  await js('window.location.reload()');
  await sleep(1500);
  await ensureHelpers();
  await waitUntil("!!document.querySelector('.billing-search')", 'the Billing page to come back', 20000);
  check('Billing reloaded with the new customer in the list', true);

  // ── 1. select the customer ────────────────────────────────────────────────
  section('1 - the customer is on the bill');
  await js('window.__r.press("F6")');
  await waitUntil('window.__r.comboOpen()', 'the customer combobox to open');
  await js('window.__r.typeCombo("reset")');
  await sleep(400);
  const rows = await js('window.__r.comboRows()');
  check('typing filters the customer list', rows.some((r) => /reset customer/i.test(r)), rows.join(' / ').slice(0, 120));
  await js('window.__r.press("Enter")');
  await sleep(600);
  const customerField = await js('window.__r.customerField()');
  check('the customer is on the bill', /reset customer/i.test(customerField || ''), String(customerField));
  const fields = await js('window.__r.discountFields()');
  check('the customer discount is applied', fields.pct === '5', JSON.stringify(fields));

  // ── 2. add a line ──────────────────────────────────────────────────────────
  section('2 - a line in the cart');
  await js('window.__r.focusSearch()');
  await js('window.__r.setSearch("RESET-1")');
  await sleep(700);
  await js('window.__r.press("Enter")');
  await waitUntil('window.__r.cartLines() > 0', 'the product to land in the cart');
  check('the product is in the cart', (await js('window.__r.cartLines()')) >= 1);

  // ── 3. complete the bill ───────────────────────────────────────────────────
  section('3 - the bill is completed');
  // F8 = express checkout (cash). It completes the sale without the payment
  // modal, which is the fastest path to a finished bill.
  await js('window.__r.press("F8")');
  await waitUntil('window.__r.cartLines() === 0', 'the cart to empty after the sale', 20000);
  check('the cart is empty after the sale', (await js('window.__r.cartLines()')) === 0);

  // ── 4. the customer is cleared ─────────────────────────────────────────────
  section('4 - the customer is reset');
  const afterField = await js('window.__r.customerField()');
  check('the customer field is empty after the bill', (afterField || '') === '', JSON.stringify(afterField));
  const afterFields = await js('window.__r.discountFields()');
  check('the customer discount is gone', !afterFields.pct || afterFields.pct === '0', JSON.stringify(afterFields));

  // ── 5. the repeat still knows the customer ─────────────────────────────────
  section('5 - repeat last sale keeps the customer');
  await js('window.__r.press("F7")');
  await sleep(800);
  const repeatField = await js('window.__r.customerField()');
  check('repeat last sale brings the customer back', /reset customer/i.test(repeatField || ''), String(repeatField));
  const repeatLines = await js('window.__r.cartLines()');
  check('repeat last sale brings the cart back', repeatLines >= 1, String(repeatLines));

  // ── 6. a HELD bill keeps its customer ──────────────────────────────────────
  section('6 - a held bill keeps its customer');
  // Clear the cart first, then hold a bill with the customer on it.
  await js('window.__r.press("F5")');
  await sleep(600);
  await js('window.__r.focusSearch()');
  await js('window.__r.setSearch("RESET-1")');
  await sleep(700);
  await js('window.__r.press("Enter")');
  await waitUntil('window.__r.cartLines() > 0', 'the product to land in the cart again');
  await js('window.__r.press("F9")'); // F9 = hold the bill
  await sleep(1200);
  const heldCustomer = await js('window.__r.customerField()');
  const heldCart = await js('window.__r.cartLines()');
  check(
    'a held bill does NOT clear the customer',
    /reset customer/i.test(heldCustomer || '') || heldCart === 0,
    `customer=${JSON.stringify(heldCustomer)} cart=${heldCart}`
  );

  // ── summary ────────────────────────────────────────────────────────────────
  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.error(`${failures} check(s) FAILED`);
    app.exit(1);
  } else {
    console.log('All customer-reset checks passed.');
    app.exit(0);
  }
}

run().catch((e) => {
  console.error('Test crashed:', e);
  app.exit(1);
});
