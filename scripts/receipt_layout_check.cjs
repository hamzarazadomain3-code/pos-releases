#!/usr/bin/env node
/**
 * STRICT receipt layout proof (task Step 4).
 *
 * Drives the REAL `buildReceiptJob` pipeline (the same one the Receipt preview
 * window uses) on a disposable database and asserts, for 80mm and 58mm:
 *
 *   - no element escapes the printable width (auditJobLayout.offenders)
 *   - no two leaf text boxes on the same row overlap (auditJobLayout.overlaps)
 *   - the mandatory `Powered by Rokar POS` line is the last text
 *   - the reference flex item header is present (no PARTICULARS/QTY collision)
 *   - no text-stroke / text-shadow / filter / transform-scale hacks in the HTML
 *
 * Cases: 1 item, 30 items, a 60-char name, a 25-char invoice number, a
 * 0.250 kg line, an amount of 1,234,567.89, a discount + tax sale, and an
 * Urdu item name.
 *
 * Usage (after `npm run build:main`):
 *   electron scripts/receipt_layout_check.cjs
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const workDir = process.env.ROKAR_RECEIPT_LAYOUT_DIR || path.join(os.tmpdir(), 'rokar-receipt-layout');
fs.mkdirSync(workDir, { recursive: true });
process.env.POS_DB_PATH = path.join(workDir, 'layout.db');
if (fs.existsSync(process.env.POS_DB_PATH)) fs.rmSync(process.env.POS_DB_PATH, { force: true });
app.setPath('userData', path.join(workDir, 'userdata'));

let checks = 0;
let failures = 0;

function checkTrue(name, condition, detail) {
  checks++;
  if (!condition) failures++;
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}${detail != null && detail !== '' ? ` — ${detail}` : ''}`);
  return condition;
}

function setPrintSetting(key, value) {
  const db = require('../dist/main/db.js').getDb();
  const printSvc = require('../dist/main/services/printService.js');
  db.prepare(
    'INSERT OR REPLACE INTO admin_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)'
  ).run(key, value);
  printSvc.invalidatePrinterCache();
  return () => {
    try {
      db.prepare('DELETE FROM admin_settings WHERE key = ?').run(key);
      printSvc.invalidatePrinterCache();
    } catch (e) {
      console.error(`could not clear ${key}:`, e);
    }
  };
}

async function run() {
  const { initDatabase, getDb } = require('../dist/main/db.js');
  const printService = require('../dist/main/services/printService.js');
  const printing = require('../dist/main/services/printing.js');
  const sales = require('../dist/main/services/sales.js');
  const inventory = require('../dist/main/services/inventory.js');
  const shifts = require('../dist/main/services/shifts.js');
  const settings = require('../dist/main/services/settings.js');

  await initDatabase();
  console.log(`\nSTRICT receipt layout proof — ${workDir}\n`);

  for (const [key, value] of Object.entries({
    shop_name: 'Al Bagdad sweets & bakers',
    shop_address: 'faqirwali',
    shop_phone: '03706863313',
    shop_whatsapp: '03706863313',
    license_expires: '2099-12-31',
    license_lifetime: '1',
  })) {
    settings.setSetting(key, value);
  }

  const units = inventory.listUnits();
  const pieceUnit = units.find((u) => /piece/i.test(u.name)) || null;
  const kgUnit = units.find((u) => /kilo/i.test(u.name)) || units[0];

  const mkProduct = (name, price, stock, unitId = null) => {
    const p = inventory.createProduct({
      name,
      unit_id: unitId,
      cost_price: Math.round(price * 0.6),
      sale_price: price,
      wholesale_price: price,
      stock_qty: stock,
      low_stock_threshold: 1,
    });
    getDb().prepare('UPDATE products SET stock_qty = ? WHERE id = ?').run(stock, p.id);
    return p;
  };

  shifts.openShift(5000);

  const pay = (items, extra = {}) => {
    const totals = sales.computeTotals(items, extra.bill_discount || 0, 'amount');
    const created = sales.createSale({
      items,
      ...extra,
      payments: [{ mode: 'Cash', amount: totals.total }],
    });
    return created.sale;
  };

  // ── 1. one item ──────────────────────────────────────────────────────────
  const p1 = mkProduct('biscuits', 1000, 100, pieceUnit ? pieceUnit.id : null);
  const sale1 = pay([{ product_id: p1.id, qty: 1, price: 1000, line_discount: 0, tax_rate: 0 }]);

  // ── 2. thirty line items ─────────────────────────────────────────────────
  const thirty = [];
  for (let i = 0; i < 30; i++) {
    const p = mkProduct(`Bulk Item ${i + 1}`, 100 + i, 1000);
    thirty.push({ product_id: p.id, qty: 1, price: 100 + i, line_discount: 0, tax_rate: 0 });
  }
  const sale30 = pay(thirty);

  // ── 3. 60-character item name ────────────────────────────────────────────
  const name60 = ('Extra Long Product Name That Must Wrap Without Clipping ' + 'X'.repeat(24)).slice(0, 60);
  const pLong = mkProduct(name60, 99, 100);
  const saleLong = pay([{ product_id: pLong.id, qty: 1, price: 99, line_discount: 0, tax_rate: 0 }]);

  // ── 4. 25-character invoice number ───────────────────────────────────────
  const pInv = mkProduct('Invoice Number Test', 50, 100);
  const saleInv = pay([{ product_id: pInv.id, qty: 1, price: 50, line_discount: 0, tax_rate: 0 }]);
  const LONG_INVOICE = 'INV-20261130-000000000001'; // exactly 25 chars
  getDb().prepare('UPDATE sales SET invoice_no = ? WHERE id = ?').run(LONG_INVOICE, saleInv.id);
  saleInv.invoice_no = LONG_INVOICE;

  // ── 5. decimal quantity (0.250 kg) ───────────────────────────────────────
  const pKg = mkProduct('Loose Sugar', 400, 1000, kgUnit ? kgUnit.id : null);
  const saleKg = pay([
    {
      product_id: pKg.id,
      qty: 0.25,
      price: 400,
      line_discount: 0,
      tax_rate: 0,
      unit_name: 'Kilogram',
      display_qty: 0.25,
    },
  ]);

  // ── 6. amount 1,234,567.89 ───────────────────────────────────────────────
  const pBig = mkProduct('Commercial Oven', 1234567.89, 5);
  const saleBig = pay([{ product_id: pBig.id, qty: 1, price: 1234567.89, line_discount: 0, tax_rate: 0 }]);

  // ── 7. discount + tax present ────────────────────────────────────────────
  const pDisc = mkProduct('Discounted Tea', 500, 100);
  const saleDisc = pay([{ product_id: pDisc.id, qty: 2, price: 500, line_discount: 50, tax_rate: 5 }], {
    bill_discount: 25,
    discount_type: 'amount',
  });

  // ── 8. Urdu item name ────────────────────────────────────────────────────
  const pUrdu = mkProduct('بسکٹ پیک', 250, 100);
  const saleUrdu = pay([{ product_id: pUrdu.id, qty: 1, price: 250, line_discount: 0, tax_rate: 0 }]);

  const cases = [
    { key: 'one-item', sale: sale1, invoice: sale1.invoice_no },
    { key: 'thirty-items', sale: sale30, invoice: sale30.invoice_no },
    { key: 'long-name-60', sale: saleLong, invoice: saleLong.invoice_no, product: name60 },
    { key: 'invoice-25', sale: saleInv, invoice: LONG_INVOICE },
    { key: 'qty-0.250kg', sale: saleKg, invoice: saleKg.invoice_no, product: 'Loose Sugar' },
    { key: 'amount-1234567.89', sale: saleBig, invoice: saleBig.invoice_no, product: 'Commercial Oven' },
    { key: 'discount-tax', sale: saleDisc, invoice: saleDisc.invoice_no, product: 'Discounted Tea' },
    { key: 'urdu-name', sale: saleUrdu, invoice: saleUrdu.invoice_no, product: 'بسکٹ پیک' },
  ];

  for (const paper of ['thermal80', 'thermal58']) {
    const restorePaper = setPrintSetting('receipt_paper', paper);
    try {
      for (const c of cases) {
        const job = printing.buildReceiptJob(c.sale.id, 'standard');
        const audit = await printService.auditJobLayout(job);
        const raw = await printService.readJobText(job);
        const flat = raw.replace(/\s+/g, ' ');

        checkTrue(
          `${paper} ${c.key}: nothing escapes the printable width`,
          audit.offenders.length === 0,
          audit.offenders.map((o) => `${o.tag}.${o.cls} "${o.text}" +${o.overflowRight}px`).join(' | ')
        );
        checkTrue(
          `${paper} ${c.key}: no two text boxes overlap on a row`,
          audit.overlaps.length === 0,
          audit.overlaps.map((o) => `${o.a} <> ${o.b} (${o.overlapPx}px)`).join(' | ')
        );
        checkTrue(
          `${paper} ${c.key}: mandatory brand line is present`,
          /Powered by Rokar POS/.test(flat),
          ''
        );
        checkTrue(
          `${paper} ${c.key}: brand line is the LAST text`,
          flat.trim().endsWith('Powered by Rokar POS') || flat.trim().endsWith('Powered by Rokar POS '),
          flat.slice(-60)
        );
        checkTrue(
          `${paper} ${c.key}: flex item header present`,
          /ITEM/i.test(flat) && /QTY/i.test(flat) && /RATE/i.test(flat) && /AMOUNT/i.test(flat),
          ''
        );
        if (paper === 'thermal58') {
          checkTrue(`${paper} ${c.key}: DISC token absent`, !/RATE\s+−\s+DISC/.test(flat), '');
        }
        if (c.product) {
          checkTrue(
            `${paper} ${c.key}: product name printed`,
            flat.includes(c.product),
            c.product.slice(0, 40)
          );
        }
        checkTrue(
          `${paper} ${c.key}: no stroke/shadow/filter/scale hacks`,
          !/text-stroke|text-shadow|image-rendering|transform:\s*scale|zoom\s*:/i.test(job.html),
          ''
        );
      }
    } finally {
      restorePaper();
    }
  }

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures) {
    console.log(`RESULT: FAIL (${failures} failing check(s))`);
    app.exit(1);
  } else {
    console.log('RESULT: PASS');
    app.exit(0);
  }
}

app.whenReady().then(run).catch((e) => {
  console.error('receipt_layout_check crashed:', e);
  app.exit(1);
});
