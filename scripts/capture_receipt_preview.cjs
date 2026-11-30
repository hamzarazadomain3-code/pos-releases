#!/usr/bin/env node
/**
 * REAL-APP receipt preview proof.
 *
 * Seeds a throwaway database, then calls the production `printing.previewReceipt`
 * (the same function the Receipt preview button calls) and captures the actual
 * on-screen preview window — toolbar included — for 80mm and 58mm.
 *
 * Output (default `docs/`):
 *   receipt-app-80mm.png
 *   receipt-app-58mm.png
 *   receipt-app-proof.txt   (window size, capture size, ink stats, marker state)
 *
 * Guards against the occluded-window trap from the screenshot tooling: the
 * window is shown, focused, temporarily always-on-top, and the LAST of two
 * captures is used; a flat (unpainted) frame is rejected by a uniformity check.
 *
 * Usage (after `npm run build:main`):
 *   electron scripts/capture_receipt_preview.cjs
 *   electron scripts/capture_receipt_preview.cjs --expect-marker
 *   electron scripts/capture_receipt_preview.cjs --out E:\temp\proof\receipt-v2
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const workDir = process.env.ROKAR_RECEIPT_SHOT_WORK || path.join(os.tmpdir(), 'rokar-receipt-shot');
fs.mkdirSync(workDir, { recursive: true });
process.env.POS_DB_PATH = path.join(workDir, 'shots.db');
if (fs.existsSync(process.env.POS_DB_PATH)) fs.rmSync(process.env.POS_DB_PATH, { force: true });
app.setPath('userData', path.join(workDir, 'userdata'));

const argOut = process.argv.indexOf('--out');
const outDir = argOut > 0 && process.argv[argOut + 1]
  ? path.resolve(process.argv[argOut + 1])
  : path.join(PROJECT_ROOT, 'docs');
fs.mkdirSync(outDir, { recursive: true });
const expectMarker = process.argv.includes('--expect-marker');

// Closing the 80mm preview would otherwise leave zero windows, and Electron's
// default `window-all-closed` behaviour quits the app before the 58mm capture.
app.on('window-all-closed', () => {});

let checks = 0;
let failures = 0;
function checkTrue(name, condition, detail) {
  checks++;
  if (!condition) failures++;
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}${detail != null && detail !== '' ? ` — ${detail}` : ''}`);
  return condition;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Luminance stats from a NativeImage — detects a stale/unpainted frame. */
function imageStats(img) {
  const { width, height } = img.getSize();
  const bmp = img.getBitmap(); // BGRA
  const n = width * height;
  let sum = 0;
  let sum2 = 0;
  let dark = 0;
  for (let i = 0; i + 3 < bmp.length; i += 4) {
    const lum = 0.114 * bmp[i] + 0.587 * bmp[i + 1] + 0.299 * bmp[i + 2];
    sum += lum;
    sum2 += lum * lum;
    if (lum < 64) dark++;
  }
  const mean = sum / n;
  const variance = Math.max(0, sum2 / n - mean * mean);
  return {
    width,
    height,
    mean: Number(mean.toFixed(1)),
    stddev: Number(Math.sqrt(variance).toFixed(1)),
    darkPct: Number(((dark / n) * 100).toFixed(1)),
  };
}

async function previewWindow() {
  for (let i = 0; i < 40; i++) {
    const win = BrowserWindow.getAllWindows().find(
      (w) => !w.isDestroyed() && w.isVisible() && w.getTitle().startsWith('Receipt preview')
    );
    if (win) return win;
    await sleep(150);
  }
  return null;
}

async function run() {
  const { initDatabase, getDb } = require('../dist/main/db.js');
  const printing = require('../dist/main/services/printing.js');
  const sales = require('../dist/main/services/sales.js');
  const inventory = require('../dist/main/services/inventory.js');
  const shifts = require('../dist/main/services/shifts.js');
  const settings = require('../dist/main/services/settings.js');

  await initDatabase();
  console.log(`\nREAL receipt preview capture — ${outDir}\n`);

  for (const [key, value] of Object.entries({
    shop_name: 'Al Bagdad sweets & bakers',
    shop_address: 'Faqirwali, Punjab',
    shop_phone: '0370-6863313',
    shop_whatsapp: '0370-6863313',
    receipt_footer_text: 'Come again soon!',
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

  const p1 = mkProduct('Tapal Danedar Tea 430g', 1320, 50);
  const p2 = mkProduct("Olper's Milk 1L", 1850, 40);
  const p3 = mkProduct('Surf Excel 1kg', 3820, 30);
  const p4 = mkProduct('Colgate MaxFresh 150g', 380, 60);
  const p5 = mkProduct('Lays Masala 40g', 99, 100);
  const p6 = mkProduct('Loose Sugar', 80, 500, kgUnit ? kgUnit.id : null);

  shifts.openShift(5000);

  const items = [
    { product_id: p1.id, qty: 1, price: 1320, line_discount: 0, tax_rate: 0 },
    { product_id: p2.id, qty: 1, price: 1850, line_discount: 0, tax_rate: 0 },
    { product_id: p3.id, qty: 1, price: 3820, line_discount: 0, tax_rate: 0 },
    { product_id: p4.id, qty: 1, price: 380, line_discount: 25, tax_rate: 0 },
    { product_id: p5.id, qty: 1, price: 99, line_discount: 0, tax_rate: 0 },
    {
      product_id: p6.id,
      qty: 0.57,
      price: 80,
      line_discount: 0,
      tax_rate: 0,
      unit_name: 'Kilogram',
      display_qty: 0.57,
    },
  ];
  const totals = sales.computeTotals(items, 100, 'amount');
  const created = sales.createSale({
    items,
    bill_discount: 100,
    discount_type: 'amount',
    payments: [{ mode: 'Easypaisa', amount: totals.total }],
  });
  const saleId = created.sale.id;
  console.log(`Seeded sale ${saleId} ${created.sale.invoice_no}\n`);

  const proof = [];
  for (const paper of ['thermal80', 'thermal58']) {
    const db = getDb();
    db.prepare(
      'INSERT OR REPLACE INTO admin_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)'
    ).run('receipt_paper', paper);
    require('../dist/main/services/printService.js').invalidatePrinterCache();

    const res = await printing.previewReceipt(saleId);
    checkTrue(`${paper}: previewReceipt returned ok`, res.ok === true, res.message);

    const win = await previewWindow();
    if (!win) {
      checkTrue(`${paper}: preview window exists`, false, 'no visible Receipt preview window');
      continue;
    }
    win.setAlwaysOnTop(true);
    win.moveTop();
    win.focus();
    await sleep(1500); // fonts.ready + paint settle
    const first = await win.webContents.capturePage();
    await sleep(400);
    const img = await win.webContents.capturePage();
    win.setAlwaysOnTop(false);

    const text = await win.webContents.executeJavaScript('document.body.innerText', true);
    const flat = String(text || '').replace(/\s+/g, ' ');

    const s1 = imageStats(first);
    const s2 = imageStats(img);
    checkTrue(
      `${paper}: capture is painted (not a stale/flat frame)`,
      s2.stddev > 5 && s2.darkPct > 0.2,
      `stddev ${s2.stddev}, dark ${s2.darkPct}% (first: stddev ${s1.stddev}, dark ${s1.darkPct}%)`
    );
    checkTrue(
      `${paper}: capture has real window dimensions`,
      s2.width >= 400 && s2.height >= 400,
      `${s2.width}x${s2.height}`
    );
    checkTrue(`${paper}: preview shows the flex item header`, /ITEM/i.test(flat) && /QTY/i.test(flat) && /RATE/i.test(flat) && /AMOUNT/i.test(flat), '');
    checkTrue(`${paper}: preview shows the brand line`, /Powered by Rokar POS/.test(flat), '');
    checkTrue(
      `${paper}: preview shows Discount / Tax / NET TOTAL / Paid / Balance`,
      /DISCOUNT/.test(flat) && /TAX/.test(flat) && /NET TOTAL/.test(flat) && /PAID/.test(flat) && /BALANCE/.test(flat),
      ''
    );
    if (expectMarker) {
      checkTrue(`${paper}: TEST-V2 marker is visible`, /TEST-V2/.test(flat), '');
    } else {
      checkTrue(`${paper}: TEST-V2 marker is gone`, !/TEST-V2/.test(flat), '');
    }

    const dest = path.join(outDir, `receipt-app-${paper === 'thermal80' ? '80mm' : '58mm'}.png`);
    fs.writeFileSync(dest, img.toPNG());
    const bytes = fs.statSync(dest).size;
    checkTrue(`${paper}: screenshot written`, bytes > 10000, `${path.basename(dest)} (${bytes} bytes)`);
    proof.push(
      `${paper}: window ${s2.width}x${s2.height}, stddev ${s2.stddev}, dark ${s2.darkPct}%, file ${bytes} bytes, marker=${expectMarker ? 'expected' : 'absent'}`
    );

    win.close();
    await sleep(700);
  }

  fs.writeFileSync(
    path.join(outDir, 'receipt-app-proof.txt'),
    [
      'REAL receipt preview capture',
      `date: ${new Date().toISOString()}`,
      `sale: ${saleId} ${created.sale.invoice_no}`,
      `build: ${require('../package.json').version}`,
      ...proof,
      '',
    ].join('\n'),
    'utf8'
  );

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
  console.error('capture_receipt_preview crashed:', e);
  app.exit(1);
});
