#!/usr/bin/env node
/**
 * Phase B — Smart Reorder RENDERER suite.
 *
 * Boots the REAL built renderer (`dist/renderer`) in a real BrowserWindow with
 * the real preload and the real IPC handlers, then drives the actual DOM.
 * The service suite (`scripts/test_reorder.cjs`) proves the maths and the SQL;
 * THIS suite proves the click path: the filters, the selection, the create
 * button, the CSV export, the owner settings and the keyboard.
 *
 * Checks:
 *   1. the page loads from the sidebar and lists the flagged suggestions
 *   2. the search / supplier / category / only-below filters work
 *   3. a row can be ticked and its quantity edited
 *   4. select-all ticks everything and a second click clears it
 *   5. "Create purchase order(s)" writes a real DRAFT order (checked in the DB)
 *   6. the Refresh button reloads the list
 *   7. the CSV export produces the real file content
 *   8. the owner can change and save the settings (checked in the DB)
 *   9. the keyboard: Ctrl+F focuses the search, ↑/↓ move the row highlight,
 *      Enter picks the highlighted row
 *
 * Usage (after `npm run build` — it loads dist/renderer):
 *   npx electron scripts/test_reorder_ui.cjs
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-reorder-ui-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'reorder-ui.db');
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
  /* ---- Reorder page helpers ---- */
  rows: () => Array.from(document.querySelectorAll('.data-table tbody tr')),
  tableRows: () => Array.from(document.querySelectorAll('.data-table tbody tr'))
                      .map((r) => (r.innerText || '').replace(/\\s+/g, ' ').trim()),
  rowCount: () => document.querySelectorAll('.data-table tbody tr').length,
  row: (i) => document.querySelectorAll('.data-table tbody tr')[i] || null,
  rowCheck: (i) => {
    const r = document.querySelectorAll('.data-table tbody tr')[i];
    return r ? r.querySelector('input[type="checkbox"]') : null;
  },
  rowQty: (i) => {
    const r = document.querySelectorAll('.data-table tbody tr')[i];
    return r ? r.querySelector('input[type="number"]') : null;
  },
  rowChecked: (i) => {
    const c = window.__ui.rowCheck(i);
    return c ? c.checked : null;
  },
  rowQtyValue: (i) => {
    const q = window.__ui.rowQty(i);
    return q ? q.value : null;
  },
  headerCheckbox: () => document.querySelector('thead input[type="checkbox"]'),
  headerChecked: () => {
    const c = window.__ui.headerCheckbox();
    return c ? c.checked : null;
  },
  searchInput: () => document.querySelector('input[type="search"]'),
  supplierSelect: () => document.querySelectorAll('select')[0],
  categorySelect: () => document.querySelectorAll('select')[1],
  selectOptions: (sel) => Array.from(sel.options).map((o) => ({ value: o.value, text: o.text })),
  checkboxByLabel: (text) => {
    const label = Array.from(document.querySelectorAll('.page label')).find((l) =>
      new RegExp(text, 'i').test(l.innerText || '')
    );
    return label ? label.querySelector('input[type="checkbox"]') : null;
  },
  onlyBelowCheckbox: () => window.__ui.checkboxByLabel('only below'),
  scopeCheckbox: () => window.__ui.checkboxByLabel('current branch'),
  scopeWarehouseCheckbox: () => window.__ui.checkboxByLabel('one warehouse'),
  warehouseSelect: () => document.querySelectorAll('select')[2],
  checkboxChecked: (which) => {
    const c =
      which === 'scope'
        ? window.__ui.scopeCheckbox()
        : which === 'warehouse'
          ? window.__ui.scopeWarehouseCheckbox()
          : window.__ui.onlyBelowCheckbox();
    return c ? c.checked : null;
  },
  listContainer: () => document.querySelector('.table-wrap[tabindex="0"]'),
  listContainer: () => document.querySelector('.table-wrap[tabindex="0"]'),
  focusList: () => {
    const c = window.__ui.listContainer();
    if (!c) return false;
    c.focus();
    return true;
  },
  refreshBtn: () => Array.from(document.querySelectorAll('.page-header .btn'))
                         .find((b) => /refresh/i.test(b.innerText)),
  exportBtn: () => Array.from(document.querySelectorAll('.page-header .btn'))
                         .find((b) => /export/i.test(b.innerText)),
  createOrdersBtn: () => Array.from(document.querySelectorAll('.panel .btn'))
                               .find((b) => /create/i.test(b.innerText)),
  createOrdersDisabled: () => {
    const b = window.__ui.createOrdersBtn();
    return b ? b.disabled : null;
  },
  settingsInputs: () => {
    const panel = Array.from(document.querySelectorAll('.panel')).find((p) => {
      const title = p.querySelector('.panel-title');
      return title && /reorder settings/i.test(title.innerText);
    });
    return panel ? Array.from(panel.querySelectorAll('input[type="number"]')) : [];
  },
  settingsDisabled: () => window.__ui.settingsInputs().some((el) => el.disabled),
  saveSettingsBtn: () => Array.from(document.querySelectorAll('.panel .btn'))
                              .find((b) => /save/i.test(b.innerText) && !/create/i.test(b.innerText)),
  ownerNotice: () => Array.from(document.querySelectorAll('.small.muted, .muted.small'))
                           .find((e) => /owner/i.test(e.innerText)),
  errorNotice: () => {
    const n = document.querySelector('.notice');
    if (!n) return null;
    return /danger/i.test(n.getAttribute('style') || '') ? n.innerText : null;
  },
  okNotice: () => {
    const n = document.querySelector('.notice');
    if (!n) return null;
    return /ok/i.test(n.getAttribute('style') || '') ? n.innerText : null;
  },
  emptyState: () => document.querySelector('.data-table tbody td[colspan]'),
  activeRowIndex: () => {
    const rows = Array.from(document.querySelectorAll('.data-table tbody tr'));
    return rows.findIndex((r) => r.getAttribute('data-kb-active') === 'true');
  },
  focusedIsSearch: () => document.activeElement === document.querySelector('input[type="search"]'),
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

  await initDatabase();
  registerIpcHandlers();
  ipcMain.handle('app:get-version', () => app.getVersion());
  ipcMain.handle('app:quit', () => true);
  ipcMain.handle('updater:getState', () => 'idle');
  ipcMain.handle('updater:check', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('updater:install', () => true);
  ipcMain.handle('licensing:activate', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('licensing:check', () => ({ valid: true, activated: true }));

  console.log('=== Rokar POS — Reorder page renderer test ===');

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
  // Written straight into the database so every number in the table is exact
  // (the service suite covers the same ground through the services).
  const db = getDb();
  const supplierId = Number(
    db
      .prepare("INSERT INTO suppliers (name, phone, balance) VALUES ('Reorder Supplier', '0300-1112233', 0)")
      .run().lastInsertRowid
  );
  const widgetsId = Number(
    db.prepare("INSERT INTO categories (name) VALUES ('Widgets')").run().lastInsertRowid
  );
  const gadgetsId = Number(
    db.prepare("INSERT INTO categories (name) VALUES ('Gadgets')").run().lastInsertRowid
  );

  const addProduct = (name, sku, stock, minStock, cost, sale, categoryId, productSupplierId) =>
    Number(
      db
        .prepare(
          `INSERT INTO products
             (name, sku, barcode, stock_qty, min_stock_level, cost_price, sale_price,
              category_id, last_supplier_id, active, is_test)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0)`
        )
        .run(name, sku, sku, stock, minStock, cost, sale, categoryId, productSupplierId)
        .lastInsertRowid
  );

  const productA = addProduct('Reorder Widget A', 'RO-A', 5, 10, 60, 100, widgetsId, supplierId);
  const productB = addProduct('Reorder Widget B', 'RO-B', 20, 25, 30, 50, gadgetsId, null);
  const productC = addProduct('Reorder Widget C', 'RO-C', 500, 0, 20, 40, widgetsId, supplierId);
  check('three products were seeded', productA > 0 && productB > 0 && productC > 0);

  // A second warehouse, so the optional warehouse scope has something to show.
  const mainWarehouse = db.prepare('SELECT id FROM warehouses WHERE is_default = 1 LIMIT 1').get();
  const sideWarehouseId = Number(
    db.prepare("INSERT INTO warehouses (name, is_default) VALUES ('Side Store', 0)").run().lastInsertRowid
  );
  db.prepare(
    'INSERT INTO product_warehouse_stock (product_id, warehouse_id, qty) VALUES (?, ?, ?)'
  ).run(productA, sideWarehouseId, 2);

  // A real completed sale, so product A has a sales history (90 units over the
  // 30 day window = 3/day → a real suggested quantity).
  const saleId = Number(
    db
      .prepare(
        `INSERT INTO sales
           (invoice_no, user_id, subtotal, tax_amount, discount_amount, total_amount, status, created_at)
         VALUES ('R-UI-1', 1, 9000, 0, 0, 9000, 'completed', datetime('now'))`
      )
      .run().lastInsertRowid
  );
  db.prepare(
    `INSERT INTO sale_items (sale_id, product_id, qty, unit_price, discount, tax_rate, line_total)
     VALUES (?, ?, 90, 100, 0, 0, 9000)`
  ).run(saleId, productA);

  // ── navigate to the Reorder page ──────────────────────────────────────────
  section('Navigate to the Reorder page');
  await js("window.__ui.nav('reorder')");
  await waitUntil('window.__ui.rowCount() > 0', 'the suggestions table', 20000);
  await ensureHelpers();
  check('the Reorder page is open', (await js('window.__ui.text()')).includes('Reorder Suggestions'));

  // ── 1 - the table lists the flagged suggestions ───────────────────────────
  section('1 - the table lists the flagged suggestions');
  const rows = await js('window.__ui.tableRows()');
  check('two flagged rows are shown', (await js('window.__ui.rowCount()')) === 2, rows.join(' | '));
  check('product A is listed', rows.some((r) => /Widget A/i.test(r)));
  check('product B is listed', rows.some((r) => /Widget B/i.test(r)));
  check('the healthy product C is hidden', !rows.some((r) => /Widget C/i.test(r)));
  check('A carries the supplier', rows.some((r) => /Widget A/i.test(r) && /Reorder Supplier/.test(r)));
  check('B says it has no supplier', rows.some((r) => /Widget B/i.test(r) && /No supplier/i.test(r)));
  check(
    'A shows the suggested quantity (58)',
    (await js('window.__ui.rowQtyValue(0)')) === '58',
    String(await js('window.__ui.rowQtyValue(0)'))
  );

  // ── 2 - the search filter ─────────────────────────────────────────────────
  section('2 - the search filter');
  await js("window.__ui.setValue(window.__ui.searchInput(), 'Widget A')");
  await waitUntil('window.__ui.rowCount() === 1', 'the search to narrow the table', 10000);
  const searched = await js('window.__ui.tableRows()');
  check('the search narrows the table to one row', searched.length === 1, searched.join(' | '));
  check('the surviving row is product A', /Widget A/i.test(searched[0] || ''), searched.join(' | '));
  await js("window.__ui.setValue(window.__ui.searchInput(), '')");
  await waitUntil('window.__ui.rowCount() === 2', 'the search to clear', 10000);
  check('clearing the search brings the rows back', (await js('window.__ui.rowCount()')) === 2);

  // ── 3 - the supplier filter ───────────────────────────────────────────────
  section('3 - the supplier filter');
  const supplierOptions = await js('window.__ui.selectOptions(window.__ui.supplierSelect())');
  check('the supplier dropdown lists the suppliers', supplierOptions.length >= 2, JSON.stringify(supplierOptions));
  await js(`window.__ui.setValue(window.__ui.supplierSelect(), '${supplierId}')`);
  await waitUntil('window.__ui.rowCount() === 1', 'the supplier filter', 10000);
  const bySupplier = await js('window.__ui.tableRows()');
  check('the supplier filter keeps only that supplier', bySupplier.length === 1 && /Widget A/i.test(bySupplier[0]), bySupplier.join(' | '));
  await js("window.__ui.setValue(window.__ui.supplierSelect(), '0')");
  await waitUntil('window.__ui.rowCount() === 2', 'the supplier filter to clear', 10000);

  // ── 4 - the category filter ───────────────────────────────────────────────
  section('4 - the category filter');
  const categoryOptions = await js('window.__ui.selectOptions(window.__ui.categorySelect())');
  check('the category dropdown lists the categories', categoryOptions.length >= 3, JSON.stringify(categoryOptions));
  await js(`window.__ui.setValue(window.__ui.categorySelect(), 'Widgets')`);
  await waitUntil('window.__ui.rowCount() === 1', 'the category filter', 10000);
  const byCategory = await js('window.__ui.tableRows()');
  check('the category filter keeps only that category', byCategory.length === 1 && /Widget A/i.test(byCategory[0]), byCategory.join(' | '));
  await js("window.__ui.setValue(window.__ui.categorySelect(), '')");
  await waitUntil('window.__ui.rowCount() === 2', 'the category filter to clear', 10000);

  // ── 5 - the only-below toggle ─────────────────────────────────────────────
  section('5 - the only-below toggle');
  const onlyBelow = await js('window.__ui.onlyBelowCheckbox()');
  check('the only-below checkbox exists', !!onlyBelow);
  check('it starts ticked', (await js("window.__ui.checkboxChecked('below')")) === true);
  await js('window.__ui.onlyBelowCheckbox().click()');
  await waitUntil('window.__ui.rowCount() === 3', 'the healthy row to appear', 10000);
  const allRows = await js('window.__ui.tableRows()');
  check('unticking shows every product', allRows.length === 3, allRows.join(' | '));
  check('the healthy product C is now listed', allRows.some((r) => /Widget C/i.test(r)));
  await js('window.__ui.onlyBelowCheckbox().click()');
  await waitUntil('window.__ui.rowCount() === 2', 'the healthy row to hide again', 10000);
  check('ticking it again hides the healthy product', (await js('window.__ui.rowCount()')) === 2);

  // ── 6 - selecting a row and editing its quantity ──────────────────────────
  section('6 - selecting a row and editing its quantity');
  check('the create button starts disabled', (await js('window.__ui.createOrdersDisabled()')) === true);
  await js('window.__ui.rowCheck(0).click()');
  await sleep(300);
  check('the row is ticked', (await js('window.__ui.rowChecked(0)')) === true);
  check('the create button is enabled now', (await js('window.__ui.createOrdersDisabled()')) === false);
  await js("window.__ui.setValue(window.__ui.rowQty(0), '5')");
  await sleep(400);
  check('the quantity was edited', (await js('window.__ui.rowQtyValue(0)')) === '5', String(await js('window.__ui.rowQtyValue(0)')));
  const summary = await js('window.__ui.text()');
  check('the estimated cost follows the quantity', /1 selected/.test(summary) && /300/.test(summary), summary.match(/\d+ selected[^\n]*/)?.[0] || summary.slice(-200));

  // ── 7 - select all / clear all ────────────────────────────────────────────
  section('7 - select all and clear all');
  await js('window.__ui.headerCheckbox().click()');
  await sleep(400);
  check('select all ticks every flagged row', (await js('window.__ui.rowChecked(0)')) === true && (await js('window.__ui.rowChecked(1)')) === true);
  check('the header checkbox reads as ticked', (await js('window.__ui.headerChecked()')) === true);
  await js('window.__ui.headerCheckbox().click()');
  await sleep(400);
  check('a second click clears the selection', (await js('window.__ui.rowChecked(0)')) === false && (await js('window.__ui.rowChecked(1)')) === false);
  check('the header checkbox reads as clear', (await js('window.__ui.headerChecked()')) === false);
  check('the create button is disabled again', (await js('window.__ui.createOrdersDisabled()')) === true);

  // ── 8 - creating the draft purchase order(s) ──────────────────────────────
  section('8 - creating the draft purchase order(s)');
  await js('window.__ui.rowCheck(0).click()');
  await sleep(300);
  await js("window.__ui.setValue(window.__ui.rowQty(0), '5')");
  await sleep(300);
  await js('window.__ui.createOrdersBtn().click()');
  await waitUntil("window.__ui.okNotice() !== null", 'the created notice', 15000);
  const notice = await js('window.__ui.okNotice()');
  check('the page reports the created order', !!notice && /1/.test(notice), String(notice));
  check('no error notice is shown', (await js('window.__ui.errorNotice()')) === null);

  const draft = db
    .prepare("SELECT id, supplier_id, status FROM purchase_orders WHERE supplier_id = ? ORDER BY id DESC LIMIT 1")
    .get(supplierId);
  check('a purchase order was really written', !!draft, draft ? `#${draft.id}` : 'none');
  check('it is a DRAFT', draft && draft.status === 'draft', draft ? String(draft.status) : 'none');
  const draftLine = draft
    ? db
        .prepare('SELECT product_id, qty FROM purchase_items WHERE purchase_order_id = ?')
        .get(draft.id)
    : null;
  check('the draft carries the edited quantity', draftLine && Number(draftLine.qty) === 5, draftLine ? String(draftLine.qty) : 'none');
  check('the draft carries the right product', draftLine && Number(draftLine.product_id) === productA, draftLine ? String(draftLine.product_id) : 'none');
  await waitUntil('window.__ui.createOrdersDisabled() === true', 'the selection to clear after the create', 10000);
  check('the selection is cleared after the create', (await js('window.__ui.createOrdersDisabled()')) === true);

  // ── 9 - the refresh button ────────────────────────────────────────────────
  section('9 - the refresh button');
  const refreshBtn = await js('window.__ui.refreshBtn()');
  check('the refresh button exists', !!refreshBtn);
  await js('window.__ui.refreshBtn().click()');
  await sleep(1200);
  await waitUntil('window.__ui.rowCount() > 0', 'the refresh to finish', 15000);
  check('the list is back after the refresh', (await js('window.__ui.rowCount()')) >= 1, String(await js('window.__ui.rowCount()')));

  // ── 10 - the CSV export ───────────────────────────────────────────────────
  section('10 - the CSV export');
  const exportBtn = await js('window.__ui.exportBtn()');
  check('the export button exists', !!exportBtn);
  await js('window.__ui.captureCsv()');
  await js('window.__ui.exportBtn().click()');
  await sleep(600);
  const csv = await js('window.__ui.readCsv()');
  check('the export produced a file', typeof csv === 'string' && csv.length > 0, csv ? `${csv.length} chars` : 'none');
  check('the CSV names the columns', !!csv && /Product/i.test(csv.split('\n')[0]), csv ? csv.split('\n')[0] : '');
  check('the CSV carries a suggestion row', !!csv && /Reorder Widget A/.test(csv));
  const suggestedNow = String(await js('window.__ui.rowQtyValue(0)'));
  check('the CSV carries the suggested quantity', !!csv && suggestedNow !== '' && csv.includes(suggestedNow), `suggested=${suggestedNow}`);

  // ── 11 - the owner settings panel ─────────────────────────────────────────
  section('11 - the owner settings panel');
  const settingsInputs = await js('window.__ui.settingsInputs()');
  check('the four settings inputs are on screen', settingsInputs.length === 4, String(settingsInputs.length));
  check('the owner can edit them', (await js('window.__ui.settingsDisabled()')) === false);
  check('no owner-only notice is shown for the owner', (await js('window.__ui.ownerNotice()')) === undefined || (await js('window.__ui.ownerNotice()')) === null);
  await js("window.__ui.setValue(window.__ui.settingsInputs()[0], '45')");
  await sleep(300);
  await js('window.__ui.saveSettingsBtn().click()');
  await waitUntil("window.__ui.okNotice() !== null", 'the settings notice', 15000);
  const savedWindow = db
    .prepare("SELECT value FROM admin_settings WHERE key = 'reorder_window_days'")
    .get();
  check('the new sales window was stored', savedWindow && Number(savedWindow.value) === 45, savedWindow ? String(savedWindow.value) : 'none');

  // the optional branch scope (Phase B, gap 2)
  const scopeBox = await js('window.__ui.scopeCheckbox()');
  check('the branch-scope checkbox is on the settings panel', !!scopeBox);
  check('the branch scope starts OFF', (await js("window.__ui.checkboxChecked('scope')")) === false);
  await js('window.__ui.scopeCheckbox().click()');
  await sleep(300);
  check('the branch scope can be ticked', (await js("window.__ui.checkboxChecked('scope')")) === true);
  await js('window.__ui.saveSettingsBtn().click()');
  await waitUntil("window.__ui.okNotice() !== null", 'the settings notice', 15000);
  const scopeSetting = db
    .prepare("SELECT value FROM admin_settings WHERE key = 'reorder_scope_branch'")
    .get();
  check('the branch scope was stored', scopeSetting && scopeSetting.value === '1', scopeSetting ? String(scopeSetting.value) : 'none');
  const scopeNotice = await js('window.__ui.text()');
  check('the page says the list is branch-scoped', /branch the till is on/i.test(scopeNotice));
  // back to OFF, and the sales window back to the default
  await js('window.__ui.scopeCheckbox().click()');
  await sleep(200);
  await js("window.__ui.setValue(window.__ui.settingsInputs()[0], '30')");
  await sleep(200);
  await js('window.__ui.saveSettingsBtn().click()');
  await sleep(800);
  const scopeOff = db
    .prepare("SELECT value FROM admin_settings WHERE key = 'reorder_scope_branch'")
    .get();
  check('the branch scope was switched off again', scopeOff && scopeOff.value === '0', scopeOff ? String(scopeOff.value) : 'none');

  // the optional warehouse scope (Phase B, gap 2)
  const whBox = await js('window.__ui.scopeWarehouseCheckbox()');
  check('the warehouse-scope checkbox is on the settings panel', !!whBox);
  check('the warehouse scope starts OFF', (await js("window.__ui.checkboxChecked('warehouse')")) === false);
  await js('window.__ui.scopeWarehouseCheckbox().click()');
  await sleep(300);
  await js('window.__ui.saveSettingsBtn().click()');
  await waitUntil("window.__ui.okNotice() !== null", 'the settings notice', 15000);
  const whSetting = db
    .prepare("SELECT value FROM admin_settings WHERE key = 'reorder_scope_warehouse'")
    .get();
  check('the warehouse scope was stored', whSetting && whSetting.value === '1', whSetting ? String(whSetting.value) : 'none');
  await waitUntil('window.__ui.warehouseSelect() !== undefined', 'the warehouse dropdown', 10000);
  const whOptions = await js('window.__ui.selectOptions(window.__ui.warehouseSelect())');
  check('the warehouse dropdown lists the warehouses', whOptions.length >= 2, JSON.stringify(whOptions));
  const stockBefore = (await js('window.__ui.tableRows()'))[0] || '';
  await js(`window.__ui.setValue(window.__ui.warehouseSelect(), '${sideWarehouseId}')`);
  await sleep(1200);
  const stockAfter = (await js('window.__ui.tableRows()'))[0] || '';
  check('the warehouse changes the stock shown', stockBefore !== stockAfter, `${stockBefore} -> ${stockAfter}`);
  check('the side warehouse stock is shown', /RO-A 2 /.test(stockAfter), stockAfter);
  // back to OFF
  await js('window.__ui.scopeWarehouseCheckbox().click()');
  await sleep(200);
  await js('window.__ui.saveSettingsBtn().click()');
  await sleep(900);
  const whOff = db
    .prepare("SELECT value FROM admin_settings WHERE key = 'reorder_scope_warehouse'")
    .get();
  check('the warehouse scope was switched off again', whOff && whOff.value === '0', whOff ? String(whOff.value) : 'none');

  // ── 12 - the keyboard ─────────────────────────────────────────────────────
  section('12 - the keyboard');
  await js('window.__ui.press("Escape")');
  await sleep(200);
  await js('window.__ui.press("Ctrl+F")');
  await sleep(400);
  check('Ctrl+F focuses the search box', (await js('window.__ui.focusedIsSearch()')) === true);

  // ↑/↓ move the highlight inside the table (the list keyboard)
  await js('window.__ui.searchInput().blur()');
  await sleep(200);
  check('the table can take the keyboard focus', (await js('window.__ui.focusList()')) === true);
  await js('window.__ui.press("ArrowDown")');
  await sleep(300);
  const activeIndex = await js('window.__ui.activeRowIndex()');
  check('ArrowDown highlights a row', activeIndex >= 0, `index=${activeIndex}`);
  await js('window.__ui.press("ArrowUp")');
  await sleep(300);
  const activeUp = await js('window.__ui.activeRowIndex()');
  check('ArrowUp moves the highlight up', activeUp < activeIndex, `${activeIndex} -> ${activeUp}`);
  const activeNow = await js('window.__ui.activeRowIndex()');
  await js('window.__ui.press("Enter")');
  await sleep(400);
  check(
    'Enter picks the highlighted row',
    (await js(`window.__ui.rowChecked(${activeNow})`)) === true,
    `index=${activeNow}`
  );

  // ── summary ────────────────────────────────────────────────────────────────
  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.error(`${failures} check(s) FAILED`);
    app.exit(1);
    return;
  }
  console.log('All Reorder UI checks passed.');
  app.exit(0);
}

run().catch((error) => {
  console.error('Reorder UI suite crashed:', error);
  app.exit(1);
});
