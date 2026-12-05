#!/usr/bin/env node
/**
 * Stock Adjustment — RENDERER suite.
 *
 * The service suite (`scripts/test_stock_adjustment.cjs`) proves the rule book
 * and the SQL. THIS suite proves the CLICK path: the page mounts, the manual
 * adjustment modal saves, the table lists the audit trail, the search filters
 * it, the import preview shows the problems inline, the import is applied and
 * the CSV export produces the real file.
 *
 * It boots the REAL built renderer (`dist/renderer`) in a real BrowserWindow
 * with the real preload and the real IPC handlers — the same renderer the web
 * app serves, so the checks cover both builds at once.
 *
 * Checks:
 *   1. the page mounts from the sidebar and shows the empty state
 *   2. "New Adjustment" opens the modal; Ctrl+N opens it too
 *   3. the modal refuses to save without a product / with a zero quantity
 *   4. a manual adjustment really moves the stock (checked in the database)
 *   5. the audit trail lists the adjustment with its before / after figures
 *   6. the search filter narrows the trail
 *   7. the import preview shows the good rows AND the broken ones inline
 *   8. "Apply N row(s)" writes the stock and reports what happened
 *   9. the CSV export produces the real file content
 *  10. the keyboard: Ctrl+F focuses the search box, Ctrl+N opens the modal
 *
 * Usage (after `npm run build` — it loads dist/renderer):
 *   npx electron scripts/test_stock_adjustment_ui.cjs
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-stock-adj-ui-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'stock-adjustment-ui.db');
app.setPath('userData', path.join(tmpDir, 'userdata'));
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

/**
 * The page helpers.
 *
 * IMPORTANT: React tracks the value of a controlled input. Assigning
 * `el.value = 'x'` updates React's tracker too, so React then believes the
 * value never changed and `onChange` never fires. The ONLY way to drive a
 * React controlled field from the outside is the native setter +
 * an `input` event (and a `change` event for a `<select>`).
 */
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

window.__ui = {
  text: () => (document.body ? document.body.innerText : ''),
  nav: (route) => {
    const el = document.querySelector('[data-guide-id="nav.' + route + '"]');
    if (!el) throw new Error('no nav button: ' + route);
    el.click();
    return true;
  },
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
  /* ---- the React-safe value setter ---- */
  setValue(el, value) {
    if (!el) throw new Error('setValue: no element');
    const proto = el.tagName === 'SELECT'
      ? window.HTMLSelectElement.prototype
      : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el.value;
  },
  /* ---- Stock Adjustment page helpers ---- */
  pageHeader: () => {
    const h = document.querySelector('.page-header h1');
    return h ? h.innerText : '';
  },
  headerBtn: (label) => Array.from(document.querySelectorAll('.page-header .btn'))
                              .find((b) => b.innerText.trim().toLowerCase().includes(label.toLowerCase())),
  /* The PAGE table only — the rows that live inside an open modal (the import
     preview) belong to the modal, not to the audit trail. */
  pageRows: () => Array.from(document.querySelectorAll('.data-table tbody tr'))
                      .filter((r) => !r.closest('.modal-overlay')),
  rowCount: () => window.__ui.pageRows().length,
  tableRows: () => window.__ui.pageRows()
                      .map((r) => (r.innerText || '').replace(/\\s+/g, ' ').trim()),
  emptyState: () => {
    const el = Array.from(document.querySelectorAll('.muted.center')).find((e) =>
      /no stock adjustment/i.test(e.innerText || '')
    );
    return el ? el.innerText : null;
  },
  searchInput: () => document.querySelector('.page .form-row input.field-input'),
  focusedIsSearch: () => document.activeElement === window.__ui.searchInput(),
  shownCount: () => {
    const el = document.querySelector('.page .form-row .muted');
    return el ? el.innerText : '';
  },
  /* ---- the manual adjustment modal ---- */
  modal: () => document.querySelector('.modal'),
  modalTitle: () => {
    const h = document.querySelector('.modal .modal-header h3');
    return h ? h.innerText : '';
  },
  modalError: () => {
    const e = document.querySelector('.modal .alert-error');
    return e ? e.innerText : null;
  },
  productSelect: () => document.querySelector('[data-testid="stock-adjustment-product"]'),
  productOptions: () => {
    const sel = window.__ui.productSelect();
    return sel ? Array.from(sel.options).map((o) => ({ value: o.value, text: o.text })) : [];
  },
  qtyInput: () => {
    const m = window.__ui.modal();
    if (!m) return null;
    return m.querySelector('input[type="text"], input:not([type])');
  },
  qtyValue: () => {
    const el = window.__ui.qtyInput();
    return el ? el.value : null;
  },
  reasonSelect: () => {
    const m = window.__ui.modal();
    if (!m) return null;
    const selects = m.querySelectorAll('select');
    return selects.length > 1 ? selects[1] : null;
  },
  batchInput: () => {
    const m = window.__ui.modal();
    if (!m) return null;
    const inputs = m.querySelectorAll('input.field-input');
    return inputs.length ? inputs[inputs.length - 1] : null;
  },
  modalBtn: (label) => {
    const m = window.__ui.modal();
    if (!m) return null;
    return Array.from(m.querySelectorAll('button'))
      .find((b) => b.innerText.trim().toLowerCase().includes(label.toLowerCase()));
  },
  currentStockText: () => {
    const m = window.__ui.modal();
    if (!m) return null;
    const el = Array.from(m.querySelectorAll('.muted')).find((e) => /current stock/i.test(e.innerText || ''));
    return el ? el.innerText : null;
  },
  okNotice: () => {
    const n = document.querySelector('.page .alert-ok');
    return n ? n.innerText : null;
  },
  errorNotice: () => {
    const n = document.querySelector('.page .alert-error');
    return n ? n.innerText : null;
  },
  /* The import result is its OWN alert (alert-ok OR alert-warn — a file with
     broken rows ends in a warning), so it is found by its text, not by class. */
  importNotice: () => {
    const all = Array.from(document.querySelectorAll('.page .alert'));
    const hit = all.find((a) => /import finished/i.test(a.innerText || ''));
    return hit ? hit.innerText : null;
  },
  /* ---- the import preview ---- */
  fileInput: () => document.querySelector('[data-testid="stock-adjustment-file"]'),
  pickCsv: (text, name) => {
    const input = window.__ui.fileInput();
    if (!input) throw new Error('no file input');
    const dt = new DataTransfer();
    dt.items.add(new File([text], name || 'adjust.csv', { type: 'text/csv' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  },
  previewSummary: () => {
    const m = window.__ui.modal();
    if (!m) return null;
    const el = Array.from(m.querySelectorAll('.muted')).find((e) => /row\\(?s\\)?/i.test(e.innerText || ''));
    return el ? el.innerText : null;
  },
  previewRows: () => {
    const m = window.__ui.modal();
    if (!m) return null;
    return Array.from(m.querySelectorAll('.data-table tbody tr'))
      .map((r) => (r.innerText || '').replace(/\\s+/g, ' ').trim());
  },
  previewProblems: () => {
    const m = window.__ui.modal();
    if (!m) return null;
    return Array.from(m.querySelectorAll('.data-table tbody tr'))
      .map((r) => {
        const cells = r.querySelectorAll('td');
        const last = cells[cells.length - 1];
        return last ? (last.innerText || '').trim() : '';
      });
  },
  applyBtn: () => window.__ui.modalBtn('apply'),
  applyDisabled: () => {
    const b = window.__ui.applyBtn();
    return b ? b.disabled : null;
  },
  /* ---- the CSV export, captured without touching the disk ---- */
  captureCsv: () => {
    window.__csvText = null;
    const original = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      window.__csvBlob = blob;
      return original(blob);
    };
    return true;
  },
  readCsv: () => (window.__csvBlob ? window.__csvBlob.text() : null),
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
  const { initDatabase, getDb } = require('../dist/main/db.js');
  const { registerIpcHandlers } = require('../dist/main/ipc.js');

  // The desktop export path opens a NATIVE save dialog
  // (`dialog.showSaveDialog`) and would hang the suite. Returning `null` from
  // `getFocusedWindow()` makes the service take its documented WEB path
  // instead: the CSV bytes come back as a payload and the renderer downloads
  // them. That is exactly what the web app does, so this checks the parity
  // path and never touches the disk.
  BrowserWindow.getFocusedWindow = () => null;

  await initDatabase();
  registerIpcHandlers();
  ipcMain.handle('app:get-version', () => app.getVersion());
  ipcMain.handle('app:quit', () => true);
  ipcMain.handle('updater:getState', () => 'idle');
  ipcMain.handle('updater:check', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('updater:install', () => true);
  ipcMain.handle('licensing:activate', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('licensing:check', () => ({ valid: true, activated: true }));

  console.log('=== Rokar POS — Stock Adjustment page renderer test ===');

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
  const db = getDb();
  const addProduct = (name, sku, barcode, stock) =>
    Number(
      db
        .prepare(
          `INSERT INTO products
             (name, sku, barcode, stock_qty, min_stock_level, cost_price, sale_price, active, is_test)
           VALUES (?, ?, ?, ?, 0, 10, 20, 1, 0)`
        )
        .run(name, sku, barcode, stock).lastInsertRowid
    );

  const productA = addProduct('Adjustment Widget A', 'ADJ-A', '896000000101', 20);
  const productB = addProduct('Adjustment Widget B', 'ADJ-B', '896000000102', 8);
  check('two products were seeded', productA > 0 && productB > 0);

  // ── navigate to the Stock Adjustment page ─────────────────────────────────
  section('Navigate to the Stock Adjustment page');
  await js("window.__ui.nav('stockAdjustment')");
  await waitUntil("window.__ui.pageHeader().toLowerCase().includes('stock adjustment')", 'the page header', 20000);
  await ensureHelpers();
  check('the page is open', (await js('window.__ui.pageHeader()')) === 'Stock Adjustment');
  check('the empty state is shown', !!(await js('window.__ui.emptyState()')), String(await js('window.__ui.emptyState()')));

  // ── 1 - the manual adjustment modal ───────────────────────────────────────
  section('1 - the manual adjustment modal');
  check('the New Adjustment button exists', !!(await js("window.__ui.headerBtn('new adjustment')")));
  await js("window.__ui.headerBtn('new adjustment').click()");
  await waitUntil("window.__ui.modalTitle().toLowerCase().includes('new adjustment')", 'the modal', 10000);
  check('the modal opened', (await js('window.__ui.modalTitle()')) === 'New Adjustment');
  const options = await js('window.__ui.productOptions()');
  check('the product dropdown lists the products', options.length >= 3, JSON.stringify(options));
  check(
    'both seeded products are offered',
    options.some((o) => /Adjustment Widget A/.test(o.text)) && options.some((o) => /Adjustment Widget B/.test(o.text))
  );

  // ── 2 - the validation gates ──────────────────────────────────────────────
  section('2 - the validation gates');
  await js("window.__ui.modalBtn('save adjustment').click()");
  await sleep(500);
  check('saving without a product is refused', !!(await js('window.__ui.modalError()')), String(await js('window.__ui.modalError()')));

  await js(`window.__ui.setValue(window.__ui.productSelect(), '${productA}')`);
  await sleep(400);
  check(
    'the current stock is shown once a product is picked',
    /current stock/i.test(String(await js('window.__ui.currentStockText()'))),
    String(await js('window.__ui.currentStockText()'))
  );
  await js("window.__ui.setValue(window.__ui.qtyInput(), '0')");
  await sleep(300);
  await js("window.__ui.modalBtn('save adjustment').click()");
  await sleep(500);
  const zeroErr = await js('window.__ui.modalError()');
  check('a zero quantity is refused', !!zeroErr && /cannot be zero/i.test(zeroErr), String(zeroErr));
  check('the modal stays open on a refusal', !!(await js('window.__ui.modal()')));

  // ── 3 - a real manual adjustment ──────────────────────────────────────────
  section('3 - a real manual adjustment');
  await js("window.__ui.setValue(window.__ui.qtyInput(), '7')");
  await sleep(300);
  await js("window.__ui.modalBtn('save adjustment').click()");
  await waitUntil("window.__ui.okNotice() !== null", 'the saved notice', 15000);
  check('the page reports the save', !!(await js('window.__ui.okNotice()')), String(await js('window.__ui.okNotice()')));
  check('the modal closed', !(await js('window.__ui.modal()')));

  const productAfter = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get(productA);
  check('the stock really went up by 7', productAfter && Number(productAfter.stock_qty) === 27, productAfter ? String(productAfter.stock_qty) : 'none');

  const audit = db
    .prepare(
      'SELECT qty_change, stock_before, stock_after, reason, source FROM stock_adjustments WHERE product_id = ? ORDER BY id DESC LIMIT 1'
    )
    .get(productA);
  check('an audit row was written', !!audit);
  check('the audit carries the change', audit && Number(audit.qty_change) === 7, audit ? String(audit.qty_change) : 'none');
  check('the audit carries the before figure', audit && Number(audit.stock_before) === 20, audit ? String(audit.stock_before) : 'none');
  check('the audit carries the after figure', audit && Number(audit.stock_after) === 27, audit ? String(audit.stock_after) : 'none');
  check('the audit is MANUAL', audit && audit.source === 'manual', audit ? String(audit.source) : 'none');

  const movement = db
    .prepare("SELECT change_qty, ref_type FROM stock_movements WHERE product_id = ? ORDER BY id DESC LIMIT 1")
    .get(productA);
  check('a stock movement was written', movement && Number(movement.change_qty) === 7, movement ? String(movement.change_qty) : 'none');
  check('the movement points at the adjustment', movement && movement.ref_type === 'stock_adjustment', movement ? String(movement.ref_type) : 'none');

  // ── 4 - the audit trail table ─────────────────────────────────────────────
  section('4 - the audit trail table');
  await waitUntil('window.__ui.rowCount() > 0', 'the audit trail table', 15000);
  const trail = await js('window.__ui.tableRows()');
  check('the table lists the adjustment', trail.some((r) => /Adjustment Widget A/.test(r)), trail.join(' | '));
  check('the row shows the signed change', trail.some((r) => /\+7/.test(r)), trail.join(' | '));
  check('the row shows the before figure', trail.some((r) => /\b20\b/.test(r)), trail.join(' | '));
  check('the row shows the after figure', trail.some((r) => /\b27\b/.test(r)), trail.join(' | '));
  check('the row shows the source', trail.some((r) => /Manual/.test(r)), trail.join(' | '));

  // ── 5 - the search filter ─────────────────────────────────────────────────
  section('5 - the search filter');
  await js("window.__ui.setValue(window.__ui.searchInput(), 'Widget B')");
  await sleep(600);
  const searched = await js('window.__ui.tableRows()');
  check('the search narrows the trail', searched.length === 0, searched.join(' | '));
  check('the "shown" counter follows the filter', /0 of 1/.test(String(await js('window.__ui.shownCount()'))), String(await js('window.__ui.shownCount()')));
  await js("window.__ui.setValue(window.__ui.searchInput(), 'Widget A')");
  await sleep(600);
  const searchedA = await js('window.__ui.tableRows()');
  check('the search finds the row again', searchedA.length === 1, searchedA.join(' | '));
  await js("window.__ui.setValue(window.__ui.searchInput(), '')");
  await sleep(600);
  check('clearing the search brings the row back', (await js('window.__ui.rowCount()')) === 1);

  // ── 6 - the import preview ────────────────────────────────────────────────
  section('6 - the import preview');
  // One good row (product A by SKU, +3), one broken row (unknown SKU, and a
  // zero quantity). The preview must show the problems INLINE.
  const csv = [
    'sku,qty_change,reason',
    'ADJ-A,3,stock_count',
    'NO-SUCH-SKU,5,stock_count',
    'ADJ-B,0,stock_count',
  ].join('\n');
  await js(`window.__ui.pickCsv(${JSON.stringify(csv)}, 'adjust.csv')`);
  await waitUntil("window.__ui.previewSummary() !== null", 'the preview modal', 15000);
  const summary = await js('window.__ui.previewSummary()');
  check('the preview summarises the rows', !!summary && /3 row/.test(summary), String(summary));
  check('the preview counts the ready rows', !!summary && /1 ready/.test(summary), String(summary));
  check('the preview counts the broken rows', !!summary && /2 with problems/.test(summary), String(summary));

  const previewRows = await js('window.__ui.previewRows()');
  check('the preview lists every row', previewRows && previewRows.length === 3, JSON.stringify(previewRows));
  const problems = await js('window.__ui.previewProblems()');
  check('the good row is marked OK', problems && /OK/i.test(problems[0] || ''), JSON.stringify(problems));
  check(
    'the unknown product is flagged inline',
    problems && /no matching product|not found|unknown/i.test(problems[1] || ''),
    JSON.stringify(problems)
  );
  check('the zero quantity is flagged inline', problems && /zero|cannot be 0/i.test(problems[2] || ''), JSON.stringify(problems));
  check('the apply button is enabled', (await js('window.__ui.applyDisabled()')) === false);

  // ── 7 - applying the import ───────────────────────────────────────────────
  section('7 - applying the import');
  await js("window.__ui.applyBtn().click()");
  await waitUntil("window.__ui.importNotice() !== null", 'the import notice', 20000);
  const importNotice = await js('window.__ui.importNotice()');
  check('the page reports the import', !!importNotice && /1 applied/.test(importNotice), String(importNotice));
  check('the page reports the failed rows too', !!importNotice && /2 failed/.test(importNotice), String(importNotice));
  const stockAfterImport = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get(productA);
  check('the good row moved the stock by 3', stockAfterImport && Number(stockAfterImport.stock_qty) === 30, stockAfterImport ? String(stockAfterImport.stock_qty) : 'none');
  const importedAudit = db
    .prepare("SELECT source, import_id FROM stock_adjustments WHERE product_id = ? ORDER BY id DESC LIMIT 1")
    .get(productA);
  check('the imported adjustment is marked IMPORT', importedAudit && importedAudit.source === 'import', importedAudit ? String(importedAudit.source) : 'none');
  check('the imported adjustment carries the import id', importedAudit && Number(importedAudit.import_id) > 0, importedAudit ? String(importedAudit.import_id) : 'none');
  const importBatch = db
    .prepare('SELECT file_name, applied_count, failed_count FROM stock_adjustment_imports ORDER BY id DESC LIMIT 1')
    .get();
  check('the import batch was logged', !!importBatch, importBatch ? String(importBatch.file_name) : 'none');
  check('the batch counts the applied rows', importBatch && Number(importBatch.applied_count) === 1, importBatch ? String(importBatch.applied_count) : 'none');
  check('the batch counts the failed rows', importBatch && Number(importBatch.failed_count) === 2, importBatch ? String(importBatch.failed_count) : 'none');

  // ── 8 - the CSV export ────────────────────────────────────────────────────
  section('8 - the CSV export');
  await js('window.__ui.captureCsv()');
  await js("window.__ui.headerBtn('export csv').click()");
  await sleep(900);
  const exported = await js('window.__ui.readCsv()');
  check('the export produced a file', typeof exported === 'string' && exported.length > 0, exported ? `${exported.length} chars` : 'none');
  check('the CSV names the columns', !!exported && /Product/i.test(exported.split('\n')[0]), exported ? exported.split('\n')[0] : '');
  check('the CSV carries a row', !!exported && /Adjustment Widget A/.test(exported));

  // ── 9 - the keyboard ──────────────────────────────────────────────────────
  section('9 - the keyboard');
  await js("window.__ui.press('Escape')");
  await sleep(200);
  await js("window.__ui.press('Ctrl+F')");
  await sleep(400);
  check('Ctrl+F focuses the search box', (await js('window.__ui.focusedIsSearch()')) === true);
  await js("window.__ui.press('Escape')");
  await sleep(200);
  await js("window.__ui.press('Ctrl+N')");
  await waitUntil("window.__ui.modalTitle().toLowerCase().includes('new adjustment')", 'the modal from Ctrl+N', 10000);
  check('Ctrl+N opens the adjustment modal', (await js('window.__ui.modalTitle()')) === 'New Adjustment');
  await js("window.__ui.press('Escape')");
  await sleep(400);
  check('Escape closes the modal', !(await js('window.__ui.modal()')));

  // ── summary ────────────────────────────────────────────────────────────────
  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.error(`${failures} check(s) FAILED`);
    app.exit(1);
    return;
  }
  console.log('All Stock Adjustment UI checks passed.');
  app.exit(0);
}

run().catch((error) => {
  console.error('Stock Adjustment UI suite crashed:', error);
  app.exit(1);
});
