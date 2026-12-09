#!/usr/bin/env node
/**
 * ITEM 6 — the client guide, END TO END in the REAL renderer.
 *
 * This boots the built renderer in a real BrowserWindow with the real preload
 * and the real IPC handlers, signs in, presses F1 and clicks the guide button.
 * It proves what the source-level checks cannot:
 *
 *   - the F1 dialog really renders the "Client Guide (PDF)" button,
 *   - the click really reaches the 'guide:open' channel,
 *   - the language it asks for follows the app's own language
 *     (English UI -> 'en', Urdu UI -> 'ro'),
 *   - a missing guide shows the FRIENDLY message instead of failing silently.
 *
 * The 'guide:open' handler is stubbed here (it would open a PDF reader); the
 * channel NAME and the payload are the real ones.
 *
 * Usage (after `npm run build`):
 *   npx electron scripts/guide/test_client_guide_ui.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-guide-ui-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'guide-ui.db');
process.env.POS_MIGRATIONS_DIR = path.join(PROJECT_ROOT, 'migrations');

let checks = 0;
let failures = 0;
let win;

function check(name, condition, detail) {
  checks++;
  if (!condition) failures++;
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
  return condition;
}

function section(title) {
  console.log(`\n── ${title} ──`);
}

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
  f1: () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F1', code: 'F1', bubbles: true }));
    return true;
  },
  guideButton: () => document.querySelector('[data-testid="keyboard-help-open-client-guide"]'),
  notice: () => {
    const el = document.querySelector('.kb-help-guide') && document.querySelector('.kb-help-guide').parentElement
      ? document.querySelector('.kb-help-guide').parentElement.querySelector('.notice.error') : null;
    return el ? el.innerText.trim() : '';
  },
};
true;
`;

const js = (code) => win.webContents.executeJavaScript(code, true);

async function ensureHelpers() {
  const present = await js('!!window.__t').catch(() => false);
  if (!present) await js(HELPERS);
  return true;
}

async function waitUntil(expr, desc, timeoutMs = 12000) {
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

async function waitForText(label, timeoutMs = 12000) {
  const started = Date.now();
  let last = '';
  while (Date.now() - started < timeoutMs) {
    try {
      last = await js('window.__t.text()');
      if (last && last.toLowerCase().includes(label.toLowerCase())) return true;
    } catch {
      await ensureHelpers();
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`timed out waiting for "${label}" (box text: ${JSON.stringify(String(last).slice(0, 160))})`);
}

async function signIn(username, password) {
  await ensureHelpers();
  await waitForText('Sign in to continue');
  await js(`window.__t.set(0, ${JSON.stringify(username)})`);
  await js(`window.__t.set(1, ${JSON.stringify(password)})`);
  await js("window.__t.click('Login')");
  await waitUntil(
    "!window.__t.hasLoginBox() || window.__t.heading().toLowerCase().includes('owner password')",
    'the login to complete',
    15000,
  );
  // A fresh database forces the owner to set a new password before it lets
  // anybody in. Clear it, then sign back in with the new password.
  if ((await js('window.__t.heading()').catch(() => '')).toLowerCase().includes('owner password')) {
    await js(`window.__t.set(0, 'OwnerPass1')`);
    await js(`window.__t.set(1, 'OwnerPass1')`);
    await js("window.__t.click('Save')");
    await waitUntil('!window.__t.hasLoginBox()', 'the password modal to close', 10000);
    await js('window.api.auth.logout()').catch(() => undefined);
    await js('window.location.reload()');
    await new Promise((r) => setTimeout(r, 900));
    await ensureHelpers();
    await waitForText('Sign in to continue', 20000);
    await js(`window.__t.set(0, ${JSON.stringify(username)})`);
    await js(`window.__t.set(1, 'OwnerPass1')`);
    await js("window.__t.click('Login')");
    await waitUntil('!window.__t.hasLoginBox()', 'the second login to complete', 15000);
  }
}

async function run() {
  const { initDatabase } = require(path.join(PROJECT_ROOT, 'dist/main/db.js'));
  const { registerIpcHandlers } = require(path.join(PROJECT_ROOT, 'dist/main/ipc.js'));

  await initDatabase();
  registerIpcHandlers();

  // The channels main.ts registers in the real app.
  ipcMain.handle('app:get-version', () => app.getVersion());
  ipcMain.handle('app:quit', () => true);
  ipcMain.handle('updater:getState', () => 'idle');
  ipcMain.handle('updater:check', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('updater:install', () => true);
  ipcMain.handle('licensing:activate', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('licensing:check', () => ({ valid: true, activated: true }));
  ipcMain.handle('licensing:trialStatus', () => ({ isTrial: false, active: false }));

  // The guide channel — stubbed so no PDF reader is launched, but the channel
  // name and the payload are the real ones.
  const guideCalls = [];
  let guideResult = {
    ok: true,
    opened: 'pdf',
    target: 'C:\\Program Files\\Rokar POS\\resources\\guide\\rokar-pos-client-guide-en.pdf',
    reason: 'ok',
    message: '',
  };
  ipcMain.handle('guide:open', (_e, language) => {
    guideCalls.push(language);
    return guideResult;
  });

  console.log('=== Rokar POS — the client guide, end to end ===');

  win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 860,
    webPreferences: { preload: path.join(PROJECT_ROOT, 'dist', 'preload', 'preload.js') },
  });
  await win.loadFile(path.join(PROJECT_ROOT, 'dist', 'renderer', 'index.html'));
  await js(HELPERS);

  section('Sign in');
  await signIn('admin', 'admin123');
  check('the owner is signed in', true);

  section('F1 — the guide link');
  await js('window.__t.f1()');
  await waitUntil('!!window.__t.guideButton()', 'the guide button', 8000);
  check('F1 opens the shortcut help', true);
  const buttonText = await js('window.__t.guideButton().innerText.trim()');
  check('the button reads exactly "Client Guide (PDF)"', buttonText === 'Client Guide (PDF)', buttonText);

  await js('window.__t.guideButton().click()');
  await new Promise((r) => setTimeout(r, 600));
  check('the click reaches the guide:open channel', guideCalls.length === 1, `${guideCalls.length} call(s)`);
  check('the English UI asks for the English guide', guideCalls[0] === 'en', String(guideCalls[0]));

  section('A missing guide shows a friendly message');
  guideResult = {
    ok: false,
    opened: 'none',
    target: '',
    reason: 'missing',
    message: 'The client guide (English) is not installed on this computer.',
  };
  await js('window.__t.guideButton().click()');
  await waitUntil("!!document.querySelector('.kb-help-guide') && !!document.querySelector('.notice.error')", 'the error notice');
  const notice = await js('window.__t.notice()');
  check('the friendly message is shown', notice.includes('not installed on this computer'), notice);

  section('The Urdu UI asks for the Roman English guide');
  // The app's language comes from the ADMIN SETTING (the same key the Urdu
  // toggle writes), and that setting wins over localStorage — so set both.
  await js("window.api.admin.settings.set('language', 'ur')");
  await js("localStorage.setItem('language', 'ur')");
  await js('window.location.reload()');
  await new Promise((r) => setTimeout(r, 1200));
  await ensureHelpers();
  await waitUntil('!window.__t.hasLoginBox()', 'the app shell after the reload', 15000);
  await js('window.__t.f1()');
  await waitUntil('!!window.__t.guideButton()', 'the guide button in Urdu', 8000);
  const urButtonText = await js('window.__t.guideButton().innerText.trim()');
  check('the button is translated', urButtonText.length > 0 && urButtonText !== 'Client Guide (PDF)', urButtonText);
  await js('window.__t.guideButton().click()');
  await new Promise((r) => setTimeout(r, 600));
  const lastCall = guideCalls[guideCalls.length - 1];
  check('the Urdu UI asks for the Roman English guide', lastCall === 'ro', String(lastCall));

  console.log(`\n${failures === 0 ? 'ALL PASSED' : 'FAILURES'}: ${checks - failures}/${checks} checks passed`);
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* best effort */ }
  app.exit(failures === 0 ? 0 : 1);
}

app.whenReady().then(run).catch((e) => {
  console.error('test_client_guide_ui crashed:', e);
  app.exit(1);
});
