// STEP 0 verification for the read-only owner DB copy.
// Opens E:\antigravty\db-copy\pos-copy.db ONLY. Never the live pos.db.
const { DatabaseSync } = require('node:sqlite');

const COPY = 'E:/antigravty/db-copy/pos-copy.db';

const db = new DatabaseSync(COPY, { readOnly: true });

console.log('=== PRAGMA integrity_check (full result rows) ===');
const integrity = db.prepare('PRAGMA integrity_check').all();
console.log(JSON.stringify(integrity, null, 2));
const integrityOk = integrity.length === 1 && integrity[0].integrity_check === 'ok';
console.log('integrity_ok=' + integrityOk);

console.log('');
console.log('=== PRAGMA table_info(sale_items) ===');
const cols = db.prepare('PRAGMA table_info(sale_items)').all();
for (const c of cols) {
  console.log(`  ${c.cid}\t${c.name}\t${c.type}\tnotnull=${c.notnull}\tdflt=${c.dflt_value}\tpk=${c.pk}`);
}
console.log('SALE_ITEMS_COLUMNS=' + cols.map((c) => c.name).join(','));

console.log('');
console.log('=== PRAGMA table_info(alert_log) ===');
const alertCols = db.prepare('PRAGMA table_info(alert_log)').all();
for (const c of alertCols) {
  console.log(`  ${c.cid}\t${c.name}\t${c.type}\tnotnull=${c.notnull}\tdflt=${c.dflt_value}`);
}
console.log('ALERT_LOG_COLUMNS=' + alertCols.map((c) => c.name).join(','));

console.log('');
console.log('=== PRAGMA table_info(audits) ===');
const auditCols = db.prepare('PRAGMA table_info(audits)').all();
for (const c of auditCols) {
  console.log(`  ${c.cid}\t${c.name}\t${c.type}\tnotnull=${c.notnull}\tdflt=${c.dflt_value}`);
}
console.log('AUDITS_COLUMNS=' + auditCols.map((c) => c.name).join(','));

console.log('');
console.log('=== audits.status DDL from sqlite_master ===');
const auditsSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='audits'").get();
console.log(auditsSql ? auditsSql.sql : '(no audits table)');
console.log('HAS_CHECK_CONSTRAINT_ON_STATUS=' + /status[^,]*CHECK/i.test(auditsSql ? auditsSql.sql : ''));

console.log('');
console.log('=== products columns ===');
const prodCols = db.prepare('PRAGMA table_info(products)').all();
console.log('PRODUCTS_COLUMNS=' + prodCols.map((c) => c.name).join(','));

console.log('');
console.log('=== row counts ===');
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all();
for (const t of tables) {
  try {
    const r = db.prepare(`SELECT COUNT(*) AS c FROM "${t.name}"`).get();
    console.log(`  ${t.name}: ${r.c}`);
  } catch (e) {
    console.log(`  ${t.name}: ERROR ${e.message}`);
  }
}

db.close();
