// verify_db_copy.js
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('E:/antigravty/db-copy/pos-copy.db', { readOnly: true });
console.log('=== integrity_check ===');
console.log(JSON.stringify(db.prepare('PRAGMA integrity_check').all(), null, 2));
for (const t of ['sale_items','payments','products','alert_log','audits','promotions']) {
  console.log('=== table_info(' + t + ') ===');
  for (const c of db.prepare('PRAGMA table_info(' + t + ')').all()) console.log('  cid=' + c.cid + ' name=' + c.name + ' type=' + c.type);
}
console.log('=== batch tables ===');
console.log(JSON.stringify(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'batch%' OR name LIKE '%batch%'").all()));
console.log('=== counts ===');
for (const t of ['products','sales','customers','users','shifts']) {
  try { const r = db.prepare('SELECT COUNT(*) AS c FROM "' + t + '"').get(); console.log('  ' + t + ': ' + r.c); } catch(e) { console.log('  ' + t + ': ERROR ' + e.message); }
}
db.close();
