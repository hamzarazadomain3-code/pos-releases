const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('E:/antigravty/db-copy/pos-copy.db', { readOnly: true });

const f = '2026-10-08';
const t = '2026-11-07';

const salesWithPayments = db.prepare(
  SELECT s.id, (s.total_amount - COALESCE(s.returned_amount,0)) AS net_total, p.mode, p.amount
  FROM sales s
  JOIN payments p ON p.sale_id = s.id
  WHERE s.status='completed' AND date(s.created_at) BETWEEN date(?) AND date(?)
  ORDER BY s.id, p.mode
).all(f, t);

const salesMap = new Map();
for (const row of salesWithPayments) {
  let sale = salesMap.get(row.id);
  if (!sale) { sale = { id: row.id, net_total: row.net_total, payments: [] }; salesMap.set(row.id, sale); }
  sale.payments.push({ mode: row.mode, amount: row.amount });
}
const salesArray = Array.from(salesMap.values());

const collectedByMode = new Map();
let totalCollected = 0;
let totalSales = 0;

for (const sale of salesArray) {
  totalSales += sale.net_total;
  const tenderedByMode = new Map();
  let tendered = 0;
  for (const p of sale.payments) {
    tendered += p.amount;
    tenderedByMode.set(p.mode, (tenderedByMode.get(p.mode) || 0) + p.amount);
  }
  const given = Math.max(0, tendered - sale.net_total);
  const modesByAmount = Array.from(tenderedByMode.entries()).sort((a, b) => {
    const cashFirst = a[0] === 'Cash' ? -1 : (b[0] === 'Cash' ? 1 : 0);
    return cashFirst || b[1] - a[1];
  });
  let remainingGiven = given;
  for (const [mode, amt] of modesByAmount) {
    const alloc = Math.min(amt, remainingGiven);
    const collected = amt - alloc;
    collectedByMode.set(mode, (collectedByMode.get(mode) || 0) + collected);
    totalCollected += collected;
    remainingGiven -= alloc;
    if (remainingGiven <= 0.0001) break;
  }
}

const remainder = totalSales - totalCollected;
console.log('Total sales (net):', totalSales.toFixed(2));
console.log('Total collected:', totalCollected.toFixed(2));
console.log('Remainder:', remainder.toFixed(2));
console.log('Breakdown:');
for (const [mode, total] of collectedByMode) {
  console.log('  ', mode, ':', total.toFixed(2));
}
