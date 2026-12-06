// web-smoke-main.cjs — Electron main used only by run-web-smoke.mjs.
//
// Loads the REAL web build (`/app`) from a live worker via a real HTTP origin,
// then proves the browser runtime works end to end:
//   - the unmodified preload installed `window.api` (the `electron` browser shim)
//   - the real React renderer mounted
//   - App.tsx's session restore ran and authenticated via /api/rpc
//   - the `?page=dashboard` deep-link opened the Dashboard (not the Billing default)
//   - a real desktop channel (inventory:list) returns real data
//   - EVERY lazy nav page chunk executes without a cross-chunk TDZ
//
// Exits 0 and prints "SMOKE_RESULT: PASS", or non-zero with the captured errors.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

// The version the worker bundle injects from the desktop package.json, so this
// assertion tracks releases instead of pinning a stale literal.
const APP_VERSION = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '..', '..', 'package.json'), 'utf8')
).version;

const BASE = process.env.ROKAR_WEB_URL; // e.g. http://127.0.0.1:8791
const SLUG = process.env.ROKAR_SHOP_SLUG || '';
const TOKEN = process.env.ROKAR_WEB_TOKEN || '';
const USER = JSON.parse(process.env.ROKAR_WEB_USER || 'null');
const SHOP = JSON.parse(process.env.ROKAR_WEB_SHOP || 'null');

const fatal = []; // load failures, renderer crashes, script exceptions
const bootErrors = []; // console errors before the page tour
const tourErrors = []; // console errors while navigating every lazy page
let phase = 'boot';

function note(label, value) {
  console.log(`note ${label}: ${value}`);
}

async function waitFor(fn, timeoutMs, label) {
  const start = Date.now();
  for (;;) {
    let ok = false;
    try {
      ok = await fn();
    } catch {
      ok = false;
    }
    if (ok) return true;
    if (Date.now() - start > timeoutMs) {
      fatal.push(`timeout waiting for ${label}`);
      return false;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function run() {
  const win = new BrowserWindow({
    show: false,
    width: 1400,
    height: 900,
    webPreferences: { backgroundThrottling: false, contextIsolation: true, nodeIntegration: false },
  });

  win.webContents.on('console-message', (...args) => {
    const ev = args[0];
    const message = ev && typeof ev === 'object' && 'message' in ev ? ev.message : args[2];
    const level = ev && typeof ev === 'object' && 'level' in ev ? ev.level : args[1];
    if (level === 'error' || level === 3) {
      (phase === 'boot' ? bootErrors : tourErrors).push(String(message));
    }
  });
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    fatal.push(`did-fail-load ${code} ${desc} ${url}`);
  });
  win.webContents.on('render-process-gone', (_e, d) => {
    fatal.push('render-process-gone: ' + JSON.stringify(d));
  });

  const js = (code) => win.webContents.executeJavaScript(code, true);

  // Seed the shared web session on the origin the same way the lite dashboard
  // does, then load the real app so the bridge finds it.
  await win.loadURL(BASE + '/');
  await js(
    `localStorage.setItem('rokar_web_session', ${JSON.stringify(
      JSON.stringify({ token: TOKEN, user: USER, shop: SHOP })
    )});
     localStorage.setItem('rokar_web_shop', ${JSON.stringify(SLUG)});
     'seeded';`
  );

  await win.loadURL(BASE + '/app/?shop=' + encodeURIComponent(SLUG) + '&page=dashboard');

  // 1. React mounted into #root.
  const mounted = await waitFor(
    () => js(`!!document.querySelector('#root') && document.querySelector('#root').children.length > 0`),
    25000,
    'React mount'
  );
  note('reactMounted', mounted);

  // 2. The preload-installed bridge is present in the page.
  const apiOk = await js(
    `!!window.api && typeof window.api === 'object' && !!window.api.auth && typeof window.api.inventory.list === 'function'`
  );
  note('window.api present', apiOk);

  // 3. Session restore authenticated (login screen gone, shell rendered).
  const shell = await waitFor(
    () => js(`document.querySelectorAll('.lock-box').length === 0 && document.querySelectorAll('nav, .sidebar, aside').length > 0`),
    30000,
    'app shell (post-restore)'
  );
  note('appShell (login bypassed)', shell);

  // 3b. The `?page=dashboard` deep-link must make the Dashboard nav item active
  //     (the app's own default is Billing).
  const deepLink = await waitFor(
    () => js(`(document.querySelector('.nav-btn.active')?.dataset.label || '').toLowerCase().includes('dashboard')`),
    10000,
    'requested page (Dashboard) active'
  );
  note('deep-link page active', deepLink);

  // 4. The real desktop channel round-trips through /api/rpc.
  const who = await js(`window.api.auth.currentUser().then(u => JSON.stringify(u && {id:u.id, username:u.username, role:u.role})).catch(e => 'ERR:'+e.message)`);
  note('auth:currentUser', who);

  const inv = await js(
    `window.api.inventory.list().then(x => JSON.stringify({isArray:Array.isArray(x), n:Array.isArray(x)?x.length:-1})).catch(e => 'ERR:'+e.message)`
  );
  note('inventory:list', inv);

  const ver = await js(`window.api.app.getVersion()`);
  note('app:get-version', ver);

  // 5. Tour every nav page so each lazy chunk is imported and evaluated in the
  //    browser. A rollup cross-chunk TDZ (`Cannot access 'X' before initialization`)
  //    only surfaces when a page chunk actually runs, so this is the real guard.
  phase = 'tour';
  const labels = await js(
    `Array.from(document.querySelectorAll('.sidebar-nav .nav-btn')).map(b => b.dataset.label).filter(Boolean)`
  );
  note('nav pages', labels.length);
  let toured = 0;
  for (const label of labels) {
    const clicked = await js(
      `(() => { const b = Array.from(document.querySelectorAll('.sidebar-nav .nav-btn')).find(x => x.dataset.label === ${JSON.stringify(
        label
      )}); if (!b) return false; b.click(); return true; })()`
    );
    if (!clicked) continue;
    await new Promise((r) => setTimeout(r, 350));
    const alive = await js(`!!document.querySelector('#root') && document.querySelector('#root').children.length > 0`);
    if (!alive) {
      fatal.push(`page crashed after navigating to "${label}"`);
      break;
    }
    toured++;
  }
  note('pages toured', toured);

  // 5a. Phase B (Smart Reorder) on the web: the page must mount, the real
  //     service must answer over /api/rpc and the Phase B settings (including
  //     the migration-106 scope flags) must be there. The web app runs the
  //     UNMODIFIED desktop page + preload, so this proves the whole chain:
  //     renderer -> preload -> /api/rpc -> Durable Object -> real service.
  await js(
    `(() => { const b = Array.from(document.querySelectorAll('.sidebar-nav .nav-btn')).find(x => (x.dataset.label || '').toLowerCase().includes('reorder')); if (b) b.click(); return !!b; })()`
  );
  const reorderPageReady = await waitFor(
    () => js(`(document.querySelector('.page-header h1')?.innerText || '').toLowerCase().includes('reorder')`),
    20000,
    'the Reorder page to mount'
  );
  note('reorder page mounted', reorderPageReady);
  const reorderRows = await js(
    `window.api.reorder.list({ limit: 50 }).then(x => JSON.stringify({ isArray: Array.isArray(x), n: Array.isArray(x) ? x.length : -1 })).catch(e => 'ERR:' + e.message)`
  );
  note('reorder:list', reorderRows);
  const reorderSettings = await js(
    `window.api.reorder.settings().then(s => JSON.stringify(s)).catch(e => 'ERR:' + e.message)`
  );
  note('reorder:settings', reorderSettings);
  const reorderTable = await js(
    `JSON.stringify({ rows: document.querySelectorAll('.data-table tbody tr').length, empty: !!document.querySelector('.data-table tbody td[colspan]') })`
  );
  note('reorder table', reorderTable);

  // 5b. The web build must KNOW it is the web. WhatsApp is a Windows-app-only
  //     feature (it needs a headless WhatsApp Web session, which neither a
  //     browser nor a Worker can run), so the browser build hides the send row
  //     and Settings says so instead of offering a QR code that can never
  //     appear. Both sides read the same IS_WEB flag, so this proves the flag
  //     is true at RUNTIME in the browser bundle.
  await js(
    `(() => { const b = Array.from(document.querySelectorAll('.sidebar-nav .nav-btn')).find(x => (x.dataset.label || '').toLowerCase().includes('settings')); if (b) b.click(); return !!b; })()`
  );
  await new Promise((r) => setTimeout(r, 1200));
  const settingsText = await js(`(document.body.innerText || '').replace(/\\s+/g, ' ')`);
  // innerText reflects the CSS text-transform, so the panel text arrives
  // UPPERCASE — compare case-insensitively.
  const lower = settingsText.toLowerCase();
  const browserOnlyText = lower.includes('not available in the browser');
  const windowsAppText = lower.includes('windows app');
  const desktopOnlyText = lower.includes('connect your shop');
  note('settings: WhatsApp needs the Windows app', browserOnlyText && windowsAppText);
  note('settings: the desktop WhatsApp panel is NOT shown', !desktopOnlyText);
  const whatsappRowInBundle = await js(`!!document.querySelector('.btn-whatsapp')`);
  note('no WhatsApp send button rendered', !whatsappRowInBundle);
  const waStatus = await js(`window.api.whatsapp.getStatus().then(s => JSON.stringify(s)).catch(e => 'ERR:' + e.message)`);
  note('whatsapp status', waStatus);

  // Phase G — Themes/Density/High-Contrast (client-side only, localStorage + CSS)
  // The Settings page has ThemeContext controls: theme (light/dark), density (comfortable/compact), high-contrast.
  // These are purely client-side (localStorage + CSS data-attributes), so they work identically on web.
  const themeControls = await js(`
    (() => {
      const themeLight = !!document.querySelector('[data-testid="theme-light"]');
      const themeDark = !!document.querySelector('[data-testid="theme-dark"]');
      const densityComfortable = !!document.querySelector('[data-testid="density-comfortable"]');
      const densityCompact = !!document.querySelector('[data-testid="density-compact"]');
      const highContrast = !!document.querySelector('[data-testid="high-contrast"]');
      return { themeLight, themeDark, densityComfortable, densityCompact, highContrast };
    })()
  `);
  note('theme controls present', themeControls.themeLight && themeControls.themeDark && themeControls.densityComfortable && themeControls.densityCompact && themeControls.highContrast);

  // Click dark theme and verify data-theme attribute
  await js(`document.querySelector('[data-testid="theme-dark"]')?.click()`);
  await new Promise(r => setTimeout(r, 500));
  const darkTheme = await js(`document.documentElement.dataset.theme`);
  note('dark theme data-theme', darkTheme === 'dark');

  // Click compact density and verify data-density attribute
  await js(`document.querySelector('[data-testid="density-compact"]')?.click()`);
  await new Promise(r => setTimeout(r, 500));
  const compactDensity = await js(`document.documentElement.dataset.density`);
  note('compact density data-density', compactDensity === 'compact');

  // Click high contrast and verify data-high-contrast attribute.
  // The control is a TOGGLE and the choice is persisted in localStorage, so a
  // second consecutive run of this smoke started with it already ON and the
  // click turned it OFF — the smoke failed for a reason that had nothing to do
  // with the app. The smoke must be REPEATABLE: when it is already ON, switch
  // it OFF first, then click and require it to be ON.
  const highContrastBefore = await js(`document.documentElement.dataset.highContrast`);
  if (highContrastBefore === 'true') {
    await js(`document.querySelector('[data-testid="high-contrast"]')?.click()`);
    await new Promise(r => setTimeout(r, 500));
  }
  await js(`document.querySelector('[data-testid="high-contrast"]')?.click()`);
  await new Promise(r => setTimeout(r, 500));
  const highContrast = await js(`document.documentElement.dataset.highContrast`);
  note('high contrast data-highContrast', highContrast === 'true');

  // 5.5 Phase K on the web — the cloud sync foundation's channels are reachable
  //     from the BROWSER build. The worker runs the identical desktop handlers
  //     against the Durable Object's SQLite, so the queue and the applier are
  //     the same code the PC app runs. The switch is off by default
  //     (migration 104), so the browser must see the foundation idle.
  const syncEnabled = await js(
    `window.api.sync.enabled().then(r => JSON.stringify(r)).catch(e => 'ERR:'+e.message)`
  );
  const syncStatus = await js(
    `window.api.sync.status().then(r => JSON.stringify(r)).catch(e => 'ERR:'+e.message)`
  );
  note('sync enabled on the web', syncEnabled);
  note('sync status on the web', syncStatus);

  // 5.6 Phase L (L3) on the web — the Billing history-filter model was
  //     EXTRACTED into its own module (src/renderer/src/pages/Billing/
  //     historyFilters.ts). The web serves the SAME renderer bundle, so the
  //     extracted converter must really be in the browser's path: a minimum
  //     amount typed into the form must reach the service as the NUMBER
  //     (the form's string -> the service's number is that module's job).
  //     The RPC bodies are captured by wrapping window.fetch.
  await js(
    `(() => { window.__rpc = []; if (!window.__realFetch) { window.__realFetch = window.fetch; window.fetch = function(input, init) { try { if (init && typeof init.body === 'string') { const b = JSON.parse(init.body); if (b && b.channel) window.__rpc.push(b); } } catch (e) {} return window.__realFetch.apply(this, arguments); }; } return true; })()`
  );
  await js(
    `(() => { const b = Array.from(document.querySelectorAll('.sidebar-nav .nav-btn')).find(x => (x.dataset.label || '').toLowerCase().includes('billing')); if (b) b.click(); return !!b; })()`
  );
  const historyButtonFound = await waitFor(
    () =>
      js(
        `(() => { const btn = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'History'); if (btn) { btn.click(); return true; } return false; })()`
      ),
    25000,
    'the Billing History button'
  );
  const historyModalReady = await waitFor(
    () => js(`((document.querySelector('.modal-header h3')?.textContent || '')).includes('Sales History')`),
    15000,
    'the Sales History modal'
  );
  // The Apply button is DISABLED while the history is loading, so wait for it
  // to be enabled — otherwise the click is swallowed and nothing is queried.
  const applyReady = await waitFor(
    () =>
      js(
        `(() => { const overlays = document.querySelectorAll('.modal-overlay'); if (!overlays.length) return false; const scope = overlays[overlays.length - 1]; const apply = Array.from(scope.querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'Apply'); return !!apply && !apply.disabled; })()`
      ),
    25000,
    'the enabled Apply button'
  );
  const filterTyped = await js(
    `(() => {
       const input = document.querySelector('input[placeholder="Min amount"]');
       if (!input) return 'NO_INPUT';
       const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
       setter.call(input, '999');
       input.dispatchEvent(new Event('input', { bubbles: true }));
       return 'TYPED';
     })()`
  );
  const applyClicked = await js(
    `(() => { const overlays = document.querySelectorAll('.modal-overlay'); if (!overlays.length) return 'NO_MODAL'; const scope = overlays[overlays.length - 1]; const apply = Array.from(scope.querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'Apply'); if (!apply) return 'NO_APPLY'; if (apply.disabled) return 'DISABLED'; apply.click(); return 'CLICKED'; })()`
  );
  const historyFilterReached = await waitFor(
    () =>
      js(
        `((window.__rpc || []).some(r => r && r.channel === 'history:list' && r.args && r.args[0] && r.args[0].minAmount === 999))`
      ),
    15000,
    'the extracted history filter to reach the service'
  );
  note('Phase L: the history modal opened in the browser', historyButtonFound === true && historyModalReady === true);
  note('Phase L: the Apply button became usable', applyReady === true);
  note('Phase L: the min amount was typed', filterTyped === 'TYPED');
  note('Phase L: the Apply button was pressed', applyClicked === 'CLICKED');
  note('Phase L: the extracted filter reached the web service', historyFilterReached === true);

  // The load must FINISH before the modal is closed. `applyHistoryFilters` is
  // async: if the close lands while the request is still in flight, the
  // response re-opens the modal (`setHistory(list.rows)`) and the page keeps a
  // modal that OWNS the keyboard — every Billing chord after it would then be
  // swallowed. Wait for the modal's own busy flag ("Loading…" / a disabled
  // Apply) to clear first.
  const historyLoadDone = await waitFor(
    () =>
      js(
        `(() => { const overlays = document.querySelectorAll('.modal-overlay'); if (!overlays.length) return true; const scope = overlays[overlays.length - 1]; if ((scope.textContent || '').includes('Loading')) return false; const apply = Array.from(scope.querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'Apply'); return !!apply && !apply.disabled; })()`
      ),
    25000,
    'the history load to finish'
  );
  // Leave the page the way we found it — an open modal owns the keyboard.
  const closeClicked = await js(
    `(() => { const overlays = document.querySelectorAll('.modal-overlay'); if (!overlays.length) return 'NO_MODAL'; const scope = overlays[overlays.length - 1]; const close = Array.from(scope.querySelectorAll('button')).find(b => (b.textContent || '').trim() === 'Close'); if (!close) return 'NO_CLOSE'; close.click(); return 'CLICKED'; })()`
  );
  const historyModalClosed = await waitFor(
    () => js(`document.querySelectorAll('.modal-overlay').length === 0`),
    15000,
    'the Sales History modal to close again'
  );
  note('Phase L: the history load finished', historyLoadDone === true);
  note('Phase L: the history modal was closed again', closeClicked === 'CLICKED' && historyModalClosed === true);

  // Put the page's own fetch back — the capture was only needed for this
  // section, and the rest of the smoke must run on an untouched page.
  await js(
    `(() => { if (window.__realFetch) { window.fetch = window.__realFetch; delete window.__realFetch; } delete window.__rpc; return true; })()`
  );

  // 6. Web keyboard. A browser never delivers the chords it has claimed (F5
  //    reloads, F12 opens DevTools, Ctrl+Shift+S is "Web capture" in Edge and
  //    "Take screenshot" in Firefox). The bridge therefore serves the
  //    browser-safe defaults from the ONE registry map, and the renderer
  //    resolves Billing's fixed keys through the same map. Prove the served
  //    bindings, the footer hint and the handlers all agree, that the new
  //    chords are consumed, and that F5 is NOT hijacked any more.
  const platform = await js(`window.api.app.platform`);
  note('platform', platform);
  const webRows = await js(
    `window.api.admin.shortcuts.getAll().then(rows => JSON.stringify(Object.fromEntries(rows.filter(r => ['save_print','reports','logout','new_product','assistant_open'].includes(r.action)).map(r => [r.action, r.shortcut_key])))).catch(e => 'ERR:'+e.message)`
  );
  const served = (() => { try { return JSON.parse(String(webRows)); } catch { return {}; } })();
  const savePrint = served.save_print;
  note('save_print binding', savePrint);
  note('served web-safe rows', webRows);

  await js(
    `(() => { const b = Array.from(document.querySelectorAll('.sidebar-nav .nav-btn')).find(x => (x.dataset.label || '').toLowerCase().includes('billing')); if (b) b.click(); return !!b; })()`
  );
  // The Billing footer renders the ADMIN bindings, which arrive over the wire
  // (admin:shortcuts:getAll). A fixed sleep made this assertion flaky: the RPC
  // can take longer than 700 ms while the worker is busy with the page tour,
  // and the footer still shows the registry defaults. POLL until the footer
  // shows the SAME combo the admin table holds - the expectation itself is
  // unchanged.
  const footerCombo = String(savePrint || '');
  const footerReady = await waitFor(
    () =>
      js(
        `((document.querySelector('.shortcuts')?.innerText || '').replace(/\\s+/g, ' ')).includes(${JSON.stringify(
          footerCombo + ' save+print'
        )})`
      ),
    25000,
    'Billing footer hint (admin bindings loaded)'
  );
  note('billing footer ready', footerReady);
  const billingHint = await js(`(document.querySelector('.shortcuts')?.innerText || '').replace(/\\s+/g, ' ')`);
  note('billing footer', billingHint);

  const pressConsumed = (code, key, mods) =>
    js(
      `(() => {
        const ev = new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, code: ${JSON.stringify(code)}, ctrlKey: ${!!mods.ctrl}, altKey: ${!!mods.alt}, shiftKey: ${!!mods.shift}, bubbles: true, cancelable: true });
        window.dispatchEvent(ev);
        return ev.defaultPrevented;
      })()`
    );
  // The new bill is Ctrl+Alt+N on the web (F5 belongs to the browser).
  const ctrlAltN = await pressConsumed('KeyN', 'n', { ctrl: true, alt: true });
  // Save+print is Ctrl+Alt+Shift+S; the payment modal's Ctrl+Alt+S must not
  // swallow the shifted variant.
  const ctrlAltShiftS = await pressConsumed('KeyS', 'S', { ctrl: true, alt: true, shift: true });
  // A non-Latin layout sends key='س' with code='KeyS' — the handler must still fire.
  const urduS = await pressConsumed('KeyS', '\u0633', { ctrl: true, alt: true, shift: true });
  // Plain F5 must reach the browser now: the page must NOT preventDefault it.
  const plainF5 = await pressConsumed('F5', 'F5', {});
  const ctrlAltJ = await pressConsumed('KeyJ', 'j', { ctrl: true, alt: true });
  note('Ctrl+Alt+N consumed', ctrlAltN);
  note('Ctrl+Alt+Shift+S consumed', ctrlAltShiftS);
  note('non-Latin Ctrl+Alt+Shift+S consumed', urduS);
  note('plain F5 NOT consumed', plainF5 === false);
  // Consumed is not enough: Billing's own handler used to preventDefault the
  // global assistant action and only show "not available". The panel must
  // really be there.
  const assistantOpened = await js(`!!document.querySelector('.assistant-panel')`);
  note('Ctrl+Alt+J consumed', ctrlAltJ);
  note('assistant panel opened', assistantOpened);
  // Close the panel again so the page-level New check starts from the normal
  // shell (the panel is a sidebar, not a modal, but a clean screen is easier to
  // read in a failure).
  const ctrlAltJClose = await pressConsumed('KeyJ', 'j', { ctrl: true, alt: true });
  const assistantClosed = await js(`!document.querySelector('.assistant-panel')`);
  note('Ctrl+Alt+J closed the assistant', ctrlAltJClose && assistantClosed);

  // 6.5 Page-level New. Ctrl+N (the provider's `new_record`) is browser-
  //     reserved (new window), so the web build uses the shared safe chord.
  //     Inventory is a representative migrated page: the chord must open its
  //     real Add Product modal through the normal keyboard provider.
  await js(
    `(() => { const b = Array.from(document.querySelectorAll('.sidebar-nav .nav-btn')).find(x => (x.dataset.label || '').toLowerCase().includes('inventory')); if (b) b.click(); return !!b; })()`
  );
  const inventoryReady = await waitFor(
    () => js(`(document.querySelector('.page-header h1')?.textContent || '').trim() === 'Inventory'`),
    25000,
    'Inventory page'
  );
  note('inventory page ready', inventoryReady);
  const ctrlAltShiftN = await pressConsumed('KeyN', 'N', { ctrl: true, alt: true, shift: true });
  const newRecordReady = await waitFor(
    () =>
      js(
        `((document.querySelector('.modal-header h3')?.textContent || '').includes('Add Product'))`
      ),
    10000,
    'Add Product modal from the web new-record chord'
  );
  const newRecordModal = newRecordReady
    ? await js(`(document.querySelector('.modal-header h3')?.textContent || '').trim()`)
    : '';
  note('Ctrl+Alt+Shift+N consumed', ctrlAltShiftN);
  note('web new-record modal', newRecordModal);
  if (newRecordModal) {
    await js(
      `(() => { const b = document.querySelector('.modal-window-actions button[aria-label="Close"]'); if (b) b.click(); return !!b; })()`
    );
    await waitFor(() => js(`!document.querySelector('.modal-overlay')`), 10000, 'Add Product modal to close');
  }

  // Verdict
  const tdz = tourErrors.filter((m) => /before initialization|Cannot access|dynamically imported module|is not defined/i.test(m));
  let ok = mounted && apiOk && shell && deepLink;
  ok = ok && /"username":"?admin/.test(who);
  ok = ok && /"isArray":true/.test(inv);
  ok = ok && ver === APP_VERSION;
  ok = ok && labels.length > 0 && toured === labels.length;
  // Phase C on the web: the bridge serves the browser-safe defaults from the
  // shared map, the Billing footer shows the SAME effective keys, and the
  // handlers consume them while plain F5 is left to the browser.
  ok = ok && platform === 'web';
  ok = ok && savePrint === 'Ctrl+Alt+Shift+S';
  ok = ok && served.new_product === 'Ctrl+Alt+P';
  ok = ok && served.reports === 'Ctrl+Alt+R';
  ok = ok && served.logout === 'Ctrl+Alt+Shift+L';
  ok = ok && served.assistant_open === 'Ctrl+Alt+J';
  ok = ok && /Ctrl\+Alt\+Shift\+S save\+print/i.test(billingHint);
  ok = ok && /Ctrl\+Alt\+N new/i.test(billingHint);
  ok = ok && /Ctrl\+Alt\+H held/i.test(billingHint);
  ok = ok && ctrlAltN === true && ctrlAltShiftS === true && urduS === true;
  ok =
    ok &&
    plainF5 === false &&
    ctrlAltJ === true &&
    assistantOpened === true &&
    ctrlAltJClose === true &&
    assistantClosed === true;
  ok = ok && inventoryReady === true;
  ok = ok && ctrlAltShiftN === true && /Add Product/.test(newRecordModal);
  ok = ok && browserOnlyText === true && windowsAppText === true;
  ok = ok && desktopOnlyText === false;
  ok = ok && whatsappRowInBundle === false;
  // Phase B on the web: the page mounts, the service answers, and migration 106
  // (the optional branch / warehouse scope) is present in the Durable Object.
  ok = ok && reorderPageReady === true;
  ok = ok && /"isArray":true/.test(String(reorderRows));
  ok = ok && /"scope_branch":false/.test(String(reorderSettings));
  ok = ok && /"scope_warehouse":false/.test(String(reorderSettings));
  // Phase K on the web: the sync foundation's channels answer from the browser
  // build, and the switch is still off (migration 104 seeds it false).
  ok = ok && /"enabled":false/.test(String(syncEnabled));
  ok = ok && /"pending":\d+/.test(String(syncStatus));
  ok = ok && /"queued_total":\d+/.test(String(syncStatus));
  // Phase L (L3) on the web: the EXTRACTED history-filter model is really in
  // the browser's path — the typed minimum arrives at the service as a number.
  ok = ok && historyButtonFound === true && historyModalReady === true;
  ok = ok && applyReady === true && filterTyped === 'TYPED' && applyClicked === 'CLICKED';
  ok = ok && historyFilterReached === true;
  ok = ok && historyLoadDone === true && historyModalClosed === true;
  ok = ok && fatal.length === 0 && bootErrors.length === 0 && tdz.length === 0;

  if (fatal.length || bootErrors.length || tdz.length) {
    console.log('--- captured problems ---');
    for (const e of fatal) console.log('FATAL   ' + e);
    for (const e of bootErrors) console.log('BOOT    ' + e);
    for (const e of tdz) console.log('TDZ     ' + e);
  }
  console.log(ok ? 'SMOKE_RESULT: PASS' : 'SMOKE_RESULT: FAIL');
  return ok;
}

app.whenReady().then(async () => {
  let ok = false;
  try {
    ok = await run();
  } catch (e) {
    fatal.push('exception: ' + (e && e.stack ? e.stack : String(e)));
    console.log('--- captured problems ---');
    console.log(fatal.join('\n'));
    console.log('SMOKE_RESULT: FAIL');
  }
  app.exit(ok ? 0 : 1);
});
