#!/usr/bin/env node
/**
 * Seed the TUTORIAL demo database (fresh, disposable) for the chapter-wise
 * Rokar POS video.
 *
 * WHY A SEPARATE SEEDER
 * The tutorial must never touch a real shop's numbers, so this script refuses
 * to write anywhere outside the tutorial sandbox (E:\temp\tutorial by default)
 * and builds a brand-new database there with the app's REAL migration runner
 * and REAL services. Nothing is faked at the SQL level except the shop's own
 * configuration (feature toggles, backup folder, business-day settings).
 *
 * EVERY name, phone number, supplier and figure below is invented sample data.
 * "Demo Bakery" is not a real shop, "Ahmad Demo" is not a real customer, and
 * the phone numbers are inside the reserved-looking 0300-00000xx demo range.
 *
 * Usage:
 *   npx electron scripts/tutorial/seed_demo.cjs
 *   npm run tutorial:seed
 *
 * The database is wiped and rebuilt on every run so a chapter recording always
 * starts from the same known state.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

// ── The sandbox. Nothing outside it may be written. ───────────────────────────
const TUTORIAL_ROOT = path.resolve(process.env.ROKAR_TUTORIAL_ROOT || 'E:\\temp\\tutorial');
const USERDATA_DIR = path.join(TUTORIAL_ROOT, 'userdata');
const DB_PATH = path.join(USERDATA_DIR, 'pos.db');
const BACKUP_DIR = path.join(TUTORIAL_ROOT, 'backups');

function assertSandbox(target) {
  const resolved = path.resolve(target);
  const rel = path.relative(path.resolve(TUTORIAL_ROOT), resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`refusing to touch ${resolved} — outside the tutorial sandbox ${TUTORIAL_ROOT}`);
  }
  const low = resolved.toLowerCase();
  if (low.includes('db-copy') || low.includes('roaming')) {
    throw new Error(`refusing to touch ${resolved} — that path looks like a REAL shop's data`);
  }
  return resolved;
}

// ── Electron bootstrap (must happen before any service is required) ───────────
const { app } = require('electron');
app.getAppPath = () => PROJECT_ROOT;
assertSandbox(USERDATA_DIR);
assertSandbox(DB_PATH);
assertSandbox(BACKUP_DIR);

/** Synchronous sleep — the cleanup below runs before the app is ready. */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Wipe the demo userData folder.
 *
 * A previous Electron instance can still hold a handle on the Chromium profile
 * for a moment after it was killed, and `rmSync` then fails with EPERM. Retry
 * a few times, and fall back to deleting the database files alone — the
 * Chromium cache does not have to be pristine, only the DATA does.
 */
function wipeUserData() {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      fs.rmSync(USERDATA_DIR, { recursive: true, force: true });
      return 'folder';
    } catch {
      sleepSync(500);
    }
  }
  for (const name of ['pos.db', 'pos.db-wal', 'pos.db-shm', 'pos.db-journal']) {
    try {
      fs.rmSync(path.join(USERDATA_DIR, name), { force: true });
    } catch {
      /* leave it; the migration runner will work with the file that is there */
    }
  }
  return 'database-only';
}

const wipeMode = wipeUserData();
fs.mkdirSync(USERDATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

app.setPath('userData', USERDATA_DIR);
process.env.POS_DB_PATH = DB_PATH;
process.env.POS_MIGRATIONS_DIR = path.join(PROJECT_ROOT, 'migrations');
process.env.NODE_ENV = 'production';

// ── The fake shop ─────────────────────────────────────────────────────────────
const SHOP = {
  name: 'Demo Bakery',
  address: '12 Demo Street, Model Town (Sample Data)',
  phone: '0300-0000000',
};

/**
 * name, category, cost, sale, opening stock, low-stock threshold, [expiry days]
 *
 * The opening stocks are deliberately generous: 42 demo bills are rung up
 * below, and a line that runs the stock negative would put the "negative
 * stock" warning all over the tutorial video. The reorder points stay low so
 * the Dashboard's stock-alert card and the Reorder screen have real rows.
 */
const PRODUCTS = [
  ['White Bread 500g', 'Breads', 120, 150, 90, 12],
  ['Brown Bread 400g', 'Breads', 130, 165, 80, 10],
  ['Whole Wheat Bread', 'Breads', 145, 180, 75, 10],
  ['Rusk Bread 350g', 'Breads', 95, 120, 95, 15],
  ['Milk Bread Loaf', 'Breads', 160, 200, 70, 8],
  ['Chocolate Muffin', 'Pastries', 85, 120, 85, 12],
  ['Vanilla Muffin', 'Pastries', 80, 115, 80, 10],
  ['Brownie Slice', 'Pastries', 95, 130, 78, 10],
  ['Danish Pastry', 'Pastries', 90, 125, 70, 8],
  ['Butter Cookies Pack', 'Pastries', 150, 195, 65, 6],
  ['Birthday Cake 1lb', 'Cakes', 700, 950, 40, 3],
  ['Chocolate Cake 1lb', 'Cakes', 720, 980, 40, 3],
  ['Fruit Tart', 'Cakes', 420, 560, 30, 4],
  ['Cupcake Box of 6', 'Cakes', 360, 480, 35, 4],
  ['Fresh Milk 1L', 'Dairy', 190, 225, 80, 10, 6],
  ['Fresh Cream 250ml', 'Dairy', 310, 370, 60, 6, 30],
  ['Butter 200g', 'Dairy', 330, 390, 55, 6, 60],
  ['Cheese Slices 200g', 'Dairy', 380, 450, 50, 5, 45],
  ['Yogurt 400g', 'Dairy', 150, 185, 70, 8, 12],
  ['Soft Drink 1.5L', 'Beverages', 95, 120, 95, 18],
  ['Mineral Water 1.5L', 'Beverages', 55, 75, 110, 20],
  ['Tea Pack 250g', 'Beverages', 420, 495, 65, 6],
  ['Instant Coffee 100g', 'Beverages', 520, 610, 45, 4],
  ['Sugar 1kg', 'Grocery', 130, 150, 90, 12],
  ['Flour 5kg', 'Grocery', 900, 1050, 60, 6],
  ['Cooking Oil 3L', 'Grocery', 1850, 2100, 55, 4],
  ['Paper Napkins Pack', 'Grocery', 130, 175, 70, 8],
  ['Vegetable Patty', 'Snacks', 60, 85, 90, 14],
  ['Potato Chips 100g', 'Snacks', 85, 110, 80, 12],
  ['Biscuits 200g', 'Snacks', 95, 125, 75, 10],
];

/** name, phone, address, opening udhaar balance */
const CUSTOMERS = [
  ['Ahmad Demo', '0300-0000001', 'Demo Block A, Lahore', 0],
  ['Bilal Sample', '0300-0000002', 'Demo Block B, Lahore', 0],
  ['Sana Test', '0300-0000003', 'Demo Block C, Lahore', 0],
  ['Usman Fake', '0300-0000004', 'Demo Block D, Lahore', 2500],
  ['Hina Dummy', '0300-0000005', 'Demo Block E, Lahore', 0],
];

const SUPPLIERS = [
  ['Demo Flour Mills', '042-0000001', 'Lahore'],
  ['Sample Dairy Supply', '042-0000002', 'Lahore'],
  ['Test Packaging Co', '042-0000003', 'Kasur'],
];

const PAY_MODES = ['Cash', 'Easypaisa', 'JazzCash', 'Card'];

const EXPENSE_CATEGORIES = [
  ['Shop Rent', 'Monthly rent', '#6B7280'],
  ['Electricity & Water', 'Utilities', '#F59E0B'],
  ['Staff Wages', 'Payroll', '#10B981'],
  ['Packaging & Supplies', 'Bags, boxes, napkins', '#3B82F6'],
  ['Delivery & Transport', 'Delivery rider and fuel', '#8B5CF6'],
];

/** Deterministic PRNG so every run produces the same demo shop. */
function makeRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Valid EAN-13: the check digit is computed so a scanner accepts the label. */
function ean13(first12) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return first12 + String((10 - (sum % 10)) % 10);
}

/**
 * Spread the bills over the last 14 days.
 *
 * The services always stamp `datetime('now')`, so every bill would land on
 * today and the Dashboard/Reports charts would show one flat day. Reports
 * aggregate with `date(s.created_at)` and nothing on the sale path
 * denormalises a timestamp, so rewriting the timestamp is safe.
 */
function backdate(getDb, days = 14) {
  const db = getDb();
  const rows = db.prepare('SELECT id FROM sales ORDER BY id').all();
  const updateSale = db.prepare('UPDATE sales SET created_at = ? WHERE id = ?');
  const updatePay = db.prepare('UPDATE payments SET created_at = ? WHERE sale_id = ?');
  const updateCust = db.prepare('UPDATE customer_transactions SET created_at = ? WHERE sale_id = ?');

  const now = new Date();
  const total = rows.length;
  for (let i = 0; i < total; i += 1) {
    const id = rows[i].id;
    const dayOffset = Math.floor(((total - 1 - i) * days) / total);
    const d = new Date(now);
    d.setDate(d.getDate() - dayOffset);
    d.setHours(9 + ((i * 7) % 11), (i * 13) % 60, 0, 0);
    const iso = d.toISOString();
    updateSale.run(iso, id);
    updatePay.run(iso, id);
    updateCust.run(iso, id);
  }

  // Purchases, when the table carries a timestamp.
  try {
    const has = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='purchases'")
      .get();
    if (has) {
      const prow = db.prepare('SELECT id FROM purchases ORDER BY id').all();
      const upd = db.prepare('UPDATE purchases SET created_at = ? WHERE id = ?');
      prow.forEach((r, i) => {
        const d = new Date(now);
        d.setDate(d.getDate() - (days - Math.floor((i * 3) % days)));
        upd.run(d.toISOString(), r.id);
      });
    }
  } catch {
    /* the purchases table shape is not the tutorial's business */
  }
  return total;
}

async function main() {
  const log = (...a) => console.log('   ' + a.join(' '));

  const dbMod = require(path.join(PROJECT_ROOT, 'dist', 'main', 'db.js'));
  const inventory = require(path.join(PROJECT_ROOT, 'dist', 'main', 'services', 'inventory.js'));
  const sales = require(path.join(PROJECT_ROOT, 'dist', 'main', 'services', 'sales.js'));
  const purchases = require(path.join(PROJECT_ROOT, 'dist', 'main', 'services', 'purchases.js'));
  const shifts = require(path.join(PROJECT_ROOT, 'dist', 'main', 'services', 'shifts.js'));
  const settings = require(path.join(PROJECT_ROOT, 'dist', 'main', 'services', 'settings.js'));
  const admin = require(path.join(PROJECT_ROOT, 'dist', 'main', 'services', 'admin.js'));
  const auth = require(path.join(PROJECT_ROOT, 'dist', 'main', 'services', 'auth.js'));
  const customers = require(path.join(PROJECT_ROOT, 'dist', 'main', 'services', 'customers.js'));
  const expenses = require(path.join(PROJECT_ROOT, 'dist', 'main', 'services', 'expenses.js'));
  const returns = require(path.join(PROJECT_ROOT, 'dist', 'main', 'services', 'returns.js'));
  const branches = require(path.join(PROJECT_ROOT, 'dist', 'main', 'services', 'branches.js'));

  await dbMod.initDatabase();
  const getDb = dbMod.getDb;
  log(`database ready: ${dbMod.getDbPath()} (userData wipe: ${wipeMode})`);

  // The seeded admin becomes the session owner so the owner-gated services
  // (users, feature toggles, admin settings) can be used from this script.
  const adminRow = getDb()
    .prepare("SELECT id FROM users WHERE username = 'admin' AND role = 'owner'")
    .get();
  if (!adminRow) throw new Error('the migration did not seed the admin owner');
  auth.setSessionUser(adminRow.id);

  // ── shop configuration ─────────────────────────────────────────────────────
  const put = (key, value) => {
    settings.setSetting(key, value);
    try {
      admin.setAdminSetting(key, value);
    } catch {
      /* a key that is not an admin setting is fine */
    }
  };
  for (const [key, value] of Object.entries({
    shop_name: SHOP.name,
    shop_address: SHOP.address,
    shop_phone: SHOP.phone,
    currency_symbol: 'Rs',
    decimal_places: '2',
    // The renderer consults this before showing an expiry banner. A demo
    // database must not carry a licence warning across every screen.
    license_lifetime: '1',
    license_expires: '2099-12-31',
    business_day_start_hour: '0',
    shop_timezone: 'Asia/Karachi',
    clock_timezone: 'Asia/Karachi',
    // The backup service defaults to the SHOP'S REAL Documents folder and its
    // retention cleanup deletes the owner's own old pos-*.db files. Point it at
    // the tutorial sandbox and keep the scheduler off.
    backup_folder: BACKUP_DIR,
    auto_backup_enabled: 'false',
    backup_enabled: 'false',
    backup_encrypt: 'false',
    receipt_footer_text: 'Come again soon! (Sample data)',
    receipt_software_by: 'Rokar POS — Tutorial Demo',
  })) {
    put(key, value);
  }
  log('shop configured: Demo Bakery');

  // ── users ──────────────────────────────────────────────────────────────────
  // The default admin/admin123 pair triggers the forced "set a new owner
  // password" screen on first login. The tutorial records a clean sign-in, so
  // the owner password is set to a known demo password up front.
  const OWNER_PASSWORD = 'Demo@1234';
  auth.updateUser(adminRow.id, { password: OWNER_PASSWORD });
  try {
    auth.createUser({ username: 'demomanager', password: OWNER_PASSWORD, role: 'manager' });
    auth.createUser({ username: 'democashier', password: OWNER_PASSWORD, pin: '4321', role: 'cashier' });
  } catch (e) {
    log(`user creation skipped: ${e.message}`);
  }
  log('users: admin (owner), demomanager, democashier');

  // ── feature toggles (demo configuration only) ──────────────────────────────
  // The multi-branch and restaurant screens are real features that ship
  // switched off. The extras chapter shows them, so the demo shop enables
  // them — a config row, not invented functionality.
  try {
    getDb()
      .prepare("UPDATE feature_toggles SET is_enabled = 1 WHERE feature_name IN ('multi_branch','restaurant')")
      .run();
  } catch {
    /* older schema without feature_toggles */
  }

  // ── catalogue ──────────────────────────────────────────────────────────────
  const catIds = new Map();
  for (const name of ['Breads', 'Pastries', 'Cakes', 'Dairy', 'Beverages', 'Grocery', 'Snacks']) {
    const cat = inventory.createCategory(name);
    catIds.set(name, cat.id);
  }
  const units = inventory.listUnits();
  const pieceUnit = units.find((u) => /piece/i.test(u.name));
  const kgUnit = units.find((u) => /kilo|kg/i.test(u.name));

  let barcodeSeq = 896400000001;
  const productIds = [];
  for (const [name, cat, cost, sale, stock, low, expiryDays] of PRODUCTS) {
    const p = inventory.createProduct({
      name,
      barcode: ean13(String(barcodeSeq++)),
      sku: 'DEMO-' + String(1000 + productIds.length),
      category_id: catIds.get(cat),
      unit_id: pieceUnit ? pieceUnit.id : null,
      cost_price: cost,
      sale_price: sale,
      wholesale_price: Math.round(sale * 0.93),
      stock_qty: stock,
      low_stock_threshold: low,
      shelf_location: 'Rack ' + (1 + (productIds.length % 6)),
      expiry_date: expiryDays
        ? new Date(Date.now() + expiryDays * 86400000).toISOString().slice(0, 10)
        : null,
    });
    productIds.push(p.id);
  }
  log(`products: ${productIds.length} (categories: ${catIds.size})`);

  // ── customers ──────────────────────────────────────────────────────────────
  const customerIds = [];
  for (const [name, phone, address, openingBalance] of CUSTOMERS) {
    const res = customers.saveCustomer({
      name,
      phone,
      address,
      opening_balance: openingBalance,
      price_level: 'retail',
      credit_limit: 10000,
    });
    if (!res.ok || !res.customer) throw new Error(`customer ${name}: ${res.message}`);
    customerIds.push(res.customer.id);
  }
  // One customer with a saved percentage discount (5% over a Rs 500 bill).
  customers.saveCustomer(
    {
      name: CUSTOMERS[2][0],
      phone: CUSTOMERS[2][1],
      address: CUSTOMERS[2][2],
      default_discount_pct: 5,
      discount_type: 'percent',
      discount_min_bill: 500,
      price_level: 'retail',
    },
    customerIds[2],
  );
  // One customer with a fixed discount (Rs 50 over a Rs 1,000 bill).
  customers.saveCustomer(
    {
      name: CUSTOMERS[4][0],
      phone: CUSTOMERS[4][1],
      address: CUSTOMERS[4][2],
      default_discount_pct: 50,
      discount_type: 'fixed',
      discount_min_bill: 1000,
      price_level: 'retail',
    },
    customerIds[4],
  );
  log(`customers: ${customerIds.length} (1 with % discount, 1 with fixed discount, 1 with udhaar)`);

  // ── suppliers + purchases ──────────────────────────────────────────────────
  const supplierIds = SUPPLIERS.map(([n, ph, city]) => purchases.createSupplier(n, ph, city).id);
  for (let i = 0; i < 3; i += 1) {
    const items = [];
    for (let k = 0; k < 5; k += 1) {
      const idx = (i * 5 + k) % PRODUCTS.length;
      items.push({ product_id: productIds[idx], qty: 10 + ((i * 4 + k * 3) % 16), unit_cost: PRODUCTS[idx][2] });
    }
    const po = purchases.createPurchaseOrder(supplierIds[i % supplierIds.length], items);
    purchases.receivePurchaseOrder(po.id);
  }
  log(`suppliers: ${supplierIds.length}, purchase orders received: 3`);

  // ── a second branch (the multi-branch screen needs more than one) ──────────
  try {
    branches.createBranch({ name: 'Demo Branch 2', address: 'Demo Street 2, Lahore', phone: '0300-0000009' });
  } catch (e) {
    log(`branch skipped: ${e.message}`);
  }

  // ── the open shift (the till refuses a sale without one) ───────────────────
  const shift = shifts.openShift(5000);
  log(`shift open: #${shift.id} (opening float 5,000)`);

  // ── trading ────────────────────────────────────────────────────────────────
  const rng = makeRng(20261208);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];

  let saleCount = 0;
  let creditCount = 0;
  let lastSale = null;
  // The demo bills must never drive a stock negative, so the seeder tracks what
  // is left per product and simply does not sell what is not on the shelf.
  const stockLeft = new Map(PRODUCTS.map(([, , , , stock], i) => [productIds[i], stock]));

  for (let n = 0; n < 42; n += 1) {
    const lineCount = 1 + Math.floor(rng() * 4);
    const chosen = new Set();
    const items = [];
    for (let k = 0; k < lineCount; k += 1) {
      const idx = Math.floor(rng() * PRODUCTS.length);
      if (chosen.has(idx)) continue;
      const qty = 1 + Math.floor(rng() * 3);
      if ((stockLeft.get(productIds[idx]) || 0) < qty) continue;
      chosen.add(idx);
      stockLeft.set(productIds[idx], (stockLeft.get(productIds[idx]) || 0) - qty);
      items.push({
        product_id: productIds[idx],
        qty,
        price: PRODUCTS[idx][3],
        line_discount: 0,
        tax_rate: 0,
      });
    }
    if (!items.length) continue;

    const onCredit = rng() < 0.38;
    const customerId = onCredit ? pick(customerIds) : null;
    const { total } = sales.computeTotals(items, 0, 'amount');
    const payments = onCredit
      ? [{ mode: 'Cash', amount: Math.round(total * 0.5) }]
      : [{ mode: pick(PAY_MODES), amount: total }];
    if (onCredit) creditCount += 1;

    lastSale = sales.createSale({ items, customer_id: customerId, payments });
    saleCount += 1;
  }
  log(`sales: ${saleCount} (on credit: ${creditCount})`);

  // A settled ledger, so the Udhaar screen is not entirely overdue.
  sales.receivePayment(customerIds[0], 1200, 'Cash', 'demo settlement');

  // ── one return / refund ────────────────────────────────────────────────────
  try {
    // `createSale` resolves to { sale, items, payments, change, balance }.
    const saleId = lastSale && lastSale.sale && lastSale.sale.id;
    const line = lastSale && lastSale.items && lastSale.items[0];
    if (saleId && line) {
      returns.createReturnBill({
        items: [{ product_id: line.product_id, qty: 1, unit_price: line.unit_price }],
        customer_id: null,
        reason: 'Damaged item returned by the customer',
        refund_mode: 'cash',
        restock: true,
        linked_sale_id: saleId,
      });
      log('returns: 1 cash refund with restock');
    } else {
      log('return skipped: no sale to return against');
    }
  } catch (e) {
    log(`return skipped: ${e.message}`);
  }

  // ── expenses ───────────────────────────────────────────────────────────────
  const expCatIds = [];
  for (const [name, description, color] of EXPENSE_CATEGORIES) {
    const c = expenses.createCategory({ name, description, color });
    if (c.ok && c.id) expCatIds.push(c.id);
  }
  const expenseTitles = [
    ['Shop Rent — demo month', 25000],
    ['Electricity bill — demo', 4300],
    ['Staff wages — demo', 18000],
    ['Paper bags and boxes', 1650],
    ['Delivery fuel — demo', 2200],
    ['Shop cleaning — demo', 800],
  ];
  expenseTitles.forEach(([title, amount], i) => {
    const d = new Date();
    d.setDate(d.getDate() - (i * 2 + 1));
    expenses.createExpense({
      category_id: expCatIds[i % expCatIds.length],
      user_id: adminRow.id,
      title,
      amount,
      expense_date: d.toISOString().slice(0, 10),
      shift_id: null,
    });
  });
  log(`expenses: ${expenseTitles.length} in ${expCatIds.length} categories`);

  // ── reorder levels, so the dashboard's stock-alert card has real rows ──────
  const thin = getDb()
    .prepare('SELECT id, stock_qty FROM products ORDER BY stock_qty ASC LIMIT 5')
    .all();
  for (const row of thin) {
    const current = inventory.getProduct(row.id);
    inventory.updateProduct(row.id, {
      ...current,
      low_stock_threshold: Math.ceil(row.stock_qty) + 2,
    });
  }

  const spread = backdate(getDb);
  log(`back-dated ${spread} bills across 14 days`);

  const counts = {
    products: getDb().prepare('SELECT COUNT(*) AS c FROM products').get().c,
    customers: getDb().prepare('SELECT COUNT(*) AS c FROM customers').get().c,
    suppliers: getDb().prepare('SELECT COUNT(*) AS c FROM suppliers').get().c,
    sales: getDb().prepare('SELECT COUNT(*) AS c FROM sales').get().c,
    expenses: getDb().prepare('SELECT COUNT(*) AS c FROM expenses').get().c,
    users: getDb().prepare('SELECT COUNT(*) AS c FROM users').get().c,
  };

  console.log('tutorial seed OK');
  console.log(
    JSON.stringify(
      {
        db: dbMod.getDbPath(),
        shop: SHOP.name,
        ownerPassword: OWNER_PASSWORD,
        manager: 'demomanager',
        cashier: 'democashier / PIN 4321',
        counts,
      },
      null,
      2,
    ),
  );
}

app
  .whenReady()
  .then(() => main())
  .then(() => {
    app.exit(0);
  })
  .catch((err) => {
    console.error('tutorial seed FAILED:', err && err.stack ? err.stack : err);
    app.exit(1);
  });
