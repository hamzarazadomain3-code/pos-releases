#!/usr/bin/env node
/**
 * Cash Drawer Expenses test — verifies the v2.36.0 expense feature.
 * Runs the REAL services against a throwaway database.
 *
 * Usage (after `npm run build:main`):
 *   $env:POS_DB_PATH = "E:\tmp-opencode\cash-drawer-expenses-test.db"
 *   electron scripts/test_cashDrawerExpenses.cjs
 *
 * Or: npm run test:cashDrawerExpenses
 */

const { app } = require('electron');
const path = require('path');
const fs = require('fs');

// Point at a throwaway DB before any service imports it
const TEST_DB = process.env.POS_DB_PATH || path.join(app.getPath('temp'), 'cash-drawer-expenses-test.db');
process.env.POS_DB_PATH = TEST_DB;
process.env.POS_MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');
if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);

// Import after env is set
const { initDatabase, getDb } = require('../dist/main/db');
const {
  openShift,
  closeShift,
  shiftTotals,
  getShift,
  currentShift,
  forceCloseShift,
} = require('../dist/main/services/shifts');
const {
  openDrawer,
  closeDrawer,
  getBreakdown,
  getCurrentDrawer,
} = require('../dist/main/services/cashDrawer');
const {
  createExpense,
  voidExpense,
  listExpenses,
  getExpense,
  updateExpense,
  deleteExpense,
} = require('../dist/main/services/expenses');
const { setSessionUser, getSessionUserId, can } = require('../dist/main/services/auth');
const { logActivity } = require('../dist/main/services/activity');

let passed = 0;
let failed = 0;

function check(label, condition, detail = '') {
  if (condition) {
    console.log(`  ✓ ${label}`);
    passed++;
  } else {
    console.log(`  ✗ ${label}${detail ? ' — ' + detail : ''}`);
    failed++;
  }
}

async function run() {
  console.log('=== Cash Drawer Expenses Test ===\n');
  console.log(`DB: ${TEST_DB}\n`);

  // Run migrations
  console.log('Running migrations...');
  await initDatabase();
  const db = getDb();
  console.log('  Migrations applied.\n');

  // Set up: login as owner (user 1)
  setSessionUser(1);

  // Test 1: Open a shift
  console.log('1) Open shift');
  const shift = openShift(500); // 500 opening cash
  check('shift opened with id', shift.id > 0, `id=${shift.id}`);
  check('shift opening cash is 500', shift.start_cash === 500);
  const shiftId = shift.id;

  // Test 2: Cash drawer is auto-opened by openShift
  console.log('\n2) Cash drawer auto-opened by openShift');
  const drawer = getCurrentDrawer(shiftId);
  check('drawer opened', drawer !== null && drawer.opening_cash === 500);

  // Test 3: Verify initial breakdown (no expenses, no sales)
  console.log('\n3) Initial breakdown (empty shift)');
  const b0 = getBreakdown(shiftId);
  check('cash_sales = 0', b0.cash_sales === 0);
  check('cash_expenses = 0', b0.cash_expenses === 0);
  check('expense_count = 0', b0.expense_count === 0);
  check('expected = opening_cash', expectedDrawerCash(500, b0) === 500);

  // Test 4: Add a cash expense linked to the shift (via drawer UI flow)
  console.log('\n4) Add cash expense linked to shift');
  const exp1 = createExpense({
    category_id: 1,
    title: 'Stationery',
    description: 'Paper rolls',
    amount: 120,
    shift_id: shiftId,
    is_recurring: false,
  });
  check('expense created', exp1.ok === true && exp1.id > 0, exp1.message || '');
  const exp1Id = exp1.id;

  // Test 5: Breakdown should now include cash expense
  console.log('\n5) Breakdown after adding cash expense');
  const b1 = getBreakdown(shiftId);
  check('cash_expenses = 120', b1.cash_expenses === 120);
  check('expense_count = 1', b1.expense_count === 1);
  check('expected = 500 - 120 = 380', expectedDrawerCash(500, b1) === 380);

  // Test 6: Add an unlinked (general) expense — should NOT affect drawer
  console.log('\n6) Add unlinked expense (should NOT affect drawer)');
  const exp2 = createExpense({
    category_id: 1,
    title: 'Bank fee',
    amount: 50,
    // no shift_id
  });
  check('unlinked expense created', exp2.ok === true, exp2.message || '');
  const b2 = getBreakdown(shiftId);
  check('cash_expenses still 120', b2.cash_expenses === 120);
  check('expected still 380', expectedDrawerCash(500, b2) === 380);

  // Test 7: Void the linked expense
  console.log('\n7) Void cash expense from drawer');
  const void1 = voidExpense(exp1Id, 'Wrong amount');
  check('void ok', void1.ok === true, void1.message || '');
  const b3 = getBreakdown(shiftId);
  check('cash_expenses = 0 after void', b3.cash_expenses === 0);
  check('expense_count = 0 after void', b3.expense_count === 0);
  check('expected back to 500', expectedDrawerCash(500, b3) === 500);
  const voidedExpense = getExpense(exp1Id);
  check('voided expense status = cancelled', voidedExpense?.status === 'cancelled');

  // Test 8: Add another linked expense
  console.log('\n8) Add second cash expense');
  const exp3 = createExpense({
    category_id: 1,
    title: 'Petty cash',
    amount: 80,
    shift_id: shiftId,
  });
  check('expense 2 created', exp3.ok === true, exp3.message || '');
  const b4 = getBreakdown(shiftId);
  check('cash_expenses = 80', b4.cash_expenses === 80);
  check('expected = 420', expectedDrawerCash(500, b4) === 420);

  // Test 9: closeDrawer with correct counted cash
  console.log('\n9) Close drawer with counted cash = expected');
  const closeResult = closeDrawer(shiftId, 420);
  check('drawer closed', closeResult.variance === 0, `variance=${closeResult.variance}`);

  // Test 10: closeShift should use the SAME expected
  console.log('\n10) Close shift');
  const closedShift = closeShift(shiftId, 420);
  check('shift closed', closedShift.closed_at !== null);
  check('shift expected_cash = 420', closedShift.expected_cash === 420);
  check('shift end_cash = 420', closedShift.end_cash === 420);
  check('shift variance = 0', closedShift.variance === 0);

  // Test 11: shiftTotals should match
  console.log('\n11) shiftTotals after close');
  const totals = shiftTotals(shiftId);
  check('cash_expenses in totals', totals.cash_expenses === 80);
  check('expected in totals', totals.expected === 420);
  check('breakdown has cash_expenses', totals.breakdown.cash_expenses === 80);

  // Test 12: getShift includes expenses and breakdown
  console.log('\n12) getShift detail');
  const detail = getShift(shiftId);
  check('detail.cash_expenses = 80', detail.cash_expenses === 80);
  check('detail.expenses has 1 active', detail.expenses.filter(e => e.status === 'active').length === 1);
  check('detail.breakdown present', !!detail.breakdown);
  check('detail.breakdown.cash_expenses = 80', detail.breakdown.cash_expenses === 80);

  // Test 13: Try to void after shift closed — should fail
  console.log('\n13) Void after shift closed (should fail)');
  const exp4 = createExpense({
    category_id: 1,
    title: 'After close',
    amount: 30,
    shift_id: shiftId, // shift is closed
  });
  check('create expense on closed shift fails', exp4.ok === false, exp4.message);
  
  // Try voiding expense 3 on closed shift
  const void2 = voidExpense(exp3.id, 'After close');
  check('void on closed shift fails', void2.ok === false, void2.message);

  // Test 14: Linked expense edit/delete blocked
  console.log('\n14) Linked expense edit/delete blocked');
  const editResult = updateExpense(exp3.id, { title: 'Changed' });
  check('update blocked', editResult.ok === false, editResult.message);
  const deleteResult = deleteExpense(exp3.id);
  check('delete blocked', deleteResult.ok === false, deleteResult.message);

  // Test 15: Unlinked expense can be edited/deleted
  console.log('\n15) Unlinked expense edit/delete allowed');
  const unlinkedEdit = updateExpense(exp2.id, { title: 'Bank fee updated' });
  check('unlinked edit allowed', unlinkedEdit.ok === true);
  const unlinkedDelete = deleteExpense(exp2.id);
  check('unlinked delete allowed', unlinkedDelete.ok === true);

  // Test 16: Permission — cashier can only void their own
  console.log('\n16) Permission: cashier void permission');
  
  // Close shift1 so we can open a new one
  // (already closed by test 10)
  
  // Create a cashier user
  const db2 = getDb();
  const cashier = db2.prepare("INSERT INTO users (username, password_hash, role, active, created_at) VALUES ('cashier1', 'x', 'cashier', 1, datetime('now','utc')||'Z')").run();
  const cashierId = cashier.lastInsertRowid;
  
  // Login as cashier and open a shift
  setSessionUser(cashierId);
  const shift2 = openShift(1000);
  const shift2Id = shift2.id;
  check('cashier opened shift', shift2.user_id === cashierId);
  
  // Cashier adds expense to their own shift
  const exp5 = createExpense({ category_id: 1, title: 'Cashier expense', amount: 20, shift_id: shift2Id });
  check('cashier can add expense to own shift (shift open)', exp5.ok === true, exp5.message);
  
  // Login as owner again
  setSessionUser(1);
  const exp6 = createExpense({ category_id: 1, title: 'Owner expense', amount: 30, shift_id: shift2Id });
  check('owner can add expense to cashier shift', exp6.ok === true, exp6.message);
  
  // Try to void owner's expense as cashier
  setSessionUser(cashierId);
  const void3 = voidExpense(exp6.id, 'Cashier tries to void owner expense');
  check('cashier cannot void owner expense', void3.ok === false, void3.message);
  
  // Owner can void
  setSessionUser(1);
  const void4 = voidExpense(exp6.id, 'Owner voids');
  check('owner can void', void4.ok === true);
  
  // Test 17: Expenses list filter by shift_id
  console.log('\n17) Expenses list with shift_id filter');
  setSessionUser(1);
  const shiftExpenses = listExpenses({ shift_id: shift2Id });
  check('list filter works', shiftExpenses.length === 2, `got ${shiftExpenses.length} expenses`);
  
  // Close shift2
  const closeResult2 = closeShift(shift2Id, 980);
  check('shift2 closed', closeResult2.closed_at !== null);
  check('shift2 expected_cash = 980', closeResult2.expected_cash === 980);
  
  // Test 18: Dashboard expected uses shared formula
  console.log('\n18) Dashboard drawer expected');
  // Open a new shift for dashboard check
  const shift3 = openShift(1000);
  const shift3Id = shift3.id;
  const exp7 = createExpense({ category_id: 1, title: 'Dash test', amount: 150, shift_id: shift3Id });
  const { getDashboardMetrics } = require('../dist/main/services/dashboardMetrics');
  const metrics = getDashboardMetrics({});
  check('dashboard drawer expected = 1000 - 150 = 850', metrics.drawer.expected === 850);
  check('dashboard drawer.cashExpenses = 150', metrics.drawer.cashExpenses === 150);

  // Test 19: Printed summary includes cash_expenses
  console.log('\n19) Printed summary');
  const { buildDrawerSummaryHtml } = require('../dist/main/services/printing');
  const html = buildDrawerSummaryHtml({
    opening_cash: 1000,
    closing_cash: 850,
    cash_sales: 0,
    card_sales: 0,
    udhaar_sales: 0,
    other_payments: 0,
    cash_refunds: 0,
    cash_in: 0,
    cash_out: 0,
    cash_expenses: 150,
    expected_cash: 850,
    actual_cash: 850,
    variance: 0,
    opened_at: new Date().toISOString(),
    closed_at: new Date().toISOString(),
    cashier: 'admin',
  });
  check('HTML contains Cash expenses', html.includes('Cash expenses'));
  check('HTML contains 150', html.includes('150'));
  check('HTML does NOT contain old cash_out style for expenses', !html.includes('Cash out'));

  // Summary
  console.log(`\n=== RESULTS: ${passed} passed, ${failed} failed ===`);
  if (failed > 0) process.exitCode = 1;
  app.exit(0);
}

// Helper expectedDrawerCash is used in test but not exported from main; import from shared
const { expectedDrawerCash } = require('../dist/shared/cashDrawer');

run().catch(e => { console.error(e); app.exit(1); });