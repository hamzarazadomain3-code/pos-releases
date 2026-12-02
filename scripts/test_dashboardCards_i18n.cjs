// Phase E — verify the new dashboardCards i18n section is real Urdu.
// test:utf8 only proves the bytes are valid UTF-8; this proves the LANGUAGE.
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const en = JSON.parse(fs.readFileSync(path.join(root, 'src/renderer/src/i18n/en.json'), 'utf8'));
const ur = JSON.parse(fs.readFileSync(path.join(root, 'src/renderer/src/i18n/ur.json'), 'utf8'));

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) {
    console.log('  [PASS] ' + name);
    pass++;
  } else {
    console.log('  [FAIL] ' + name + (extra ? ' — ' + extra : ''));
    fail++;
  }
}

console.log('=== 1 — the dashboardCards section exists in both languages ===');
check('en.json has dashboardCards', !!en.dashboardCards);
check('ur.json has dashboardCards', !!ur.dashboardCards);

const enKeys = Object.keys(en.dashboardCards || {}).sort();
const urKeys = Object.keys(ur.dashboardCards || {}).sort();
check('the key sets are identical', JSON.stringify(enKeys) === JSON.stringify(urKeys),
  'en=' + enKeys.length + ' ur=' + urKeys.length);
check('no empty Urdu string', urKeys.every((k) => typeof ur.dashboardCards[k] === 'string' && ur.dashboardCards[k].trim().length > 0));

console.log('=== 2 — every Urdu string is Urdu script (not Latin, not Malayalam) ===');
// Arabic block: U+0600–U+06FF, plus U+0750–U+077F (Urdu superscripts)
const isArabic = (ch) => {
  const c = ch.codePointAt(0);
  return (c >= 0x0600 && c <= 0x06ff) || (c >= 0x0750 && c <= 0x077f);
};
// Malayalam block: U+0D00–U+0D7F (a bug that hit the ur.json before)
const isMalayalam = (ch) => {
  const c = ch.codePointAt(0);
  return c >= 0x0d00 && c <= 0x0d7f;
};
for (const k of urKeys) {
  const s = ur.dashboardCards[k];
  const hasArabic = [...s].some(isArabic);
  const hasMalayalam = [...s].some(isMalayalam);
  const hasLatinWord = /[A-Za-z]{3,}/.test(s);
  check('"' + k + '" is Arabic script', hasArabic, JSON.stringify(s));
  check('"' + k + '" has no Malayalam characters', !hasMalayalam, JSON.stringify(s));
  if (hasLatinWord) {
    // Allowed: the interpolation placeholders {{...}} only.
    const stripped = s.replace(/\{\{[^}]+\}\}/g, '');
    check('"' + k + '" has no Latin words outside the placeholders', !/[A-Za-z]{3,}/.test(stripped), JSON.stringify(s));
  }
}

console.log('=== 3 — the interpolation placeholders match the English ones ===');
for (const k of enKeys) {
  const ph = (s) => (String(s).match(/\{\{[^}]+\}\}/g) || []).sort().join(',');
  check('"' + k + '" placeholders match', ph(en.dashboardCards[k]) === ph(ur.dashboardCards[k]),
    'en=' + ph(en.dashboardCards[k]) + ' ur=' + ph(ur.dashboardCards[k]));
}

console.log('=== 4 — the whole file still parses and the other sections survived ===');
check('en.json still has the backup section', !!en.backup);
check('ur.json still has the backup section', !!ur.backup);
check('ur.json still has the dashboard section', !!ur.dashboard);

console.log('=== 5 — the legacy dashboard grid is bilingual too ===');
const enLegacy = Object.keys(en.dashboardLegacy || {}).sort();
const urLegacy = Object.keys(ur.dashboardLegacy || {}).sort();
check('the dashboardLegacy section exists in both languages', enLegacy.length > 0 && urLegacy.length > 0);
check('both languages have the same legacy keys', JSON.stringify(enLegacy) === JSON.stringify(urLegacy),
  `${enLegacy.length} vs ${urLegacy.length}`);
check('every legacy Urdu string is non-empty',
  urLegacy.every((k) => typeof ur.dashboardLegacy[k] === 'string' && ur.dashboardLegacy[k].trim().length > 0));
check('every legacy Urdu string is in the Arabic script',
  urLegacy.every((k) => [...ur.dashboardLegacy[k]].some(isArabic)));
check('no Malayalam character slipped into the legacy Urdu',
  urLegacy.every((k) => ![...ur.dashboardLegacy[k]].some(isMalayalam)));
for (const k of enLegacy) {
  const ph = (s) => (String(s).match(/\{\{[^}]+\}\}/g) || []).sort().join(',');
  check('"' + k + '" placeholders match', ph(en.dashboardLegacy[k]) === ph(ur.dashboardLegacy[k]),
    'en=' + ph(en.dashboardLegacy[k]) + ' ur=' + ph(ur.dashboardLegacy[k]));
  const stripped = String(ur.dashboardLegacy[k]).replace(/\{\{[^}]+\}\}/g, '');
  check('"' + k + '" has no Latin words', !/[A-Za-z]{3,}/.test(stripped), JSON.stringify(ur.dashboardLegacy[k]));
}

console.log('\n' + pass + '/' + (pass + fail) + ' checks passed.');
if (fail > 0) {
  console.log('FAILED: ' + fail + ' checks');
  process.exit(1);
}
console.log('All dashboard-card i18n checks passed.');
