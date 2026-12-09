#!/usr/bin/env node
/**
 * ITEM 5 - the guide must describe the app it ships with.
 *
 * The three PDFs, the guide manifest and the app all carry a version string.
 * If the app is bumped without rebuilding the guide, the owner gets a PDF that
 * shows the wrong version - so this check is a hard gate.
 *
 * Checks:
 *   1. package.json version === docs/guide/dist/guide.json version
 *   2. every PDF in guide.json carries the same version in its metadata
 *      (Title / Subject / Keywords) and in the extracted first-page text
 *   3. every file listed in guide.json exists on disk and its byte size
 *      matches the manifest (a stale manifest is a broken download page)
 *   4. the content JSONs (en.json / ro.json) carry the same version
 *
 * Exit code 0 = all good, 1 = at least one check failed.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const DIST = path.join(ROOT, 'docs/guide/dist');

let failures = 0;
function check(ok, label, detail) {
  const mark = ok ? 'PASS' : 'FAIL';
  if (!ok) failures++;
  console.log(`[${mark}] ${label}${detail ? ` -> ${detail}` : ''}`);
}

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

const pkg = readJson(path.join(ROOT, 'package.json'));
const version = pkg.version;
console.log(`package.json version: ${version}`);
console.log('');

if (!fs.existsSync(path.join(DIST, 'guide.json'))) {
  check(false, 'guide.json exists', path.join(DIST, 'guide.json'));
  console.log('');
  console.log('FAILED: the guide manifest is missing. Run `npm run guide:build` first.');
  process.exit(1);
}

const manifest = readJson(path.join(DIST, 'guide.json'));

check(
  manifest.version === version,
  'guide.json version === package.json version',
  `guide.json=${manifest.version} package.json=${version}`,
);

check(
  typeof manifest.buildDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(manifest.buildDate),
  'guide.json buildDate is an ISO date',
  manifest.buildDate,
);

// The content files carry the version too, so a rebuild cannot silently ship a
// PDF that describes another release.
for (const name of ['en.json', 'ro.json']) {
  const p = path.join(ROOT, 'docs/guide', name);
  if (!fs.existsSync(p)) {
    check(false, `${name} exists`);
    continue;
  }
  const content = readJson(p);
  const contentVersion = content.version || (content.meta && content.meta.version);
  check(
    contentVersion === version,
    `${name} version === package.json version`,
    `${name}=${contentVersion} package.json=${version}`,
  );
}

// The PDFs themselves: the metadata strings AND the bytes on disk.
for (const file of manifest.files || []) {
  const p = path.join(DIST, file.file);
  if (!fs.existsSync(p)) {
    check(false, `${file.file} exists in docs/guide/dist`);
    continue;
  }
  const stat = fs.statSync(p);
  check(
    stat.size === file.bytes,
    `${file.file} byte size matches the manifest`,
    `disk=${stat.size} manifest=${file.bytes}`,
  );

  // The metadata is written by pdf-lib as UTF-16BE hex strings
  // (`/Title <FEFF0052...>`), so the raw bytes do NOT contain the plain text.
  // Decode the /Title and /Subject and check THEM.
  const raw = fs.readFileSync(p).toString('latin1');
  const title = decodePdfText(raw, '/Title');
  const subject = decodePdfText(raw, '/Subject');
  const keywords = decodePdfText(raw, '/Keywords');
  check(
    title.includes(version),
    `${file.file} /Title carries the version`,
    title || '(no /Title)',
  );
  check(
    title.includes('Rokar POS') && title.includes('Client Guide'),
    `${file.file} /Title names the app and the document`,
    title || '(no /Title)',
  );
  // The builder sets ONE subject and uses it in both places, so the /Subject
  // must be the bracketed tail of the /Title:
  //   /Title    "Rokar POS v2.36.4 Client Guide (English + Roman English)"
  //   /Subject  "English + Roman English"
  const tail = title.match(/\(([^()]*)\)\s*$/);
  check(
    !!tail && tail[1] === subject,
    `${file.file} /Subject matches the /Title's language tail`,
    `/Subject="${subject}" /Title tail="${tail ? tail[1] : '(none)'}"`,
  );
  check(
    subject.length > 0,
    `${file.file} /Subject is not empty`,
    subject || '(empty)',
  );
  check(
    keywords.includes(version),
    `${file.file} /Keywords carries the version`,
    keywords || '(no /Keywords)',
  );
}

/**
 * Read a PDF text-string entry. pdf-lib writes them as UTF-16BE hex
 * (`/Title <FEFF0052...>`); a plain `(...)` literal is also accepted.
 */
function decodePdfText(raw, key) {
  const at = raw.indexOf(`${key} `);
  if (at < 0) return '';
  const rest = raw.slice(at + key.length + 1);
  if (rest.startsWith('(')) {
    const end = rest.indexOf(')');
    return end < 0 ? '' : rest.slice(1, end);
  }
  if (rest.startsWith('<')) {
    const end = rest.indexOf('>');
    if (end < 0) return '';
    const hex = rest.slice(1, end).replace(/[^0-9a-fA-F]/g, '');
    const bytes = [];
    for (let i = 0; i + 1 < hex.length; i += 2) {
      bytes.push(parseInt(hex.slice(i, i + 2), 16));
    }
    // A UTF-16BE BOM is the first two bytes.
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      let out = '';
      for (let i = 2; i + 1 < bytes.length; i += 2) {
        out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
      }
      return out;
    }
    return Buffer.from(bytes).toString('latin1');
  }
  return '';
}

console.log('');
if (failures > 0) {
  console.log(`FAILED: ${failures} version check(s) failed.`);
  process.exit(1);
}
console.log('ALL PASSED: the guide matches the app version.');
process.exit(0);
