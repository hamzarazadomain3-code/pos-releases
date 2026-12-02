#!/usr/bin/env node
/**
 * Phase E — Dashboard upgrade (the permanent guard).
 *
 * Runs the REAL dashboard services against a throwaway database:
 *   - the pure range + % change maths (resolveDashboardRange / percentChange);
 *   - an EMPTY database (all zeros, no crash, no NaN);
 *   - the seeded numbers against a hand-computed expectation (sales, bills,
 *     average bill, gross profit, expenses, udhaar given/received, top
 *     products, low stock, expiring counts);
 *   - the previous period and the % change — including the zero-base case
 *     that must read "N/A" and never Infinity;
 *   - the two older totals (the returned bills, the cash collected — and that
 *     a voided bill's cash is NOT counted);
 *   - the SHOP's business day, not UTC: a ledger entry one second before the
 *     shop's midnight belongs to the previous shop day;
 *   - the branch filter (the sales cards follow the selected branch);
 *   - the cash-in-drawer card (opening + cash sales - refunds);
 *   - the performance target: the whole payload under 300 ms on a database
 *     with 100k sales, plus the EXPLAIN QUERY PLAN proof that the new
 *     expression indexes are actually used;
 *   - migration 099 upgrades a populated pre-099 database idempotently.
 *
 * Run: npm run test:dashboardMetrics   (after build:main)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');
const { DatabaseSync } = require('node:sqlite');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-dashboard-metrics-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'live.db');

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

function close(actual, expected, tolerance = 0.005) {
  return Math.abs(Number(actual) - Number(expected)) <= tolerance;
}

/**
 * A calendar day (YYYY-MM-DD) in the shop's timezone.
 *
 * The formatter is CACHED: the performance section below formats a date for
 * every one of the 100,000 seeded bills, and building a fresh
 * `Intl.DateTimeFormat` each time made the seeding 3.5x slower.
 */
const _dayFormatters = new Map();
function localDay(date, timeZone) {
  let fmt = _dayFormatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    _dayFormatters.set(timeZone, fmt);
  }
  return fmt.format(date);
}

/** The shop's timezone (the app's default is Asia/Karachi). */
let SHOP_TZ = 'Asia/Karachi';

/**
 * An ISO instant that falls on the requested shop day.
 *
 * The shop's day boundary is its OWN timezone, so the helper must not simply
 * subtract 24 hours in UTC: between 00:00 and 17:00 in Karachi the "yesterday"
 * it produced landed on the day BEFORE yesterday, and every yesterday-card
 * assertion failed. The instant is now anchored to the shop's calendar day.
 */
function isoDaysAgo(days, hours = 12) {
  const target = new Date(Date.now() - days * 86400000);
  const day = localDay(target, SHOP_TZ);
  // An hour in UTC that is still the SAME shop day (any timezone up to ±12).
  const hour = Math.min(12, Math.max(0, hours));
  let d = new Date(`${day}T${String(hour).padStart(2, '0')}:00:00.000Z`);
  if (localDay(d, SHOP_TZ) !== day) d = new Date(`${day}T00:00:00.000Z`);
  return d.toISOString();
}

async function run() {
  const { initDatabase, getDb } = require('../dist/main/db.js');
  await initDatabase();
  const db = getDb();

  const settings = require('../dist/main/services/settings.js');
  const auth = require('../dist/main/services/auth.js');
  const branches = require('../dist/main/services/branches.js');
  const shifts = require('../dist/main/services/shifts.js');
  const cashDrawer = require('../dist/main/services/cashDrawer.js');
  const metricsService = require('../dist/main/services/dashboardMetrics.js');
  const { resolveDashboardRange, percentChange, daysBetween } = require('../dist/shared/dashboardMath.js');

  auth.setSessionUser(1); // the seeded owner

  const shopTz = settings.getSetting('shop_timezone') || 'Asia/Karachi';
  SHOP_TZ = shopTz;
  const today = localDay(new Date(), shopTz);
  const yesterday = localDay(new Date(Date.now() - 86400000), shopTz);

  // ───────────────────────────────────────────────────────────────────────
  section('1 - the pure range + % change maths');

  const rToday = resolveDashboardRange('today', today);
  check('today covers one day', rToday.from === today && rToday.to === today, `${rToday.from}..${rToday.to}`);
  check('today compares against yesterday', rToday.prevFrom === yesterday && rToday.prevTo === yesterday,
    `${rToday.prevFrom}..${rToday.prevTo}`);
  check('today is 1 day long', rToday.days === 1);

  const r7 = resolveDashboardRange('7d', today);
  check('7d spans 7 days', r7.days === 7, String(r7.days));
  check('7d ends today', r7.to === today);
  check('7d starts 6 days earlier', r7.from === localDay(new Date(Date.now() - 6 * 86400000), shopTz), r7.from);
  check('7d compares against the 7 days BEFORE it (ending the day before the range)',
    r7.prevTo === localDay(new Date(Date.now() - 7 * 86400000), shopTz)
      && r7.prevFrom === localDay(new Date(Date.now() - 13 * 86400000), shopTz),
    `${r7.prevFrom}..${r7.prevTo}`);

  const r30 = resolveDashboardRange('30d', today);
  check('30d spans 30 days', r30.days === 30, String(r30.days));
  check('the previous period is exactly as long as the range',
    daysBetween(r30.prevFrom, r30.prevTo) === r30.days,
    `${daysBetween(r30.prevFrom, r30.prevTo)} vs ${r30.days}`);

  const rCustom = resolveDashboardRange('custom', today, '2026-01-10', '2026-01-05');
  check('a custom range is ordered from the earlier day', rCustom.from === '2026-01-05' && rCustom.to === '2026-01-10',
    `${rCustom.from}..${rCustom.to}`);
  check('a custom range counts its days', rCustom.days === 6, String(rCustom.days));
  const rCustomPrev = resolveDashboardRange('custom', today, '2026-01-05', '2026-01-10');
  check('the custom previous period is the 6 days before it',
    rCustomPrev.prevFrom === '2025-12-30' && rCustomPrev.prevTo === '2026-01-04',
    `${rCustomPrev.prevFrom}..${rCustomPrev.prevTo}`);

  const rBadCustom = resolveDashboardRange('custom', today, 'not-a-date', 'also-bad');
  check('a broken custom range falls back to today', rBadCustom.from === today && rBadCustom.to === today);

  check('percentChange computes the rise', percentChange(150, 100) === 50, String(percentChange(150, 100)));
  check('percentChange computes the fall', percentChange(50, 100) === -50, String(percentChange(50, 100)));
  check('percentChange reports no change', percentChange(100, 100) === 0);
  check('percentChange on a ZERO base is null (the UI shows N/A)', percentChange(500, 0) === null);
  check('percentChange on a zero current and a zero base is null', percentChange(0, 0) === null);
  const infinityProbe = percentChange(10, 0);
  check('percentChange never returns Infinity', infinityProbe === null || Number.isFinite(infinityProbe),
    String(infinityProbe));
  check('percentChange handles a negative base', percentChange(-50, -100) === 50, String(percentChange(-50, -100)));

  // ───────────────────────────────────────────────────────────────────────
  section('2 - an EMPTY database (all zeros, no crash)');

  const empty = metricsService.getDashboardMetrics({
    from: today,
    to: today,
    prevFrom: yesterday,
    prevTo: yesterday,
    branchId: null,
  });
  check('the empty dashboard does not throw and returns a payload', !!empty);
  check('empty sales are 0', empty.sales.value === 0, String(empty.sales.value));
  check('empty bills are 0', empty.bills.value === 0);
  check('empty gross profit is 0', empty.grossProfit.value === 0);
  check('empty expenses are 0', empty.expenses.value === 0);
  check('empty udhaar given is 0', empty.udhaarGiven.value === 0);
  check('empty udhaar received is 0', empty.udhaarReceived.value === 0);
  check('empty low stock is 0', empty.lowStock === 0);
  check('empty expiring counts are 0', empty.expiring30 === 0 && empty.expiring60 === 0);
  check('empty top products is an empty list', Array.isArray(empty.topProducts) && empty.topProducts.length === 0);
  check('no drawer means no drawer, not a NaN', empty.drawer.isOpen === false && empty.drawer.expected === 0);
  check('every empty % change is null (N/A), never Infinity',
    [empty.sales.change, empty.grossProfit.change, empty.expenses.change,
      empty.udhaarGiven.change, empty.udhaarReceived.change, empty.bills.change]
      .every((c) => c === null));

  // ───────────────────────────────────────────────────────────────────────
  section('3 - the seeded numbers');

  const branchList = branches.listBranches();
  const defaultBranch = branchList.find((b) => b.is_default) || branchList[0];
  check('the shop has a default branch', !!defaultBranch, JSON.stringify(defaultBranch));
  const second = branches.createBranch({ name: 'Branch Two' });
  check('a second branch can be created', second.ok === true && !!second.id, JSON.stringify(second));
  const branchTwoId = second.id;

  // Products (one normal, one low on stock, one expiring in 20 days)
  const insProduct = db.prepare(
    `INSERT INTO products (name, sku, sale_price, cost_price, stock_qty, low_stock_threshold, expiry_date, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
  );
  const pA = Number(insProduct.run('Alpha', 'SKU-A', 100, 60, 50, 5, null).lastInsertRowid);
  const pB = Number(insProduct.run('Beta', 'SKU-B', 200, 150, 2, 5, null).lastInsertRowid);
  const pC = Number(insProduct.run('Gamma', 'SKU-C', 50, 20, 100, 5, isoDaysAgo(-20).slice(0, 10)).lastInsertRowid);

  const insSale = db.prepare(
    `INSERT INTO sales (invoice_no, customer_id, user_id, shift_id, subtotal, tax_amount, discount_amount,
                        total_amount, status, notes, created_at, branch_id, returned_amount)
     VALUES (?, NULL, 1, ?, ?, 0, 0, ?, ?, NULL, ?, ?, 0)`
  );
  const insItem = db.prepare(
    `INSERT INTO sale_items (sale_id, product_id, qty, unit_price, discount, tax_rate, line_total)
     VALUES (?, ?, ?, ?, 0, 0, ?)`
  );
  const insPay = db.prepare(
    `INSERT INTO payments (sale_id, mode, amount, reference, created_at) VALUES (?, ?, ?, NULL, ?)`
  );

  let invoice = 0;
  function addSale({ total, createdAt, branchId = null, shiftId = null, items = [], cash = 0 }) {
    invoice++;
    // The placeholders, in order: invoice_no, shift_id, subtotal, total_amount,
    // status, created_at, branch_id.
    const id = Number(
      insSale.run(`TST-${invoice}`, shiftId, total, total, 'completed', createdAt, branchId).lastInsertRowid
    );
    for (const it of items) {
      insItem.run(id, it.product, it.qty, it.price, it.qty * it.price);
    }
    if (cash > 0) insPay.run(id, 'Cash', cash, createdAt);
    return id;
  }

  const nowIso = new Date().toISOString();
  const yesterdayIso = isoDaysAgo(1);

  // Today: two sales on the default branch, one on the second branch.
  // Sale 1: 2 x Alpha @ 100 = 200 (cost 2 x 60 = 120 -> profit 80)
  // Sale 2: 1 x Beta  @ 200 = 200 (cost 150 -> profit 50)
  // Sale 3 (branch two): 1 x Gamma @ 50 = 50 (cost 20 -> profit 30)
  addSale({ total: 200, createdAt: nowIso, branchId: defaultBranch.id, items: [{ product: pA, qty: 2, price: 100 }] });
  addSale({ total: 200, createdAt: nowIso, branchId: defaultBranch.id, items: [{ product: pB, qty: 1, price: 200 }] });
  addSale({ total: 50, createdAt: nowIso, branchId: branchTwoId, items: [{ product: pC, qty: 1, price: 50 }] });

  // Yesterday: one sale of 100 (Alpha) -> the previous period's number.
  addSale({ total: 100, createdAt: yesterdayIso, branchId: defaultBranch.id, items: [{ product: pA, qty: 1, price: 100 }] });

  // Expenses: 40 today, 60 yesterday.
  db.prepare(
    `INSERT INTO expenses (category_id, user_id, title, amount, expense_date) VALUES (1, 1, ?, ?, ?)`
  ).run('Shop expense today', 40, today);
  db.prepare(
    `INSERT INTO expenses (category_id, user_id, title, amount, expense_date) VALUES (1, 1, ?, ?, ?)`
  ).run('Shop expense yesterday', 60, yesterday);

  // Udhaar: 500 given today, 200 received today, 300 given yesterday.
  const cust = db.prepare(`INSERT INTO customers (name, balance) VALUES ('Test Customer', ?)`).run(300);
  const customerId = Number(cust.lastInsertRowid);
  db.prepare(
    `INSERT INTO customer_transactions (customer_id, sale_id, amount, type, created_at) VALUES (?, NULL, ?, 'sale', ?)`
  ).run(customerId, 500, nowIso);
  db.prepare(
    `INSERT INTO customer_transactions (customer_id, sale_id, amount, type, created_at) VALUES (?, NULL, ?, 'payment', ?)`
  ).run(customerId, -200, nowIso);
  db.prepare(
    `INSERT INTO customer_transactions (customer_id, sale_id, amount, type, created_at) VALUES (?, NULL, ?, 'sale', ?)`
  ).run(customerId, 300, yesterdayIso);

  const day = metricsService.getDashboardMetrics({
    from: today,
    to: today,
    prevFrom: yesterday,
    prevTo: yesterday,
    branchId: null,
  });

  check('today sales are 450 (200 + 200 + 50)', close(day.sales.value, 450), String(day.sales.value));
  check('today bills are 3', day.bills.value === 3, String(day.bills.value));
  check('today average bill is 150', close(day.avgBill.value, 150), String(day.avgBill.value));
  check('today gross profit is 160 (80 + 50 + 30)', close(day.grossProfit.value, 160), String(day.grossProfit.value));
  check('today expenses are 40', close(day.expenses.value, 40), String(day.expenses.value));
  check('today udhaar given is 500', close(day.udhaarGiven.value, 500), String(day.udhaarGiven.value));
  check('today udhaar received is 200', close(day.udhaarReceived.value, 200), String(day.udhaarReceived.value));
  check('the low stock count is 1 (Beta is under its threshold)', day.lowStock === 1, String(day.lowStock));
  check('the 30-day expiring count is 1 (Gamma expires in 20 days)', day.expiring30 === 1, String(day.expiring30));
  check('the 60-day expiring count is 1 as well', day.expiring60 === 1, String(day.expiring60));
  check('the top products list is ordered by qty sold',
    day.topProducts.length >= 2 && day.topProducts[0].qty_sold >= day.topProducts[1].qty_sold,
    JSON.stringify(day.topProducts.map((p) => [p.name, p.qty_sold])));
  check('the top products list holds Alpha first (2 sold)', day.topProducts[0]?.name === 'Alpha',
    String(day.topProducts[0]?.name));
  check('the udhaar due is the customer balance (500 - 200 = 300)', close(day.udhaarDue, 300), String(day.udhaarDue));
  check('the range reports its real length (one day)', day.range.days === 1, String(day.range.days));
  check('the range carries the previous period', day.range.prevFrom === yesterday && day.range.prevTo === yesterday,
    `${day.range.prevFrom}..${day.range.prevTo}`);

  // ───────────────────────────────────────────────────────────────────────
  section('3b - the two legacy totals (the returns and the cash)');

  // A returned bill (a return is its own negative sale) with a cash payment.
  // It must NOT count as cash (a refund is money OUT) and must NOT count as a
  // sale.
  const returnInfo = db.prepare(
    `INSERT INTO sales (invoice_no, customer_id, user_id, shift_id, subtotal, tax_amount, discount_amount,
                        total_amount, status, notes, created_at, branch_id, returned_amount)
     VALUES (?, NULL, 1, NULL, ?, 0, 0, ?, 'returned', NULL, ?, ?, 0)`
  ).run('TST-RETURN', -80, -80, nowIso, defaultBranch.id);
  check('the returned bill was written', Number(returnInfo.lastInsertRowid) > 0);
  db.prepare(
    `INSERT INTO payments (sale_id, mode, amount, reference, created_at) VALUES (?, 'Cash', ?, NULL, ?)`
  ).run(Number(returnInfo.lastInsertRowid), -80, nowIso);

  // A VOIDED bill with a cash payment: the money never came in.
  const voidInfo = db.prepare(
    `INSERT INTO sales (invoice_no, customer_id, user_id, shift_id, subtotal, tax_amount, discount_amount,
                        total_amount, status, notes, created_at, branch_id, returned_amount)
     VALUES (?, NULL, 1, NULL, ?, 0, 0, ?, 'voided', NULL, ?, ?, 0)`
  ).run('TST-VOID', 500, 500, nowIso, defaultBranch.id);
  db.prepare(
    `INSERT INTO payments (sale_id, mode, amount, reference, created_at) VALUES (?, 'Cash', ?, NULL, ?)`
  ).run(Number(voidInfo.lastInsertRowid), 500, nowIso);

  // A cash payment and a card payment on an EXISTING completed bill — so the
  // sales/bills/profit numbers of the other sections do not move.
  db.prepare(
    `INSERT INTO payments (sale_id, mode, amount, reference, created_at) VALUES (?, 'Cash', ?, NULL, ?)`
  ).run(3, 250, nowIso);
  db.prepare(
    `INSERT INTO payments (sale_id, mode, amount, reference, created_at) VALUES (?, 'Card', ?, NULL, ?)`
  ).run(3, 250, nowIso);

  const withTotals = metricsService.getDashboardMetrics({
    from: today,
    to: today,
    prevFrom: yesterday,
    prevTo: yesterday,
    branchId: null,
  });
  check('the returned bills total is negative (-80)', close(withTotals.saleReturns, -80),
    String(withTotals.saleReturns));
  check('the cash collected counts the cash payment only (250, not the card one)',
    close(withTotals.cashCollected, 250), String(withTotals.cashCollected));
  check("a voided bill's cash is NOT counted", close(withTotals.cashCollected, 250),
    String(withTotals.cashCollected));
  check('a returned bill is not counted as cash either', close(withTotals.cashCollected, 250),
    String(withTotals.cashCollected));
  check('the voided bill is not a sale', close(withTotals.sales.value, 450), String(withTotals.sales.value));
  check('the returned bill is not a sale either', close(withTotals.sales.value, 450),
    String(withTotals.sales.value));

  // ───────────────────────────────────────────────────────────────────────
  section('3c - every card follows the SHOP\'s business day, not UTC');

  // The shop's day starts at its own midnight. The instant just before it
  // belongs to the PREVIOUS shop day even though (in Karachi) its UTC date
  // is still the day before — a calendar-day filter would count it in the
  // wrong card.
  const { resolveShopBusinessRange } = require('../dist/main/services/businessRange.js');
  const shopToday = resolveShopBusinessRange(today, today);
  // `fromUtc` is a SQL timestamp ('YYYY-MM-DD HH:MM:SS') in UTC — the explicit
  // 'Z' matters, because `new Date('2026-12-01 19:00:00')` would be read as
  // LOCAL time by JavaScript and land the entry in the wrong day.
  const fromUtcIso = new Date(`${shopToday.fromUtc.replace(' ', 'T')}Z`).toISOString();
  const boundaryIso = new Date(new Date(fromUtcIso).getTime() - 1000).toISOString();
  const openingIso = fromUtcIso;
  check('the shop day starts before the UTC day does (a real timezone shift)',
    new Date(fromUtcIso).getTime() !== new Date(`${today}T00:00:00.000Z`).getTime(),
    `${fromUtcIso}`);

  const beforeBoundary = metricsService.getDashboardMetrics({
    from: today, to: today, prevFrom: yesterday, prevTo: yesterday, branchId: null,
  });
  db.prepare(
    `INSERT INTO customer_transactions (customer_id, sale_id, amount, type, created_at)
     VALUES (?, NULL, ?, 'sale', ?)`
  ).run(customerId, 11, boundaryIso);
  db.prepare(
    `INSERT INTO customer_transactions (customer_id, sale_id, amount, type, created_at)
     VALUES (?, NULL, ?, 'sale', ?)`
  ).run(customerId, 22, openingIso);
  const afterBoundary = metricsService.getDashboardMetrics({
    from: today, to: today, prevFrom: yesterday, prevTo: yesterday, branchId: null,
  });
  check('only the entry AT the shop\'s midnight is in today\'s card (the one second before it is not)',
    close(afterBoundary.udhaarGiven.value, beforeBoundary.udhaarGiven.value + 22),
    `${afterBoundary.udhaarGiven.value} vs ${beforeBoundary.udhaarGiven.value + 22}`);
  const yesterdayAfter = metricsService.getDashboardMetrics({
    from: yesterday, to: yesterday, prevFrom: yesterday, prevTo: yesterday, branchId: null,
  });
  check('the entry one second before the shop\'s midnight belongs to YESTERDAY',
    close(yesterdayAfter.udhaarGiven.value, 311),
    String(yesterdayAfter.udhaarGiven.value));

  // ───────────────────────────────────────────────────────────────────────
  section('4 - the previous period and the % change');

  check('yesterday sales were 100', close(day.sales.previous, 100), String(day.sales.previous));
  check('yesterday bills were 1', day.bills.previous === 1, String(day.bills.previous));
  check('yesterday gross profit was 40', close(day.grossProfit.previous, 40), String(day.grossProfit.previous));
  check('yesterday expenses were 60', close(day.expenses.previous, 60), String(day.expenses.previous));
  check('yesterday udhaar given was 300', close(day.udhaarGiven.previous, 300), String(day.udhaarGiven.previous));
  check('yesterday udhaar received was 0', close(day.udhaarReceived.previous, 0), String(day.udhaarReceived.previous));
  check('the sales % change is +350 (100 -> 450)', close(day.sales.change, 350), String(day.sales.change));
  check('the bills % change is +200 (1 -> 3)', close(day.bills.change, 200), String(day.bills.change));
  check('the expenses % change is -33.3 (60 -> 40)', close(day.expenses.change, -33.3, 0.05), String(day.expenses.change));
  check('a previous period of zero reads N/A (null), never Infinity',
    day.udhaarReceived.change === null, String(day.udhaarReceived.change));

  // ───────────────────────────────────────────────────────────────────────
  section('5 - the branch filter');

  const branchOne = metricsService.getDashboardMetrics({
    from: today,
    to: today,
    prevFrom: yesterday,
    prevTo: yesterday,
    branchId: defaultBranch.id,
  });
  check('the default branch sees only its own sales (400)', close(branchOne.sales.value, 400), String(branchOne.sales.value));
  check('the default branch sees 2 bills', branchOne.bills.value === 2, String(branchOne.bills.value));
  check('the default branch gross profit is 130', close(branchOne.grossProfit.value, 130), String(branchOne.grossProfit.value));
  check('the default branch top products exclude the other branch\'s product',
    !branchOne.topProducts.some((p) => p.name === 'Gamma'), JSON.stringify(branchOne.topProducts.map((p) => p.name)));

  const branchTwo = metricsService.getDashboardMetrics({
    from: today,
    to: today,
    prevFrom: yesterday,
    prevTo: yesterday,
    branchId: branchTwoId,
  });
  check('the second branch sees only its own sale (50)', close(branchTwo.sales.value, 50), String(branchTwo.sales.value));
  check('the second branch sees 1 bill', branchTwo.bills.value === 1, String(branchTwo.bills.value));
  check('the second branch gross profit is 30', close(branchTwo.grossProfit.value, 30), String(branchTwo.grossProfit.value));

  check('the whole-shop total is the sum of the branches',
    close(branchOne.sales.value + branchTwo.sales.value, day.sales.value),
    `${branchOne.sales.value} + ${branchTwo.sales.value} vs ${day.sales.value}`);

  // ───────────────────────────────────────────────────────────────────────
  section('6 - the cash-in-drawer card');

  const shift = shifts.openShift(1000);
  check('a shift can be opened', !!shift && !!shift.id, JSON.stringify(shift?.id));
  // openShift() opens the drawer with it — the suite must not open a second one.
  const drawer = cashDrawer.getCurrentDrawer(shift.id);
  check('the shift has an open drawer', !!drawer && !!drawer.id, JSON.stringify(drawer?.id));
  check('the drawer opened with 1000', close(drawer?.opening_cash, 1000), String(drawer?.opening_cash));
  // A cash sale in the open shift: 300 cash.
  addSale({ total: 300, createdAt: nowIso, branchId: defaultBranch.id, shiftId: shift.id, cash: 300 });

  const withDrawer = metricsService.getDashboardMetrics({
    from: today,
    to: today,
    prevFrom: yesterday,
    prevTo: yesterday,
    branchId: null,
  });
  check('the drawer card reports an open drawer', withDrawer.drawer.isOpen === true);
  check('the drawer opening cash is 1000', close(withDrawer.drawer.opening, 1000), String(withDrawer.drawer.opening));
  check('the drawer cash sales are 300', close(withDrawer.drawer.cashSales, 300), String(withDrawer.drawer.cashSales));
  check('the expected cash is opening + sales - refunds (1300)', close(withDrawer.drawer.expected, 1300),
    String(withDrawer.drawer.expected));
  check('the open drawer has no variance yet', withDrawer.drawer.variance === null);

  // ───────────────────────────────────────────────────────────────────────
  section('7 - the performance target (100k sales) + the index plans');

  const PERF_ROWS = 100000;
  console.log(`  (seeding ${PERF_ROWS} sales + ${PERF_ROWS} sale_items...)`);
  const seedStart = Date.now();
  db.exec('BEGIN');
  const bulkSale = db.prepare(
    `INSERT INTO sales (invoice_no, customer_id, user_id, shift_id, subtotal, tax_amount, discount_amount,
                        total_amount, status, notes, created_at, branch_id, returned_amount)
     VALUES (?, NULL, 1, NULL, ?, 0, 0, ?, 'completed', NULL, ?, ?, 0)`
  );
  const bulkItem = db.prepare(
    `INSERT INTO sale_items (sale_id, product_id, qty, unit_price, discount, tax_rate, line_total)
     VALUES (?, ?, ?, ?, 0, 0, ?)`
  );
  const bulkPay = db.prepare(
    `INSERT INTO payments (sale_id, mode, amount, reference, created_at) VALUES (?, 'Cash', ?, NULL, ?)`
  );
  const perfProducts = [pA, pB, pC];
  for (let i = 0; i < PERF_ROWS; i++) {
    // The bills are written in DATE ORDER, oldest first — exactly how a real
    // shop's database grows (every bill is appended when it happens). The
    // benchmark therefore measures a realistic database, not an artificial
    // one whose rows were shuffled across the month after the fact.
    //
    // The 100,000 bills are spread over the 60 days the dashboard READS (the
    // 30-day range AND the 30-day period it is compared with), so the % change
    // is a real number and the previous period's queries really run. The
    // dashboard's work is proportional to the rows in the TWO periods it
    // compares — so this is the same 100k rows of work either way.
    const dayOffset = 59 - Math.floor(i / (PERF_ROWS / 60));
    const createdAt = isoDaysAgo(dayOffset, 9);
    const product = perfProducts[i % perfProducts.length];
    const total = 100 + (i % 17) * 10;
    const saleId = Number(
      bulkSale.run(`PERF-${i}`, total, total, createdAt, defaultBranch.id).lastInsertRowid
    );
    bulkItem.run(saleId, product, 1, total, total);
    bulkPay.run(saleId, total, createdAt);
  }
  db.exec('COMMIT');
  console.log(`  (seeded in ${Date.now() - seedStart} ms)`);

  const rowCount = db.prepare('SELECT COUNT(*) AS c FROM sales').get().c;
  check('the database really holds 100k+ sales', rowCount >= PERF_ROWS, String(rowCount));

  // The 30-day range covers half of the seeded rows; the previous 30-day
  // period covers the other half.
  const range30 = resolveDashboardRange('30d', today);
  const perfArgs = {
    from: range30.from,
    to: range30.to,
    prevFrom: range30.prevFrom,
    prevTo: range30.prevTo,
    branchId: null,
  };
  // The FIRST call is the cold start (the page cache is still full of the
  // rows the seed just wrote); the steady state is what every refresh after
  // that costs. Both are measured and both are reported.
  const coldStart = Date.now();
  const perf = metricsService.getDashboardMetrics(perfArgs);
  const coldMs = Date.now() - coldStart;
  let steadyMs = coldMs;
  for (let i = 0; i < 2; i++) {
    const s = Date.now();
    metricsService.getDashboardMetrics(perfArgs);
    const ms = Date.now() - s;
    if (ms < steadyMs) steadyMs = ms;
  }
  console.log(`  (the cold first load took ${coldMs} ms; the steady state ${steadyMs} ms)`);
  check('the dashboard payload loads in under 300 ms on 100k sales (the steady state)',
    steadyMs < 300, `${steadyMs} ms`);
  check('even the cold first load stays under 400 ms', coldMs < 400, `${coldMs} ms`);
  check('the service agrees it was fast', perf.tookMs < 400, `${perf.tookMs} ms`);
  check('the payload still carries real numbers', perf.sales.value > 0 && perf.topProducts.length > 0);
  check('the previous period is populated too — the % change is a real number, not N/A',
    perf.sales.previous > 0 && perf.sales.change !== null,
    `previous=${perf.sales.previous} change=${perf.sales.change}`);
  check('the previous period really holds about half the rows',
    perf.sales.previous > 0 && perf.sales.previous < perf.sales.value * 1.5,
    `${perf.sales.previous} vs ${perf.sales.value}`);
  check('the payload reports the range it was asked for',
    perf.range.from === range30.from && perf.range.to === range30.to,
    `${perf.range.from}..${perf.range.to}`);
  check('the payload reports the range length (30 days)', perf.range.days === 30, String(perf.range.days));

  // The index proof — the queries must USE the expression indexes.
  const planOf = (sql, ...args) =>
    db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args).map((r) => r.detail).join(' | ');

  const salesPlan = planOf(
    `SELECT COALESCE(SUM(total_amount),0) FROM sales
     WHERE datetime(created_at) >= datetime(?) AND datetime(created_at) < datetime(?) AND status = 'completed'`,
    range30.fromUtc ?? range30.from,
    range30.toUtc ?? range30.to
  );
  check('the sales range query uses the covering index', salesPlan.includes('idx_sales_cover'), salesPlan);
  check('the sales range query does NOT scan the table', salesPlan.includes('COVERING INDEX'), salesPlan);

  const branchPlan = planOf(
    `SELECT COALESCE(SUM(total_amount),0) FROM sales
     WHERE datetime(created_at) >= datetime(?) AND datetime(created_at) < datetime(?) AND status = 'completed' AND branch_id = ?`,
    range30.fromUtc ?? range30.from,
    range30.toUtc ?? range30.to,
    defaultBranch.id
  );
  check('the branch-filtered sales query uses the branch index', branchPlan.includes('idx_sales_branch_cover'), branchPlan);

  const profitPlan = planOf(
    `SELECT p.id, SUM(si.qty) FROM sale_items si JOIN sales s ON si.sale_id = s.id JOIN products p ON si.product_id = p.id
     WHERE s.status = 'completed' AND datetime(s.created_at) >= datetime(?) AND datetime(s.created_at) < datetime(?) GROUP BY p.id`,
    range30.fromUtc ?? range30.from,
    range30.toUtc ?? range30.to
  );
  check('the profit query joins the sale lines through the sale_items index', profitPlan.includes('idx_sale_items_'), profitPlan);
  check('the profit query reads the sale lines from the covering index',
    profitPlan.includes('idx_sale_items_cover'), profitPlan);
  check('the profit query reads the sales from an index (no table scan)', !profitPlan.includes('SCAN sales'), profitPlan);

  const udhaarPlan = planOf(
    `SELECT SUM(amount) FROM customer_transactions
     WHERE datetime(created_at) >= datetime(?) AND datetime(created_at) < datetime(?)`,
    range30.fromUtc ?? range30.from,
    range30.toUtc ?? range30.to
  );
  check('the udhaar query uses idx_cust_tx_created', udhaarPlan.includes('idx_cust_tx_created'), udhaarPlan);

  // ───────────────────────────────────────────────────────────────────────
  section('8 - migration 099 on a populated pre-099 database');

  const upgradeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-dashboard-upgrade-'));
  const upgradeDb = new DatabaseSync(path.join(upgradeDir, 'pre099.db'));
  upgradeDb.exec(`
    CREATE TABLE branches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      is_active INTEGER DEFAULT 1,
      is_default INTEGER DEFAULT 0
    );
    INSERT INTO branches (name, is_default) VALUES ('Main Shop', 1);
    INSERT INTO branches (name, is_default) VALUES ('Branch Two', 0);
    CREATE TABLE sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_no TEXT UNIQUE NOT NULL,
      user_id INTEGER NOT NULL,
      total_amount REAL DEFAULT 0,
      status TEXT DEFAULT 'completed',
      created_at TEXT
    );
    INSERT INTO sales (invoice_no, user_id, total_amount, status, created_at)
      VALUES ('OLD-1', 1, 500, 'completed', '2026-01-01 10:00:00');
    CREATE TABLE sale_items (id INTEGER PRIMARY KEY AUTOINCREMENT, sale_id INTEGER NOT NULL, product_id INTEGER NOT NULL, qty REAL NOT NULL);
    CREATE TABLE payments (id INTEGER PRIMARY KEY AUTOINCREMENT, sale_id INTEGER NOT NULL);
    CREATE TABLE customer_transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL, amount REAL NOT NULL);
  `);

  const migration = require('../migrations/099_dashboard_indexes.js');
  migration.up(upgradeDb);

  const indexNames = upgradeDb
    .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'")
    .all()
    .map((r) => r.name);
  check('idx_sales_created_dt was created', indexNames.includes('idx_sales_created_dt'), JSON.stringify(indexNames));
  check('idx_sales_date was created', indexNames.includes('idx_sales_date'));
  check('idx_sale_items_sale was created', indexNames.includes('idx_sale_items_sale'));
  check('idx_payments_sale was created', indexNames.includes('idx_payments_sale'));
  check('the old sale survived the migration',
    upgradeDb.prepare("SELECT COUNT(*) AS c FROM sales WHERE invoice_no = 'OLD-1'").get().c === 1);
  check('the old amount survived the migration',
    close(upgradeDb.prepare("SELECT total_amount AS t FROM sales WHERE invoice_no = 'OLD-1'").get().t, 500));

  // The pre-099 database had no branch_id column at all: the migration must not
  // explode, and it must not invent one (it only adds indexes).
  const salesCols = upgradeDb.prepare('PRAGMA table_info(sales)').all().map((r) => r.name);
  check('a table without branch_id is left alone', !salesCols.includes('branch_id'), JSON.stringify(salesCols));
  check('the branch index was skipped when there is no branch_id column',
    !indexNames.includes('idx_sales_branch_dt'));
  check('the covering sales index was skipped when the columns are missing',
    !indexNames.includes('idx_sales_cover'));
  check('the covering sale_items index was skipped when the columns are missing',
    !indexNames.includes('idx_sale_items_cover'));
  check('the customer_transactions index was skipped when there is no created_at column',
    !indexNames.includes('idx_cust_tx_created'));
  check('the migration did not crash on an unusual schema', true);

  // The index on the ledger must be on the SAME expression the query compares
  // (`datetime(created_at)`), or the planner ignores it.
  const realIdx = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name='idx_cust_tx_created'")
    .get();
  check('idx_cust_tx_created indexes datetime(created_at) — the expression the query uses',
    !!realIdx && /datetime\(created_at\)/.test(String(realIdx.sql)) && !/date\(created_at\)/.test(String(realIdx.sql)),
    String(realIdx && realIdx.sql));

  migration.up(upgradeDb);
  const indexNames2 = upgradeDb
    .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'")
    .all()
    .map((r) => r.name);
  check('a second migration run changes nothing', JSON.stringify(indexNames) === JSON.stringify(indexNames2));
  check('a second migration run keeps the data',
    upgradeDb.prepare("SELECT COUNT(*) AS c FROM sales").get().c === 1);
  upgradeDb.close();

  // The branch backfill, on a database that HAS the column.
  const backfillDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-dashboard-backfill-'));
  const backfillDb = new DatabaseSync(path.join(backfillDir, 'backfill.db'));
  backfillDb.exec(`
    CREATE TABLE branches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      is_active INTEGER DEFAULT 1,
      is_default INTEGER DEFAULT 0
    );
    INSERT INTO branches (name, is_default) VALUES ('Main Shop', 1);
    INSERT INTO branches (name, is_default) VALUES ('Branch Two', 0);
    CREATE TABLE sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_no TEXT UNIQUE NOT NULL,
      user_id INTEGER NOT NULL,
      total_amount REAL DEFAULT 0,
      returned_amount REAL DEFAULT 0,
      status TEXT DEFAULT 'completed',
      created_at TEXT,
      branch_id INTEGER
    );
    INSERT INTO sales (invoice_no, user_id, total_amount, status, created_at, branch_id)
      VALUES ('OLD-1', 1, 500, 'completed', '2026-01-01 10:00:00', NULL);
    INSERT INTO sales (invoice_no, user_id, total_amount, status, created_at, branch_id)
      VALUES ('NEW-1', 1, 100, 'completed', '2026-01-02 10:00:00', 2);
    CREATE TABLE sale_items (id INTEGER PRIMARY KEY AUTOINCREMENT, sale_id INTEGER NOT NULL, product_id INTEGER NOT NULL, qty REAL NOT NULL, unit_price REAL NOT NULL, line_total REAL NOT NULL);
    CREATE TABLE payments (id INTEGER PRIMARY KEY AUTOINCREMENT, sale_id INTEGER NOT NULL);
    CREATE TABLE customer_transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL, amount REAL NOT NULL);
  `);
  require('../migrations/099_dashboard_indexes.js').up(backfillDb);
  check('the legacy sale was attributed to the default branch',
    backfillDb.prepare("SELECT branch_id AS b FROM sales WHERE invoice_no = 'OLD-1'").get().b === 1);
  check('a sale that already had a branch was NOT changed',
    backfillDb.prepare("SELECT branch_id AS b FROM sales WHERE invoice_no = 'NEW-1'").get().b === 2);
  check('the branch index was created when the column exists',
    backfillDb.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_sales_branch_dt'").get() !== undefined);
  check('the covering branch index was created when the column exists',
    backfillDb.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_sales_branch_cover'").get() !== undefined);
  backfillDb.close();

  // ───────────────────────────────────────────────────────────────────────
  section('9 - the English/Urdu parity for the new dashboard section');

  const en = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'src/renderer/src/i18n/en.json'), 'utf8'));
  const ur = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'src/renderer/src/i18n/ur.json'), 'utf8'));
  const enKeys = Object.keys(en.dashboardCards || {}).sort();
  const urKeys = Object.keys(ur.dashboardCards || {}).sort();
  check('the dashboardCards section exists in both languages', enKeys.length > 0 && urKeys.length > 0);
  check('both languages have the same keys', JSON.stringify(enKeys) === JSON.stringify(urKeys),
    `${enKeys.length} vs ${urKeys.length}`);
  check('every Urdu string is non-empty',
    urKeys.every((k) => typeof ur.dashboardCards[k] === 'string' && ur.dashboardCards[k].trim().length > 0));
  const isArabic = (ch) => {
    const c = ch.codePointAt(0);
    return (c >= 0x0600 && c <= 0x06ff) || (c >= 0x0750 && c <= 0x077f);
  };
  check('every Urdu string is in the Arabic script',
    urKeys.every((k) => [...ur.dashboardCards[k]].some(isArabic)));
  const isMalayalam = (ch) => {
    const c = ch.codePointAt(0);
    return c >= 0x0d00 && c <= 0x0d7f;
  };
  check('no Malayalam character slipped into the Urdu',
    urKeys.every((k) => ![...ur.dashboardCards[k]].some(isMalayalam)));

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All dashboard-metrics checks passed.');
  app.exit(0);
}

run().catch((error) => {
  console.error('Dashboard-metrics suite crashed:', error);
  app.exit(1);
});
