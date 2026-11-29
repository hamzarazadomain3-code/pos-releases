/**
 * Smart PO quantity methods suite (Phase 6, M6.G).
 *
 * Pure Node — no Electron needed.
 */
const purchaseCalc = require('../dist/shared/purchaseCalc.js');

let checks = 0;
let failures = 0;

function check(name, condition, detail) {
  checks++;
  if (!condition) failures++;
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}${detail ? ' -- ' + detail : ''}`);
  return condition;
}

function section(title) {
  console.log(`\n=== ${title} ===`);
}

const near = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-6;

function run() {
  section('1 - manual method');

  check('manual returns 0', purchaseCalc.suggestQuantity({ stock_qty: 5, min_stock_level: 10 }, 'manual') === 0, '');

  section('2 - bySales method');

  check('bySales = avgDaily × leadTime', near(purchaseCalc.suggestQuantity({ stock_qty: 5 }, 'bySales', { avgDailySales: 2, leadTimeDays: 7 }), 14), '');
  check('bySales clamped >= 0', near(purchaseCalc.suggestQuantity({ stock_qty: 5 }, 'bySales', { avgDailySales: -5, leadTimeDays: 7 }), 0), '');
  check('bySales with no history = 0', near(purchaseCalc.suggestQuantity({ stock_qty: 5 }, 'bySales', {}), 0), '');

  section('3 - byDuration method');

  check('byDuration = avgDaily × days', near(purchaseCalc.suggestQuantity({ stock_qty: 5 }, 'byDuration', { avgDailySales: 3, durationDays: 30 }), 90), '');
  check('byDuration clamped >= 0', near(purchaseCalc.suggestQuantity({ stock_qty: 5 }, 'byDuration', { avgDailySales: 0, durationDays: 30 }), 0), '');

  section('4 - byMinStock method');

  check('byMinStock = max(0, min - stock)', near(purchaseCalc.suggestQuantity({ stock_qty: 5, min_stock_level: 10 }, 'byMinStock'), 5), '');
  check('byMinStock = 0 when stock >= min', near(purchaseCalc.suggestQuantity({ stock_qty: 15, min_stock_level: 10 }, 'byMinStock'), 0), '');
  check('byMinStock = 0 when no min', near(purchaseCalc.suggestQuantity({ stock_qty: 5 }, 'byMinStock'), 0), '');

  section('5 - byMaxStock method');

  check('byMaxStock = max(0, max - stock)', near(purchaseCalc.suggestQuantity({ stock_qty: 5, max_stock_level: 20 }, 'byMaxStock'), 15), '');
  check('byMaxStock = 0 when stock >= max', near(purchaseCalc.suggestQuantity({ stock_qty: 25, max_stock_level: 20 }, 'byMaxStock'), 0), '');
  check('byMaxStock = 0 when no max', near(purchaseCalc.suggestQuantity({ stock_qty: 5 }, 'byMaxStock'), 0), '');

  section('6 - reorder_qty takes precedence in suggestedQty (existing)');

  check('reorder_qty used first', near(purchaseCalc.suggestedQty({ stock_qty: 5, reorder_qty: 20, min_stock_level: 10 }), 20), '');
  check('max used second', near(purchaseCalc.suggestedQty({ stock_qty: 5, max_stock_level: 20, min_stock_level: 10 }), 15), '');
  check('min used third', near(purchaseCalc.suggestedQty({ stock_qty: 5, min_stock_level: 10 }), 5), '');
  check('0 when nothing set', near(purchaseCalc.suggestedQty({ stock_qty: 5 }), 0), '');

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    process.exit(1);
  }
  console.log('All smart PO checks passed.');
  process.exit(0);
}

run();