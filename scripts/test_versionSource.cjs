/**
 * The version single source of truth — the permanent guard (Phase L).
 *
 * Verifies:
 *   - package.json carries a usable version (it is the ONE source)
 *   - package-lock.json agrees with it (npm owns that file)
 *   - AGENTS.md agrees with it — this is the check that would have caught the
 *     drift the guide had (package.json 2.34.2 vs the guide's v2.33.0)
 *   - the sync script FIXES a drift and touches nothing else
 *   - the sync script is idempotent
 *   - the sync script's --check mode fails on a drift and passes when in step
 *   - no version is hard-coded in src/ (the runtime reads package.json)
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(__dirname, 'set_version.cjs');

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (!condition) throw new Error('Assertion failed: ' + message);
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message}: expected "${expected}", got "${actual}"`);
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

/** A throwaway copy of the three files the script touches. */
function makeCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-version-'));
  for (const file of ['package.json', 'package-lock.json', 'AGENTS.md']) {
    fs.copyFileSync(path.join(ROOT, file), path.join(dir, file));
  }
  return dir;
}

/** Run the sync script against a copy. Returns { code, out }. */
function runScript(root, args = []) {
  try {
    const out = execFileSync(process.execPath, [SCRIPT, '--root', root, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, out };
  } catch (e) {
    return {
      code: typeof e.status === 'number' ? e.status : 1,
      out: `${e.stdout || ''}${e.stderr || ''}`,
    };
  }
}

console.log('\n=== Version single source of truth tests (Phase L) ===');

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = String(pkg.version || '');
const agentsText = fs.readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8');
const agentsMatch = agentsText.match(/\*\*v(\d+\.\d+\.\d+[^*]*)\*\*/);

test('package.json carries a usable version', () => {
  assert(/^\d+\.\d+\.\d+/.test(version), `the version "${version}" should look like 1.2.3`);
});

test('package-lock.json agrees with package.json', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  assertEqual(lock.version, version, 'the lock file version');
  assertEqual(lock.packages[''].version, version, "the lock file's root package version");
});

test('AGENTS.md agrees with package.json', () => {
  assert(agentsMatch, 'AGENTS.md should carry a "**vX.Y.Z**" line');
  assertEqual(agentsMatch[1], version, "AGENTS.md's version line");
});

test('the sync script is a no-op when everything is in step', () => {
  const dir = makeCopy();
  // The repository's own guide may be out of step (that is the drift this
  // script exists to fix), so bring the copy in step FIRST.
  runScript(dir);
  const before = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
  const result = runScript(dir);
  assertEqual(result.code, 0, 'the script should exit 0');
  const after = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
  assertEqual(after.length, before.length, 'AGENTS.md should be untouched');
  assert(after === before, 'AGENTS.md should be byte-identical');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the sync script fixes a drifted guide', () => {
  const dir = makeCopy();
  const file = path.join(dir, 'AGENTS.md');
  const text = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, text.replace(/\*\*v\d+\.\d+\.\d+[^*]*\*\*/, '**v0.0.1**'), 'utf8');
  const result = runScript(dir);
  assertEqual(result.code, 0, 'the script should exit 0');
  const fixed = fs.readFileSync(file, 'utf8');
  assert(fixed.includes(`**v${version}**`), 'the guide should now show the package.json version');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the sync script touches nothing but the version line', () => {
  const dir = makeCopy();
  const file = path.join(dir, 'AGENTS.md');
  const before = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  fs.writeFileSync(file, before.join('\n').replace(/\*\*v\d+\.\d+\.\d+[^*]*\*\*/, '**v0.0.1**'), 'utf8');
  const drifted = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const result = runScript(dir);
  assertEqual(result.code, 0, 'the script should exit 0');
  const after = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  assertEqual(after.length, drifted.length, 'the line count should not change');
  const changed = after.filter((line, i) => line !== drifted[i]);
  assertEqual(changed.length, 1, 'exactly one line should change');
  assert(changed[0].includes(`**v${version}**`), 'the changed line should be the version line');
  // Every other line is byte-identical to the original file.
  assertEqual(before.length, after.length, 'the original line count');
  const untouched = before.filter((line, i) => !line.includes('**v') && line !== after[i]);
  assertEqual(untouched.length, 0, 'no other line may change');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the sync script is idempotent', () => {
  const dir = makeCopy();
  const file = path.join(dir, 'AGENTS.md');
  fs.writeFileSync(
    file,
    fs.readFileSync(file, 'utf8').replace(/\*\*v\d+\.\d+\.\d+[^*]*\*\*/, '**v0.0.1**'),
    'utf8'
  );
  runScript(dir);
  const once = fs.readFileSync(file, 'utf8');
  const second = runScript(dir);
  assertEqual(second.code, 0, 'the second run should exit 0');
  assertEqual(fs.readFileSync(file, 'utf8').length, once.length, 'the second run should change nothing');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('--check fails on a drift and passes when in step', () => {
  const dir = makeCopy();
  const file = path.join(dir, 'AGENTS.md');
  fs.writeFileSync(
    file,
    fs.readFileSync(file, 'utf8').replace(/\*\*v\d+\.\d+\.\d+[^*]*\*\*/, '**v0.0.1**'),
    'utf8'
  );
  const bad = runScript(dir, ['--check']);
  assertEqual(bad.code, 1, '--check should exit 1 on a drift');
  assert(/not in step/i.test(bad.out), 'the message should say the mirrors are not in step');
  runScript(dir);
  const good = runScript(dir, ['--check']);
  assertEqual(good.code, 0, '--check should exit 0 when everything is in step');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the script never writes package-lock.json', () => {
  const dir = makeCopy();
  const lockFile = path.join(dir, 'package-lock.json');
  const before = fs.readFileSync(lockFile, 'utf8');
  runScript(dir);
  assertEqual(fs.readFileSync(lockFile, 'utf8').length, before.length, 'npm owns the lock file');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('no version is hard-coded in src/', () => {
  const hits = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(ts|tsx|js|cjs|mjs|css|html)$/i.test(entry.name)) continue;
      const text = fs.readFileSync(full, 'utf8');
      if (text.includes(version)) hits.push(path.relative(ROOT, full));
    }
  };
  walk(path.join(ROOT, 'src'));
  assertEqual(hits.join(', '), '', 'no source file may hard-code the version');
});

test('the cloud shim reads the version, it does not carry one', () => {
  // The Worker bundles the desktop's code, so the shim's `app.getVersion()`
  // is called by the real `src/main/db.ts` (it names the pre-migration
  // backup files). It used to answer a hard-coded '2.15.1' while the app was
  // 2.34.2 — the stale number ended up in the backup file names. The version
  // must come from the ONE source: the injected `__APP_VERSION__`.
  const shim = path.join(ROOT, 'cloud', 'src', 'shims', 'electron-server.ts');
  assert(fs.existsSync(shim), 'the cloud electron shim should exist');
  const text = fs.readFileSync(shim, 'utf8');
  // Only the CODE is scanned: the comment that explains this very fix is
  // allowed to name the old number.
  const code = text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\s\/\/.*$/gm, '');
  const literals = code.match(/['"][0-9]+\.[0-9]+\.[0-9]+[^'"]*['"]/g) || [];
  assertEqual(literals.join(', '), '', 'the shim must not carry a hard-coded version');
  assert(
    /__APP_VERSION__/.test(code),
    'the shim should read the injected __APP_VERSION__'
  );
  assert(
    /getVersion:\s*\(\)\s*:\s*string\s*=>\s*APP_VERSION/.test(code),
    'app.getVersion() should answer the injected version'
  );
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
