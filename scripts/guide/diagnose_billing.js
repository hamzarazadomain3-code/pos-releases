#!/usr/bin/env node
/**
 * ITEM 8 — a diagnostic, not a suite: what does Billing really do on load?
 *
 * It boots the BUILT renderer in a real BrowserWindow with the real preload
 * and the real IPC handlers, signs in as the owner, opens Billing and reports
 *
 *   1. whether the customer combobox is open when the screen loads,
 *   2. where the keyboard focus is when the screen loads,
 *   3. what F6 (the "customer search" shortcut) does.
 *
 * Why this exists: the guide's capture run had to close the customer
 * combobox with an outside click before it could photograph the Billing
 * screen (scripts/guide/capture.cjs, settlePage()). This script proves what
 * the app does, so the finding can be reported honestly.
 *
 * A diagnostic never "fails": it prints what it observed and exits 0.
 *
 * Usage (after `npm run build`):
 *   npx electron scripts/guide/diagnose_billing.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-guide-diag-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'guide-diag.db');
process.env.POS_MIGRATIONS_DIR = path.join(PROJECT_ROOT, 'migrations');

let win;

const HELPERS = `
window.__d = {
  all: () => Array.from(document.querySelectorAll('.lock-box')),
  top: () => { const a = window.__d.all(); return a.length ? a[a.length - 1] : null; },
  text: () => { const b = window.__d.top(); return b ? b.innerText : ''; },
  inputs: () => { const b = window.__d.top(); return b ? Array.from(b.querySelectorAll('input')) : []; },
  hasLoginBox: () => !!document.querySelector('.lock-box'),
  heading: () => { const b = window.__d.top(); const h = b && b.querySelector('h2'); return h ? h.innerText : ''; },
  set: (i, v) => {
    const el = window.__d.inputs()[i];
    if (!el) throw new Error('no input at index ' + i);
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return el.value;
  },
  click: (label) => {
    const b = window.__d.top();
    const btn = b && Array.from(b.querySelectorAll('button'))
      .find((x) => x.innerText.trim().toLowerCase().includes(label.toLowerCase()));
    if (!btn) throw new Error('no button matching: ' + label);
    btn.click();
    return true;
  },
  clickNav: (label) => {
    const want = String(label).trim().toLowerCase();
    const btns = Array.from(document.querySelectorAll('.sidebar-nav .nav-btn'));
    const btn = btns.find((b) => (b.querySelector('.nav-label') || b).innerText.trim().toLowerCase() === want);
    if (!btn) throw new Error('no nav button ' + label);
    btn.click();
    return true;
  },
  f6: () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F6', code: 'F6', bubbles: true }));
    return true;
  },
  // The customer combobox is open when its dropdown is on the page.
  customerOpen: () => !!document.querySelector('.product-search-dropdown'),
  customerRows: () => Array.from(document.querySelectorAll('.product-search-dropdown .psr-name')).map((e) => e.innerText.trim()),
  focus: () => {
    const el = document.activeElement;
    if (!el) return '(none)';
    const cls = el.className && typeof el.className === 'string' ? el.className : '';
    return el.tagName.toLowerCase() + (el.getAttribute('placeholder') ? '[' + el.getAttribute('placeholder') + ']' : '') + (cls ? '.' + cls.split(/\\s+/).join('.') : '');
  },
  searchFocused: () => {
    const el = document.activeElement;
    return !!(el && el.classList && el.classList.contains('billing-search'));
  },
};
true;
`;

const js = (code) => win.webContents.executeJavaScript(code, true);

async function ensureHelpers() {
  const present = await js('!!window.__d').catch(() => false);
  if (!present) await js(HELPERS);
  return true;
}

async function waitUntil(expr, desc, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      if (await js(expr)) return true;
    } catch {
      await ensureHelpers();
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`timed out waiting for ${desc}`);
}

async function waitForText(label, timeoutMs = 15000) {
  const started = Date.now();
  let last = '';
  while (Date.now() - started < timeoutMs) {
    try {
      last = await js('window.__d.text()');
      if (last && last.toLowerCase().includes(label.toLowerCase())) return true;
    } catch {
      await ensureHelpers();
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(
    `timed out waiting for "${label}" (box text: ${JSON.stringify(String(last).slice(0, 160))})`,
  );
}

async function signIn(username, password) {
  await ensureHelpers();
  await waitForText('Sign in to continue');
  await js(`window.__d.set(0, ${JSON.stringify(username)})`);
  await js(`window.__d.set(1, ${JSON.stringify(password)})`);
  await js("window.__d.click('Login')");
  await waitUntil(
    "!window.__d.hasLoginBox() || window.__d.heading().toLowerCase().includes('owner password')",
    'the login to complete',
    20000,
  );
  if ((await js('window.__d.heading()').catch(() => '')).toLowerCase().includes('owner password')) {
    await js(`window.__d.set(0, 'OwnerPass1')`);
    await js(`window.__d.set(1, 'OwnerPass1')`);
    await js("window.__d.click('Save')");
    await waitUntil('!window.__d.hasLoginBox()', 'the password modal to close', 10000);
    await js('window.api.auth.logout()').catch(() => undefined);
    await js('window.location.reload()');
    await new Promise((r) => setTimeout(r, 900));
    await ensureHelpers();
    await waitForText('Sign in to continue', 20000);
    await js(`window.__d.set(0, ${JSON.stringify(username)})`);
    await js(`window.__d.set(1, 'OwnerPass1')`);
    await js("window.__d.click('Login')");
    await waitUntil('!window.__d.hasLoginBox()', 'the second login to complete', 20000);
  }
}

function report(label, value) {
  console.log(`OBSERVED  ${label}: ${value}`);
}

async function run() {
  const { initDatabase } = require(path.join(PROJECT_ROOT, 'dist/main/db.js'));
  const { registerIpcHandlers } = require(path.join(PROJECT_ROOT, 'dist/main/ipc.js'));

  await initDatabase();
  registerIpcHandlers();

  ipcMain.handle('app:get-version', () => app.getVersion());
  ipcMain.handle('app:quit', () => true);
  ipcMain.handle('updater:getState', () => 'idle');
  ipcMain.handle('updater:check', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('updater:install', () => true);
  ipcMain.handle('licensing:activate', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('licensing:check', () => ({ valid: true, activated: true }));
  ipcMain.handle('licensing:trialStatus', () => ({ isTrial: false, active: false }));

  console.log('=== Rokar POS — what Billing does on load (diagnostic) ===');

  win = new BrowserWindow({
    show: false,
    width: 1366,
    height: 768,
    webPreferences: { preload: path.join(PROJECT_ROOT, 'dist', 'preload', 'preload.js') },
  });
  await win.loadFile(path.join(PROJECT_ROOT, 'dist', 'renderer', 'index.html'));
  await js(HELPERS);

  await signIn('admin', 'admin123');
  console.log('\n-- the owner is signed in --');

  // Open Billing from the sidebar.
  await js("window.__d.clickNav('Billing')");
  await waitUntil(
    "!!document.querySelector('.billing-search') || !!document.querySelector('.product-search-dropdown')",
    'the Billing screen',
    15000,
  );
  await new Promise((r) => setTimeout(r, 900));

  const openOnLoad = await js('window.__d.customerOpen()');
  const rowsOnLoad = await js('window.__d.customerRows()');
  const focusOnLoad = await js('window.__d.focus()');
  const searchFocused = await js('window.__d.searchFocused()');

  console.log('');
  report('the customer combobox is open when Billing loads', openOnLoad);
  report('the dropdown shows', rowsOnLoad.length ? rowsOnLoad.join(' | ') : '(nothing)');
  report('the focused element on load', focusOnLoad);
  report('the till search box has the focus', searchFocused);

  // Close it (the way the capture does) and try F6.
  await js(`(() => {
    const content = document.querySelector('.content') || document.body;
    content.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 2, clientY: 2 }));
    return true;
  })()`);
  await new Promise((r) => setTimeout(r, 400));
  const openAfterClose = await js('window.__d.customerOpen()');
  report('the combobox after an outside click', openAfterClose);

  await js('window.__d.f6()');
  await new Promise((r) => setTimeout(r, 500));
  const openAfterF6 = await js('window.__d.customerOpen()');
  const focusAfterF6 = await js('window.__d.focus()');
  report('the combobox after F6', openAfterF6);
  report('the focused element after F6', focusAfterF6);

  console.log('');
  console.log('A diagnostic never fails — it only reports.');
  app.exit(0);
}

app.whenReady().then(run).catch((e) => {
  console.error('the diagnostic crashed:', e);
  app.exit(1);
});
