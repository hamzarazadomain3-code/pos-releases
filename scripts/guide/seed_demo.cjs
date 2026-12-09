#!/usr/bin/env node
/**
 * Seed a THROWAWAY database for the client-guide screenshots.
 *
 * This is deliberately separate from `scripts/seed_demo.js` (the marketing
 * seed): the guide has its own fictional shop identity — "Demo General Store",
 * phones like 0300-0000000 — and its own dataset shape (25 products, 6
 * customers incl. udhaar + a customer discount, 1 open shift, 1 promotion,
 * 1 audit, 1 supplier + received purchase, a held bill and a cart return).
 *
 * Every row is written through the REAL services where one exists, so stock
 * movements, ledgers, invoice numbers and shift maths are consistent.
 *
 * SAFETY:
 *   - POS_DB_PATH is REQUIRED. This script refuses to run without it.
 *   - It refuses to seed a database that already has products.
 *   - It never opens the shop's live pos.db.
 *
 * Usage:
 *   POS_DB_PATH=E:\temp\guide-demo\guide.db node scripts/guide/seed_demo.cjs
 *
 * `npm run guide:seed` runs the CLI without POS_DB_PATH. In that case the
 * script uses its OWN disposable scratch database under the OS temp folder
 * (and wipes that scratch file first, so the seed is repeatable). An explicit
 * POS_DB_PATH is never wiped - it is the caller's file.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

/** The disposable scratch database used when POS_DB_PATH is not set. */
const DEFAULT_SEED_DB = path.join(os.tmpdir(), 'rokar-guide-seed', 'guide-demo.db');

const APP_VERSION = require(path.join(PROJECT_ROOT, 'package.json')).version;

const SHOP = {
  name: 'Demo General Store',
  address: '12 Demo Bazaar Road, Demo City',
  phone: '0300-0000000',
};

const CATEGORIES = ['Grocery', 'Beverages', 'Dairy', 'Snacks', 'Household', 'Personal Care', 'Stationery'];

// name, category, cost, sale, opening stock, low-stock threshold, expiry-days (0 = none), unit name
const PRODUCTS = [
  ['Demo Tea Pack 950g', 'Grocery', 1180, 1320, 24, 6, 300, 'Piece'],
  ['Demo Sugar 1kg', 'Grocery', 138, 152, 60, 15, 0, 'Piece'],
  ['Demo Basmati Rice 5kg', 'Grocery', 1650, 1850, 18, 5, 500, 'Piece'],
  ['Demo Atta 10kg', 'Grocery', 1450, 1620, 14, 4, 120, 'Piece'],
  ['Demo Cooking Oil 5L', 'Grocery', 3450, 3820, 11, 3, 200, 'Piece'],
  ['Demo Water 1.5L', 'Beverages', 65, 80, 84, 40, 365, 'Piece'],
  ['Demo Cola 250ml', 'Beverages', 30, 40, 120, 58, 120, 'Piece'],
  ['Demo Cola 1.5L', 'Beverages', 155, 180, 48, 22, 180, 'Piece'],
  ['Demo Milk 1L', 'Dairy', 190, 215, 30, 10, 6, 'Piece'],
  ['Demo Margarine 250g', 'Dairy', 210, 235, 22, 8, 45, 'Piece'],
  ['Demo Chips Salt 40g', 'Snacks', 60, 80, 96, 36, 90, 'Piece'],
  ['Demo Chocolate Bar', 'Snacks', 90, 110, 72, 30, 150, 'Piece'],
  ['Demo Washing Powder 1kg', 'Household', 620, 700, 20, 5, 0, 'Piece'],
  ['Demo Dish Liquid 500ml', 'Household', 180, 215, 26, 8, 120, 'Piece'],
  ['Demo Toothpaste 150g', 'Personal Care', 320, 380, 17, 6, 400, 'Piece'],
  ['Demo Beauty Soap 4-pack', 'Personal Care', 145, 175, 40, 10, 0, 'Piece'],
  ['Demo Notebook 80 pages', 'Stationery', 55, 75, 64, 26, 0, 'Piece'],
  ['Demo Ball Pen 12-pack', 'Stationery', 180, 240, 28, 8, 0, 'Piece'],
  ['Demo Lentils 1kg', 'Grocery', 240, 280, 34, 10, 0, 'Kilogram'],
  ['Demo Oats 500g', 'Grocery', 210, 260, 16, 6, 60, 'Piece'],
  ['Demo Green Tea 25-bag', 'Beverages', 190, 230, 22, 8, 200, 'Piece'],
  ['Demo Yogurt 400g', 'Dairy', 130, 160, 18, 6, 3, 'Piece'],
  ['Demo Biscuits Family', 'Snacks', 120, 150, 44, 12, 100, 'Piece'],
  ['Demo Floor Cleaner 1L', 'Household', 260, 320, 12, 4, 300, 'Piece'],
  ['Demo Shampoo 200ml', 'Personal Care', 390, 470, 9, 4, 400, 'Piece'],
];

// name, phone, address, discount %, type
const CUSTOMERS = [
  ['Demo Customer One', '0300-0000001', 'Demo Street 1, Demo City', 0, 'retail'],
  ['Demo Customer Two', '0300-0000002', 'Demo Street 2, Demo City', 5, 'retail'],
  ['Demo Customer Three', '0300-0000003', 'Demo Street 3, Demo City', 0, 'retail'],
  ['Demo Customer Four', '0300-0000004', 'Demo Street 4, Demo City', 0, 'wholesale'],
  ['Demo Customer Five', '0300-0000005', 'Demo Street 5, Demo City', 0, 'retail'],
  ['Demo Customer Six', '0300-0000006', 'Demo Street 6, Demo City', 0, 'retail'],
];

const SUPPLIERS = [
  ['Demo Wholesale Supplier', '0300-0000010', 'Demo Industrial Area, Demo City'],
  ['Demo Second Supplier', '0300-0000011', 'Demo Market, Demo City'],
];

function ean13(first12) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return first12 + String((10 - (sum % 10)) % 10);
}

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
  return total;
}

async function seedGuideDemo(opts = {}) {
  const { verbose = true } = opts;
  const log = (...a) => verbose && console.log('   ' + a.join(' '));

  if (!process.env.POS_DB_PATH) {
    throw new Error('POS_DB_PATH is not set — point it at a disposable database path first.');
  }

  const dist = (rel) => path.join(PROJECT_ROOT, 'dist', 'main', 'services', rel);
  const { initDatabase, getDb } = require(path.join(PROJECT_ROOT, 'dist', 'main', 'db.js'));
  const inventory = require(dist('inventory.js'));
  const sales = require(dist('sales.js'));
  const purchases = require(dist('purchases.js'));
  const shifts = require(dist('shifts.js'));
  const settings = require(dist('settings.js'));
  const customersSvc = require(dist('customers.js'));
  const promotions = require(dist('promotions.js'));
  const audits = require(dist('audits.js'));
  const returns = require(dist('returns.js'));
  const auth = require(dist('auth.js'));

  await initDatabase();

  const existing = getDb().prepare('SELECT COUNT(*) AS c FROM products').get().c;
  if (existing > 0) {
    throw new Error(`refusing to seed: products already has ${existing} rows (use a fresh POS_DB_PATH)`);
  }

  // The services check the session role for manager/owner actions. In the real
  // app the owner has signed in; the seed acts as the owner account (id 1).
  const owner = getDb().prepare("SELECT id FROM users WHERE username = 'admin'").get();
  if (!owner) throw new Error('the migrations did not create the admin user');
  auth.setSessionUser(owner.id);
  log(`session user: admin (id ${owner.id})`);

  // ── shop identity ──────────────────────────────────────────────────────────
  for (const [key, value] of Object.entries({
    shop_name: SHOP.name,
    shop_address: SHOP.address,
    shop_phone: SHOP.phone,
    // Demo DB only: a lifetime licence removes the licence banner from every
    // screenshot. It is NOT a real activation key.
    license_expires: '2099-12-31',
    license_lifetime: '1',
    license_revoked: '0',
    currency_symbol: 'Rs',
    currency_position: 'before',
    decimal_places: '2',
  })) {
    settings.setSetting(key, value);
  }

  // ── catalogue ──────────────────────────────────────────────────────────────
  const catIds = new Map();
  for (const name of CATEGORIES) catIds.set(name, inventory.createCategory(name).id);

  const units = inventory.listUnits();
  const unitId = (name) => {
    const u = units.find((x) => String(x.name).toLowerCase().includes(name.toLowerCase()));
    return u ? u.id : units[0] ? units[0].id : null;
  };

  let barcodeSeq = 896400000001;
  const productIds = [];
  for (const [name, cat, cost, sale, stock, low, expiryDays, unitName] of PRODUCTS) {
    const p = inventory.createProduct({
      name,
      barcode: ean13(String(barcodeSeq++)),
      sku: 'DEMO-' + String(1000 + productIds.length),
      category_id: catIds.get(cat),
      unit_id: unitId(unitName),
      cost_price: cost,
      sale_price: sale,
      wholesale_price: Math.round(sale * 0.94),
      stock_qty: stock,
      low_stock_threshold: low,
      shelf_location: null,
      expiry_date: expiryDays ? new Date(Date.now() + expiryDays * 86400000).toISOString().slice(0, 10) : null,
    });
    productIds.push(p.id);
  }
  log(`products: ${productIds.length}`);

  // ── customers ──────────────────────────────────────────────────────────────
  const customerIds = [];
  for (const [name, phone, address, discount, type] of CUSTOMERS) {
    const res = customersSvc.saveCustomer({
      name,
      phone,
      address,
      customer_type: type,
      default_discount_pct: discount,
      discount_type: 'percent',
      credit_limit: 50000,
      credit_days: 30,
    });
    if (!res.ok || !res.customer) throw new Error(`customer ${name}: ${res.message ?? 'not created'}`);
    customerIds.push(res.customer.id);
  }
  log(`customers: ${customerIds.length} (one with a 5% default discount)`);

  // ── one supplier + one received purchase ───────────────────────────────────
  const supplier = purchases.createSupplier(...SUPPLIERS[0]);
  const poItems = [0, 1, 8, 10].map((idx) => ({
    product_id: productIds[idx],
    qty: 12,
    unit_cost: PRODUCTS[idx][2],
  }));
  const po = purchases.createPurchaseOrder(supplier.id, poItems);
  purchases.receivePurchaseOrder(po.id);
  log(`supplier: ${supplier.name}; purchase PO-${po.id} received`);

  // ── open shift (trading needs one) ─────────────────────────────────────────
  const shift = shifts.openShift(5000);
  log(`shift #${shift.id} open with 5,000 starting cash`);

  // ── trading ────────────────────────────────────────────────────────────────
  const rng = makeRng(20261208);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const PAY = ['Cash', 'Card', 'Easypaisa', 'JazzCash'];

  let saleCount = 0;
  for (let n = 0; n < 12; n += 1) {
    const lineCount = 2 + Math.floor(rng() * 3);
    const chosen = new Set();
    const items = [];
    for (let k = 0; k < lineCount; k += 1) {
      const idx = Math.floor(rng() * PRODUCTS.length);
      if (chosen.has(idx)) continue;
      chosen.add(idx);
      items.push({
        product_id: productIds[idx],
        qty: 1 + Math.floor(rng() * 2),
        price: PRODUCTS[idx][3],
        line_discount: 0,
        tax_rate: 0,
      });
    }
    if (!items.length) continue;

    // Two credit bills make the udhaar ledger real; the rest are paid.
    const onCredit = n < 2;
    const customerId = onCredit || n % 4 === 0 ? pick(customerIds) : null;
    const { total } = sales.computeTotals(items, 0, 'amount');
    const payments = onCredit
      ? [{ mode: 'Cash', amount: Math.round(total * 0.4) }]
      : [{ mode: pick(PAY), amount: total }];
    sales.createSale({ items, customer_id: customerId, payments });
    saleCount += 1;
  }
  log(`sales: ${saleCount} (2 on credit)`);

  // A customer with the saved 5% discount buys once — this exercises the
  // customer-discount source on the bill.
  {
    const idx = 2; // Demo Basmati Rice
    const items = [
      { product_id: productIds[idx], qty: 2, price: PRODUCTS[idx][3], line_discount: 0, tax_rate: 0 },
    ];
    const { total } = sales.computeTotals(items, 0, 'amount');
    sales.createSale({
      items,
      customer_id: customerIds[1], // Demo Customer Two has 5%
      payments: [{ mode: 'Cash', amount: total }],
      bill_discount: 5,
      discount_type: 'percent',
      discount_source: 'customer_percent',
    });
  }

  // ── one held bill (the cart the cashier parked) ─────────────────────────────
  {
    const idxA = 0;
    const idxB = 6;
    const heldData = {
      items: [
        {
          product_id: productIds[idxA],
          name: PRODUCTS[idxA][0],
          qty: 2,
          price: PRODUCTS[idxA][3],
          retail_price: PRODUCTS[idxA][3],
          wholesale_price: Math.round(PRODUCTS[idxA][3] * 0.94),
          cost_price: PRODUCTS[idxA][2],
          line_discount: 0,
          tax_rate: 0,
        },
        {
          product_id: productIds[idxB],
          name: PRODUCTS[idxB][0],
          qty: 3,
          price: PRODUCTS[idxB][3],
          retail_price: PRODUCTS[idxB][3],
          wholesale_price: Math.round(PRODUCTS[idxB][3] * 0.94),
          cost_price: PRODUCTS[idxB][2],
          line_discount: 0,
          tax_rate: 0,
        },
      ],
      customer_id: customerIds[2],
      bill_discount: 0,
      discount_type: 'amount',
      price_mode: 'retail',
    };
    sales.holdBill('held', 'Demo held bill', heldData);
  }
  log('held bills: 1');

  // ── one cart return (a negative sale) ──────────────────────────────────────
  {
    const idx = 11; // Demo Chocolate Bar
    returns.createReturnBill({
      items: [{ product_id: productIds[idx], qty: 1, unit_price: PRODUCTS[idx][3] }],
      refund_mode: 'cash',
      restock: true,
      reason: 'Demo return — customer changed mind',
    });
  }
  log('returns: 1 (cash, restocked)');

  // ── one open stock audit ───────────────────────────────────────────────────
  audits.createAudit();
  log('audits: 1 (in progress)');

  // ── one active promotion ───────────────────────────────────────────────────
  const today = new Date().toISOString().slice(0, 10);
  const end = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  promotions.createPromotion({
    name: 'Demo 5% on Tea',
    type: 'percent',
    scope: 'product',
    product_id: productIds[0],
    discount_value: 5,
    start_date: today,
    end_date: end,
    active: true,
  });
  log('promotions: 1 active');

  // ── one deliberately low-stock product for the alert card ──────────────────
  {
    const current = inventory.getProduct(productIds[24]);
    inventory.updateProduct(productIds[24], {
      ...current,
      stock_qty: 1,
      low_stock_threshold: 5,
    });
  }
  log('low stock: Demo Shampoo 200ml = 1 (threshold 5)');

  const spread = backdate(getDb);
  log(`back-dated ${spread} sales across 14 days`);

  const counts = {
    appVersion: APP_VERSION,
    shop: SHOP.name,
    products: productIds.length,
    customers: customerIds.length,
    suppliers: 1,
    purchaseOrders: 1,
    sales: saleCount + 1,
    heldBills: 1,
    returns: 1,
    audits: 1,
    promotions: 1,
    openShiftId: shift.id,
  };
  return { ...counts, productIds, customerIds };
}

module.exports = { seedGuideDemo, SHOP, PRODUCTS, CUSTOMERS, SUPPLIERS, ean13 };

if (require.main === module) {
  if (!process.env.POS_DB_PATH) {
    // Our OWN scratch file under the OS temp folder. It is disposable by
    // construction, so it is wiped first to make the seed repeatable.
    process.env.POS_DB_PATH = DEFAULT_SEED_DB;
    console.log(`POS_DB_PATH not set — using the disposable default ${DEFAULT_SEED_DB}`);
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.rmSync(DEFAULT_SEED_DB + suffix, { force: true });
      } catch {
        /* ignore */
      }
    }
  }
  fs.mkdirSync(path.dirname(process.env.POS_DB_PATH), { recursive: true });
  seedGuideDemo()
    .then((r) => {
      console.log('guide seed OK', JSON.stringify({ ...r, productIds: undefined, customerIds: undefined }));
    })
    .catch((e) => {
      console.error('guide seed FAILED:', e && e.stack ? e.stack : e);
      process.exit(1);
    });
}
