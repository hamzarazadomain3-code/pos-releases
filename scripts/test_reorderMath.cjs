/**
 * Phase B — Smart Reorder formula suite (pure Node, no Electron).
 *
 * Exercises the exact `computeReorder()` / `roundUpToPack()` functions the
 * service uses, against the numbers the service feeds them.
 *
 * Run: npm run test:reorderMath
 */
const reorderMath = require('../dist/shared/reorderMath.js');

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
  section('1 - no sales history');

  const noData = reorderMath.computeReorder({
    stock_qty: 10,
    on_order_qty: 0,
    avg_daily_sales: 0,
    lead_time_days: 7,
    safety_days: 7,
    cover_days: 14,
  });
  check('suggests nothing', noData.suggested_qty === 0);
  check('reason is no_data', noData.reason === 'no_data');
  check('does not need reorder', noData.needs_reorder === false);
  check('days left is unknown (null)', noData.days_left === null);

  const belowMin = reorderMath.computeReorder({
    stock_qty: 2,
    on_order_qty: 0,
    avg_daily_sales: 0,
    lead_time_days: 7,
    safety_days: 7,
    cover_days: 14,
    min_stock_level: 10,
  });
  check('below the manual minimum still flags', belowMin.needs_reorder === true);
  check('but suggests 0 (no demand data)', belowMin.suggested_qty === 0);
  check('reason stays no_data', belowMin.reason === 'no_data');

  section('2 - the core formula');

  const core = reorderMath.computeReorder({
    stock_qty: 10,
    on_order_qty: 0,
    avg_daily_sales: 2,
    lead_time_days: 7,
    safety_days: 7,
    cover_days: 14,
  });
  check('reorder point = 2 x (7 + 7) = 28', near(core.reorder_point, 28));
  check('target = 2 x (7 + 14) = 42', near(core.target_stock, 42));
  check('suggested = 42 - 10 = 32', near(core.suggested_qty, 32));
  check('days left = 10 / 2 = 5', near(core.days_left, 5));
  check('reason is below_reorder', core.reason === 'below_reorder');

  const onOrder = reorderMath.computeReorder({
    stock_qty: 10,
    on_order_qty: 20,
    avg_daily_sales: 2,
    lead_time_days: 7,
    safety_days: 7,
    cover_days: 14,
  });
  check('an open order reduces the suggestion (42 - 10 - 20 = 12)', near(onOrder.suggested_qty, 12));

  const covered = reorderMath.computeReorder({
    stock_qty: 10,
    on_order_qty: 100,
    avg_daily_sales: 2,
    lead_time_days: 7,
    safety_days: 7,
    cover_days: 14,
  });
  check('a fully covered product suggests 0', covered.suggested_qty === 0);
  check('and is not flagged', covered.needs_reorder === false);

  section('3 - expiring stock');

  const expiring = reorderMath.computeReorder({
    stock_qty: 100,
    on_order_qty: 0,
    avg_daily_sales: 2,
    lead_time_days: 7,
    safety_days: 0,
    cover_days: 14,
    expiring_qty: 80,
  });
  check('only the usable 20 counts', near(expiring.usable_stock, 20));
  check('suggested = 42 - 20 = 22', near(expiring.suggested_qty, 22));
  check('reason is expiring_soon', expiring.reason === 'expiring_soon');
  check('days left uses usable stock (20 / 2 = 10)', near(expiring.days_left, 10));

  const expiringClamp = reorderMath.computeReorder({
    stock_qty: 5,
    on_order_qty: 0,
    avg_daily_sales: 1,
    lead_time_days: 7,
    safety_days: 7,
    cover_days: 14,
    expiring_qty: 50,
  });
  check('expiring qty never exceeds the stock on hand', near(expiringClamp.expiring_qty, 5));
  check('and never makes usable stock negative', expiringClamp.usable_stock === 0);

  section('4 - pack rounding');

  const pack = reorderMath.computeReorder({
    stock_qty: 0,
    on_order_qty: 0,
    avg_daily_sales: 1,
    lead_time_days: 7,
    safety_days: 7,
    cover_days: 14,
    pack_size: 12,
  });
  check('a 21-piece need rounds up to 24 on a box of 12', near(pack.suggested_qty, 24));
  check('roundUpToPack(13, 12) = 24', near(reorderMath.roundUpToPack(13, 12), 24));
  check('roundUpToPack(24, 12) = 24', near(reorderMath.roundUpToPack(24, 12), 24));
  check('roundUpToPack(25, 12) = 36', near(reorderMath.roundUpToPack(25, 12), 36));
  check('pack <= 1 ceils to a whole base unit', near(reorderMath.roundUpToPack(13.2, 1), 14));
  check('roundUpToPack(0, 12) = 0', reorderMath.roundUpToPack(0, 12) === 0);

  section('5 - negative stock');

  const negative = reorderMath.computeReorder({
    stock_qty: -5,
    on_order_qty: 0,
    avg_daily_sales: 1,
    lead_time_days: 7,
    safety_days: 7,
    cover_days: 14,
  });
  check('usable stock floors at 0', negative.usable_stock === 0);
  check('suggested = 21', near(negative.suggested_qty, 21));
  check('reason is negative', negative.reason === 'negative');

  section('6 - healthy stock');

  const healthy = reorderMath.computeReorder({
    stock_qty: 100,
    on_order_qty: 0,
    avg_daily_sales: 1,
    lead_time_days: 7,
    safety_days: 7,
    cover_days: 14,
  });
  check('suggested = 0', healthy.suggested_qty === 0);
  check('reason is ok', healthy.reason === 'ok');
  check('not flagged', healthy.needs_reorder === false);

  section('7 - garbage input never throws or returns NaN');

  const garbage = reorderMath.computeReorder({
    stock_qty: Number.NaN,
    on_order_qty: undefined,
    avg_daily_sales: -3,
    lead_time_days: Number.POSITIVE_INFINITY,
    safety_days: Number.NaN,
    cover_days: Number.NaN,
    pack_size: 0,
  });
  check('negative average becomes 0 (no_data)', garbage.reason === 'no_data');
  check('suggested stays finite', Number.isFinite(garbage.suggested_qty));
  check('reorder point stays finite', Number.isFinite(garbage.reorder_point));

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    process.exit(1);
  }
  console.log('ALL PASSED');
}

run();
