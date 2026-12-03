/**
 * Phase H — QR signatures, offline receipt QR and customer display.
 *
 * Pins the four defects found in verification:
 *   - verifyQrSignature() threw on a wrong-length signature;
 *   - the e-receipt QR pointed at an internet image service;
 *   - the customer-display preload path was one directory too shallow;
 *   - the display HTML looked up a missing `header` id.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-qr-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'qr.db');
app.setPath('userData', path.join(tmpDir, 'userdata'));

let checks = 0;
let failures = 0;
function check(name, condition, detail) {
  checks++;
  if (!condition) failures++;
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}${detail ? ' -- ' + detail : ''}`);
}
function section(name) {
  console.log(`\n=== ${name} ===`);
}

async function run() {
  const { initDatabase, getDb } = require('../dist/main/db.js');
  await initDatabase();
  const db = getDb();
  const admin = require('../dist/main/services/admin.js');
  const auth = require('../dist/main/services/auth.js');
  const settings = require('../dist/main/services/settings.js');
  const inventory = require('../dist/main/services/inventory.js');
  const sales = require('../dist/main/services/sales.js');
  const shifts = require('../dist/main/services/shifts.js');
  const qr = require('../dist/main/services/qr.js');
  const printing = require('../dist/main/services/printing.js');
  const eReceipt = require('../dist/main/services/eReceipt.js');
  const display = require('../dist/main/services/customerDisplay.js');

  const owner = db.prepare("SELECT id FROM users WHERE role = 'owner' ORDER BY id LIMIT 1").get();
  auth.setSessionUser(owner.id);
  settings.setSetting('license_lifetime', '1');
  settings.setSetting('license_expires', '2099-12-31');
  shifts.openShift(0);
  const product = inventory.createProduct({
    name: 'QR test item',
    sku: 'QR-1',
    sale_price: 250,
    cost_price: 100,
    stock_qty: 5,
    tax_rate: 0,
  });
  const sale = sales.createSale({
    items: [{ product_id: product.id, qty: 2, price: 250, line_discount: 0, tax_rate: 0 }],
    payments: [{ mode: 'Cash', amount: 500 }],
  });
  check('a sale exists for the receipt tests', !!sale?.sale?.id, String(sale?.sale?.id));

  section('1 - HMAC signature');
  const secret = await qr.getOrCreateQrSecret();
  check('a 64-hex secret is generated', /^[0-9a-f]{64}$/.test(secret), secret.slice(0, 8) + '…');
  const url = await qr.buildVerificationUrl(sale.sale.invoice_no, 500, '2026-12-03');
  check('the URL carries the invoice number', url.includes(encodeURIComponent(sale.sale.invoice_no)), url);
  check('the URL carries a signature', /[?&]sig=[0-9a-f]{64}/.test(url), url);
  const sig = url.split('sig=')[1];
  check('the correct signature verifies', (await qr.verifyQrSignature(sale.sale.invoice_no, 500, '2026-12-03', sig)) === true);
  check('a wrong signature is false', (await qr.verifyQrSignature(sale.sale.invoice_no, 501, '2026-12-03', sig)) === false);
  let shortThrow = null;
  try {
    check('a short signature is false (it used to throw)', (await qr.verifyQrSignature(sale.sale.invoice_no, 500, '2026-12-03', 'abcd')) === false);
  } catch (e) {
    shortThrow = e;
  }
  check('the short-signature call does not throw', shortThrow === null, shortThrow?.message);
  check('an empty signature is false', (await qr.verifyQrSignature(sale.sale.invoice_no, 500, '2026-12-03', '')) === false);

  section('2 - local QR image');
  const dataUrl = await qr.buildVerificationQrDataUrl(sale.sale.invoice_no, 500, '2026-12-03');
  check('a local PNG data URL is generated', dataUrl.startsWith('data:image/png;base64,'), dataUrl.slice(0, 24));

  section('3 - printed receipt and e-receipt');
  admin.setAdminSetting('receipt_show_verify_qr', 'true');
  const job = await printing.buildReceiptJobAsync(sale.sale.id);
  check('the receipt HTML carries the QR marker', job.html.includes('data-rokar-verify-qr="1"'));
  check('the receipt QR is a local image', job.html.includes('data:image/png;base64,'));
  check('the receipt QR says SCAN TO VERIFY', job.html.includes('SCAN TO VERIFY'));

  const pdf = await eReceipt.generateSalePdfWithQr(sale.sale.id);
  check('the e-receipt is a PDF', !!pdf && pdf.length > 100 && Buffer.from(pdf.slice(0, 4)).toString() === '%PDF', String(pdf?.length));

  admin.setAdminSetting('receipt_show_verify_qr', 'false');
  const noQrJob = await printing.buildReceiptJobAsync(sale.sale.id);
  check('the setting removes the printed QR', !noQrJob.html.includes('data-rokar-verify-qr'));
  const forced = await eReceipt.generateSalePdfWithQr(sale.sale.id);
  check('the explicit e-receipt still forces a QR when the setting is off', !!forced && forced.length > 100);
  admin.setAdminSetting('receipt_show_verify_qr', 'true');

  section('4 - customer display wiring');
  const preloadPath = path.join(PROJECT_ROOT, 'dist/preload/customerDisplayPreload.js');
  check('the compiled customer-display preload exists', fs.existsSync(preloadPath), preloadPath);
  const displaySource = fs.readFileSync(path.join(PROJECT_ROOT, 'src/main/services/customerDisplay.ts'), 'utf8');
  check(
    'the preload path resolves to dist/preload',
    displaySource.includes("path.join(__dirname, '../../preload/customerDisplayPreload.js')")
  );
  const html = fs.readFileSync(path.join(PROJECT_ROOT, 'src/renderer/customer-display.html'), 'utf8');
  check('the display has the header id it looks up', html.includes('id="header"'));
  check('the display uses textContent for product names', html.includes('name.textContent'));
  check('the display has an empty-cart idle state', html.includes("$('emptyState').style.display = 'block'"));

  admin.setAdminSetting('enable_customer_display', 'true');
  let displayError = null;
  try {
    display.sendCartToDisplay({ items: [{ name: 'QR test item', qty: 2, price: 250, line_total: 500 }], total: 500 });
    display.sendThankYouToDisplay({ invoice_no: sale.sale.invoice_no, total: 500, payment_mode: 'Cash' });
    display.clearCustomerDisplay();
  } catch (e) {
    displayError = e;
  }
  check('the display bridge calls do not throw without a window', displayError === null, displayError?.message);
  display.disposeCustomerDisplay();

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All QR / customer-display checks passed.');
  app.exit(0);
}

run().catch((e) => {
  console.error('QR / customer-display suite crashed:', e);
  app.exit(1);
});
