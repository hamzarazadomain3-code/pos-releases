/**
 * The bundled WhatsApp browser — the permanent packaging guard (v2.35.1).
 *
 * The WhatsApp gateway sets PUPPETEER_CACHE_DIR to
 * `process.resourcesPath/puppeteer-cache` when it exists, but until v2.35.1
 * `build.extraResources` did not ship that folder and `npm run release` did
 * not run `prepare:puppeteer`, so a fresh install had no browser at all.
 *
 * This guard checks BOTH halves so the gap cannot silently come back:
 *   1. the config: `release` runs prepare:puppeteer and extraResources ships
 *      build/puppeteer-cache to resources/puppeteer-cache
 *   2. the source: the gateway still looks in that exact folder
 *   3. the cache on disk: the shipped puppeteer revision has a real
 *      chrome-headless-shell.exe
 *   4. the packaged app, when `dist_release/win-unpacked` exists: the folder
 *      is present in resources with the browser binary (not inside app.asar)
 *
 * Run it after `npm run package` / `npm run release`; the config + cache
 * checks run anywhere.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log('  ok  ' + name);
    passed++;
  } catch (e) {
    failed++;
    console.log('  FAIL ' + name + ' — ' + (e && e.message ? e.message : String(e)));
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function findFile(dir, name) {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(p, name);
      if (found) return found;
    } else if (entry.name === name) {
      return p;
    }
  }
  return null;
}

function dirSizeMb(dir) {
  let bytes = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) bytes += dirSizeMb(p) * 1024 * 1024;
    else bytes += fs.statSync(p).size;
  }
  return bytes / 1024 / 1024;
}

console.log('\n=== Bundled WhatsApp browser checks ===');

const pkg = readJson(path.join(ROOT, 'package.json'));

check('the release script prepares the browser cache', () => {
  assert(
    typeof pkg.scripts.release === 'string' && pkg.scripts.release.includes('prepare:puppeteer'),
    'package.json scripts.release must run prepare:puppeteer'
  );
});

check('extraResources ships build/puppeteer-cache', () => {
  const resources = (pkg.build && pkg.build.extraResources) || [];
  const entry = resources.find(
    (r) => r && r.from === 'build/puppeteer-cache' && r.to === 'puppeteer-cache'
  );
  assert(!!entry, 'build.extraResources must map build/puppeteer-cache -> puppeteer-cache');
});

check('the gateway reads the same folder name', () => {
  const gateway = fs.readFileSync(path.join(ROOT, 'src', 'main', 'whatsapp-gateway.ts'), 'utf8');
  assert(
    gateway.includes("path.join(process.resourcesPath, 'puppeteer-cache')"),
    "whatsapp-gateway.ts must look in process.resourcesPath/'puppeteer-cache'"
  );
});

check('the cache on disk matches the installed puppeteer revision', () => {
  const cacheRoot = path.join(ROOT, 'build', 'puppeteer-cache', 'chrome-headless-shell');
  assert(fs.existsSync(cacheRoot), 'build/puppeteer-cache/chrome-headless-shell is missing');
  const revisionsPath = path.join(
    ROOT,
    'node_modules',
    'puppeteer-core',
    'lib',
    'cjs',
    'puppeteer',
    'revisions.js'
  );
  if (!fs.existsSync(revisionsPath)) {
    console.log('       (puppeteer-core not installed — revision comparison skipped)');
    return;
  }
  const revisions = require(revisionsPath);
  const expected = (revisions.PUPPETEER_REVISIONS || revisions.default || revisions)[
    'chrome-headless-shell'
  ];
  assert(!!expected, 'could not read the chrome-headless-shell revision');
  const folder = 'win64-' + expected;
  const buildDir = path.join(cacheRoot, folder);
  assert(fs.existsSync(buildDir), 'missing cache folder ' + folder);
  // Puppeteer extracts a `chrome-headless-shell-win64` folder inside the build
  // id; the exe is not directly under it. Find it rather than guessing.
  const exe = findFile(buildDir, 'chrome-headless-shell.exe');
  assert(!!exe, 'missing chrome-headless-shell.exe under ' + buildDir);
  assert(fs.statSync(exe).size > 100 * 1024 * 1024, 'the browser binary looks truncated');
});

check('build/puppeteer-cache has the full browser (not a stub)', () => {
  const root = path.join(ROOT, 'build', 'puppeteer-cache');
  assert(fs.existsSync(root), 'build/puppeteer-cache is missing — run npm run prepare:puppeteer');
  const size = dirSizeMb(root);
  assert(size > 150, 'expected > 150 MB of browser files, found ' + size.toFixed(1) + ' MB');
});

const packaged = path.join(ROOT, 'dist_release', 'win-unpacked', 'resources');
if (fs.existsSync(packaged)) {
  check('the packaged app carries resources/puppeteer-cache', () => {
    const dir = path.join(packaged, 'puppeteer-cache');
    assert(fs.existsSync(dir), 'dist_release/win-unpacked/resources/puppeteer-cache is missing');
    const exe = findFile(dir, 'chrome-headless-shell.exe');
    assert(!!exe, 'no chrome-headless-shell.exe inside the packaged cache');
    assert(fs.statSync(exe).size > 100 * 1024 * 1024, 'the packaged browser binary looks truncated');
    const size = dirSizeMb(dir);
    assert(size > 150, 'expected > 150 MB packaged, found ' + size.toFixed(1) + ' MB');
  });
} else {
  console.log('  --  packaged app not present — run npm run package and re-run for the resource check');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
