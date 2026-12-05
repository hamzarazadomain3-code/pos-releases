#!/usr/bin/env node
/**
 * The i18n key parity guard.
 *
 * Every user-facing string must exist in BOTH `en.json` and `ur.json`. A key
 * that exists only in English is a screen that quietly stays English when the
 * owner switches the app to Urdu — and the FirstRun wizard (the FIRST screen a
 * new shop ever sees) carried 49 of them for a long time, plus
 * `errors.login_failed`. Nothing caught it, because the existing suites only
 * compare the keys of ONE feature at a time.
 *
 * This suite compares the WHOLE files, key for key:
 *
 *   1. every English key exists in Urdu (no missing translation)
 *   2. every Urdu key exists in English (no orphan / stale translation)
 *   3. no translation is an empty string
 *   4. the two files are real UTF-8 with no mojibake (the U+FFFD glyph)
 *
 * It is pure Node (no Electron, no build) — the cheapest permanent guard in
 * the repo. Run it with:
 *
 *   npm run test:i18nParity
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const EN = path.join(ROOT, 'src', 'renderer', 'src', 'i18n', 'en.json');
const UR = path.join(ROOT, 'src', 'renderer', 'src', 'i18n', 'ur.json');

let passed = 0;
let failed = 0;

function check(name, condition, detail = '') {
  if (condition) {
    console.log(`  [PASS] ${name}${detail ? ' — ' + detail : ''}`);
    passed++;
  } else {
    console.error(`  [FAIL] ${name}${detail ? ' — ' + detail : ''}`);
    failed++;
  }
}

function section(title) {
  console.log(`\n=== ${title} ===`);
}

/** Every leaf key of a nested i18n object, as dotted paths. */
function flatten(obj, prefix = '') {
  const out = new Map();
  for (const [key, value] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [k, v] of flatten(value, full)) out.set(k, v);
    } else {
      out.set(full, value);
    }
  }
  return out;
}

console.log('=== test_i18nParity (the i18n key parity guard) ===');

const enRaw = fs.readFileSync(EN, 'utf8');
const urRaw = fs.readFileSync(UR, 'utf8');

let en;
let ur;
try {
  en = JSON.parse(enRaw);
} catch (e) {
  console.error(`en.json is not valid JSON: ${e && e.message ? e.message : e}`);
  process.exit(1);
}
try {
  ur = JSON.parse(urRaw);
} catch (e) {
  console.error(`ur.json is not valid JSON: ${e && e.message ? e.message : e}`);
  process.exit(1);
}

const enKeys = flatten(en);
const urKeys = flatten(ur);

section('The two files');
check('en.json parsed', !!en, `${enKeys.size} leaf keys`);
check('ur.json parsed', !!ur, `${urKeys.size} leaf keys`);

section('Every English key has an Urdu translation');
const missingInUr = [...enKeys.keys()].filter((k) => !urKeys.has(k));
check(
  'no key is missing from ur.json',
  missingInUr.length === 0,
  missingInUr.length ? `${missingInUr.length} missing: ${missingInUr.slice(0, 12).join(', ')}` : 'all present'
);

section('Every Urdu key exists in English');
const orphanInUr = [...urKeys.keys()].filter((k) => !enKeys.has(k));
check(
  'no key is orphaned in ur.json',
  orphanInUr.length === 0,
  orphanInUr.length ? `${orphanInUr.length} orphaned: ${orphanInUr.slice(0, 12).join(', ')}` : 'all present'
);

section('No translation is empty');
const emptyUr = [...urKeys.entries()]
  .filter(([, v]) => typeof v === 'string' && v.trim() === '')
  .map(([k]) => k);
check('ur.json has no empty string', emptyUr.length === 0, emptyUr.slice(0, 12).join(', ') || 'none');
const emptyEn = [...enKeys.entries()]
  .filter(([, v]) => typeof v === 'string' && v.trim() === '')
  .map(([k]) => k);
check('en.json has no empty string', emptyEn.length === 0, emptyEn.slice(0, 12).join(', ') || 'none');

section('Real UTF-8, no mojibake');
check('en.json holds no U+FFFD', !enRaw.includes('�'), '');
check('ur.json holds no U+FFFD', !urRaw.includes('�'), '');
const urHasUrdu = /[؀-ۿ]/.test(urRaw);
check('ur.json really contains Urdu script', urHasUrdu, urHasUrdu ? 'yes' : 'no');

section('The counts');
check(
  'the two files carry the same number of keys',
  enKeys.size === urKeys.size,
  `${enKeys.size} English / ${urKeys.size} Urdu`
);

console.log(`\n${passed - failed}/${passed} checks passed.`);
if (failed) {
  console.error(`${failed} check(s) FAILED`);
  process.exit(1);
}
console.log('All i18n parity checks passed.');
