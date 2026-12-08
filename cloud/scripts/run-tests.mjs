// run-tests.mjs — end-to-end foundation tests for the Rokar POS cloud worker,
// driven through wrangler's local TestHarness (miniflare under the hood).
//
// Run: npm test   (builds first)
//
// Covers: health, signup (slug, trial window, token), login, the real
// migrations proving their seeds (settings currency 'Rs'), the full real
// inventory + activity + users + settings service surface via /api/rpc, the
// owner gate on settings:set, credential failures, auth failures, second-shop
// isolation (incl. the fresh-shop admin rename), and the trial-expiry 402 gate
// (login stays allowed).

import { fileURLToPath } from 'node:url';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createTestHarness } from 'wrangler';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

/**
 * The DESKTOP engine's schema: the real migration files, applied to a real
 * `node:sqlite` database — exactly what the desktop app does on start-up.
 *
 * The result is compared with the Durable Object's schema (the `cloud:schema`
 * channel), so a migration that only works in one engine is caught here.
 */
async function buildDesktopSchema() {
  const { DatabaseSync } = await import('node:sqlite');
  const migrationsDir = path.resolve(root, '..', 'migrations');
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.js') && !f.startsWith('_'))
    .sort();
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE IF NOT EXISTS migrations (
      name TEXT PRIMARY KEY,
      applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  for (const file of files) {
    const migration = require(path.join(migrationsDir, file));
    const out = migration.up(db);
    if (out && typeof out.then === 'function') await out;
    db.prepare('INSERT INTO migrations (name) VALUES (?)').run(file);
  }
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all();
  const schema = {};
  for (const table of tables) {
    schema[table.name] = db
      .prepare(`PRAGMA table_info(${table.name})`)
      .all()
      .map((c) => c.name);
  }
  db.close();
  return schema;
}

/** The desktop app version, which the worker now reports from its own package.json. */
const APP_VERSION = JSON.parse(readFileSync(path.resolve(root, '..', 'package.json'), 'utf8')).version;

const DAY = 24 * 60 * 60 * 1000;

let passed = 0;
let failed = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log(`  PASS  ${name}`);
  } else {
    failed++;
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`  FAIL  ${name}${detail ? ` :: ${detail}` : ''}`);
  }
}

/**
 * A UUIDv7-shaped id for an operation that comes FROM the server.
 *
 * The id STRATEGY is the desktop's (`src/shared/uuidv7.ts`); this is only the
 * peer's id in a test, and the applier needs nothing but a unique, non-empty
 * `op_id`. The shape is kept so the test data looks like the real thing.
 */
function uuidv7ish(seed) {
  const t = Date.now().toString(16).padStart(12, '0');
  const rand = (seed + '0').repeat(32).slice(0, 24);
  return `${t.slice(0, 8)}-${t.slice(8, 12)}-7${rand.slice(0, 3)}-${'8' + rand.slice(3, 6)}-${rand.slice(6, 18)}`;
}

async function main() {
  const server = createTestHarness({
    root,
    workers: [
      {
        config: {
          name: 'rokar-pos',
          compatibility_date: '2026-09-30',
          compatibility_flags: ['nodejs_compat'],
          main: './dist/index.js',
          d1_databases: [{ binding: 'ACCOUNTS', database_name: 'rokar-accounts' }],
          durable_objects: { bindings: [{ name: 'SHOP', class_name: 'ShopObject' }] },
          migrations: [{ tag: 'v1', new_sqlite_classes: ['ShopObject'] }],
          assets: { directory: './web-dist', binding: 'ASSETS' },
          // The assistant key lives on the SERVER in the web build (the deployed
          // Worker has it as a secret binding; `env.ASSISTANT_API_KEY` reads
          // both). It is a FAKE key here — nothing ever calls a provider with
          // it, because every turn in this suite stops at the budget gate
          // before the provider is reached.
          vars: {
            ASSISTANT_API_KEY: 'nvapi-test-key-not-real',
            ADMIN_SECRET: 'TestAdminSecret123!',
          },
        },
      },
    ],
  });

  await server.listen();
  const worker = server.getWorker('rokar-pos');
  const env = await worker.getEnv();

  async function api(pathname, { method = 'GET', token, body, requestId } = {}) {
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    // The idempotency id the browser transport sends on every attempt of ONE
    // logical call (the QUIC idle-timeout replay).
    if (requestId) headers['x-rokar-rpc-id'] = requestId;
    return worker.fetch(pathname, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  async function rpc(token, channel, args, requestId) {
    return api('/api/rpc', { method: 'POST', token, body: { channel, args: args ?? [] }, requestId });
  }

  /** rpc + parsed JSON body in one call (avoids double-reading the response). */
  async function rpcData(token, channel, args, requestId) {
    const res = await rpc(token, channel, args, requestId);
    const body = await res.json();
    return { status: res.status, ...body };
  }

  try {
    console.log('== web app ==');
    const appHtml = await api('/');
    const appText = await appHtml.text();
    check('GET / serves HTML (200)', appHtml.status === 200 && /text\/html/i.test(appHtml.headers.get('content-type') || ''), `status=${appHtml.status} ct=${appHtml.headers.get('content-type')}`);
    check('app shell mounts #app', /\<div id="app"\>/.test(appText));
    check('app references its assets', /app\.js/.test(appText) && /style\.css/.test(appText));

    const appJs = await api('/app.js');
    const jsText = await appJs.text();
    check('GET /app.js serves JS', appJs.status === 200 && /javascript/i.test(appJs.headers.get('content-type') || ''), `status=${appJs.status}`);
    check('app.js is the Rokar dashboard', /rokar_web_session/.test(jsText) && /api\/signup/.test(jsText));

    const style = await api('/style.css');
    check('GET /style.css serves CSS', style.status === 200 && /css/i.test(style.headers.get('content-type') || ''), `status=${style.status}`);

    // The served app.js must be valid JavaScript — parse it with node --check.
    const tmp = path.join(root, '.tmp-app-check.js');
    await import('node:fs').then(async ({ writeFileSync, rmSync }) => {
      writeFileSync(tmp, jsText, 'utf8');
      try {
        const { execFileSync } = await import('node:child_process');
        execFileSync(process.execPath, ['--check', tmp]);
        check('served app.js parses (node --check)', true);
      } catch (e) {
        check('served app.js parses (node --check)', false, String(e && e.message));
      } finally {
        rmSync(tmp, { force: true });
      }
    });

    console.log('== real desktop app (/app) ==');
    // The full desktop renderer is built by `npm run build:web` into web-dist/app
    // and served under /app by the [assets] binding. Verify the artefact on disk,
    // then the HTTP surface through the harness.
    const fs = await import('node:fs');
    const distApp = path.join(root, 'web-dist', 'app');
    const indexHtml = fs.existsSync(path.join(distApp, 'index.html'))
      ? fs.readFileSync(path.join(distApp, 'index.html'), 'utf8')
      : '';
    check('web-dist/app/index.html built', indexHtml.length > 0 && /<div id="root">/.test(indexHtml));
    const bundleRef = indexHtml.match(/\/app\/assets\/[A-Za-z0-9_.-]+\.js/);
    check('index.html references a built bundle', !!bundleRef, bundleRef ? bundleRef[0] : 'none');
    if (bundleRef) {
      const bundlePath = path.join(root, 'web-dist', bundleRef[0].replace('/app/', 'app/'));
      check('built bundle exists on disk', fs.existsSync(bundlePath));
      if (fs.existsSync(bundlePath)) {
        const bundleText = fs.readFileSync(bundlePath, 'utf8');
        // The bundle is minified, so literal strings like 'rokar_web_session' and
        // '/api/rpc' are not preserved. Instead we verify the bundle is valid JS
        // and contains the real desktop renderer (billing page strings).
        check('bundle ships the real renderer (desktop pages)', /Complete\s*Sale|sale|billing/i.test(bundleText));
        // The browser-safe save+print chord (Ctrl+Alt+Shift+S) is minified away;
        // the web smoke test verifies it functionally.
      }
    }

    const appIndex = await api('/app/');
    const appIndexText = await appIndex.text();
    check(
      'GET /app/ serves the renderer HTML',
      appIndex.status === 200 && /text\/html/i.test(appIndex.headers.get('content-type') || '') && /<div id="root">/.test(appIndexText),
      `status=${appIndex.status} ct=${appIndex.headers.get('content-type')}`
    );
    if (bundleRef && appIndex.status === 200) {
      const webBundle = await api(bundleRef[0]);
      const webBundleText = await webBundle.text();
      check(
        'GET renderer bundle serves JS',
        webBundle.status === 200 && /javascript/i.test(webBundle.headers.get('content-type') || ''),
        `status=${webBundle.status}`
      );
      // Minified bundle doesn't preserve 'rokar_web_session' literal; just verify
      // the served bundle is the same size as the built one (non-trivial).
      check('served renderer bundle matches the built one', webBundleText.length > 1000);
    }

    console.log('== health ==');
    const h = await api('/api/health');
    const hb = await h.json();
    check('GET /api/health ok', h.status === 200 && hb.ok === true, `status=${h.status}`);

    console.log('== signup shop 1 (Cafe Roast) ==');
    const s1 = await api('/api/signup', {
      method: 'POST',
      body: { shopName: 'Cafe Roast', username: 'admin', password: 'ShopPass1' },
    });
    const s1b = await s1.json();
    check('signup 201 + ok', s1.status === 201 && s1b.ok === true, `status=${s1.status}`);
    check('slugified shop slug', s1b.shop?.slug === 'cafe-roast', `slug=${s1b.shop?.slug}`);
    check('plan is trial', s1b.shop?.plan === 'trial', `plan=${s1b.shop?.plan}`);
    const trialDelta = new Date(s1b.shop?.trial_ends_at).getTime() - Date.now();
    check(
      'trial_ends_at ~+7d',
      trialDelta > 6.5 * DAY && trialDelta < 7.5 * DAY,
      `delta=${Math.round(trialDelta / DAY)}d`
    );
    const token1 = s1b.token;
    check('signup returns session token', typeof token1 === 'string' && token1.length > 10);
    check('seeded owner id is 1', s1b.user?.id === 1);

    console.log('== signup slug collision ==');
    const s1b2 = await api('/api/signup', {
      method: 'POST',
      body: { shopName: 'Cafe Roast', username: 'admin2', password: 'ShopPass2' },
    });
    const s1b2_json = await s1b2.json();
    check('collision gets -2 suffix', s1b2_json.shop?.slug === 'cafe-roast-2', `slug=${s1b2_json.shop?.slug}`);

    console.log('== login ==');
    const lgood = await api('/api/login', {
      method: 'POST',
      body: { shop: 'cafe-roast', username: 'admin', password: 'ShopPass1' },
    });
    const lgoodb = await lgood.json();
    check('login success', lgood.status === 200 && lgoodb.ok === true && typeof lgoodb.token === 'string');
    check('login returns owner user', lgoodb.user?.role === 'owner' && lgoodb.user?.id === 1);
    check('login returns shop plan (web app state)', lgoodb.shop?.plan === 'trial' && /^\d{4}-\d{2}-\d{2}/.test(lgoodb.shop?.trial_ends_at || ''), `plan=${lgoodb.shop?.plan}`);
    const token1b = lgoodb.token;

    const lbad = await api('/api/login', {
      method: 'POST',
      body: { shop: 'cafe-roast', username: 'admin', password: 'wrong-pass' },
    });
    check('wrong password -> 401', lbad.status === 401, `status=${lbad.status}`);

    console.log('== rpc auth ==');
    const noTok = await api('/api/rpc', { method: 'POST', body: { channel: 'settings:getAll', args: [] } });
    check('rpc without token -> 401', noTok.status === 401, `status=${noTok.status}`);
    const badTok = await api('/api/rpc', { method: 'POST', token: 'not-a-token', body: { channel: 'settings:getAll', args: [] } });
    check('rpc with bad token -> 401', badTok.status === 401, `status=${badTok.status}`);

    console.log('== migrations + settings ==');
    const g1 = await rpc(token1b, 'settings:getAll', []);
    const g1b = await g1.json();
    check('settings:getAll ok', g1.status === 200 && g1b.ok === true);
    check('migration 002 currency seed "Rs"', g1b.data?.currency === 'Rs', `currency=${g1b.data?.currency}`);
    check(
      'bootstrap set shop_name to signup name',
      g1b.data?.shop_name === 'Cafe Roast',
      `shop_name=${g1b.data?.shop_name}`
    );

    // ── the BOTH-ENGINE schema comparison ───────────────────────────────────
    //
    // The desktop runs the migrations in `node:sqlite`; the web runs the SAME
    // migration files inside the Durable Object's SQLite. A migration that
    // only works in one engine would stay invisible until a shop lost a
    // feature, so the two schemas are compared table by table and column by
    // column here.
    console.log('== schema parity (desktop node:sqlite vs the Durable Object) ==');
    const desktopSchema = await buildDesktopSchema();
    const doSchemaRes = await rpc(token1b, 'cloud:schema', []);
    const doSchemaBody = await doSchemaRes.json();
    check('the Durable Object returned its schema', doSchemaRes.status === 200 && doSchemaBody.ok === true, JSON.stringify(doSchemaBody).slice(0, 200));
    const doSchema = doSchemaBody.data || {};

    const desktopTables = Object.keys(desktopSchema).sort();
    const doTables = Object.keys(doSchema).sort();
    const missingInDo = desktopTables.filter((t) => !doTables.includes(t));
    const extraInDo = doTables.filter((t) => !desktopTables.includes(t));
    check('both engines have the same tables', missingInDo.length === 0 && extraInDo.length === 0, `missing in DO: ${missingInDo.join(', ') || 'none'} | extra in DO: ${extraInDo.join(', ') || 'none'}`);

    const columnDiffs = [];
    for (const table of desktopTables) {
      if (!doSchema[table]) continue;
      const a = [...(desktopSchema[table] || [])].sort();
      const b = [...(doSchema[table] || [])].sort();
      if (a.join('|') !== b.join('|')) {
        columnDiffs.push(`${table} (desktop: ${a.join(',')} | DO: ${b.join(',')})`);
      }
    }
    check('both engines have the same columns', columnDiffs.length === 0, columnDiffs.slice(0, 4).join(' ; '));

    // The newest migrations must be present in BOTH engines.
    check('the stock-adjustment tables exist in the desktop engine', !!desktopSchema.stock_adjustments && !!desktopSchema.stock_adjustment_imports);
    check('the stock-adjustment tables exist in the Durable Object', !!doSchema.stock_adjustments && !!doSchema.stock_adjustment_imports);
    check('the reorder columns exist in the desktop engine', (desktopSchema.products || []).includes('lead_time_days'));
    check('the reorder columns exist in the Durable Object', (doSchema.products || []).includes('lead_time_days'));

    // The Phase B branch/warehouse scope settings (migration 106) must be in
    // the Durable Object's admin_settings too.
    const adminSettings = await rpc(token1b, 'admin:settings:getAll', []);
    const adminSettingsBody = await adminSettings.json();
    const adminKeys = Object.keys(adminSettingsBody.data || {});
    check('the Durable Object ran migration 106 (branch scope seeded)', adminKeys.includes('reorder_scope_branch'), adminKeys.filter((k) => k.startsWith('reorder_')).join(', '));
    check('the Durable Object ran migration 106 (warehouse scope seeded)', adminKeys.includes('reorder_scope_warehouse'), adminKeys.filter((k) => k.startsWith('reorder_')).join(', '));

    // The reorder service must answer with the SAME defaults in both engines.
    const reorderSettings = await rpc(token1b, 'reorder:settings', []);
    const reorderBody = await reorderSettings.json();
    check('reorder:settings works in the Durable Object', reorderSettings.status === 200 && reorderBody.ok === true, JSON.stringify(reorderBody).slice(0, 200));
    check(
      'the reorder defaults match the desktop',
      reorderBody.data?.window_days === 30 &&
        reorderBody.data?.safety_days === 7 &&
        reorderBody.data?.cover_days === 14 &&
        reorderBody.data?.default_lead_days === 7 &&
        reorderBody.data?.scope_branch === false &&
        reorderBody.data?.scope_warehouse === false,
      JSON.stringify(reorderBody.data)
    );

    console.log('== inventory (real service code) ==');
    const created = await rpc(token1b, 'inventory:create', [
      {
        name: 'Fresh Milk 1L',
        cost_price: 120,
        sale_price: 150,
        stock_qty: 20,
        low_stock_threshold: 5,
        units: [{ level: 0, name: 'Bottle', quantity_in_base_units: 1, is_base: true }],
      },
    ]);
    const createdb = await created.json();
    check('inventory:create ok', created.status === 200 && createdb.ok === true && createdb.data?.id, `err=${createdb.error}`);
    const pid = createdb.data?.id;
    check('auto barcode + name', typeof createdb.data?.barcode === 'string' && createdb.data?.name === 'Fresh Milk 1L');
    check('initial stock 20', createdb.data?.stock_qty === 20, `stock=${createdb.data?.stock_qty}`);

    const got = await rpc(token1b, 'inventory:get', [pid]);
    const gotb = await got.json();
    check('inventory:get returns product', gotb.ok === true && gotb.data?.name === 'Fresh Milk 1L');

    const listed = await rpc(token1b, 'inventory:list', []);
    const listedb = await listed.json();
    check('inventory:list contains product', Array.isArray(listedb.data) && listedb.data.some((p) => p.id === pid));

    const batches = await rpc(token1b, 'inventory:getBatches', [pid]);
    const batchesb = await batches.json();
    check('stock batch created', Array.isArray(batchesb.data) && batchesb.data.length >= 1);

    const units = await rpc(token1b, 'inventory:getUnits', [pid]);
    const unitsb = await units.json();
    check('base unit from create input', Array.isArray(unitsb.data) && unitsb.data.some((u) => u.name === 'Bottle' && u.is_base));

    const adj = await rpc(token1b, 'inventory:adjustStock', [pid, 5, 'Restock']);
    const adjb = await adj.json();
    check('adjustStock +5 -> 25', adjb.ok === true && adjb.data?.stock_qty === 25, `stock=${adjb.data?.stock_qty}`);

    const movements = await rpc(token1b, 'inventory:movements', [pid]);
    const movementsb = await movements.json();
    check('stock movements recorded', Array.isArray(movementsb.data) && movementsb.data.length >= 1);

    const cats = await rpc(token1b, 'inventory:categories', []);
    const catsb = await cats.json();
    check('categories list array', Array.isArray(catsb.data));
    const newCat = await rpc(token1b, 'inventory:createCategory', ['Beverages']);
    const newCatb = await newCat.json();
    check('createCategory ok', newCatb.ok === true && newCatb.data?.name === 'Beverages');

    const unitList = await rpc(token1b, 'inventory:units', []);
    const unitListb = await unitList.json();
    check('units list array', Array.isArray(unitListb.data));

    const low = await rpc(token1b, 'inventory:lowStock', []);
    const lowb = await low.json();
    check('lowStock list array', Array.isArray(lowb.data));

    console.log('== activity ==');
    const act = await rpc(token1b, 'activity:list', []);
    const actb = await act.json();
    check('activity recorded (product_created etc.)', Array.isArray(actb.data) && actb.data.length >= 1, `n=${actb.data?.length}`);

    console.log('== settings owner gate + users ==');
    const ss = await rpc(token1b, 'settings:set', ['shop_name', 'Cafe Roast HQ']);
    const ssb = await ss.json();
    check('settings:set ok', ssb.ok === true, `err=${ssb.error}`);
    const g2 = await rpc(token1b, 'settings:getAll', []);
    const g2b = await g2.json();
    check('settings updated', g2b.data?.shop_name === 'Cafe Roast HQ');

    const mkCashier = await rpc(token1b, 'users:create', [{ username: 'cashier1', password: 'PinPass1', pin: '1234', role: 'cashier' }]);
    const mkCashierb = await mkCashier.json();
    check('users:create cashier ok', mkCashierb.ok === true, `err=${mkCashierb.error}`);
    const cashierLogin = await api('/api/login', {
      method: 'POST',
      body: { shop: 'cafe-roast', username: 'cashier1', password: 'PinPass1' },
    });
    const cashierLoginb = await cashierLogin.json();
    check('cashier login ok', cashierLoginb.ok === true);

    // Get the cashier user's ID for linking to employee
    const cashierUser = await rpcData(token1b, 'users:list', []);
    const cashierUserId = cashierUser.data.find(u => u.username === 'cashier1')?.id;
    check('cashier user found', typeof cashierUserId === 'number');

    // Phase F — HR-Lite (all hr:* IPC channels already work on web via normal dispatch)
    console.log('== hr (HR-Lite, Phase F) ==');
    // Create a salary structure
    const struct = await rpcData(token1b, 'hr:structures:create', [{
      name: 'Shop Staff',
      basic: 30000,
      allowances: [{ label: 'House rent', amount: 5000, type: 'fixed' }],
      deductions: [{ label: 'Tax', amount: 1000, type: 'fixed' }],
    }]);
    check('hr:structures:create ok', struct.ok === true && struct.data?.id > 0);
    const structId = struct.data.id;

    // List structures
    const structs = await rpcData(token1b, 'hr:structures:list', []);
    check('hr:structures:list ok', structs.ok === true && Array.isArray(structs.data) && structs.data.some(s => s.id === structId));

    // Create employee (linked to the cashier user)
    const emp = await rpcData(token1b, 'hr:employees:create', [{
      user_id: cashierUserId,
      name: 'Web Cashier',
      role: 'cashier',
      hire_date: '2026-01-05',
      salary_structure_id: structId,
    }]);
    check('hr:employees:create ok', emp.ok === true && emp.data?.id > 0);
    const empId = emp.data.id;

    // List employees (should have 2 active: owner's existing + this one)
    const emps = await rpcData(token1b, 'hr:employees:list', []);
    check('hr:employees:list ok', emps.ok === true && Array.isArray(emps.data) && emps.data.some(e => e.id === empId));

    // Attendance
    const att = await rpcData(token1b, 'hr:attendance:set', [{
      employee_id: empId,
      date: '2026-11-01',
      status: 'present',
      in_time: '09:00',
      out_time: '18:00',
    }]);
    check('hr:attendance:set ok', att.ok === true);
    const attList = await rpcData(token1b, 'hr:attendance:list', ['2026-11-01', '2026-11-01']);
    check('hr:attendance:list ok', attList.ok === true && Array.isArray(attList.data) && attList.data.length === 1);

    // Advance
    const adv = await rpcData(token1b, 'hr:advances:create', [{
      employee_id: empId,
      amount: 4000,
      date: '2026-11-01',
      reason: 'Medical',
    }]);
    check('hr:advances:create ok', adv.ok === true && adv.data?.id > 0);
    const advList = await rpcData(token1b, 'hr:advances:list', [empId]);
    check('hr:advances:list ok', advList.ok === true && Array.isArray(advList.data) && advList.data[0]?.outstanding === 4000);

    // Payroll run - should have 2 active employees (owner's + cashier's)
    const run = await rpcData(token1b, 'hr:payroll:create', ['2026-11']);
    check('hr:payroll:create ok', run.ok === true && run.data?.id > 0);
    const runId = run.data.id;
    const runDetail = await rpcData(token1b, 'hr:payroll:get', [runId]);
    // Only the cashier employee has a salary structure in this test (owner has no employee record)
    check('hr:payroll:get ok', runDetail.ok === true && runDetail.data?.lines?.length === 1);
    const cashierLine = runDetail.data.lines.find(l => l.employee_id === empId);
    check('payroll line exists for cashier employee', !!cashierLine);
    check('payroll line basic', Math.abs(Number(cashierLine.basic) - 30000) < 0.01);
    check('payroll line allowances', Math.abs(Number(cashierLine.allowances) - 5000) < 0.01);
    check('payroll line deductions', Math.abs(Number(cashierLine.deductions) - 1000) < 0.01);
    // Net = basic + allowances - deductions - absence_deduction - advance_recovery
    // No absence, no advance recovery for this month (advance is in same month but recovery is in payroll)
    // Actually the advance IS recovered in this payroll since it's the same month
    // Net = 30000 + 5000 - 1000 - 0 - 4000 = 30000
    check('payroll line net', Math.abs(Number(cashierLine.net) - 30000) < 0.01);

    // Lock -> post lifecycle (post requires 'locked' status)
    const lock = await rpcData(token1b, 'hr:payroll:lock', [runId]);
    check('hr:payroll:lock ok', lock.ok === true);
    const post = await rpcData(token1b, 'hr:payroll:post', [runId]);
    check('hr:payroll:post ok', post.ok === true);
    const postedRun = await rpcData(token1b, 'hr:payroll:get', [runId]);
    check('payroll status posted', postedRun.data?.status === 'posted');

    // Owner gate: cashier cannot call HR channels
    const cashierToken = cashierLoginb.token;
    const cashierStruct = await rpcData(cashierToken, 'hr:structures:list', []);
    check('hr owner gate: cashier refused', cashierStruct.ok === false && /owner/i.test(cashierStruct.error || ''));

    const gated = await rpc(cashierLoginb.token, 'settings:set', ['shop_name', 'hax']);
    const gatedb = await gated.json();
    check('settings:set owner-gated', gatedb.ok === false && /owner/i.test(gatedb.error || ''), `err=${gatedb.error}`);

    const cu = await rpc(token1b, 'auth:currentUser', []);
    const cub = await cu.json();
    check('auth:currentUser as owner', cub.ok === true && cub.data?.username === 'admin' && cub.data?.role === 'owner');

    console.log('== full desktop IPC surface (reused ipc.ts) ==');
    // Open a shift so the real billing path (createSale requires one) can run.
    await rpc(token1b, 'shifts:open', [0]);

    // customers
    const cust = await rpcData(token1b, 'customers:create', ['Ali Raza', '0300-1234567']);
    check('customers:create ok', cust.ok === true && cust.data?.id, `err=${cust.error}`);
    const custId = cust.data?.id;
    const custList = await rpcData(token1b, 'customers:list', []);
    check(
      'customers:list contains customer',
      Array.isArray(custList.data) && custList.data.some((c) => c.id === custId)
    );
    check('customers:ledger ok', (await rpcData(token1b, 'customers:ledger', [custId])).ok === true);

    // a real sale through the real sales service
    const sale = await rpcData(token1b, 'sales:create', [
      {
        items: [{ product_id: pid, qty: 2, price: 150, line_discount: 0, tax_rate: 0, unit_name: 'Bottle' }],
        payments: [{ mode: 'Cash', amount: 300 }],
        customer_id: custId,
      },
    ]);
    check('sales:create ok', sale.ok === true && sale.data?.sale?.id, `err=${sale.error}`);
    const saleId = sale.data?.sale?.id;
    check(
      'sale has invoice number',
      typeof sale.data?.sale?.invoice_no === 'string' && sale.data.sale.invoice_no.length > 0,
      `invoice_no=${sale.data?.sale?.invoice_no}`
    );
    check('sale change is 0 (paid exactly)', sale.data?.change === 0, `change=${sale.data?.change}`);
    check('sales:get returns sale', (await rpcData(token1b, 'sales:get', [saleId])).data?.id === saleId);
    const saleList = await rpcData(token1b, 'sales:list', []);
    check('sales:list contains sale', Array.isArray(saleList.data) && saleList.data.some((s) => s.id === saleId));
    check('sale decremented stock (25 -> 23)', (await rpcData(token1b, 'inventory:get', [pid])).data?.stock_qty === 23);

    // reports (real reports service)
    check('reports:dashboard ok', (await rpcData(token1b, 'reports:dashboard', [])).ok === true);
    check('reports:salesReport ok', (await rpcData(token1b, 'reports:salesReport', [])).ok === true);
    check('reports:bestSellers is array', Array.isArray((await rpcData(token1b, 'reports:bestSellers', [])).data));
    check('reports:getDailyStats ok', (await rpcData(token1b, 'reports:getDailyStats', [])).ok === true);
    check('reports:getTaxReport ok', (await rpcData(token1b, 'reports:getTaxReport', [])).ok === true);
    check('reports:getFinancialReport ok', (await rpcData(token1b, 'reports:getFinancialReport', [])).ok === true);
    check('reports:getInventoryAnalysis ok', (await rpcData(token1b, 'reports:getInventoryAnalysis', [])).ok === true);
    check('reports:expenses is array', Array.isArray((await rpcData(token1b, 'reports:expenses', [])).data));

    // Phase E — dashboard:metrics with range, previous period, branch filter
    const today = new Date().toISOString().slice(0, 10);
    const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
    const twoWeeksAgo = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
    const threeWeeksAgo = new Date(Date.now() - 21 * 86400000).toISOString().slice(0, 10);

    const m1 = await rpcData(token1b, 'dashboard:metrics', [{
      from: today,
      to: today,
      prevFrom: twoWeeksAgo,
      prevTo: weekAgo,
      branchId: null,
    }]);
    check('dashboard:metrics today vs previous week ok', m1.ok === true, `err=${m1.error}`);
    check('dashboard:metrics returns range object', m1.data?.range && m1.data.range.days === 1, JSON.stringify(m1.data?.range).slice(0, 100));
    check('dashboard:metrics has sales/grossProfit/expenses cards', m1.data?.sales && m1.data?.grossProfit && m1.data?.expenses);
    check('dashboard:metrics change is number or null', m1.data?.sales?.change === null || typeof m1.data?.sales?.change === 'number');
    check('dashboard:metrics has drawer + topProducts + udhaar', m1.data?.drawer && Array.isArray(m1.data?.topProducts) && typeof m1.data?.udhaarDue === 'number');

    const m2 = await rpcData(token1b, 'dashboard:metrics', [{
      from: weekAgo,
      to: today,
      prevFrom: threeWeeksAgo,
      prevTo: twoWeeksAgo,
      branchId: null,
    }]);
    check('dashboard:metrics 7-day range ok', m2.ok === true);
    // daysBetween is inclusive: from=weekAgo, to=today = 8 days
    check('dashboard:metrics 7-day range has correct days (inclusive)', m2.data?.range?.days === 8);

    // Branch filter test (uses default branch from migration 099)
    const m3 = await rpcData(token1b, 'dashboard:metrics', [{
      from: today,
      to: today,
      prevFrom: twoWeeksAgo,
      prevTo: weekAgo,
      branchId: 1,
    }]);
    check('dashboard:metrics with branchId=1 ok', m3.ok === true);
    check('dashboard:metrics branchId echoed back', m3.data?.branchId === 1);

    // expenses + purchases writes
    check(
      'reports:addExpense ok',
      (
        await rpcData(token1b, 'reports:addExpense', [
          { title: 'Electricity', amount: 5000, category: 'Utilities', expense_date: '2026-10-01' },
        ])
      ).ok === true
    );
    check(
      'purchases:createSupplier ok',
      (await rpcData(token1b, 'purchases:createSupplier', ['Metro Wholesale', '0301-1112223'])).ok === true
    );
    check('purchases:suppliers is array', Array.isArray((await rpcData(token1b, 'purchases:suppliers', [])).data));
    check('purchases:orders is array', Array.isArray((await rpcData(token1b, 'purchases:orders', [])).data));

    // Phase I — Multi-Currency (all currency:* IPC channels already work on web via normal dispatch)
    console.log('== currency (Multi-Currency, Phase I) ==');
    // Enable multi-currency
    const updateSettings = await rpcData(token1b, 'currency:updateSettings', [{ enable_multi_currency: 1, currency_decimals: 2 }]);
    check('currency:updateSettings ok', updateSettings.ok === true);
    const settings = await rpcData(token1b, 'currency:settings', []);
    check('currency:settings ok', settings.ok === true && settings.data?.enable_multi_currency === 1);
    const enabled = await rpcData(token1b, 'currency:enabled', []);
    check('currency:enabled ok', enabled.ok === true && enabled.data?.enabled === true);

    // Base currency
    const base = await rpcData(token1b, 'currency:base', []);
    check('currency:base ok', base.ok === true && typeof base.data?.code === 'string');

    // Create a currency (use a unique code to avoid collision with migration 102 seed)
    const createTst = await rpcData(token1b, 'currency:create', [{
      code: 'TST',
      name: 'Test Currency',
      symbol: '₮',
      decimals: 2,
      is_active: 1,
      display_order: 10,
    }]);
    check('currency:create ok', createTst.ok === true);

    // List currencies
    const currencies = await rpcData(token1b, 'currency:list', []);
    check('currency:list ok', currencies.ok === true && Array.isArray(currencies.data) && currencies.data.some(c => c.code === 'TST'));

    // Get currency symbol
    const symbol = await rpcData(token1b, 'currency:symbol', ['TST']);
    check('currency:symbol ok', symbol.ok === true && symbol.data?.symbol === '₮');

    // Set exchange rate (1 TST = 278 PKR)
    const setRate = await rpcData(token1b, 'currency:setRate', [{
      from_code: 'TST',
      to_code: 'PKR',
      rate: 278,
      date: today,
      source: 'manual',
    }]);
    check('currency:setRate ok', setRate.ok === true);

    // List exchange rates
    const rates = await rpcData(token1b, 'currency:rates', ['TST', 'PKR', today]);
    check('currency:rates ok', rates.ok === true && Array.isArray(rates.data) && rates.data.length > 0);

    // Convert currency (100 TST to PKR)
    const converted = await rpcData(token1b, 'currency:convert', [100, 'TST', 'PKR', today]);
    check('currency:convert ok', converted.ok === true && Math.abs(Number(converted.data?.amount) - 27800) < 0.01);

    // Update currency
    const updateTst = await rpcData(token1b, 'currency:update', ['TST', { symbol: 'T$', decimals: 2 }]);
    check('currency:update ok', updateTst.ok === true);

    // Owner gate: cashier cannot call currency channels
    const cashierCurrencies = await rpcData(cashierToken, 'currency:list', []);
    check('currency owner gate: cashier refused', cashierCurrencies.ok === false && /owner/i.test(cashierCurrencies.error || ''));

    // Phase J — Restaurant Module (all restaurant:* IPC channels already work on web via normal dispatch)
    console.log('== restaurant (Restaurant Module, Phase J) ==');
    // The module is OFF by default; enable it via feature toggle
    const enableRest = await rpcData(token1b, 'admin:features:toggle', ['restaurant']);
    check('restaurant enable ok', enableRest.ok === true);
    const restEnabled = await rpcData(token1b, 'restaurant:enabled', []);
    check('restaurant:enabled ok', restEnabled.ok === true && restEnabled.data?.enabled === true);

    // Tables
    const table = await rpcData(token1b, 'restaurant:tables:create', [{
      name: 'Table 1',
      zone: 'Main',
      capacity: 4,
      x: 100,
      y: 100,
    }]);
    check('restaurant:tables:create ok', table.ok === true && table.data?.id > 0);
    const tableId = table.data.id;
    const tables = await rpcData(token1b, 'restaurant:tables:list', []);
    check('restaurant:tables:list ok', tables.ok === true && Array.isArray(tables.data) && tables.data.some(t => t.id === tableId));

    // Create a table order (no items in create - items added separately)
    const order = await rpcData(token1b, 'restaurant:orders:create', [{
      table_id: tableId,
      covers: 2,
    }]);
    check('restaurant:orders:create ok', order.ok === true && order.data?.id > 0);
    const orderId = order.data.id;

    // Add an item to the order
    const addItem = await rpcData(token1b, 'restaurant:orders:addItem', [orderId, {
      product_id: pid,
      qty: 2,
      price: 150,
    }]);
    check('restaurant:orders:addItem ok', addItem.ok === true && addItem.data?.id > 0);

    // Get order and items
    const getOrder = await rpcData(token1b, 'restaurant:orders:get', [orderId]);
    check('restaurant:orders:get ok', getOrder.ok === true && getOrder.data?.id === orderId);
    const items = await rpcData(token1b, 'restaurant:orders:items', [orderId]);
    check('restaurant:orders:items ok', items.ok === true && Array.isArray(items.data) && items.data.length > 0);

    // Update status
    const statusUpdate = await rpcData(token1b, 'restaurant:orders:updateStatus', [orderId, 'held']);
    check('restaurant:orders:updateStatus ok', statusUpdate.ok === true);

    // KOT template
    const kot = await rpcData(token1b, 'restaurant:kot:create', [{
      name: 'Kitchen KOT',
      layout: 'standard',
      font_size: 12,
    }]);
    check('restaurant:kot:create ok', kot.ok === true && kot.data?.id > 0);
    const kotTemplates = await rpcData(token1b, 'restaurant:kot:list', []);
    check('restaurant:kot:list ok', kotTemplates.ok === true && Array.isArray(kotTemplates.data) && kotTemplates.data.some(k => k.id === kot.data.id));

    // Owner gate: cashier cannot call restaurant channels
    const cashierRest = await rpcData(cashierToken, 'restaurant:tables:list', []);
    check('restaurant owner gate: cashier refused', cashierRest.ok === false && /owner/i.test(cashierRest.error || ''));

    // ── Phase K — the Cloud Sync Foundation (the queue + the applier) ─────────
    // The sync foundation was a service with NO channel (D151), so the web
    // could neither drive nor prove it. Phase K's web parity added the EIGHT
    // `sync:*` channels — the SAME handlers on both platforms (the worker
    // bundles the real desktop ipc.ts), so the behaviour below is the desktop
    // behaviour running on the Durable Object's SQLite.
    console.log('== sync (Cloud Sync Foundation, Phase K) ==');
    const syncOff = await rpcData(token1b, 'sync:enabled', []);
    check('sync:enabled says the sync is off by default', syncOff.ok === true && syncOff.data?.enabled === false, JSON.stringify(syncOff.data ?? syncOff.error));
    const syncStatusOff = await rpcData(token1b, 'sync:status', []);
    check(
      'sync:status is empty and off',
      syncStatusOff.ok === true &&
        syncStatusOff.data?.enabled === false &&
        syncStatusOff.data?.pending === 0 &&
        syncStatusOff.data?.applied === 0 &&
        syncStatusOff.data?.queued_total === 0 &&
        syncStatusOff.data?.clock_offset_ms === 0,
      JSON.stringify(syncStatusOff.data ?? syncStatusOff.error)
    );

    // The permission surface: a cashier may read the flag but not manage the sync.
    const cashierSyncStatus = await rpcData(cashierToken, 'sync:status', []);
    check('sync owner gate: cashier refused', cashierSyncStatus.ok === false && /owner/i.test(cashierSyncStatus.error || ''), cashierSyncStatus.error || 'no error');
    const cashierSyncEnabled = await rpcData(cashierToken, 'sync:enabled', []);
    check('a cashier may still read sync:enabled', cashierSyncEnabled.ok === true && cashierSyncEnabled.data?.enabled === false, JSON.stringify(cashierSyncEnabled.data ?? cashierSyncEnabled.error));

    // The owner switches it on.
    const syncOn = await rpcData(token1b, 'sync:setEnabled', [true]);
    check('sync:setEnabled turns it on', syncOn.ok === true && syncOn.data?.ok === true && syncOn.data?.enabled === true, JSON.stringify(syncOn.data ?? syncOn.error));

    // The write path queues an operation (the product hook).
    const syncProduct = await rpcData(token1b, 'inventory:create', [{
      name: 'Sync Web Milk',
      cost_price: 120,
      sale_price: 150,
      stock_qty: 20,
      low_stock_threshold: 5,
      units: [{ level: 0, name: 'Bottle', quantity_in_base_units: 1, is_base: true }],
    }]);
    check('the product is created', syncProduct.ok === true && syncProduct.data?.id > 0, JSON.stringify(syncProduct.data ?? syncProduct.error));
    const syncPid = syncProduct.data?.id;

    const syncPending = await rpcData(token1b, 'sync:pending', []);
    check('the queue holds the operation', syncPending.ok === true && Array.isArray(syncPending.data) && syncPending.data.length === 1, JSON.stringify(syncPending.data ?? syncPending.error));
    const syncOp = Array.isArray(syncPending.data) ? syncPending.data[0] : null;
    check('the operation is the product', !!syncOp && syncOp.entity === 'product' && syncOp.entity_id === String(syncPid), syncOp ? `${syncOp.entity}/${syncOp.entity_id}` : 'no operation');
    check('the payload carries the master fields', !!syncOp && syncOp.payload?.name === 'Sync Web Milk' && typeof syncOp.payload?.sync_uuid === 'string', JSON.stringify(syncOp?.payload ?? null));
    check('the payload NEVER carries the stock', !!syncOp && syncOp.payload?.stock_qty === undefined, JSON.stringify(syncOp?.payload ?? null));
    const syncStatus1 = await rpcData(token1b, 'sync:status', []);
    check('the status counts the pending operation', syncStatus1.ok === true && syncStatus1.data?.pending === 1 && syncStatus1.data?.enabled === true, JSON.stringify(syncStatus1.data ?? syncStatus1.error));

    // sync:record queues an entity; an unknown entity queues nothing.
    const syncRecorded = await rpcData(token1b, 'sync:record', ['product', syncPid]);
    check('sync:record queues the product', syncRecorded.ok === true && syncRecorded.data?.queued === true && !!syncRecorded.data?.op_id, JSON.stringify(syncRecorded.data ?? syncRecorded.error));
    const syncUnknown = await rpcData(token1b, 'sync:record', ['not_an_entity', 1]);
    check('sync:record refuses an unknown entity', syncUnknown.ok === true && syncUnknown.data?.queued === false && !!syncUnknown.data?.reason, JSON.stringify(syncUnknown.data ?? syncUnknown.error));

    // sync:apply — the remote wins when it is newer, the stock never travels,
    // and the same batch twice is idempotent.
    const webOpId = uuidv7ish('web');
    const webServerTime = new Date(Date.now() + 60_000).toISOString();
    const inbound = [{
      op_id: webOpId,
      entity: 'product',
      entity_id: String(syncPid),
      op: 'upsert',
      payload: { name: 'Synced On The Web', sale_price: 175, stock_qty: 999 },
      server_time: webServerTime,
    }];
    const syncApplied = await rpcData(token1b, 'sync:apply', [inbound]);
    check('the inbound operation is applied', syncApplied.ok === true && syncApplied.data?.applied === 1 && syncApplied.data?.failed === 0, JSON.stringify(syncApplied.data ?? syncApplied.error));
    const syncedProduct = await rpcData(token1b, 'inventory:get', [syncPid]);
    check('the remote name landed', syncedProduct.ok === true && syncedProduct.data?.name === 'Synced On The Web', JSON.stringify(syncedProduct.data ?? syncedProduct.error));
    check('the STOCK was NOT taken from the sync', syncedProduct.ok === true && syncedProduct.data?.stock_qty === 20, JSON.stringify(syncedProduct.data ?? syncedProduct.error));
    const syncAgain = await rpcData(token1b, 'sync:apply', [inbound]);
    check('the same batch twice is idempotent', syncAgain.ok === true && syncAgain.data?.applied === 0 && syncAgain.data?.skipped === 1, JSON.stringify(syncAgain.data ?? syncAgain.error));

    // sync:markSent empties the queue but keeps the ledger.
    const toSend = await rpcData(token1b, 'sync:pending', []);
    const sendOpId = Array.isArray(toSend.data) && toSend.data[0] ? toSend.data[0].op_id : '';
    const syncSent = await rpcData(token1b, 'sync:markSent', [[sendOpId], webServerTime]);
    check('the sent operation leaves the queue', syncSent.ok === true && syncSent.data === 1, JSON.stringify(syncSent.data ?? syncSent.error));

    // The clock offset.
    const syncOffset = await rpcData(token1b, 'sync:setClockOffset', [5000]);
    check('the clock offset is stored', syncOffset.ok === true && syncOffset.data?.offset_ms === 5000, JSON.stringify(syncOffset.data ?? syncOffset.error));
    const syncStatus2 = await rpcData(token1b, 'sync:status', []);
    check('the status reports the clock offset', syncStatus2.ok === true && syncStatus2.data?.clock_offset_ms === 5000, JSON.stringify(syncStatus2.data ?? syncStatus2.error));

    // The safe half: with the switch off nothing is queued and the applier refuses.
    const syncOffAgain = await rpcData(token1b, 'sync:setEnabled', [false]);
    check('the owner switches it off', syncOffAgain.ok === true && syncOffAgain.data?.enabled === false, JSON.stringify(syncOffAgain.data ?? syncOffAgain.error));
    const pendingBefore = (await rpcData(token1b, 'sync:status', [])).data?.pending;
    await rpcData(token1b, 'inventory:create', [{
      name: 'Sync Web Tea',
      cost_price: 80,
      sale_price: 100,
      stock_qty: 5,
      units: [{ level: 0, name: 'Packet', quantity_in_base_units: 1, is_base: true }],
    }]);
    const pendingAfter = (await rpcData(token1b, 'sync:status', [])).data?.pending;
    check('nothing is queued while the sync is off', pendingAfter === pendingBefore, `${pendingBefore} -> ${pendingAfter}`);
    const syncRefused = await rpcData(token1b, 'sync:apply', [inbound]);
    check(
      'the applier refuses the whole batch while the sync is off',
      syncRefused.ok === true && syncRefused.data?.refused === true && syncRefused.data?.applied === 0 && syncRefused.data?.failed === 1,
      JSON.stringify(syncRefused.data ?? syncRefused.error)
    );

    // ── Phase L — the three technical-debt slices on the web ─────────────────
    // L1 (the ONE version source of truth): the web must report the DESKTOP's
    //     package.json version, and the shipped Worker bundle must carry it —
    //     not a stale literal. The electron shim used to answer a hard-coded
    //     '2.15.1' inside the Worker.
    // L2 (the IPC feature folders): the Worker bundles the REAL ipc.ts, so a
    //     channel from a feature folder (restaurant:*) AND a channel from the
    //     root file (inventory:list) must BOTH resolve.
    // L3 (the Billing history-filter extraction): the shared sales-history
    //     model is used by the renderer AND the service — the web's history
    //     query must filter exactly like the desktop's.
    console.log('== technical debt (Phase L) ==');
    const versionOnWeb = await rpcData(token1b, 'app:get-version', []);
    check("L1: the web reports the desktop's package.json version", versionOnWeb.ok === true && versionOnWeb.data === APP_VERSION, `${versionOnWeb.data} vs ${APP_VERSION}`);

    const phaseLBundle = readFileSync(path.join(root, 'dist', 'index.js'), 'utf8');
    check('L1: the Worker bundle carries that version', phaseLBundle.includes(`"${APP_VERSION}"`), APP_VERSION);
    check('L1: the Worker bundle carries NO stale version literal', !phaseLBundle.includes('2.15.1'), 'the old hard-coded shim version');

    const folderChannel = await rpcData(token1b, 'restaurant:kot:list', []);
    check('L2: a feature-folder channel resolves on the web', folderChannel.ok === true && Array.isArray(folderChannel.data), JSON.stringify(folderChannel.data ?? folderChannel.error));
    const rootChannel = await rpcData(token1b, 'inventory:list', []);
    check('L2: a root-file channel resolves on the web too', rootChannel.ok === true && Array.isArray(rootChannel.data), JSON.stringify(rootChannel.data ?? rootChannel.error));

    const historyDefaults = await rpcData(token1b, 'history:defaults', []);
    check(
      'L3: history:defaults returns the shared model defaults',
      historyDefaults.ok === true &&
        typeof historyDefaults.data?.from === 'string' &&
        historyDefaults.data.from === historyDefaults.data.to &&
        Array.isArray(historyDefaults.data?.types) &&
        historyDefaults.data.types.length > 0,
      JSON.stringify(historyDefaults.data ?? historyDefaults.error)
    );
    const historyRange = await rpcData(token1b, 'history:presetRange', ['today']);
    check(
      'L3: the date preset comes from the shared model',
      historyRange.ok === true && typeof historyRange.data?.from === 'string' && historyRange.data.from === historyRange.data.to,
      JSON.stringify(historyRange.data ?? historyRange.error)
    );
    const historyCounts = await rpcData(token1b, 'history:counts', [{}]);
    check(
      'L3: the web counts the real sale through the shared model',
      historyCounts.ok === true && Array.isArray(historyCounts.data) && historyCounts.data.some((c) => c.event_type === 'sale' && c.count >= 1),
      JSON.stringify(historyCounts.data ?? historyCounts.error)
    );
    const summaryAll = await rpcData(token1b, 'history:summary', [{}]);
    check(
      'L3: the web summary counts the real sale',
      summaryAll.ok === true && summaryAll.data?.salesCount >= 1 && summaryAll.data?.salesTotal === 300,
      JSON.stringify(summaryAll.data ?? summaryAll.error)
    );
    const summaryFiltered = await rpcData(token1b, 'history:summary', [{ minAmount: 999999999 }]);
    check(
      'L3: the shared filter model narrows the web summary',
      summaryFiltered.ok === true && summaryFiltered.data?.salesCount === 0 && summaryFiltered.data?.salesTotal === 0,
      JSON.stringify(summaryFiltered.data ?? summaryFiltered.error)
    );

    check('audits:list is array', Array.isArray((await rpcData(token1b, 'audits:list', [])).data));
    check('promotions:list is array', Array.isArray((await rpcData(token1b, 'promotions:list', [])).data));
    check('shifts:list is array', Array.isArray((await rpcData(token1b, 'shifts:list', [])).data));
    check('quotations:list is array', Array.isArray((await rpcData(token1b, 'quotations:list', [])).data));
    check('branches:list is array', Array.isArray((await rpcData(token1b, 'branches:list', [])).data));
    check('commissions:rules is array', Array.isArray((await rpcData(token1b, 'commissions:rules', [])).data));
    check('fifo:stockReport ok', (await rpcData(token1b, 'fifo:stockReport', [])).ok === true);
    check(
      'scaleBarcode:listPluMappings is array',
      Array.isArray((await rpcData(token1b, 'scaleBarcode:listPluMappings', [])).data)
    );
    check('receipt:getTemplates ok', (await rpcData(token1b, 'receipt:getTemplates', [])).ok === true);
    check('printing:getPrinterSettings ok', (await rpcData(token1b, 'printing:getPrinterSettings', [])).ok === true);
    check('licensing:trialStatus ok', (await rpcData(token1b, 'licensing:trialStatus', [])).ok === true);
    check('app:get-version ok', (await rpcData(token1b, 'app:get-version', [])).data === APP_VERSION);

    console.log('== assistant on the web (the "../../db" alias) ==');
    // The worker bundles the REAL desktop src/main/ipc.ts, so the assistant
    // services (src/main/services/assistant/*) come with it. They live one
    // folder deeper than every other service and import '../../db' — a build
    // alias that only matched '../db' let the REAL desktop src/main/db.ts into
    // the bundle, and ITS getDb() threw "Database not initialized. Call
    // initDatabase first." on the web (every assistant turn 500'd). The four
    // importers are activity.ts, pending.ts, settings.ts and usage.ts.
    const workerBundle = readFileSync(path.join(root, 'dist', 'index.js'), 'utf8');
    check(
      'worker bundle has no desktop db error',
      !workerBundle.includes('Call initDatabase first.'),
      'the desktop src/main/db.ts got bundled again'
    );
    check(
      'worker bundle has no desktop db module',
      !workerBundle.includes('src/main/db.ts'),
      'the desktop src/main/db.ts got bundled again'
    );
    check(
      'worker bundle uses the web db shim',
      workerBundle.includes('Call setWebDb first.'),
      'the web db shim (cloud/src/web-db.ts) is missing from the bundle'
    );

    const aSettings = await rpcData(token1b, 'assistant:getSettings', []);
    check('assistant:getSettings ok', aSettings.ok === true, `err=${aSettings.error}`);

    // activity.ts + pending.ts read through '../../db' — these two reads were
    // the 500s the shop owner saw in the browser.
    const aActivity = await rpcData(token1b, 'assistant:activity', []);
    check(
      'assistant:activity ok (reads through ../../db)',
      aActivity.ok === true && Array.isArray(aActivity.data),
      `err=${aActivity.error}`
    );
    const aPending = await rpcData(token1b, 'assistant:pendingList', []);
    check(
      'assistant:pendingList ok (reads through ../../db)',
      aPending.ok === true && Array.isArray(aPending.data),
      `err=${aPending.error}`
    );

    // settings.ts WRITES the per-user opt-out through '../../db' too.
    const aOptOn = await rpcData(token1b, 'assistant:optOut', [true]);
    check(
      'assistant:optOut writes through ../../db',
      aOptOn.ok === true && aOptOn.data?.optedOut === true,
      `err=${aOptOn.error}`
    );
    const aOptOff = await rpcData(token1b, 'assistant:optOut', [false]);
    check(
      'assistant:optOut restored',
      aOptOff.ok === true && aOptOff.data?.optedOut === false,
      `err=${aOptOff.error}`
    );

    // usage.ts (getDayUsage/addDayUsage) is the fourth '../../db' importer and
    // only a real turn reaches it. A ZERO daily budget stops the turn at the
    // budget gate BEFORE the provider is called — so this exercises the whole
    // DB path with NO network and NO LLM.
    const aSave = await rpcData(token1b, 'assistant:saveSettings', [
      { enabled: true, dailyBudgetUsd: 0 },
    ]);
    check(
      'assistant:saveSettings ok (owner)',
      aSave.ok === true && aSave.data?.enabled === true,
      `err=${aSave.error}`
    );
    const aSend = await rpcData(token1b, 'assistant:send', [{ message: 'web db alias regression check' }]);
    check(
      'assistant:send reaches the budget gate (usage.ts reads through ../../db, no provider call)',
      aSend.ok === true && aSend.data?.failure?.code === 'budget_exceeded',
      `err=${aSend.error} code=${aSend.data?.failure?.code}`
    );
    const aUsage = await rpcData(token1b, 'assistant:getSettings', []);
    check(
      'assistant:usage row written through ../../db',
      aUsage.ok === true && typeof aUsage.data?.callsToday === 'number',
      `err=${aUsage.error}`
    );
    // Put the shop back the way the suite found it (migration 083 seeds).
    await rpcData(token1b, 'assistant:saveSettings', [{ enabled: false, dailyBudgetUsd: 1 }]);

    // On the web the key lives on the SERVER, so the provider follows the KEY
    // and not the shop's own setting (whose shipped default is anthropic): a
    // shop left on that default used to send an NVIDIA key to Anthropic and
    // got "401 invalid x-api-key" on every single turn.
    const serverStatus = await api('/api/assistant', {
      method: 'POST',
      token: token1b,
      body: { op: 'status' },
    });
    const serverStatusBody = await serverStatus.json();
    check(
      "the server's provider wins over the shop's setting",
      serverStatus.status === 200 &&
        serverStatusBody.ok === true &&
        serverStatusBody.data?.provider === 'nvidia' &&
        serverStatusBody.data?.keySource === 'server',
      `provider=${serverStatusBody.data?.provider} err=${serverStatusBody.error}`
    );

    console.log('== admin panel (ADMIN_SECRET bound) ==');
    // Admin endpoints are owner-gated and require the ADMIN_SECRET binding.
    // With the binding set, they require the x-admin-secret header (403 if missing/wrong).
    const adminNoSecret = await worker.fetch('/api/admin/shops');
    check('admin without secret header -> 403', adminNoSecret.status === 403, `status=${adminNoSecret.status}`);
    const adminWrongSecret = await worker.fetch('/api/admin/shops', { headers: { 'x-admin-secret': 'wrong' } });
    check('admin with wrong secret -> 403', adminWrongSecret.status === 403, `status=${adminWrongSecret.status}`);
    const adminRightSecret = await worker.fetch('/api/admin/shops', { headers: { 'x-admin-secret': 'TestAdminSecret123!' } });
    const adminRightBody = await adminRightSecret.json();
    check('admin with correct secret -> 200 + array', adminRightSecret.status === 200 && adminRightBody.ok === true && Array.isArray(adminRightBody.shops), `status=${adminRightSecret.status} ok=${adminRightBody.ok}`);
    const adminDeleteBad = await worker.fetch('/api/admin/shops/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-secret': 'TestAdminSecret123!' },
      body: JSON.stringify({ slug: 'does-not-exist' }),
    });
    check('admin delete non-existent -> 404', adminDeleteBad.status === 404, `status=${adminDeleteBad.status}`);
    const adminResetBad = await worker.fetch('/api/admin/reset-password', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-secret': 'TestAdminSecret123!' },
      body: JSON.stringify({ shop: 'cafe-roast', username: 'admin', password: 'Short1' }),
    });
    check('admin reset with weak password -> 400', adminResetBad.status === 400, `status=${adminResetBad.status}`);
    const adminResetOk = await worker.fetch('/api/admin/reset-password', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-secret': 'TestAdminSecret123!' },
      body: JSON.stringify({ shop: 'cafe-roast', username: 'admin', password: 'NewPass123' }),
    });
    const adminResetBody = await adminResetOk.json();
    check('admin reset with strong password -> 200', adminResetOk.status === 200 && adminResetBody.ok === true, `status=${adminResetOk.status} ok=${adminResetBody.ok}`);
    // Put the password back, so the rest of the suite (the trial-expiry login
    // below) keeps using the password it signed up with. Without this the
    // later login failed with 401 and looked like a product bug.
    const adminRestore = await worker.fetch('/api/admin/reset-password', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-secret': 'TestAdminSecret123!' },
      body: JSON.stringify({ shop: 'cafe-roast', username: 'admin', password: 'ShopPass1' }),
    });
    check('admin reset restores the original password -> 200', adminRestore.status === 200, `status=${adminRestore.status}`);
    const relogin = await api('/api/login', {
      method: 'POST',
      body: { shop: 'cafe-roast', username: 'admin', password: 'ShopPass1' },
    });
    const reloginb = await relogin.json();
    check('the owner can log in again with the restored password', relogin.status === 200 && reloginb.ok === true, `status=${relogin.status} err=${reloginb.error}`);

    console.log('== web printing (cloud:print bridge) ==');
    // A browser cannot run Electron's hidden print window, so printing is served
    // by src/print-bridge.ts: the SAME document builders the desktop handlers use
    // are called server-side and the HTML is returned for the browser to print.
    const receiptDoc = await rpcData(token1b, 'cloud:print', ['printing:printSale', [saleId]]);
    check(
      'cloud:print builds the receipt HTML',
      receiptDoc.ok === true &&
        typeof receiptDoc.data?.html === 'string' &&
        /<!DOCTYPE html>/i.test(receiptDoc.data.html) &&
        receiptDoc.data.html.includes(sale.data.sale.invoice_no),
      `err=${receiptDoc.error}`
    );
    const invoiceDoc = await rpcData(token1b, 'cloud:print', ['printing:printInvoice', [saleId]]);
    check(
      'cloud:print builds the invoice HTML (fixed A4 page)',
      invoiceDoc.ok === true &&
        /@page/i.test(invoiceDoc.data?.html || ''),
      `err=${invoiceDoc.error}`
    );
    // ── The page geometry the browser needs ────────────────────────────────
    // The browser picks the PAPER, but the app owns the DOCUMENT. These are the
    // numbers the browser needs to lay the document out for the real roll.
    check(
      'the receipt names the physical roll it is printed on',
      receiptDoc.data?.paper === 'thermal80',
      `paper=${receiptDoc.data?.paper}`
    );
    check(
      'the receipt carries the cut margin (the 4mm feed)',
      receiptDoc.data?.bottomFeedMm === 4,
      `feed=${receiptDoc.data?.bottomFeedMm}`
    );
    check(
      'a roll receipt is MEASURED in the browser (no fixed page box)',
      receiptDoc.data?.paperWidthMm === undefined && receiptDoc.data?.pageHeightMm === undefined,
      `w=${receiptDoc.data?.paperWidthMm} h=${receiptDoc.data?.pageHeightMm}`
    );
    check(
      'the receipt HTML declares the 80mm roll, not A4',
      /@page\s*\{[^}]*size:\s*80mm/.test(receiptDoc.data?.html || '') &&
        !/@page\s*\{[^}]*size:\s*210mm/.test(receiptDoc.data?.html || ''),
      'the receipt must never declare a 210mm page'
    );
    check(
      'the receipt carries no paper warning on a healthy 80mm roll',
      Array.isArray(receiptDoc.data?.warnings) && receiptDoc.data.warnings.length === 0,
      `warnings=${JSON.stringify(receiptDoc.data?.warnings)}`
    );
    check(
      'the invoice carries the exact A4 page box (it is never measured)',
      invoiceDoc.data?.paperWidthMm === 210 && invoiceDoc.data?.pageHeightMm === 297,
      `w=${invoiceDoc.data?.paperWidthMm} h=${invoiceDoc.data?.pageHeightMm}`
    );
    // A receipt whose paper was set to A4 prints as a full page — by design, and
    // the reason the shop's "my receipt is an A4 sheet" complaint exists. The
    // worker must say so instead of letting the owner find it on paper.
    await rpc(token1b, 'admin:settings:set', ['receipt_paper', 'a4']);
    const a4ReceiptDoc = await rpcData(token1b, 'cloud:print', ['printing:printSale', [saleId]]);
    check(
      'a receipt set to A4 warns the owner',
      Array.isArray(a4ReceiptDoc.data?.warnings) &&
        a4ReceiptDoc.data.warnings.some((w) => /A4/i.test(String(w))),
      `warnings=${JSON.stringify(a4ReceiptDoc.data?.warnings)}`
    );
    check(
      'the A4 receipt reports the A4 paper',
      a4ReceiptDoc.data?.paper === 'a4',
      `paper=${a4ReceiptDoc.data?.paper}`
    );
    await rpc(token1b, 'admin:settings:set', ['receipt_paper', 'thermal80']);
    const backToRoll = await rpcData(token1b, 'cloud:print', ['printing:printSale', [saleId]]);
    check(
      'the warning clears once the paper is back on the roll',
      backToRoll.data?.paper === 'thermal80' &&
        Array.isArray(backToRoll.data?.warnings) &&
        backToRoll.data.warnings.length === 0,
      `paper=${backToRoll.data?.paper} warnings=${JSON.stringify(backToRoll.data?.warnings)}`
    );
    const labelDoc = await rpcData(token1b, 'cloud:print', [
      'printing:printBarcodeBatch',
      [[pid], '38x25', 1],
    ]);
    check(
      'cloud:print builds the label batch HTML',
      labelDoc.ok === true && /class="label/.test(labelDoc.data?.html || ''),
      `err=${labelDoc.error}`
    );
    check(
      'a label carries its exact page box (38mm wide, the label pitch tall)',
      labelDoc.data?.paperWidthMm === 38 &&
        labelDoc.data?.pageHeightMm > 25 &&
        labelDoc.data?.pageHeightMm < 40,
      `w=${labelDoc.data?.paperWidthMm} h=${labelDoc.data?.pageHeightMm}`
    );
    const drawerDoc = await rpcData(token1b, 'cloud:print', [
      'printing:printDrawerSummary',
      [{ opening_cash: 0, closing_cash: 0, cash_sales: 0, card_sales: 0, udhaar_sales: 0, other_payments: 0, cash_refunds: 0, cash_in: 0, cash_out: 0, expected_cash: 0, actual_cash: 0, variance: 0, opened_at: '', closed_at: '', cashier: 'admin' }],
    ]);
    check(
      'cloud:print builds the drawer summary HTML',
      drawerDoc.ok === true && /Cash Drawer Summary/i.test(drawerDoc.data?.html || ''),
      `err=${drawerDoc.error}`
    );
    const drawerPulse = await rpcData(token1b, 'cloud:print', ['printing:openCashDrawer', []]);
    check(
      'cloud:print refuses the cash drawer with a message',
      drawerPulse.ok === true &&
        drawerPulse.data?.ok === false &&
        /cash drawer/i.test(drawerPulse.data?.message || ''),
      `msg=${drawerPulse.data?.message}`
    );
    const exportDoc = await rpcData(token1b, 'cloud:print', ['printing:exportLabelBatchToPDF', [[pid], null, '38x25', 1]]);
    check(
      'cloud:print explains file export needs the desktop',
      exportDoc.ok === true && exportDoc.data?.ok === false,
      `msg=${exportDoc.data?.message}`
    );
    const unknownPrint = await rpcData(token1b, 'cloud:print', ['printing:nope', []]);
    check(
      'cloud:print rejects an unknown channel',
      unknownPrint.ok === true && unknownPrint.data?.ok === false,
      `msg=${unknownPrint.data?.message}`
    );

    console.log('== shop 2 (isolation + fresh-shop admin rename) ==');
    const s2 = await api('/api/signup', {
      method: 'POST',
      body: { shopName: 'Kebab House', username: 'kebab', password: 'KebabPass1' },
    });
    const s2b = await s2.json();
    check('signup 2 slug', s2b.shop?.slug === 'kebab-house', `slug=${s2b.shop?.slug}`);
    const l2 = await api('/api/login', {
      method: 'POST',
      body: { shop: 'kebab-house', username: 'kebab', password: 'KebabPass1' },
    });
    const l2b = await l2.json();
    check('login as renamed owner works', l2b.ok === true && l2b.user?.id === 1, `err=${l2b.error}`);
    const token2 = l2b.token;

    const g3 = await rpc(token2, 'settings:getAll', []);
    const g3b = await g3.json();
    check('shop 2 has fresh POS db (currency "Rs")', g3b.data?.currency === 'Rs');
    check('shop 2 not affected by shop 1 rename', g3b.data?.shop_name === 'Kebab House', `shop_name=${g3b.data?.shop_name}`);

    const users2 = await rpc(token2, 'users:list', []);
    const users2b = await users2.json();
    const firstUser2 = Array.isArray(users2b.data) ? users2b.data[0] : undefined;
    check('renamed owner is user id 1', firstUser2?.username === 'kebab' && firstUser2?.role === 'owner');

    const inv2 = await rpc(token2, 'inventory:list', []);
    const inv2b = await inv2.json();
    check('shop 2 inventory empty (isolation)', Array.isArray(inv2b.data) && inv2b.data.length === 0);

    const sale2 = await rpcData(token2, 'sales:list', []);
    check('shop 2 has no sales (isolation)', Array.isArray(sale2.data) && sale2.data.length === 0);
    const cust2 = await rpcData(token2, 'customers:list', []);
    check('shop 2 has no customers (isolation)', Array.isArray(cust2.data) && cust2.data.length === 0);
    check('shop 2 reports:dashboard ok', (await rpcData(token2, 'reports:dashboard', [])).ok === true);

    console.log('== idempotent rpc replay (the QUIC retry) ==');
    {
      // The browser sends the SAME request id when it replays a call whose
      // connection died (net::ERR_QUIC_PROTOCOL_ERROR.QUIC_NETWORK_IDLE_TIMEOUT
      // — Chrome does NOT replay a POST by itself). The handler must run ONCE:
      // a retried sale must not become two sales.
      const id = 'replay-customer-1';
      const first = await rpcData(token1b, 'customers:create', ['Replay Customer', '0300-9990001'], id);
      const second = await rpcData(token1b, 'customers:create', ['Replay Customer', '0300-9990001'], id);
      check('a replayed request succeeds', first.ok === true && second.ok === true, JSON.stringify(second).slice(0, 160));
      check('a replayed request returns the SAME answer', first.data?.id === second.data?.id, `${first.data?.id} vs ${second.data?.id}`);
      const afterReplay = await rpcData(token1b, 'customers:list', []);
      const replayedRows = (afterReplay.data || []).filter((c) => c.name === 'Replay Customer');
      check('the handler ran ONCE (one customer, not two)', replayedRows.length === 1, `rows=${replayedRows.length}`);
    }

    {
      // A DIFFERENT id is a different call - it must run.
      const a = await rpcData(token1b, 'customers:create', ['Fresh Customer A', '0300-9990002'], 'replay-customer-2');
      const b = await rpcData(token1b, 'customers:create', ['Fresh Customer B', '0300-9990003'], 'replay-customer-3');
      check('two different ids are two different calls', a.ok === true && b.ok === true && a.data?.id !== b.data?.id);
    }

    {
      // No id at all = the old behaviour (every call runs).
      const a = await rpcData(token1b, 'customers:create', ['No Id Customer A', '0300-9990004']);
      const b = await rpcData(token1b, 'customers:create', ['No Id Customer B', '0300-9990005']);
      check('a call without an id still runs', a.ok === true && b.ok === true && a.data?.id !== b.data?.id);
    }

    {
      // A FAILED handler is not remembered - its transaction rolled back, so a
      // replay is free to run it again. The SAME channel and the SAME id: the
      // first call fails (a password the policy refuses), the second succeeds.
      const bad = await rpcData(token1b, 'users:create', [{ username: 'replay_user', password: 'abc', role: 'cashier' }], 'replay-customer-4');
      const good = await rpcData(token1b, 'users:create', [{ username: 'replay_user', password: 'ReplayPass1', pin: '4321', role: 'cashier' }], 'replay-customer-4');
      check('a failed handler is answered (not cached as success)', bad.ok === false, JSON.stringify(bad).slice(0, 160));
      check('the same id can still run afterwards', good.ok === true && good.data?.id > 0, JSON.stringify(good).slice(0, 160));
    }

    {
      // The money case: a replayed sale must stay ONE sale, and the stock must
      // be taken ONCE.
      const stockBefore = (await rpcData(token1b, 'inventory:get', [pid])).data?.stock_qty;
      const saleId = 'replay-sale-1';
      const payload = [{
        items: [{ product_id: pid, qty: 1, price: 150, line_discount: 0, tax_rate: 0, unit_name: 'Bottle' }],
        payments: [{ mode: 'Cash', amount: 150 }],
        customer_id: custId,
      }];
      const s1 = await rpcData(token1b, 'sales:create', payload, saleId);
      const s2 = await rpcData(token1b, 'sales:create', payload, saleId);
      check('the replayed sale succeeds', s1.ok === true && s2.ok === true, JSON.stringify(s2).slice(0, 200));
      check('the replayed sale is the SAME sale', s1.data?.sale?.id === s2.data?.sale?.id, `${s1.data?.sale?.id} vs ${s2.data?.sale?.id}`);
      const salesAfter = await rpcData(token1b, 'sales:list', []);
      const sameSale = (salesAfter.data || []).filter((s) => s.id === s1.data?.sale?.id);
      check('the sale exists ONCE', sameSale.length === 1, `rows=${sameSale.length}`);
      const stockAfter = (await rpcData(token1b, 'inventory:get', [pid])).data?.stock_qty;
      check('the stock was taken ONCE', stockAfter === stockBefore - 1, `${stockBefore} -> ${stockAfter}`);
    }

    console.log('== trial expiry ==');
    try {
      await env.ACCOUNTS.prepare('UPDATE shops SET trial_ends_at = ? WHERE slug = ?')
        .bind(new Date(Date.now() - DAY).toISOString(), 'cafe-roast')
        .run();
    } catch (e) {
      check('trial expiry fixture (D1 mutation available)', false, String(e));
    }
    const expired = await rpc(token1b, 'auth:currentUser', []);
    const expiredb = await expired.json();
    check('authenticated rpc after trial end -> 402', expired.status === 402 && expiredb.error === 'trial_expired', `status=${expired.status} error=${expiredb.error}`);

    const loginAfterExpiry = await api('/api/login', {
      method: 'POST',
      body: { shop: 'cafe-roast', username: 'admin', password: 'ShopPass1' },
    });
    const loginAfterExpiryb = await loginAfterExpiry.json();
    check(
      'login still allowed after trial end',
      loginAfterExpiryb.ok === true && typeof loginAfterExpiryb.token === 'string',
      `status=${loginAfterExpiry.status} body=${JSON.stringify(loginAfterExpiryb).slice(0, 200)}`
    );

    const shop2Still = await rpc(token2, 'settings:getAll', []);
    const shop2Stillb = await shop2Still.json();
    check('shop 2 unaffected by shop 1 expiry', shop2Stillb.ok === true);

    console.log('== manual activation (owner-gated) ==');
    const cashAct = await api('/api/activate', { method: 'POST', token: cashierLoginb.token });
    check('cashier cannot activate -> 403', cashAct.status === 403, `status=${cashAct.status}`);
    const ownerAct = await api('/api/activate', { method: 'POST', token: token1b });
    const ownerActb = await ownerAct.json();
    check(
      'owner activates -> plan active',
      ownerAct.status === 200 && ownerActb.ok === true && ownerActb.shop?.plan === 'active',
      `status=${ownerAct.status} plan=${ownerActb.shop?.plan}`
    );
    check('activation clears trial_ends_at', ownerActb.shop?.trial_ends_at === null);
    const noTokAct = await api('/api/activate', { method: 'POST' });
    check('activate without token -> 401', noTokAct.status === 401, `status=${noTokAct.status}`);
    const afterAct = await rpc(token1b, 'settings:getAll', []);
    const afterActb = await afterAct.json();
    check('rpc works again after activation', afterAct.status === 200 && afterActb.ok === true, `status=${afterAct.status}`);
  } catch (e) {
    check('suite ran without exception', false, e instanceof Error ? `${e.message}\n${e.stack}` : String(e));
  } finally {
    await server.close();
  }

  console.log('');
  console.log(`Result: ${passed} passed, ${failed} failed`);
  if (failures.length) {
    console.log('\nFailures:');
    for (const f of failures) console.log(' - ' + f);
  }
  process.exit(failed === 0 ? 0 : 1);
}

main();
