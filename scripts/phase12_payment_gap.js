// Investigation for Phase 1.2: real cause of the payment-breakdown vs total-sales gap.
// READ-ONLY against the owner's DB copy.
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('E:/antigravty/db-copy/pos-copy.db', { readOnly: true });

console.log('=== PRAGMA table_info(payments) ===');
for (const c of db.prepare('PRAGMA table_info(payments)').all()) {
  console.log(`  ${c.cid}\t${c.name}\t${c.type}\tnotnull=${c.notnull}\tdflt=${c.dflt_value}`);
}
console.log('=== PRAGMA table_info(sales) ===');
for (const c of db.prepare('PRAGMA table_info(sales)').all()) {
  console.log(`  ${c.cid}\t${c.name}\t${c.type}\tnotnull=${c.notnull}\tdflt=${c.dflt_value}`);
}

console.log('');
console.log('=== Per-sale reconciliation (completed sales, last 40) ===');
console.log('id | invoice_no | total_amount | returned_amount | pay_sum | pay_count | modes | gap');
const rows = db.prepare(`
  SELECT s.id, s.invoice_no, s.total_amount, COALESCE(s.returned_amount,0) AS returned_amount,
         (SELECT COALESCE(SUM(p.amount),0) FROM payments p WHERE p.sale_id = s.id) AS pay_sum,
         (SELECT COUNT(*) FROM payments p WHERE p.sale_id = s.id) AS pay_count,
         (SELECT GROUP_CONCAT(p.mode || ':' || p.amount, '|') FROM payments p WHERE p.sale_id = s.id) AS modes
    FROM sales s
   WHERE s.status = 'completed'
   ORDER BY s.id DESC LIMIT 40
`).all();
for (const r of rows) {
  const net = Number(r.total_amount) - Number(r.returned_amount);
  const gap = net - Number(r.pay_sum);
  console.log(`${r.id} | ${r.invoice_no} | ${r.total_amount} | ${r.returned_amount} | ${r.pay_sum} | ${r.pay_count} | ${r.modes} | ${gap.toFixed(2)}`);
}

console.log('');
console.log('=== Aggregate over ALL completed sales ===');
const agg = db.prepare(`
  SELECT COUNT(*) AS bills,
         COALESCE(SUM(total_amount - COALESCE(returned_amount,0)),0) AS net_sales,
         COALESCE((SELECT SUM(p.amount) FROM payments p JOIN sales s2 ON s2.id = p.sale_id WHERE s2.status='completed'),0) AS pay_sum
    FROM sales WHERE status='completed'
`).get();
console.log('bills=' + agg.bills, 'net_sales=' + agg.net_sales, 'pay_sum=' + agg.pay_sum, 'gap=' + (agg.net_sales - agg.pay_sum).toFixed(2));

console.log('');
console.log('=== By payment mode ===');
for (const r of db.prepare(`
  SELECT p.mode, COUNT(*) AS n, COALESCE(SUM(p.amount),0) AS total
    FROM payments p JOIN sales s ON s.id = p.sale_id
   WHERE s.status='completed' GROUP BY p.mode ORDER BY total DESC`).all()) {
  console.log(`  ${r.mode}: n=${r.n} total=${r.total}`);
}

console.log('');
console.log('=== Returned sales (status=returned) ===');
const ret = db.prepare(`
  SELECT COUNT(*) AS n, COALESCE(SUM(total_amount),0) AS amt,
         COALESCE((SELECT SUM(p.amount) FROM payments p JOIN sales s3 ON s3.id=p.sale_id WHERE s3.status='returned'),0) AS pay
    FROM sales WHERE status='returned'`).get();
console.log(JSON.stringify(ret));

console.log('');
console.log('=== Sales with pay_count > 1 (split payments) ===');
for (const r of db.prepare(`
  SELECT s.id, s.invoice_no, s.total_amount, COUNT(p.id) AS n,
         (SELECT GROUP_CONCAT(p.mode || ':' || p.amount, '|') FROM payments p2 WHERE p2.sale_id = s.id) AS modes
    FROM sales s JOIN payments p ON p.sale_id = s.id
   WHERE s.status='completed' GROUP BY s.id HAVING n > 1 LIMIT 20`).all()) {
  console.log(JSON.stringify(r));
}

console.log('');
console.log('=== payment modes distribution incl. returned/voided ===');
for (const r of db.prepare(`
  SELECT s.status, p.mode, COUNT(*) AS n, COALESCE(SUM(p.amount),0) AS total
    FROM payments p JOIN sales s ON s.id = p.sale_id GROUP BY s.status, p.mode ORDER BY s.status, total DESC`).all()) {
  console.log(`  ${r.status} | ${r.mode} | n=${r.n} | total=${r.total}`);
}

db.close();
