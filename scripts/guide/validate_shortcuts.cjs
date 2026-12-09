const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const en = require(path.join(ROOT, 'docs/guide/en.json'));
const ro = require(path.join(ROOT, 'docs/guide/ro.json'));

// Extract all shortcut IDs from the registry
const shortcutsContent = fs.readFileSync(path.join(ROOT, 'src/shared/shortcuts.ts'), 'utf8');
const shortcutIds = [];
const regex = /id:\s*['"]([a-z_]+)['"]/g;
let match;
while ((match = regex.exec(shortcutsContent)) !== null) {
  shortcutIds.push(match[1]);
}
console.log('Registry shortcut IDs:', shortcutIds.length);
console.log(shortcutIds.sort().join(', '));

// Check all {shortcut:id} placeholders in en.json
const placeholderRegex = /\{shortcut:([a-z_]+)\}/g;
const enStr = JSON.stringify(en);
const placeholders = [];
while ((match = placeholderRegex.exec(enStr)) !== null) {
  placeholders.push(match[1]);
}
console.log('\nPlaceholders in EN:', placeholders.length);
const missing = placeholders.filter(p => !shortcutIds.includes(p));
console.log('Missing from registry:', missing.length ? missing : 'NONE');

// Check RO placeholders
const roStr = JSON.stringify(ro);
const roPlaceholders = [];
while ((match = placeholderRegex.exec(roStr)) !== null) {
  roPlaceholders.push(match[1]);
}
console.log('\nPlaceholders in RO:', roPlaceholders.length);
const roMissing = roPlaceholders.filter(p => !shortcutIds.includes(p));
console.log('RO Missing from registry:', roMissing.length ? roMissing : 'NONE');

// Check for duplicate step IDs
function collectStepIds(obj) {
  const ids = [];
  for (const ch of obj.chapters) {
    for (const sec of ch.sections) {
      for (const step of sec.steps) {
        ids.push(step.id);
      }
    }
  }
  return ids;
}
const enIds = collectStepIds(en);
const roIds = collectStepIds(ro);
const dupEn = enIds.filter((id, i) => enIds.indexOf(id) !== i);
const dupRo = roIds.filter((id, i) => roIds.indexOf(id) !== i);
console.log('\nDuplicate EN step IDs:', dupEn.length ? dupEn : 'NONE');
console.log('Duplicate RO step IDs:', dupRo.length ? dupRo : 'NONE');
console.log('ID parity:', JSON.stringify(enIds.sort()) === JSON.stringify(roIds.sort()) ? 'MATCH' : 'MISMATCH');