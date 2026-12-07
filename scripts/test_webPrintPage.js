#!/usr/bin/env node
/**
 * The WEB print path — the real-Chrome check.
 *
 * The web app prints through the BROWSER's print dialog, so the only thing the
 * app controls is the document: its `@page` rule. This suite proves, in real
 * headless Chrome, that:
 *
 *   1. the shipped stamping code (`src/shared/printPageStamp.ts`) measures the
 *      receipt's BODY, not the hidden 600px iframe — so the page height comes
 *      from the receipt's own content instead of the old 159mm viewport page;
 *   2. the page width is the physical roll (80mm), never A4;
 *   3. Chrome honours the stamped rule: the produced PDF's MediaBox is 80mm
 *      wide, NOT 210mm (a full A4 sheet).
 *
 * It loads the REAL renderer output (`renderDocument`, the same code the cloud
 * print bridge serves) and the REAL stamping module, so it cannot drift from
 * what ships.
 *
 * Usage:
 *   node scripts/test_webPrintPage.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const PROJECT_ROOT = path.resolve(__dirname, '..');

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

const pxToMm = (px) => (px * 25.4) / 96;

/**
 * Pull the /MediaBox out of a PDF to measure what was really produced.
 *
 * Chrome writes its PDF with COMPRESSED object streams, so the page box is
 * inside a FlateDecode stream. Inflate every stream and search there too —
 * otherwise the measurement silently finds nothing.
 */
function measurePdf(bytes) {
  // `page.pdf()` hands back a Uint8Array — `Uint8Array.toString('latin1')`
  // IGNORES the encoding and returns "227,64,..." instead of the PDF bytes.
  const raw = Buffer.from(bytes).toString('latin1');
  const chunks = [raw];
  const streamRe = /stream\r?\n/g;
  let m;
  while ((m = streamRe.exec(raw)) !== null) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) continue;
    try {
      chunks.push(zlib.inflateSync(Buffer.from(raw.slice(start, end), 'latin1')).toString('latin1'));
    } catch {
      /* not a flate stream (or truncated) — the plain text is searched too */
    }
  }
  for (const text of chunks) {
    const boxes = [...text.matchAll(/\/MediaBox\s*\[\s*([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s*\]/g)];
    if (!boxes.length) continue;
    const [, , , x2, y2] = boxes[0];
    return {
      widthMm: parseFloat(x2) * 25.4 / 72,
      heightMm: parseFloat(y2) * 25.4 / 72,
      pages: boxes.length,
    };
  }
  return null;
}

/** The sample receipt the renderer is given (no DB needed — it is pure). */
function sampleSale() {
  const items = [
    { product_name: 'Premium Bakery Rusk Family Pack', unit_name: 'Piece', qty: 2, unit_price: 250, discount: 0, tax_rate: 0, line_total: 500 },
    { product_name: 'Sugar', unit_name: 'Kilogram', qty: 1, display_qty: 0.57, unit_price: 190, discount: 0, tax_rate: 0, line_total: 108.3 },
    { product_name: 'Biscuits', unit_name: 'Piece', qty: 3, unit_price: 120, discount: 40, tax_rate: 0, line_total: 320 },
  ];
  const subtotal = items.reduce((s, it) => s + it.line_total + it.discount, 0);
  const discount_amount = items.reduce((s, it) => s + it.discount, 0);
  const total_amount = subtotal - discount_amount;
  return {
    invoice_no: 'INV-20261015-0042',
    created_at: '2026-10-15T21:14:00Z',
    customer_name: 'Walk-in',
    customer_id: 1,
    customer_balance: 1500,
    cashier: 'admin',
    status: 'completed',
    items,
    subtotal,
    discount_amount,
    tax_amount: 0,
    service_charge: 0,
    freight: 0,
    total_amount,
    paid: total_amount,
    payments: [{ mode: 'Cash', amount: total_amount }],
    returned_amount: 0,
    branch: 'Main Branch',
  };
}

const SHOP = {
  name: 'Cafe Roast',
  address: '12 Main Street',
  phone: '0300-1234567',
  whatsapp: '',
  taxNo: '',
  ntn: '',
  strn: '',
  logo: '',
  logoGrayscale: true,
  logoMaxHeightPx: 45,
  receiptHeaderLines: '',
  receiptTermsText: '',
  receiptFooterText: 'Come again soon!',
  receiptSoftwareBy: '',
  receiptShowSoftwareCredit: false,
  receiptShowItemsSummary: true,
  receiptShowPaymentMethod: true,
  showTaxOnReceipt: false,
  currency: 'Rs',
  loyaltyEnabled: false,
  pointsPerRupee: 0,
  fbrInvoiceUrl: '',
};

/**
 * A deliberately SHORT receipt — 252px of body inside the web's 600px iframe.
 * This is the exact shape of the reported bug: a short receipt asked the
 * browser for 159mm of paper (the iframe's height) instead of its own.
 */
const SHORT_RECEIPT_HTML = `<!DOCTYPE html><html><head><style>
  @page { size: 80mm auto; margin: 0; }
  html, body { margin: 0; padding: 0; }
  body { width: 72mm; margin: 0 auto; padding: 1mm 4mm 1.5mm; font: 13px Arial, sans-serif; }
</style></head><body><div style="height:252px">short receipt</div></body></html>`;

/** Bundle the shipped stamping module for the browser (esbuild is a Vite dep). */
function bundleStampModule() {
  const esbuild = require('esbuild');
  const result = esbuild.buildSync({
    entryPoints: [path.join(PROJECT_ROOT, 'src', 'shared', 'printPageStamp.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: '__rokarStamp',
    platform: 'browser',
    target: 'es2020',
    logLevel: 'silent',
  });
  return result.outputFiles[0].text;
}

/**
 * Measure + stamp a document inside the WEB's hidden 10x600 print iframe,
 * exactly like `cloud/web/electron-browser.ts` does.
 */
async function stampInWebIframe(page, stampBundle, receiptHtml, meta) {
  await page.evaluate((html) => {
    const frame = document.getElementById('printFrame');
    frame.srcdoc = html;
  }, receiptHtml);
  await page.waitForFunction(() => {
    const f = document.getElementById('printFrame');
    return !!(f && f.contentDocument && f.contentDocument.body && f.contentDocument.readyState === 'complete');
  }, { timeout: 15000 });
  await page.evaluate((bundle) => {
    const frame = document.getElementById('printFrame');
    const script = frame.contentDocument.createElement('script');
    script.textContent = bundle;
    frame.contentDocument.head.appendChild(script);
  }, stampBundle);
  return page.evaluate((m) => {
    const frame = document.getElementById('printFrame');
    const doc = frame.contentDocument;
    const rootHeightPx = doc.documentElement.scrollHeight;
    const bodyHeightPx = doc.body.getBoundingClientRect().height;
    const size = frame.contentWindow.__rokarStamp.stampPageSize(doc, doc.documentElement.outerHTML, m);
    const rules = Array.from(doc.querySelectorAll('style'))
      .map((s) => s.textContent)
      .filter((t) => /@page/.test(t));
    return {
      rootHeightPx,
      bodyHeightPx,
      size,
      lastRule: rules[rules.length - 1] || '',
      stampedHtml: doc.documentElement.outerHTML,
    };
  }, meta);
}

async function run() {
  const { renderDocument } = require(path.join(PROJECT_ROOT, 'dist', 'shared', 'renderDocument.js'));
  const { defaultDocumentDesign } = require(path.join(PROJECT_ROOT, 'dist', 'shared', 'receiptDesign.js'));

  let puppeteer;
  try {
    puppeteer = require('puppeteer');
  } catch {
    console.log('  [SKIP] puppeteer is not installed — the real-Chrome check cannot run.');
    return;
  }

  const stampBundle = bundleStampModule();

  const design = defaultDocumentDesign('receipt', 'thermal80');
  const html = renderDocument('receipt', sampleSale(), design, SHOP, { paper: 'thermal80' });

  console.log('=== Rokar POS - the web print path (real headless Chrome) ===');
  console.log(`\n(receipt html: ${html.length} bytes)`);

  const browser = await puppeteer.launch({
    headless: 'shell',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const outDir = path.join(os.tmpdir(), 'rokar-web-print-page');
  fs.mkdirSync(outDir, { recursive: true });

  try {
    const page = await browser.newPage();
    await page.setContent(
      `<!DOCTYPE html><html><body style="margin:0">
         <iframe id="printFrame" style="position:fixed;left:-10000px;top:0;width:10px;height:600px;border:0"></iframe>
       </body></html>`,
      { waitUntil: 'load' }
    );

    // ── 1. A SHORT receipt in the hidden 10x600 iframe ─────────────────────
    section('A short receipt in the 600px web iframe is NOT a 159mm page');
    const short = await stampInWebIframe(page, stampBundle, SHORT_RECEIPT_HTML, {
      paper: 'thermal80',
      bottomFeedMm: 4,
    });
    check(
      'the receipt body is measured, NOT the 600px iframe',
      short.bodyHeightPx > 0 && short.bodyHeightPx < 600,
      `body=${Math.round(short.bodyHeightPx)}px root=${Math.round(short.rootHeightPx)}px`
    );
    check(
      'the old viewport-sized page (600px = 159mm) is what we are NOT using',
      Math.round(short.rootHeightPx) >= 600,
      `root=${Math.round(short.rootHeightPx)}px`
    );
    check('the page is 80mm wide (the physical roll)', short.size.widthMm === 80, `${short.size.widthMm}mm`);
    check(
      'the page is ~82mm tall (the 80+2mm portrait floor), NOT 159mm',
      short.size.heightMm === 82,
      `${short.size.heightMm}mm`
    );
    check(
      'the stamped rule is a valid two-length @page size',
      /@page\s*\{\s*size:\s*80mm\s+82mm/.test(short.lastRule),
      short.lastRule.replace(/\s+/g, ' ').slice(0, 80)
    );

    // ── 2. The REAL receipt: the height comes from its own body ────────────
    section('The real receipt asks for its own height, not the iframe height');
    const measured = await stampInWebIframe(page, stampBundle, html, {
      paper: 'thermal80',
      bottomFeedMm: 4,
    });
    const bodyMm = pxToMm(measured.bodyHeightPx);
    const expectedHeightMm = Math.max(40, 80 + 2, Math.ceil(bodyMm) + 4);
    check(
      'the receipt body is measured, NOT the 600px iframe',
      measured.bodyHeightPx > 0 && measured.bodyHeightPx < 600,
      `body=${Math.round(measured.bodyHeightPx)}px root=${Math.round(measured.rootHeightPx)}px`
    );
    check('the page is 80mm wide (the physical roll)', measured.size.widthMm === 80, `${measured.size.widthMm}mm`);
    check(
      'the page height is the measured body + the 4mm cut margin',
      measured.size.heightMm === expectedHeightMm,
      `${measured.size.heightMm}mm (body ${bodyMm.toFixed(1)}mm)`
    );
    check(
      'the page is SHORTER than the 600px iframe it was measured in',
      measured.size.heightMm < pxToMm(measured.rootHeightPx),
      `${measured.size.heightMm}mm < ${pxToMm(measured.rootHeightPx).toFixed(1)}mm`
    );

    // ── 3. Chrome honours the stamped rule ────────────────────────────────
    section('Chrome prints the stamped page (not A4)');
    const printPage = await browser.newPage();
    await printPage.setContent(measured.stampedHtml, { waitUntil: 'load' });
    const pdf = await printPage.pdf({ preferCSSPageSize: true, printBackground: true });
    const file = path.join(outDir, 'web-receipt-80mm.pdf');
    fs.writeFileSync(file, pdf);
    const m = measurePdf(pdf);
    check('the PDF has a MediaBox', !!m, m ? `${m.widthMm.toFixed(1)} x ${m.heightMm.toFixed(1)}mm` : 'none');
    if (m) {
      check('the PDF page is 80mm wide', Math.abs(m.widthMm - 80) <= 1.5, `${m.widthMm.toFixed(2)}mm`);
      check(
        'the PDF page is the receipt height, NOT a full A4 page',
        Math.abs(m.heightMm - expectedHeightMm) <= 2 && m.heightMm < 150,
        `${m.heightMm.toFixed(2)}mm (expected ~${expectedHeightMm}mm)`
      );
      check('the PDF is ONE page (no blank tail)', m.pages === 1, `${m.pages} pages`);
    }

    // ── 4. The A4 invoice still prints as A4 ──────────────────────────────
    section('The A4 invoice is still a full A4 page');
    const invoiceDesign = defaultDocumentDesign('invoice', 'a4');
    const invoiceHtml = renderDocument('invoice', sampleSale(), invoiceDesign, SHOP, { paper: 'a4' });
    const invoicePage = await browser.newPage();
    await invoicePage.setContent(invoiceHtml, { waitUntil: 'load' });
    const invoicePdf = await invoicePage.pdf({ preferCSSPageSize: true, printBackground: true });
    fs.writeFileSync(path.join(outDir, 'web-invoice-a4.pdf'), invoicePdf);
    const im = measurePdf(invoicePdf);
    check('the invoice PDF has a MediaBox', !!im, im ? `${im.widthMm.toFixed(1)} x ${im.heightMm.toFixed(1)}mm` : 'none');
    if (im) {
      check('the invoice page is 210mm wide (A4)', Math.abs(im.widthMm - 210) <= 2, `${im.widthMm.toFixed(2)}mm`);
      check('the invoice page is 297mm tall (A4)', Math.abs(im.heightMm - 297) <= 2, `${im.heightMm.toFixed(2)}mm`);
    }
  } finally {
    await browser.close();
  }

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  console.log(`(PDFs written to ${outDir})`);
  if (failures) {
    console.log(`FAILED: ${failures} check(s).`);
    process.exit(1);
  }
  console.log('ALL PASSED');
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
