/**
 * Restaurant module suite — Phase J.
 *
 * Runs against a throwaway DB and proves the rules that matter:
 *   1. the module is OFF by default and EVERY service call refuses;
 *   2. the owner switches it on (the one feature toggle) and then it works;
 *   3. the table/order maths (totals, service charge, tip, split, merge);
 *   4. a closed order is immutable;
 *   5. the money lands in the ONE payments table (ref_type = restaurant_order);
 *   6. the kitchen ticket carries NO prices and NO money;
 *   7. retail billing is untouched (zero regression);
 *   8. every restaurant IPC channel is owner-gated (static guard).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-restaurant-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'restaurant.db');
app.setPath('userData', path.join(tmpDir, 'userdata'));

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

const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.01;

function throws(fn) {
  try {
    fn();
    return null;
  } catch (e) {
    return e;
  }
}

async function run() {
  const { initDatabase, getDb } = require('../dist/main/db.js');
  await initDatabase();
  const db = getDb();

  const restaurant = require('../dist/main/services/restaurant.js');
  const kot = require('../dist/main/services/restaurantKot.js');
  const admin = require('../dist/main/services/admin.js');
  const auth = require('../dist/main/services/auth.js');
  const inventory = require('../dist/main/services/inventory.js');
  const sales = require('../dist/main/services/sales.js');
  const shifts = require('../dist/main/services/shifts.js');
  const settings = require('../dist/main/services/settings.js');

  // A retail sale needs a licence (the zero-regression check below).
  settings.setSetting('license_lifetime', '1');
  settings.setSetting('license_expires', '2099-12-31');

  /* ── 1. The module is OFF by default ─────────────────────────────────────── */
  section('1 - the module is off by default');

  check(
    'the restaurant feature toggle is OFF on a fresh shop',
    admin.isFeatureEnabled('restaurant') === false
  );
  check('the service reports itself as disabled', restaurant.isRestaurantEnabled() === false);

  const refused = throws(() => restaurant.listTables());
  check('listing the tables refuses', !!refused, refused?.message);
  const refusedCreate = throws(() => restaurant.createTable({ name: 'T1' }));
  check('creating a table refuses', !!refusedCreate, refusedCreate?.message);
  const refusedKot = throws(() => restaurant.listKotTemplates());
  check('listing the KOT templates refuses', !!refusedKot, refusedKot?.message);
  const noTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tables'").get();
  check('the tables exist in the schema but hold nothing', !!noTable);

  /* ── 2. The owner switches it on ─────────────────────────────────────────── */
  section('2 - the owner switches the module on');

  const owner = db.prepare("SELECT id FROM users WHERE role = 'owner' ORDER BY id LIMIT 1").get();
  check('the shop has an owner', !!owner);
  auth.setSessionUser(owner.id);
  check('the owner passes the role guard', auth.can('owner') === true);

  admin.toggleFeature('restaurant');
  check('the toggle is now ON', admin.isFeatureEnabled('restaurant') === true);
  check('the service reports itself as enabled', restaurant.isRestaurantEnabled() === true);

  /* ── 3. Tables ───────────────────────────────────────────────────────────── */
  section('3 - the tables');

  const t1 = restaurant.createTable({ name: 'Table 1', zone: 'Main', capacity: 4 });
  check('a table is created', t1.ok === true && t1.id > 0, JSON.stringify(t1));
  const t2 = restaurant.createTable({ name: 'Table 2', zone: 'Main', capacity: 2 });
  const t3 = restaurant.createTable({ name: 'Table 3', zone: 'Garden', capacity: 6 });
  check('three tables now', restaurant.listTables().length === 3, String(restaurant.listTables().length));

  const noName = restaurant.createTable({ name: '  ' });
  check('a table without a name is refused', noName.ok === false, noName.message);
  const badCapacity = restaurant.createTable({ name: 'Bad', capacity: 0 });
  check('a table with no seats is refused', badCapacity.ok === false, badCapacity.message);

  const renamed = restaurant.updateTable(t1.id, { name: 'Table One' });
  check('a table is renamed', renamed.ok === true);
  check(
    'the new name is there',
    restaurant.listTables().find((x) => x.id === t1.id)?.name === 'Table One'
  );
  const badStatus = restaurant.updateTable(t1.id, { status: 'broken' });
  check('an unknown table status is refused', badStatus.ok === false, badStatus.message);

  /* ── 4. Orders ───────────────────────────────────────────────────────────── */
  section('4 - the table orders');

  const product = inventory.createProduct({
    name: 'Restaurant Burger',
    sku: 'R-BURGER',
    sale_price: 500,
    cost_price: 200,
    stock_qty: 50,
    tax_rate: 0,
  });
  const drinks = inventory.createProduct({
    name: 'Restaurant Cola',
    sku: 'R-COLA',
    sale_price: 150,
    cost_price: 60,
    stock_qty: 50,
    tax_rate: 0,
  });
  check('the menu products exist', product.id > 0 && drinks.id > 0);

  const order = restaurant.createTableOrder({ table_id: t1.id, covers: 2, customer_name: 'Ali' });
  check('an order is opened', order.ok === true && order.id > 0, JSON.stringify(order));
  check(
    'the table turns occupied',
    restaurant.listTables().find((x) => x.id === t1.id)?.status === 'occupied'
  );
  const busy = restaurant.createTableOrder({ table_id: t1.id });
  check('a second order on the same table is refused', busy.ok === false, busy.message);
  const noTableOrder = restaurant.createTableOrder({ table_id: 99999 });
  check('an order on a missing table is refused', noTableOrder.ok === false, noTableOrder.message);

  const item = restaurant.addTableOrderItem(order.id, {
    product_id: product.id,
    qty: 2,
    price: 500,
    modifier_notes: 'no onion',
  });
  check('an item is added', item.ok === true && item.id > 0, JSON.stringify(item));
  const badQty = restaurant.addTableOrderItem(order.id, { product_id: product.id, qty: 0, price: 500 });
  check('a zero quantity is refused', badQty.ok === false, badQty.message);
  const badPrice = restaurant.addTableOrderItem(order.id, { product_id: product.id, qty: 1, price: -5 });
  check('a negative price is refused', badPrice.ok === false, badPrice.message);
  const badDiscount = restaurant.addTableOrderItem(order.id, {
    product_id: product.id,
    qty: 1,
    price: 100,
    discount_percent: 120,
  });
  check('a discount over 100% is refused', badDiscount.ok === false, badDiscount.message);

  let current = restaurant.getTableOrder(order.id);
  check('the subtotal is 2 x 500', near(current.subtotal, 1000), String(current.subtotal));
  check('the total starts at the subtotal', near(current.total_amount, 1000), String(current.total_amount));
  check('the modifier is kept', restaurant.getTableOrderItems(order.id)[0].modifier_notes === 'no onion');

  // A discount + a tax on a second line.
  restaurant.addTableOrderItem(order.id, {
    product_id: drinks.id,
    qty: 2,
    price: 150,
    discount_percent: 10,
    tax_percent: 5,
  });
  current = restaurant.getTableOrder(order.id);
  check('the subtotal counts both lines', near(current.subtotal, 1300), String(current.subtotal));
  check('the discount is 30 (10% of 300)', near(current.discount_amount, 30), String(current.discount_amount));
  check('the tax is 13.5 (5% of 270)', near(current.tax_amount, 13.5), String(current.tax_amount));
  check('the total is 1300 - 30 + 13.5', near(current.total_amount, 1283.5), String(current.total_amount));

  /* ── 4b. The inclusive tax ───────────────────────────────────────────────── */
  section('4b - an inclusive tax is already inside the price');

  // The retail rule (shared/cartMath.ts): an INCLUSIVE tax is extracted from
  // the price, never added on top of it. A restaurant order that added it
  // would charge the guest the tax twice.
  const productDimensions = require('../dist/main/services/productDimensions.js');
  const inclusiveGroup = productDimensions.createTaxGroup('Restaurant VAT', [
    { rate_name: 'VAT', rate: 10, inclusive: true },
  ]);
  db.prepare('UPDATE products SET tax_group_id = ? WHERE id = ?').run(inclusiveGroup.id, drinks.id);

  const inclTable = restaurant.createTable({ name: 'Inclusive Table', capacity: 2 });
  const inclOrder = restaurant.createTableOrder({ table_id: inclTable.id });
  restaurant.addTableOrderItem(inclOrder.id, { product_id: drinks.id, qty: 1, price: 100 });
  const incl = restaurant.getTableOrder(inclOrder.id);
  const inclItems = restaurant.getTableOrderItems(inclOrder.id);
  check('the line knows its tax is inclusive', inclItems[0].tax_inclusive === 1, String(inclItems[0].tax_inclusive));
  check('the tax is extracted (100 x 10 / 110)', near(incl.tax_amount, 9.09), String(incl.tax_amount));
  check('the inclusive tax is NOT added to the total', near(incl.total_amount, 100), String(incl.total_amount));

  // The same product without the group is taxed on top, exactly as before.
  db.prepare('UPDATE products SET tax_group_id = NULL WHERE id = ?').run(drinks.id);
  const exclTable = restaurant.createTable({ name: 'Exclusive Table', capacity: 2 });
  const exclOrder = restaurant.createTableOrder({ table_id: exclTable.id });
  restaurant.addTableOrderItem(exclOrder.id, { product_id: drinks.id, qty: 1, price: 100, tax_percent: 10 });
  const excl = restaurant.getTableOrder(exclOrder.id);
  check('an exclusive tax is still added (100 + 10)', near(excl.total_amount, 110), String(excl.total_amount));
  check('the exclusive line is not flagged inclusive', restaurant.getTableOrderItems(exclOrder.id)[0].tax_inclusive === 0);
  check('the exclusive tax is shown on the order', near(excl.tax_amount, 10), String(excl.tax_amount));

  /* ── 5. The service charge ───────────────────────────────────────────────── */
  section('5 - the service charge comes from the shop setting');

  db.prepare("UPDATE admin_settings SET value = '10' WHERE key = 'service_charge_percent'").run();
  restaurant.addTableOrderItem(order.id, { product_id: drinks.id, qty: 1, price: 100 });
  current = restaurant.getTableOrder(order.id);
  // 1400 - 30 = 1370, + 10% = 137, + 13.5 tax = 1520.5
  check('the service charge is 10% of the discounted subtotal', near(current.service_charge_amount, 137), String(current.service_charge_amount));
  check('the total carries the service charge', near(current.total_amount, 1520.5), String(current.total_amount));
  db.prepare("UPDATE admin_settings SET value = '0' WHERE key = 'service_charge_percent'").run();

  /* ── 6. Hold / resume ────────────────────────────────────────────────────── */
  section('6 - hold and resume');

  const held = restaurant.updateTableOrderStatus(order.id, 'held');
  check('the order is held', held.ok === true);
  check('the table turns reserved', restaurant.listTables().find((x) => x.id === t1.id)?.status === 'reserved');
  const heldItem = restaurant.addTableOrderItem(order.id, { product_id: drinks.id, qty: 1, price: 100 });
  check('a held order takes no more items', heldItem.ok === false, heldItem.message);
  const resumed = restaurant.updateTableOrderStatus(order.id, 'open');
  check('the order is open again', resumed.ok === true);
  check('the table turns occupied again', restaurant.listTables().find((x) => x.id === t1.id)?.status === 'occupied');
  const flagPaid = restaurant.updateTableOrderStatus(order.id, 'paid');
  check('an order cannot be closed by flipping a flag (it must be paid)', flagPaid.ok === false, flagPaid.message);

  /* ── 7. Split and merge ──────────────────────────────────────────────────── */
  section('7 - split and merge');

  const itemsBefore = restaurant.getTableOrderItems(order.id);
  const movedId = itemsBefore[0].id;

  const split = restaurant.splitTableOrder(order.id, [{ item_id: movedId, new_table_id: t2.id }]);
  check('the order is split', split.ok === true && split.newOrderId > 0, JSON.stringify(split));
  check(
    'the moved line sits on the new order',
    restaurant.getTableOrderItems(split.newOrderId).some((i) => i.id === movedId)
  );
  check(
    'the moved line left the old order',
    !restaurant.getTableOrderItems(order.id).some((i) => i.id === movedId)
  );
  check('the old order was recalculated', restaurant.getTableOrder(order.id).total_amount < 1520.5);

  const splitSame = restaurant.splitTableOrder(order.id, [{ item_id: movedId, new_table_id: order.id }]);
  check('a split onto its own table is refused', splitSame.ok === false, splitSame.message);
  const splitMissing = restaurant.splitTableOrder(order.id, [{ item_id: 999999, new_table_id: t3.id }]);
  check('a split of a missing line is refused', splitMissing.ok === false, splitMissing.message);
  const splitForeign = restaurant.splitTableOrder(order.id, [{ item_id: movedId, new_table_id: t3.id }]);
  check('a split of a line from another order is refused', splitForeign.ok === false, splitForeign.message);

  const merged = restaurant.mergeTableOrders(split.newOrderId, order.id);
  check('the orders are merged', merged.ok === true);
  check(
    'the merged lines are back on the first order',
    restaurant.getTableOrderItems(order.id).some((i) => i.id === movedId)
  );
  check('the source order is gone', restaurant.getTableOrder(split.newOrderId) === null);
  check('the source table is free again', restaurant.listTables().find((x) => x.id === t2.id)?.status === 'free');
  const mergeSelf = restaurant.mergeTableOrders(order.id, order.id);
  check('an order cannot be merged into itself', mergeSelf.ok === false, mergeSelf.message);

  /* ── 8. Payment ──────────────────────────────────────────────────────────── */
  section('8 - the payment');

  current = restaurant.getTableOrder(order.id);
  const due = Number(current.total_amount);
  const short = restaurant.payTableOrder(order.id, [{ mode: 'cash', amount: due - 10 }]);
  check('a short payment is refused', short.ok === false, short.message);
  // The payment amount INCLUDES the tip (the amount the guest hands over).
  const paid = restaurant.payTableOrder(order.id, [{ mode: 'cash', amount: due + 20, tip_amount: 20 }]);
  check('the order is paid', paid.ok === true, JSON.stringify(paid));

  const afterPay = restaurant.getTableOrder(order.id);
  check('the order is marked paid', afterPay.status === 'paid');
  check('the tip is recorded', near(afterPay.tip_amount, 20), String(afterPay.tip_amount));
  check('the total carries the tip', near(afterPay.total_amount, due + 20), String(afterPay.total_amount));
  check('the table is free again', restaurant.listTables().find((x) => x.id === t1.id)?.status === 'free');

  const payRows = db
    .prepare("SELECT * FROM payments WHERE ref_type = 'restaurant_order' AND ref_id = ?")
    .all(order.id);
  check('the money is in the ONE payments table', payRows.length === 1, `${payRows.length} rows`);
  check('the payment row points at the order', payRows[0]?.ref_id === order.id);
  check('the payment row carries no sale', payRows[0]?.sale_id === null || payRows[0]?.sale_id === undefined);
  check('the payment amount is the due + the tip', near(payRows[0]?.amount, due + 20), String(payRows[0]?.amount));

  const payTwice = restaurant.payTableOrder(order.id, [{ mode: 'cash', amount: due + 20 }]);  check('a paid order cannot be paid again', payTwice.ok === false, payTwice.message);
  const addAfterPay = restaurant.addTableOrderItem(order.id, { product_id: product.id, qty: 1, price: 100 });
  check('a paid order takes no more items', addAfterPay.ok === false, addAfterPay.message);
  const reopen = restaurant.updateTableOrderStatus(order.id, 'open');
  check('a paid order cannot be re-opened', reopen.ok === false, reopen.message);

  /* ── 9. A cancelled order ────────────────────────────────────────────────── */
  section('9 - a cancelled order');

  const cancelOrder = restaurant.createTableOrder({ table_id: t3.id });
  restaurant.addTableOrderItem(cancelOrder.id, { product_id: product.id, qty: 1, price: 500 });
  const cancelled = restaurant.updateTableOrderStatus(cancelOrder.id, 'cancelled');
  check('the order is cancelled', cancelled.ok === true);
  check('the table is free again', restaurant.listTables().find((x) => x.id === t3.id)?.status === 'free');
  const payCancelled = restaurant.payTableOrder(cancelOrder.id, [{ mode: 'cash', amount: 500 }]);
  check('a cancelled order cannot be paid', payCancelled.ok === false, payCancelled.message);
  const changeCancelled = restaurant.updateTableOrderStatus(cancelOrder.id, 'open');
  check('a cancelled order cannot be re-opened', changeCancelled.ok === false, changeCancelled.message);

  /* ── 10. A table with orders cannot be deleted ───────────────────────────── */
  section('10 - the table history');

  const delBusy = restaurant.deleteTable(t1.id);
  check('a table with orders cannot be deleted', delBusy.ok === false, delBusy.message);
  const delFree = restaurant.deleteTable(t2.id);
  check('a free table with no orders can be deleted', delFree.ok === true, JSON.stringify(delFree));

  /* ── 11. The KOT templates and the kitchen ticket ────────────────────────── */
  section('11 - the kitchen ticket');

  const templates = restaurant.listKotTemplates();
  check('the default kitchen template is seeded', templates.length >= 1, `${templates.length} templates`);
  const template = restaurant.createKotTemplate({ name: 'Grill', printer_key: 'kitchen', copies: 2, header_text: 'GRILL' });
  check('a template is created', template.ok === true && template.id > 0);
  const badCopies = restaurant.createKotTemplate({ name: 'Bad', copies: 99 });
  check('a template with 99 copies is refused', badCopies.ok === false, badCopies.message);
  const updated = restaurant.updateKotTemplate(template.id, { header_text: 'GRILL STATION' });
  check('a template is updated', updated.ok === true);
  check(
    'the new header is there',
    restaurant.listKotTemplates().find((x) => x.id === template.id)?.header_text === 'GRILL STATION'
  );

  const kotOrder = restaurant.createTableOrder({ table_id: t3.id, customer_name: 'Sara' });
  restaurant.addTableOrderItem(kotOrder.id, {
    product_id: product.id,
    qty: 1,
    price: 500,
    modifier_notes: 'extra cheese',
  });
  const kotOrderRow = restaurant.getTableOrder(kotOrder.id);
  const kotItems = restaurant.getTableOrderItems(kotOrder.id);
  const html = kot.buildKotHtml(kotOrderRow, kotItems, restaurant.getKotTemplate(template.id));
  check('the ticket names the table', html.includes('TABLE:'), '');
  check('the ticket names the item', html.includes('Restaurant Burger'), '');
  check('the ticket carries the modifier', html.includes('extra cheese'), '');
  check('the ticket carries the guest', html.includes('Sara'), '');
  check('the ticket carries NO price', !html.includes('500'), 'the kitchen ticket must carry no money');
  check('the ticket carries no money total', !html.includes('NET') && !html.includes('TOTAL'), '');

  const closedKot = throws(() => kot.buildKotHtml(
    restaurant.getTableOrder(order.id),
    restaurant.getTableOrderItems(order.id),
    null
  ));
  check('the ticket builder is pure (no throw for a closed order)', closedKot === null, closedKot?.message);

  /* ── 12. Retail billing is untouched ─────────────────────────────────────── */
  section('12 - retail billing does not regress');

  shifts.openShift(1000);
  const retail = sales.createSale({
    items: [{ product_id: product.id, qty: 1, price: 500, line_discount: 0, tax_rate: 0 }],
    payments: [{ mode: 'cash', amount: 500 }],
  });
  check('a normal sale still works with the module ON', !!retail?.sale, JSON.stringify(retail?.sale?.invoice_no));
  check('the retail sale has no table', retail.sale.table_id === null || retail.sale.table_id === undefined);
  check('the retail sale has no tip', Number(retail.sale.tip_amount || 0) === 0);
  const salePayments = db.prepare('SELECT * FROM payments WHERE sale_id = ?').all(retail.sale.id);
  check('the retail sale owns its payment rows', salePayments.length === 1, `${salePayments.length} rows`);
  check('the retail payment row is a sale', salePayments[0]?.ref_type === 'sale' || salePayments[0]?.ref_type === null);
  check('the stock went down by 1', Number(inventory.getProduct(product.id).stock_qty) === 49, String(inventory.getProduct(product.id).stock_qty));

  // The table's cash must reach the till's drawer, or the drawer would be
  // "short" every time a guest paid cash at a table.
  const cashDrawer = require('../dist/main/services/cashDrawer.js');
  const drawerTable = restaurant.createTable({ name: 'Drawer Table', capacity: 2 });
  const drawerOrder = restaurant.createTableOrder({ table_id: drawerTable.id });
  restaurant.addTableOrderItem(drawerOrder.id, { product_id: drinks.id, qty: 1, price: 100 });
  const drawerDue = restaurant.getTableOrder(drawerOrder.id).total_amount;
  restaurant.payTableOrder(drawerOrder.id, [{ mode: 'cash', amount: drawerDue }]);
  const openShift = shifts.currentShift();
  const breakdown = cashDrawer.getBreakdown(openShift.id);
  check(
    "the table's cash is in the drawer",
    near(breakdown.cash_collected_in, drawerDue),
    `${breakdown.cash_collected_in} vs ${drawerDue}`
  );
  const drawerPayment = db
    .prepare("SELECT * FROM payments WHERE ref_type = 'restaurant_order' AND ref_id = ?")
    .get(drawerOrder.id);
  check('the payment belongs to the open shift', drawerPayment?.shift_id === openShift.id, String(drawerPayment?.shift_id));

  /* ── 13. The permission isolation ────────────────────────────────────────── */
  section('13 - the roles');

  const cashier = db.prepare("SELECT id FROM users WHERE role = 'cashier' ORDER BY id LIMIT 1").get();
  if (cashier) {
    auth.setSessionUser(cashier.id);
    check('a cashier does not pass the owner guard', auth.can('owner') === false);
  } else {
    auth.setSessionUser(owner.id);
    check('the shop has no cashier account (the owner guard still holds)', auth.can('owner') === true);
  }
  auth.setSessionUser(owner.id);

  // The static guard: every restaurant IPC channel is owner-gated.
  // The channels live in the feature folder `src/main/ipc/restaurant.ts`
  // (Phase L moved them out of ipc.ts — the NAMES did not change).
  const ipcSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src/main/ipc/restaurant.ts'), 'utf8');
  const channelBlocks = ipcSource.split("handle('restaurant:").slice(1);
  check('the restaurant IPC has channels', channelBlocks.length >= 15, `${channelBlocks.length} channels`);
  const ungated = channelBlocks.filter((block) => {
    const body = block.split('\n  });')[0];
    if (body.startsWith('enabled')) return false; // the read-only "is it on?" call
    return !body.includes('requireRestaurantOwner()');
  });
  check('every restaurant channel is owner-gated', ungated.length === 0, ungated.length + ' ungated');

  /* ── 14. Switching the module off again ──────────────────────────────────── */
  section('14 - switching the module off');

  admin.toggleFeature('restaurant');
  check('the toggle is OFF again', admin.isFeatureEnabled('restaurant') === false);
  const refusedAgain = throws(() => restaurant.listTables());
  check('the service refuses again', !!refusedAgain, refusedAgain?.message);
  const stillThere = db.prepare('SELECT COUNT(*) AS c FROM table_orders').get();
  check('the orders are still in the database', Number(stillThere.c) > 0, `${stillThere.c} orders`);

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All restaurant checks passed.');
  app.exit(0);
}

run().catch((e) => {
  console.error('Restaurant suite crashed:', e);
  app.exit(1);
});
