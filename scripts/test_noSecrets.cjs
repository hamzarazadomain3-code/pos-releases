#!/usr/bin/env node
/**
 * Phase A guard tests — scripts/check-no-secrets.js
 *
 * Pure Node (no Electron). Builds throwaway trees in the OS temp folder and
 * proves four things:
 *   1. a clean packaged tree passes,
 *   2. every forbidden file name fails (real `.env`, `key.txt`, local DB, logs),
 *   3. every credential shape fails (OpenAI key, bearer token, 64-hex key),
 *   4. the generated support key is allowlisted, `.env.example` is allowed,
 *      and the real repository passes the source gate.
 *
 * Run: npm run test:noSecrets
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const CHECK = path.join(__dirname, 'check-no-secrets.js');

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`PASS  ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL  ${name}`);
    console.error(`      ${error.message}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function run(mode, root) {
  return spawnSync(process.execPath, [CHECK, '--mode', mode, '--root', root], {
    encoding: 'utf8',
  });
}

function makeTree(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-secrets-'));
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return dir;
}

function cleanup(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
}

const CLEAN_DIST = {
  'dist/main/main.js': "console.log('hello');\n",
  'dist/renderer/index.html': '<!doctype html><title>ok</title>\n',
  'package.json': '{"name":"pos-app","version":"0.0.0"}\n',
};

const trees = [];
function tree(files) {
  const dir = makeTree(files);
  trees.push(dir);
  return dir;
}

// ---------------------------------------------------------------------------
// Packaged mode
// ---------------------------------------------------------------------------
check('clean packaged tree passes', () => {
  const result = run('packaged', tree(CLEAN_DIST));
  assert(result.status === 0, `expected 0, got ${result.status}: ${result.stderr}`);
  assert(result.stdout.includes('[secrets] OK'), 'expected the OK line');
});

check('a real .env in the packaged tree fails', () => {
  const result = run(
    'packaged',
    tree({ ...CLEAN_DIST, 'dist/.env': 'ROKAR_SUPPORT_KEY=' + 'a'.repeat(64) + '\n' })
  );
  assert(result.status === 1, `expected 1, got ${result.status}`);
  assert(result.stderr.includes('.env'), 'expected the .env path in the report');
});

check('a key.txt in the packaged tree fails by name', () => {
  const result = run('packaged', tree({ ...CLEAN_DIST, 'dist/key.txt': 'x\n' }));
  assert(result.status === 1, `expected 1, got ${result.status}`);
  assert(result.stderr.includes('key.txt'), 'expected the key.txt path in the report');
});

check('a local pos.db in the packaged tree fails', () => {
  const result = run('packaged', tree({ ...CLEAN_DIST, 'dist/pos.db': 'SQLite format 3\n' }));
  assert(result.status === 1, `expected 1, got ${result.status}`);
  assert(result.stderr.includes('pos.db'), 'expected the pos.db path in the report');
});

check('a .log in the packaged tree fails', () => {
  const result = run('packaged', tree({ ...CLEAN_DIST, 'dist/debug.log': 'noise\n' }));
  assert(result.status === 1, `expected 1, got ${result.status}`);
});

check('an OpenAI-style key string fails', () => {
  const fake = ['sk', 'a'.repeat(24)].join('-');
  const result = run('packaged', tree({ ...CLEAN_DIST, 'dist/main/main.js': `const k = '${fake}';\n` }));
  assert(result.status === 1, `expected 1, got ${result.status}`);
  assert(result.stderr.includes('OpenAI-style API key'), 'expected the API-key reason');
});

check('a bearer token literal fails', () => {
  const fake = 'Bearer ' + 'b'.repeat(32);
  const result = run('packaged', tree({ ...CLEAN_DIST, 'dist/main/main.js': `const h = '${fake}';\n` }));
  assert(result.status === 1, `expected 1, got ${result.status}`);
  assert(result.stderr.includes('bearer token literal'), 'expected the bearer reason');
});

check('a 64-char hex key fails', () => {
  const fake = '0123456789abcdef'.repeat(4);
  const result = run('packaged', tree({ ...CLEAN_DIST, 'dist/main/main.js': `const k = '${fake}';\n` }));
  assert(result.status === 1, `expected 1, got ${result.status}`);
  assert(result.stderr.includes('64-char hex key'), 'expected the hex-key reason');
});

check('the generated support key file is allowlisted', () => {
  const fake = 'd'.repeat(64);
  const result = run(
    'packaged',
    tree({
      ...CLEAN_DIST,
      'dist/main/generated/supportKey.js': `exports.SUPPORT_KEY = '${fake}';\n`,
      'dist/main/generated/supportKey.js.map': JSON.stringify({ sourcesContent: [fake] }),
    })
  );
  assert(result.status === 0, `expected 0, got ${result.status}: ${result.stderr}`);
});

check('.env.example is not treated as a real env file', () => {
  const result = run(
    'packaged',
    tree({
      ...CLEAN_DIST,
      '.env.example': 'SMTP_PASS=your-smtp-password\n',
      'dist/.env.example': 'SMTP_PASS=your-smtp-password\n',
    })
  );
  assert(result.status === 0, `expected 0, got ${result.status}: ${result.stderr}`);
});

check('a placeholder-looking key is not a leak', () => {
  const result = run(
    'packaged',
    tree({ ...CLEAN_DIST, 'dist/main/main.js': "const k = 'your-api-key-goes-here-xx';\n" })
  );
  assert(result.status === 0, `expected 0, got ${result.status}: ${result.stderr}`);
});

check('packaged mode without dist fails with a clear message', () => {
  const empty = tree({ 'package.json': '{}\n' });
  const result = run('packaged', empty);
  assert(result.status === 1, `expected 1, got ${result.status}`);
  assert(result.stderr.includes('not found'), 'expected the "not found" hint');
});

// ---------------------------------------------------------------------------
// Source mode
// ---------------------------------------------------------------------------
check('source-mode fallback walk finds a key.txt', () => {
  const result = run('source', tree({ 'key.txt': 'x\n', 'README.md': 'hi\n' }));
  assert(result.status === 1, `expected 1, got ${result.status}`);
  assert(result.stderr.includes('key.txt'), 'expected the key.txt path in the report');
});

check('source-mode fallback walk passes a clean tree', () => {
  const result = run('source', tree({ 'README.md': 'hi\n', 'src/app.ts': 'export const x = 1;\n' }));
  assert(result.status === 0, `expected 0, got ${result.status}: ${result.stderr}`);
});

check('the real repository passes the source gate', () => {
  const result = run('source', ROOT);
  assert(
    result.status === 0,
    `expected 0, got ${result.status}:\n${result.stderr || result.stdout}`
  );
});

// ---------------------------------------------------------------------------
for (const dir of trees) cleanup(dir);

console.log('');
if (failed === 0) {
  console.log(`ALL PASSED (${passed}/${passed})`);
  process.exit(0);
} else {
  console.log(`${failed} FAILED, ${passed} passed (${passed + failed} checks)`);
  process.exit(1);
}
