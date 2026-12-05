/**
 * The IPC feature-folder split — the characterization test (Phase L).
 *
 * `src/main/ipc.ts` is being split into feature folders (`ipc/inventory.ts`,
 * `ipc/sales.ts`, `ipc/restaurant.ts`, …). **The channel names are the
 * contract** — the preload bridge, the renderer and the web build all call
 * them by these exact names — so this suite pins them.
 *
 * What it pins:
 *   - the restaurant feature's channel names, EXACTLY (and each registered once)
 *   - the restaurant channels now live in the feature folder, not in ipc.ts
 *   - there is exactly ONE `handle` helper in the whole main process
 *   - every feature module uses that one helper
 *   - the preload bridge calls the same names the main process registers
 *   - NO channel is registered twice, and the total count has not moved
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const MAIN = path.join(ROOT, 'src', 'main');
const IPC_FILE = path.join(MAIN, 'ipc.ts');
const IPC_DIR = path.join(MAIN, 'ipc');
const PRELOAD = path.join(ROOT, 'src', 'preload', 'preload.ts');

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

/** Every `handle('name'` registration in a file. */
function channelsIn(file) {
  const text = fs.readFileSync(file, 'utf8');
  const found = [];
  const re = /\bhandle\(\s*'([^']+)'/g;
  let match;
  while ((match = re.exec(text)) !== null) found.push(match[1]);
  return found;
}

/** Every source file in the main process. */
function mainFiles() {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (entry.name.endsWith('.ts')) files.push(full);
    }
  };
  walk(MAIN);
  return files;
}

/** Every registration in the main process, with the file it came from. */
function allRegistrations() {
  const all = [];
  for (const file of mainFiles()) {
    for (const channel of channelsIn(file)) all.push({ channel, file });
  }
  return all;
}

/**
 * Every `handle` helper definition in src/main — BOTH shapes:
 *   - `function handle(`
 *   - `const handle = (`
 */
function handleDefinitions() {
  const found = [];
  for (const file of mainFiles()) {
    const text = fs.readFileSync(file, 'utf8');
    const fn = /(?:export\s+)?function\s+handle\s*\(/g;
    const arrow = /(?:const|let|var)\s+handle\s*=\s*\(/g;
    let match;
    while ((match = fn.exec(text)) !== null) found.push(path.relative(ROOT, file));
    while ((match = arrow.exec(text)) !== null) found.push(path.relative(ROOT, file));
  }
  return found;
}

console.log('\n=== IPC feature-folder tests (Phase L) ===');

/** The restaurant feature's channels — the contract. */
const RESTAURANT_CHANNELS = [
  'restaurant:enabled',
  'restaurant:tables:list',
  'restaurant:tables:create',
  'restaurant:tables:update',
  'restaurant:tables:delete',
  'restaurant:orders:list',
  'restaurant:orders:get',
  'restaurant:orders:items',
  'restaurant:orders:create',
  'restaurant:orders:addItem',
  'restaurant:orders:updateStatus',
  'restaurant:orders:pay',
  'restaurant:orders:split',
  'restaurant:orders:merge',
  'restaurant:kot:list',
  'restaurant:kot:create',
  'restaurant:kot:update',
  'restaurant:kot:delete',
  'restaurant:kot:print',
];

const featureFile = path.join(IPC_DIR, 'restaurant.ts');

test('the restaurant feature folder exists', () => {
  assert(fs.existsSync(featureFile), 'src/main/ipc/restaurant.ts should exist');
});

test('the restaurant channels are registered EXACTLY ONCE, with the same names', () => {
  const registered = channelsIn(featureFile);
  assertEqual(
    registered.slice().sort().join(','),
    RESTAURANT_CHANNELS.slice().sort().join(','),
    'the registered restaurant channels'
  );
  assertEqual(registered.length, RESTAURANT_CHANNELS.length, 'the number of restaurant channels');
});

test('the restaurant channels no longer live in ipc.ts', () => {
  const inIpc = channelsIn(IPC_FILE).filter((c) => c.startsWith('restaurant:'));
  assertEqual(inIpc.join(','), '', 'ipc.ts should not register restaurant channels any more');
});

test('ipc.ts calls the feature module', () => {
  const text = fs.readFileSync(IPC_FILE, 'utf8');
  assert(text.includes("from './ipc/restaurant'"), 'ipc.ts should import the feature module');
  assert(text.includes('registerRestaurantIpc()'), 'ipc.ts should call the feature module');
});

test('there is exactly ONE handle helper in the main process', () => {
  const definitions = handleDefinitions();
  assertEqual(definitions.length, 1, `the handle helper definitions (found: ${definitions.join(', ')})`);
  assertEqual(definitions[0].replace(/\\/g, '/'), 'src/main/ipc/handle.ts', 'where the one helper lives');
});

test('every feature module uses that one helper', () => {
  const modules = fs
    .readdirSync(IPC_DIR)
    .filter((name) => name.endsWith('.ts') && name !== 'handle.ts');
  assert(modules.length > 0, 'there should be at least one feature module');
  for (const name of modules) {
    const text = fs.readFileSync(path.join(IPC_DIR, name), 'utf8');
    assert(
      /from '\.\/handle'/.test(text),
      `${name} should import the shared handle helper`
    );
    assert(
      !/function\s+handle\s*\(/.test(text) && !/(?:const|let|var)\s+handle\s*=\s*\(/.test(text),
      `${name} must not define its own handle helper`
    );
  }
});

test('NO channel is registered twice', () => {
  const all = allRegistrations();
  const seen = new Map();
  const duplicates = [];
  for (const entry of all) {
    if (seen.has(entry.channel)) {
      duplicates.push(`${entry.channel} (${seen.get(entry.channel)} and ${entry.file})`);
    } else {
      seen.set(entry.channel, entry.file);
    }
  }
  assertEqual(duplicates.join('; '), '', 'the duplicated channels');
});

test('the whole channel count is what it was (the contract has not moved)', () => {
  // 538 before Phase L → 535 now: the FOUR duplicate customer-display
  // registrations were removed and the ONE missing `auth:verifyForUser`
  // handler was added. Every other channel is untouched.
  // 535 → 542: the custom Stock Adjustment page added its SEVEN channels
  // (stockAdjustment:list / listImports / adjust / previewImport / import /
  // saveTemplate / exportCsv).
  // 542 → 550: Phase K's web parity added the sync foundation's EIGHT channels
  // (sync:enabled / status / pending / record / apply / markSent / setEnabled /
  // setClockOffset). They are ADDITIVE — no existing channel was renamed or
  // dropped (D172).
  assertEqual(allRegistrations().length, 550, 'the total number of registered IPC channels');
});

test('the preload bridge calls the same restaurant channel names', () => {
  const text = fs.readFileSync(PRELOAD, 'utf8');
  const called = [];
  const re = /ipcRenderer\.invoke\(\s*'(restaurant:[^']+)'/g;
  let match;
  while ((match = re.exec(text)) !== null) called.push(match[1]);
  assertEqual(
    called.slice().sort().join(','),
    RESTAURANT_CHANNELS.slice().sort().join(','),
    'the restaurant channels the preload calls'
  );
});

test('the preload calls no channel the main process does not register', () => {
  const registered = new Set(allRegistrations().map((entry) => entry.channel));
  const text = fs.readFileSync(PRELOAD, 'utf8');
  const called = [];
  const re = /ipcRenderer\.invoke\(\s*'([^']+)'/g;
  let match;
  while ((match = re.exec(text)) !== null) called.push(match[1]);
  const missing = [...new Set(called)].filter((channel) => !registered.has(channel));
  assertEqual(missing.join(','), '', 'the channels the preload calls but the main process does not register');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
