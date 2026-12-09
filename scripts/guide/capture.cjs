#!/usr/bin/env node
/**
 * Capture the real Rokar POS renderer for the client guide.
 *
 * Reuses the proven approach of `scripts/capture_screens.js` (the marketing
 * capture): a real Electron BrowserWindow, the real preload and real IPC
 * handlers, a THROWAWAY database seeded with fictional demo data, ready-selector
 * polling before every shutter click and a capped capture retry.
 *
 * Differences from the marketing script:
 *   - fixed 1366x768 viewport at device scale factor 2 (2732x1536 PNGs)
 *   - one PNG per screenshot id declared in `capture_defs.cjs`
 *   - DOM overlays for callouts (never pixel edits)
 *   - every capture records the rendered DOM text so the privacy scan covers
 *     exactly what the screenshot shows
 *   - a 390x844 phone-width Billing + sidebar shot
 *   - failures are recorded as NOT CAPTURED with the real error and the run
 *     continues, so one bad page cannot hide the other 31 screenshots
 *
 * Usage (after `npm run build`):
 *   npx electron scripts/guide/capture.cjs
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { app, BrowserWindow, ipcMain, nativeImage } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const { CAPTURES, VIEWPORT, PHONE_VIEWPORT } = require('./capture_defs.cjs');

const OUT_DIR = path.join(PROJECT_ROOT, 'docs', 'guide', 'img');
const PROOF_DIR = 'E:\\temp\\proof';
const RUN_DIR = path.join(os.tmpdir(), 'rokar-guide-capture');
const DB_PATH = path.join(RUN_DIR, 'guide-demo.db');

const APP_VERSION = require(path.join(PROJECT_ROOT, 'package.json')).version;

// The app remembers the signed-in user in localStorage (the "Remember me" box
// defaults to on). A SHARED Electron userData folder would therefore skip the
// login screen on every run after the first. Use a fresh profile per run so the
// login capture is real and no earlier session leaks into these screenshots.
const USERDATA_DIR = path.join(RUN_DIR, `userdata-${process.pid}`);
fs.mkdirSync(USERDATA_DIR, { recursive: true });
app.setPath('userData', USERDATA_DIR);

// Electron sets app.getAppPath() to the directory of the script, and this script
// lives in scripts/guide — so db.ts would look for scripts/guide/migrations.
// Point it at the repository's real migrations folder before dist/main/db.js is
// loaded (the documented POS_MIGRATIONS_DIR test hook).
process.env.POS_MIGRATIONS_DIR = path.join(PROJECT_ROOT, 'migrations');

// Renderer pixels are 2x the CSS layout, so one PNG is 2732x1536.
app.commandLine.appendSwitch('force-device-scale-factor', '2');
app.commandLine.appendSwitch('disable-gpu-compositing');

let win = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The forced first-run password is generated per run and never written to a
// repo file or the proof. It exists only in this process.
const OWNER_PASSWORD =
  'Guide' + crypto.randomBytes(9).toString('base64url').replace(/[^A-Za-z0-9]/g, '') + '9!';

async function js(expression) {
  if (!win || win.isDestroyed()) throw new Error('capture window is gone');
  return win.webContents.executeJavaScript(expression, true);
}

async function waitFor(expr, desc, timeoutMs = 30000) {
  const started = Date.now();
  let lastErr = null;
  while (Date.now() - started < timeoutMs) {
    try {
      if (await js(expr)) return true;
    } catch (e) {
      lastErr = e;
    }
    await sleep(160);
  }
  throw new Error(`timed out waiting for ${desc}${lastErr ? ` (last eval error: ${lastErr.message})` : ''}`);
}

async function dumpState() {
  return js(`(() => {
    const boxes = Array.from(document.querySelectorAll('.lock-box'));
    const box = boxes[boxes.length - 1];
    return {
      heading: box && box.querySelector('h2') ? box.querySelector('h2').innerText : null,
      modal: !!document.querySelector('.modal-overlay'),
      page: (document.querySelector('.page-header h1') || document.querySelector('.page-head h1') || {}).innerText || null,
      bodyStart: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 240),
    };
  })()`).catch((e) => ({ error: String(e && e.message) }));
}

const HELPERS = `
window.__guideCap = {
  navLabels: () => Array.from(document.querySelectorAll('.sidebar-nav .nav-btn'))
    .map((b) => (b.querySelector('.nav-label') || b).innerText.trim()),
  clickNav: (label) => {
    const want = String(label).trim().toLowerCase();
    const btns = Array.from(document.querySelectorAll('.sidebar-nav .nav-btn'));
    const btn = btns.find((b) => (b.querySelector('.nav-label') || b).innerText.trim().toLowerCase() === want);
    if (!btn) throw new Error('no nav button ' + label + ' (have: ' +
      btns.map((b) => (b.querySelector('.nav-label') || b).innerText.trim()).join(', ') + ')');
    btn.click();
    return true;
  },
  clickText: (text) => {
    const want = String(text).trim().toLowerCase();
    const candidates = Array.from(document.querySelectorAll('button, a, [role="button"]'))
      .filter((el) => el.offsetParent !== null);
    const btn = candidates.find((el) => el.innerText.trim().toLowerCase() === want)
      || candidates.find((el) => el.innerText.trim().toLowerCase().includes(want));
    if (!btn) throw new Error('no visible button containing ' + text);
    btn.click();
    return btn.innerText.trim();
  },
  clickSel: (sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error('no element ' + sel);
    el.click();
    return true;
  },
  typeInto: (selector, value) => {
    const el = document.querySelector(selector);
    if (!el) throw new Error('no input ' + selector);
    el.focus();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return el.value;
  },
  matchIndex: (token) => {
    const t = String(token).toLowerCase();
    const rs = Array.from(document.querySelectorAll('.product-search-dropdown .product-search-result'));
    return rs.findIndex((r) => r.innerText.toLowerCase().includes(t));
  },
  addAt: (i) => {
    const rs = document.querySelectorAll('.product-search-dropdown .product-search-result');
    if (!rs[i]) return false;
    rs[i].click();
    return true;
  },
  cartRows: () => document.querySelectorAll('.cart-row').length,
  press: (key, mods) => {
    const ev = new KeyboardEvent('keydown', Object.assign({ key, code: key.length === 1 ? 'Key' + key.toUpperCase() : key, bubbles: true, cancelable: true }, mods || {}));
    window.dispatchEvent(ev);
    return true;
  }
};
true;
`;

const CART_ITEMS = ['Demo Tea Pack 950g', 'Demo Water 1.5L', 'Demo Chips Salt 40g'];

const EXPECTED_PX = {
  desktop: { width: 2732, height: 1536 },
  phone: { width: 780, height: 1688 },
};

async function ensureHelpers() {
  if (!(await js('!!window.__guideCap').catch(() => false))) await js(HELPERS);
}

/**
 * Put the page back into a neutral, top-of-page state before a screenshot.
 * Clicks nothing inside a control (a synthetic mousedown on the content node
 * closes the Billing customer combobox through its own outside-click listener),
 * clears the till search box and resets the app's scroll container. This is
 * DOM interaction with the real UI, never a paint-time edit.
 */
async function settlePage() {
  await js(`(() => {
    const content = document.querySelector('.content') || document.body;
    for (const type of ['mousedown', 'mouseup', 'click']) {
      content.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 2, clientY: 2 }));
    }
    const search = document.querySelector('.billing-search');
    if (search) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(search, '');
      search.dispatchEvent(new Event('input', { bubbles: true }));
      search.blur();
    }
    for (const el of [document.scrollingElement, content, ...document.querySelectorAll('.page, .billing-row, .billing-top, .table-wrap')]) {
      if (el && typeof el.scrollTop === 'number') el.scrollTop = 0;
    }
    window.scrollTo(0, 0);
    return true;
  })()`);
  await sleep(350);
}

/**
 * Electron's frameless window on Windows inflates `setContentSize()` by the
 * invisible resize border (12x6 here): asking for 1366x768 produced a 1378x774
 * viewport and a 2756x1548 PNG. Measure the inflation and compensate so every
 * desktop shot is exactly 1366x768 CSS at dsf 2, and the phone shot 390x844.
 */
async function setExactContentSize(width, height) {
  const [sw, sh] = win.getContentSize();
  if (sw === width && sh === height) return;
  let reqW = Math.max(200, width - 12);
  let reqH = Math.max(150, height - 6);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    win.setContentSize(reqW, reqH);
    await sleep(350);
    const [cw, ch] = win.getContentSize();
    if (cw === width && ch === height) return;
    const inflateW = cw - reqW;
    const inflateH = ch - reqH;
    if (inflateW === 0 && inflateH === 0) break;
    reqW = Math.max(200, width - inflateW);
    reqH = Math.max(150, height - inflateH);
  }
  const [cw, ch] = win.getContentSize();
  throw new Error(`could not set an exact ${width}x${height} content size (got ${cw}x${ch})`);
}

async function setLoginField(i, value) {
  return js(`(() => {
    const boxes = Array.from(document.querySelectorAll('.lock-box'));
    const box = boxes[boxes.length - 1];
    const el = box.querySelectorAll('input')[${i}];
    if (!el) throw new Error('login input ${i} not found');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
}

async function clickLoginText(label) {
  return js(`(() => {
    const boxes = Array.from(document.querySelectorAll('.lock-box'));
    const box = boxes[boxes.length - 1];
    const btn = Array.from(box.querySelectorAll('button'))
      .find((b) => b.innerText.trim().toLowerCase().includes(${JSON.stringify(label.toLowerCase())}));
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
}

const forcedModalVisible = `(() => {
  const boxes = Array.from(document.querySelectorAll('.lock-box'));
  const box = boxes[boxes.length - 1];
  const h = box && box.querySelector('h2');
  return !!(h && h.innerText.toLowerCase().includes('owner password'));
})()`;

const appReady = `!!document.querySelector('.app-shell') && !document.querySelector('.lock-box')`;

/** Sign in; handles the forced first-run password only when it is really up. */
async function signIn(defaultActive) {
  await ensureHelpers();
  if (await js(appReady)) return false;
  await waitFor("!!document.querySelector('.lock-box')", 'the login screen', 30000);

  await setLoginField(0, 'admin');
  await setLoginField(1, defaultActive ? 'admin123' : OWNER_PASSWORD);
  await clickLoginText('login');

  await waitFor(`(${appReady}) || (${forcedModalVisible})`, 'the app shell or the forced password screen', 30000);

  if (!defaultActive && (await js(forcedModalVisible))) {
    throw new Error('the app still shows the first-run password screen, but the default password was already replaced');
  }

  if (await js(forcedModalVisible)) {
    await setLoginField(0, OWNER_PASSWORD);
    await setLoginField(1, OWNER_PASSWORD);
    await clickLoginText('save');
    await waitFor(appReady, 'the forced password screen to close', 30000);
  }

  await ensureHelpers();
  await waitFor(appReady, 'the app shell', 30000);
  return true;
}

async function fillCart() {
  // Start from an empty bill so a retry can never stack a previous cart.
  await js("window.__guideCap.clickText('New (F5)')").catch(() => undefined);
  await sleep(350);
  for (const query of CART_ITEMS) {
    await js(`window.__guideCap.typeInto('.billing-search', ${JSON.stringify(query)})`);
    const started = Date.now();
    let idx = -1;
    while (Date.now() - started < 12000) {
      idx = await js(`window.__guideCap.matchIndex(${JSON.stringify(query)})`);
      if (idx >= 0) break;
      await sleep(200);
    }
    if (idx < 0) throw new Error(`no billing search result for "${query}"`);
    await js(`window.__guideCap.addAt(${idx})`);
    await sleep(650);
  }
  const rows = await js('window.__guideCap.cartRows()');
  if (rows < 3) throw new Error(`cart only has ${rows} row(s) after adding ${CART_ITEMS.length} different products`);
}

async function runSteps(steps) {
  for (const step of steps || []) {
    if (step.nav) {
      await js(`window.__guideCap.clickNav(${JSON.stringify(step.nav)})`);
      await sleep(450);
    } else if (step.clickText) {
      const clicked = await js(`window.__guideCap.clickText(${JSON.stringify(step.clickText)})`);
      if (!clicked) throw new Error(`could not click "${step.clickText}"`);
      await sleep(450);
    } else if (step.clickSel) {
      await js(`window.__guideCap.clickSel(${JSON.stringify(step.clickSel)})`);
      await sleep(450);
    } else if (step.fillCart) {
      await fillCart();
    } else if (step.key) {
      if (step.key === 'F1') await js(`window.__guideCap.press('F1')`);
      else if (step.key === 'Ctrl+K') await js(`window.__guideCap.press('k', { ctrlKey: true })`);
      else if (step.key === 'Escape') await js(`window.__guideCap.press('Escape')`);
      else throw new Error(`unknown key ${step.key}`);
      await sleep(450);
    } else if (step.wait) {
      await waitFor(step.wait, 'a step condition', 15000);
    } else if (step.sleep) {
      await sleep(step.sleep);
    }
  }
}

/** Numbered callouts drawn as DOM overlays. Returns which ones were found. */
async function addCallouts(callouts) {
  if (!callouts || !callouts.length) return [];
  return js(`(() => {
    document.querySelectorAll('.__guide_callout').forEach((e) => e.remove());
    const out = [];
    for (const c of ${JSON.stringify(callouts)}) {
      let el = null;
      if (c.selector) el = document.querySelector(c.selector);
      if (!el && c.text) {
        const want = String(c.text).toLowerCase();
        el = Array.from(document.querySelectorAll('button, a, [role="button"]'))
          .find((b) => b.offsetParent !== null && b.innerText.trim().toLowerCase().includes(want)) || null;
      }
      if (!el) { out.push({ n: c.n, ok: false }); continue; }
      const r0 = el.getBoundingClientRect();
      if (r0.top < 0 || r0.bottom > window.innerHeight || r0.left < 0 || r0.right > window.innerWidth) {
        el.scrollIntoView({ block: 'center', inline: 'center' });
      }
      const r = el.getBoundingClientRect();
      const box = document.createElement('div');
      box.className = '__guide_callout';
      box.style.cssText = 'position:fixed;left:' + (r.left - 4) + 'px;top:' + (r.top - 4) +
        'px;width:' + (r.width + 8) + 'px;height:' + (r.height + 8) +
        'px;border:3px solid #e11d48;border-radius:8px;box-shadow:0 0 0 4px rgba(225,29,72,.18);z-index:2147483646;pointer-events:none;';
      const badge = document.createElement('div');
      badge.textContent = String(c.n);
      badge.style.cssText = 'position:absolute;left:-14px;top:-14px;width:26px;height:26px;border-radius:50%;background:#e11d48;color:#fff;font:700 14px/26px Arial;text-align:center;box-shadow:0 2px 6px rgba(0,0,0,.35)';
      box.appendChild(badge);
      document.body.appendChild(box);
      out.push({ n: c.n, ok: true, rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } });
    }
    return out;
  })()`);
}

async function removeCallouts() {
  await js("document.querySelectorAll('.__guide_callout').forEach((e) => e.remove())").catch(() => undefined);
}

function looksRendered(image) {
  const { width, height } = image.getSize();
  const bgra = image.toBitmap();
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  let dark = 0;
  const GX = 16;
  const GY = 12;
  const cell = new Float64Array(GX * GY);
  const cellN = new Float64Array(GX * GY);
  for (let y = 0; y < height; y += 1) {
    const gy = Math.min(GY - 1, Math.floor((y / height) * GY));
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const lum = 0.2126 * bgra[i + 2] + 0.7152 * bgra[i + 1] + 0.0722 * bgra[i];
      const gx = Math.min(GX - 1, Math.floor((x / width) * GX));
      const c = gy * GX + gx;
      cell[c] += lum;
      cellN[c] += 1;
      if ((x + y) % 13 === 0) {
        sum += lum;
        sumSq += lum * lum;
        n += 1;
        if (lum < 100) dark += 1;
      }
    }
  }
  const mean = sum / n;
  const sd = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
  const darkPct = (dark / n) * 100;
  let sig = '';
  for (let c = 0; c < cell.length; c += 1) {
    const v = cellN[c] ? cell[c] / cellN[c] : 0;
    sig += Math.min(9, Math.floor(v / 26)).toString(36);
  }
  // The login screen sits on the dark default wallpaper (~81% dark pixels), so
  // brightness is NOT a blank-screen signal. An unpainted compositor frame is
  // UNIFORM (sd ~0) — a real screen, light or dark, has contrast somewhere.
  return { ok: sd > 15, mean, sd, darkPct, sig };
}

async function captureVerified(label, attempts = 5) {
  let last = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    await sleep(attempt === 1 ? 1200 : 900);
    let image;
    try {
      // First shutter warms the compositor; the second is the one we keep. A
      // shared/occluded window can hand back a stale frame otherwise.
      await win.webContents.capturePage().catch(() => undefined);
      await sleep(250);
      image = await win.webContents.capturePage();
    } catch (e) {
      last = `${e && e.name}: ${e && e.message}`;
      win.webContents.invalidate();
      await sleep(1100);
      continue;
    }
    const size = image.getSize();
    if (!size.width || !size.height) {
      last = `empty image ${size.width}x${size.height}`;
      await sleep(1000);
      continue;
    }
    const check = looksRendered(image);
    if (check.ok) return { image, size, check };
    last = `unpainted (mean ${check.mean.toFixed(0)}, sd ${check.sd.toFixed(0)}, dark ${check.darkPct.toFixed(0)}%)`;
    win.webContents.invalidate();
    win.setBackgroundColor('#ffffff');
    await sleep(1100);
  }
  throw new Error(`${label}: gave up after ${attempts} attempts — last problem was ${last}`);
}

/**
 * Close an open modal/help/palette so the next screenshot is clean. Uses only
 * real UI paths (Escape / the visible Cancel button); falls back to a reload.
 */
async function closeOverlays(defaultActive) {
  await js("window.__guideCap.press('Escape')").catch(() => undefined);
  await sleep(350);
  await js(`(() => {
    const btns = Array.from(document.querySelectorAll('.modal-overlay button'));
    const cancel = btns.find((b) => b.innerText.trim().toLowerCase() === 'cancel');
    if (cancel) cancel.click();
    return !!cancel;
  })()`).catch(() => undefined);
  await sleep(500);
  const open = () =>
    js(`!!document.querySelector('.modal-overlay') || !!document.querySelector('.kb-help') || !!document.querySelector('.command-palette')`);
  if (!(await open())) return;

  // Click the shared dialog's own X if the Cancel path was not present.
  await js(`(() => {
    const b = document.querySelector('.modal-overlay .modal-header button[title*="Close"], .modal-overlay .modal-header button[aria-label*="Close"]');
    if (b) { b.click(); return true; }
    const any = document.querySelector('.modal-overlay .modal-header button:last-child');
    if (any) { any.click(); return true; }
    return false;
  })()`).catch(() => undefined);
  await sleep(600);
  if (!(await open())) return;

  // Last resort: reload the renderer and sign back in. Helpers are wiped by a
  // reload, so ensureHelpers() runs again inside signIn().
  await win.webContents.reload();
  await waitFor("!!document.querySelector('.lock-box') || (" + appReady + ")", 'the renderer after reload', 30000);
  await signIn(defaultActive);
  await ensureHelpers();
}

const FORBIDDEN_LITERALS = [
  'Faqirwali',
  'Haroonabad',
  'Chishtian',
  'Dharanwala',
  'Al Baghdad',
  '03001234567',
  '03706863313',
  'Come again soon',
  'Thank you! Visit again',
  'SOFTWARE BY',
];

const SEED_PHONES = new Set([
  '0300-0000000',
  '0300-0000001',
  '0300-0000002',
  '0300-0000003',
  '0300-0000004',
  '0300-0000005',
  '0300-0000006',
  '0300-0000010',
  '0300-0000011',
]);

function scanText(text) {
  const hits = [];
  for (const literal of FORBIDDEN_LITERALS) {
    if (text.toLowerCase().includes(literal.toLowerCase())) hits.push(`literal: ${literal}`);
  }
  for (const secret of ['admin123', OWNER_PASSWORD]) {
    if (secret && text.includes(secret)) hits.push('secret value (demo login password)');
  }
  const phones = text.match(/\b03\d{2}[- ]?\d{7}\b/g) || [];
  for (const p of phones) {
    const norm = p.replace(/\s+/g, '-');
    if (!SEED_PHONES.has(norm)) hits.push(`phone: ${p}`);
  }
  return [...new Set(hits)];
}

function pngHash(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function run() {
  console.log('=== Rokar POS — client guide capture ===');
  console.log(`   app: v${APP_VERSION}`);
  console.log(`   out: ${OUT_DIR}`);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(PROOF_DIR, { recursive: true });
  fs.mkdirSync(RUN_DIR, { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.rmSync(DB_PATH + suffix, { force: true });
    } catch {
      /* ignore */
    }
  }
  process.env.POS_DB_PATH = DB_PATH;

  console.log('\n── seeding the demo database (fresh temp file) ──');
  const { seedGuideDemo } = require('./seed_demo.cjs');
  const seeded = await seedGuideDemo();
  console.log(`   ${seeded.products} products, ${seeded.customers} customers, ${seeded.sales} sales, shop "${seeded.shop}"`);

  const { initDatabase } = require(path.join(PROJECT_ROOT, 'dist', 'main', 'db.js'));
  const { registerIpcHandlers } = require(path.join(PROJECT_ROOT, 'dist', 'main', 'ipc.js'));
  const authSvc = require(path.join(PROJECT_ROOT, 'dist', 'main', 'services', 'auth.js'));
  await initDatabase();
  registerIpcHandlers();

  // Bootstrap channels the real main process registers outside ipc.ts.
  ipcMain.handle('app:get-version', () => APP_VERSION);
  ipcMain.handle('app:quit', () => true);
  ipcMain.handle('updater:getState', () => 'idle');
  ipcMain.handle('updater:check', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('updater:install', () => true);
  ipcMain.handle('licensing:activate', () => ({ ok: false, message: 'stub' }));
  ipcMain.handle('licensing:check', () => ({ valid: true, activated: true }));
  // Settings asks for the trial on mount; a non-trial answer hides the panel.
  ipcMain.handle('licensing:trialStatus', () => ({ isTrial: false, active: false }));

  const defaultActive = authSvc.defaultPasswordActive();

  console.log('\n── window ──');
  win = new BrowserWindow({
    // On-screen and always-on-top: an off-screen window is treated as occluded
    // by Windows, and capturePage() can silently return a stale frame (the
    // test:ui suite documents the same trap).
    x: 0,
    y: 0,
    width: VIEWPORT.width,
    height: VIEWPORT.height,
    useContentSize: true,
    show: true,
    frame: false,
    alwaysOnTop: true,
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(PROJECT_ROOT, 'dist', 'preload', 'preload.js'),
      backgroundThrottling: false,
    },
  });
  await win.loadFile(path.join(PROJECT_ROOT, 'dist', 'renderer', 'index.html'));
  await js(HELPERS);
  await setExactContentSize(VIEWPORT.width, VIEWPORT.height);
  const got = win.getContentSize();
  console.log(`   content ${got[0]}x${got[1]} CSS px, zoom ${win.webContents.getZoomFactor() || 1}`);

  const records = [];
  const sigs = new Map();
  const loginShot = CAPTURES.find((c) => c.stage === 'login');

  if (loginShot) {
    console.log(`\n── ${loginShot.id} (before sign-in) ──`);
    fs.rmSync(path.join(OUT_DIR, `${loginShot.id}.NOT_CAPTURED.txt`), { force: true });
    try {
      await setExactContentSize(VIEWPORT.width, VIEWPORT.height);
      await waitFor(loginShot.ready, 'the login screen', 30000);
      await sleep(800);
      const { image, size, check } = await captureVerified(loginShot.id);
      if (size.width !== EXPECTED_PX.desktop.width || size.height !== EXPECTED_PX.desktop.height) {
        throw new Error(`PNG is ${size.width}x${size.height}, expected ${EXPECTED_PX.desktop.width}x${EXPECTED_PX.desktop.height}`);
      }
      const buf = image.toPNG();
      const file = path.join(OUT_DIR, loginShot.file);
      fs.writeFileSync(file, buf);
      const domText = await js('document.body.innerText');
      records.push({
        id: loginShot.id,
        file: loginShot.file,
        title: loginShot.title,
        status: 'captured',
        width: size.width,
        height: size.height,
        bytes: buf.length,
        sha256: pngHash(buf),
        signature: check.sig,
        callouts: [],
        domText,
        forbidden: scanText(domText),
      });
      sigs.set(check.sig, loginShot.id);
      console.log(`   ${size.width}x${size.height}  ${Math.round(buf.length / 1024)} KB`);
    } catch (e) {
      console.log(`   !! NOT CAPTURED: ${e.message}`);
      records.push({ id: loginShot.id, file: loginShot.file, title: loginShot.title, status: 'not_captured', error: e.message });
    }
  }

  console.log('\n── signing in ──');
  await signIn(defaultActive);
  console.log('   inside the app');
  await ensureHelpers();

  const isModal = (c) =>
    (c.steps || []).some((s) => s.key === 'F1' || s.key === 'Ctrl+K' || s.clickText || s.clickSel);
  const order = CAPTURES.filter((c) => c.stage !== 'login').sort((a, b) => {
    const rank = (c) => (c.stage === 'phone' ? 3 : isModal(c) ? 2 : 1);
    return rank(a) - rank(b) || a.id.localeCompare(b.id);
  });

  console.log('\n── capturing ──');
  for (const cap of order) {
    console.log(`\n── ${cap.id} — ${cap.title} ──`);
    const record = {
      id: cap.id,
      file: cap.file,
      title: cap.title,
      status: 'not_started',
      chapter: cap.id.match(/^ch\d/)?.[0] ?? null,
    };
    fs.rmSync(path.join(OUT_DIR, `${cap.id}.NOT_CAPTURED.txt`), { force: true });
    try {
      await ensureHelpers();

      if (cap.stage === 'phone') {
        await setExactContentSize(PHONE_VIEWPORT.width, PHONE_VIEWPORT.height);
        await sleep(500);
      } else {
        await setExactContentSize(VIEWPORT.width, VIEWPORT.height);
      }

      await runSteps(cap.steps);
      await waitFor(cap.ready, `${cap.id} to finish rendering`, 30000);
      await sleep(500);
      await settlePage();

      const calloutResult = cap.callouts && cap.callouts.length ? await addCallouts(cap.callouts) : [];
      const missing = calloutResult.filter((c) => !c.ok).map((c) => c.n);
      if (missing.length) console.log(`   (callout target missing for step ${missing.join(', ')})`);

      let shot = null;
      for (let attempt = 1; attempt <= 3 && !shot; attempt += 1) {
        const captured = await captureVerified(cap.id);
        const clash = sigs.get(captured.check.sig);
        if (clash) {
          console.log(`   (${cap.id}: identical to ${clash} — repaint, retrying)`);
          await sleep(1800);
          continue;
        }
        shot = captured;
        sigs.set(captured.check.sig, cap.id);
      }
      if (!shot) throw new Error('kept producing an image identical to another screenshot');

      const { image, size } = shot;
      const expected = cap.stage === 'phone' ? EXPECTED_PX.phone : EXPECTED_PX.desktop;
      if (size.width !== expected.width || size.height !== expected.height) {
        throw new Error(`PNG is ${size.width}x${size.height}, expected ${expected.width}x${expected.height}`);
      }
      const buf = image.toPNG();
      if (buf.length < 5 * 1024) throw new Error(`PNG is only ${buf.length} bytes`);
      const file = path.join(OUT_DIR, cap.file);
      fs.writeFileSync(file, buf);

      const domText = await js('document.body.innerText');
      record.status = 'captured';
      record.width = size.width;
      record.height = size.height;
      record.bytes = buf.length;
      record.sha256 = pngHash(buf);
      record.signature = shot.check.sig;
      record.callouts = calloutResult;
      record.calloutsMissing = missing;
      record.domText = domText.slice(0, 40000);
      record.forbidden = scanText(domText);
      console.log(`   ${size.width}x${size.height}  ${Math.round(buf.length / 1024)} KB  sha ${record.sha256.slice(0, 12)}`);
      if (missing.length) console.log(`   callouts drawn: ${calloutResult.filter((c) => c.ok).map((c) => c.n).join(', ') || 'none'}`);

      await removeCallouts();
    } catch (e) {
      console.log(`   !! NOT CAPTURED: ${e && e.message}`);
      record.status = 'not_captured';
      record.error = e && e.message ? e.message : String(e);
      record.state = await dumpState();
      await removeCallouts();
      fs.writeFileSync(
        path.join(OUT_DIR, `${cap.id}.NOT_CAPTURED.txt`),
        `NOT CAPTURED: ${cap.id}\nReason: ${record.error}\nPage state: ${JSON.stringify(record.state, null, 2)}\nCaptured at: ${new Date().toISOString()}\n`,
      );
    }
    records.push(record);

    // Every shot leaves the app in a clean state for the next one.
    try {
      await closeOverlays(defaultActive);
    } catch (e) {
      console.log(`   (cleanup problem: ${e.message})`);
    }
  }

  // Restore the desktop size before closing.
  try {
    await setExactContentSize(VIEWPORT.width, VIEWPORT.height);
  } catch {
    /* window may be gone */
  }

  const captured = records.filter((r) => r.status === 'captured');
  const missing = records.filter((r) => r.status !== 'captured');
  const forbidden = records.filter((r) => r.forbidden && r.forbidden.length);
  const manifest = {
    schemaVersion: 1,
    generator: 'scripts/guide/capture.cjs',
    source: 'real Electron renderer, real IPC, throwaway demo database',
    app: 'Rokar POS',
    version: APP_VERSION,
    generatedAt: new Date().toISOString(),
    shop: seeded.shop,
    sampleData: true,
    seed: { ...seeded, productIds: undefined, customerIds: undefined },
    capture: {
      desktop: { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 2 },
      phone: { width: PHONE_VIEWPORT.width, height: PHONE_VIEWPORT.height, deviceScaleFactor: 2 },
      method: 'Electron BrowserWindow.webContents.capturePage()',
      overlays: 'DOM callouts (numbered badges), removed after each capture',
    },
    counts: { declared: CAPTURES.length, captured: captured.length, notCaptured: missing.length },
    forbiddenScan: {
      rule: 'no real shop identity literals, no secret values, no non-demo phone numbers in the captured DOM text',
      hits: forbidden.map((r) => ({ id: r.id, hits: r.forbidden })),
    },
    shots: records.map((r) => ({
      id: r.id,
      file: r.file,
      title: r.title,
      status: r.status,
      width: r.width,
      height: r.height,
      bytes: r.bytes,
      sha256: r.sha256,
      signature: r.signature,
      callouts: r.callouts,
      calloutsMissing: r.calloutsMissing,
      error: r.error,
      state: r.state,
      domText: r.domText,
      forbidden: r.forbidden,
    })),
  };

  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  const summary = [
    `Client guide capture — ${new Date().toISOString()}`,
    `App: Rokar POS v${APP_VERSION}`,
    `Shop (fictional): ${seeded.shop}`,
    `Declared: ${CAPTURES.length}  Captured: ${captured.length}  NOT CAPTURED: ${missing.length}`,
    `Forbidden-scan hits: ${forbidden.length}`,
    '',
    ...records.map((r) =>
      r.status === 'captured'
        ? `OK   ${r.id.padEnd(26)} ${r.width}x${r.height} ${String(Math.round(r.bytes / 1024)).padStart(5)}KB  ${r.file}${r.calloutsMissing && r.calloutsMissing.length ? `  callout-missing:${r.calloutsMissing.join(',')}` : ''}`
        : `MISS ${r.id.padEnd(26)} ${r.error}`,
    ),
  ].join('\n');
  fs.writeFileSync(path.join(PROOF_DIR, 'item2_capture_summary.txt'), summary + '\n');
  console.log('\n' + summary);

  if (forbidden.length) {
    console.error('\nFORBIDDEN CONTENT IN CAPTURED DOM TEXT — refusing to call this a pass.');
    app.exit(1);
    return;
  }
  if (missing.length) {
    console.error(`\n${missing.length} screenshot(s) NOT CAPTURED — see docs/guide/img/manifest.json`);
    app.exit(1);
    return;
  }
  console.log(`\nALL CAPTURED: ${captured.length}/${CAPTURES.length}`);
  app.exit(0);
}

app.whenReady()
  .then(run)
  .catch((e) => {
    console.error('\ncapture FAILED:', e && e.stack ? e.stack : e);
    app.exit(1);
  });
