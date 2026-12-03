/**
 * The Billing history-filter model — the characterization test (Phase L).
 *
 * This is the FIRST extraction out of `Billing.tsx` (5,300+ lines). The model
 * is pure, so it is tested on its own: the module is bundled with esbuild (the
 * same bundler Vite uses) and then exercised in plain Node — no Electron, no
 * renderer, no database.
 *
 * What it pins:
 *   - the empty form shows EVERY event type and no other restriction
 *   - the service's filters -> the form (missing values become empty strings,
 *     an empty event list becomes every event type)
 *   - the form -> the service's filters (empty text boxes mean "no
 *     restriction", the amount boxes become numbers)
 *   - the round trip: form -> service -> form is lossless
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const ROOT = path.resolve(__dirname, '..');
const ENTRY = path.join(ROOT, 'src', 'renderer', 'src', 'pages', 'Billing', 'historyFilters.ts');

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (!condition) throw new Error('Assertion failed: ' + message);
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function test(name, fn) {
  try {
    fn();
    console.log('  ok  ' + name);
    passed++;
  } catch (e) {
    console.error('FAIL  ' + name);
    console.error('      ' + (e instanceof Error ? e.message : String(e)));
    failed++;
  }
}

/**
 * Bundle the renderer module with esbuild and load it as CommonJS.
 *
 * The renderer is never compiled to modules by the app (Vite bundles it), so
 * the test bundles the ONE file it needs — with the same aliases Vite uses.
 */
function loadModule() {
  const esbuild = require('esbuild');
  const result = esbuild.buildSync({
    entryPoints: [ENTRY],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    target: 'node18',
    logLevel: 'silent',
    alias: {
      '@shared': path.join(ROOT, 'src', 'shared'),
      '@renderer': path.join(ROOT, 'src', 'renderer', 'src'),
      '@components': path.join(ROOT, 'src', 'renderer', 'src', 'components'),
      '@hooks': path.join(ROOT, 'src', 'renderer', 'src', 'hooks'),
      '@utils': path.join(ROOT, 'src', 'renderer', 'src', 'utils'),
      '@pages': path.join(ROOT, 'src', 'renderer', 'src', 'pages'),
    },
  });
  const code = result.outputFiles[0].text;
  const mod = new Module(ENTRY, null);
  mod.filename = ENTRY;
  mod.paths = Module._nodeModulePaths(path.dirname(ENTRY));
  mod._compile(code, ENTRY);
  return mod.exports;
}

console.log('\n=== Billing history-filter model tests (Phase L) ===');

assert(fs.existsSync(ENTRY), 'the extracted module should exist at ' + ENTRY);
const filters = loadModule();

test('the module exports the three functions and the type shape', () => {
  assert(typeof filters.emptyHistoryUiFilters === 'function', 'emptyHistoryUiFilters should be exported');
  assert(typeof filters.historyUiFromService === 'function', 'historyUiFromService should be exported');
  assert(typeof filters.historyUiToService === 'function', 'historyUiToService should be exported');
});

test('the empty form shows every event type and no other restriction', () => {
  const empty = filters.emptyHistoryUiFilters();
  assert(Array.isArray(empty.types), 'the types should be an array');
  assert(empty.types.length >= 4, `the empty form should list every event type, got ${empty.types.length}`);
  for (const key of ['from', 'to', 'search', 'customer', 'userId', 'paymentMode', 'product', 'minAmount', 'maxAmount']) {
    assertEqual(empty[key], '', `the empty form's ${key} should be an empty string`);
  }
  assertEqual(empty.onlyMySales, false, 'the empty form should not be limited to my own sales');
});

test('every call returns a FRESH form (the array is never shared)', () => {
  const a = filters.emptyHistoryUiFilters();
  const b = filters.emptyHistoryUiFilters();
  assert(a !== b, 'two calls should return two objects');
  assert(a.types !== b.types, 'two calls should return two separate type arrays');
  a.types.push('sale');
  assert(b.types.length < a.types.length, 'changing one form must not change the other');
});

test('the service filters become the form', () => {
  const ui = filters.historyUiFromService({
    from: '2026-01-01',
    to: '2026-01-31',
    types: ['sale', 'return'],
    search: 'Ali',
    customer: '3',
    userId: 7,
    paymentMode: 'cash',
    product: 'Tea',
    minAmount: 100,
    maxAmount: 500,
    onlyMySales: true,
  });
  assertEqual(ui.from, '2026-01-01', 'from');
  assertEqual(ui.to, '2026-01-31', 'to');
  assertEqual(ui.types.join(','), 'sale,return', 'types');
  assertEqual(ui.search, 'Ali', 'search');
  assertEqual(ui.customer, '3', 'customer');
  assertEqual(ui.userId, '7', 'the user id becomes a string');
  assertEqual(ui.paymentMode, 'cash', 'paymentMode');
  assertEqual(ui.product, 'Tea', 'product');
  assertEqual(ui.minAmount, '100', 'the minimum amount becomes a string');
  assertEqual(ui.maxAmount, '500', 'the maximum amount becomes a string');
  assertEqual(ui.onlyMySales, true, 'onlyMySales');
});

test('a missing value becomes an empty string, not "undefined"', () => {
  const ui = filters.historyUiFromService({});
  for (const key of ['from', 'to', 'search', 'customer', 'userId', 'paymentMode', 'product', 'minAmount', 'maxAmount']) {
    assertEqual(ui[key], '', `the missing ${key} should be an empty string`);
  }
  assertEqual(ui.onlyMySales, false, 'onlyMySales');
});

test('an empty event list becomes EVERY event type', () => {
  const ui = filters.historyUiFromService({ types: [] });
  const empty = filters.emptyHistoryUiFilters();
  assertEqual(ui.types.join(','), empty.types.join(','), 'the form should list every event type');
});

test('the form becomes the service filters', () => {
  const service = filters.historyUiToService({
    from: '2026-01-01',
    to: '2026-01-31',
    types: ['sale'],
    search: 'Ali',
    customer: '3',
    userId: '7',
    paymentMode: 'cash',
    product: 'Tea',
    minAmount: '100',
    maxAmount: '500',
    onlyMySales: true,
  });
  assertEqual(service.from, '2026-01-01', 'from');
  assertEqual(service.to, '2026-01-31', 'to');
  assertEqual(service.types.join(','), 'sale', 'types');
  assertEqual(service.search, 'Ali', 'search');
  assertEqual(service.customer, '3', 'customer');
  assertEqual(service.userId, 7, 'the user id becomes a number');
  assertEqual(service.paymentMode, 'cash', 'paymentMode');
  assertEqual(service.product, 'Tea', 'product');
  assertEqual(service.minAmount, 100, 'the minimum amount becomes a number');
  assertEqual(service.maxAmount, 500, 'the maximum amount becomes a number');
  assertEqual(service.onlyMySales, true, 'onlyMySales');
});

test('an empty text box means "no restriction"', () => {
  const service = filters.historyUiToService(filters.emptyHistoryUiFilters());
  assertEqual(service.from, undefined, 'from');
  assertEqual(service.to, undefined, 'to');
  assertEqual(service.search, undefined, 'search');
  assertEqual(service.customer, undefined, 'customer');
  assertEqual(service.paymentMode, undefined, 'paymentMode');
  assertEqual(service.product, undefined, 'product');
  assertEqual(service.userId, null, 'the user id is null, not zero');
  assertEqual(service.minAmount, null, 'the minimum amount is null, not zero');
  assertEqual(service.maxAmount, null, 'the maximum amount is null, not zero');
});

test('the round trip form -> service -> form is lossless', () => {
  const start = {
    from: '2026-02-01',
    to: '2026-02-28',
    types: ['sale', 'void'],
    search: 'Ali',
    customer: '12',
    userId: '9',
    paymentMode: 'card',
    product: 'Tea',
    minAmount: '50',
    maxAmount: '900',
    onlyMySales: true,
  };
  const back = filters.historyUiFromService(filters.historyUiToService(start));
  for (const key of Object.keys(start)) {
    if (key === 'types') {
      assertEqual(back.types.join(','), start.types.join(','), 'types');
      continue;
    }
    assertEqual(back[key], start[key], key);
  }
});

test('the extracted module is really the one Billing.tsx uses', () => {
  const billing = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'pages', 'Billing.tsx'), 'utf8');
  assert(
    billing.includes("from './Billing/historyFilters'"),
    'Billing.tsx should import the extracted module'
  );
  assert(
    !billing.includes('function historyUiToService'),
    'Billing.tsx should no longer define the filter converters itself'
  );
  assert(
    !billing.includes('function emptyHistoryUiFilters'),
    'Billing.tsx should no longer define the empty filter form itself'
  );
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
