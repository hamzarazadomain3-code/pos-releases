#!/usr/bin/env node
/**
 * The WEB receipt print document — the REAL headless-Chrome check.
 *
 * It renders REAL receipts with the shipped renderer (`renderDocument`), runs
 * them through the SHIPPED print-document builder (`src/shared/webPrintDocument.ts`
 * + `applyWebPrintPageSize` / `waitForPrintAssets` from `src/shared/printPageStamp.ts`
 * — the exact functions `cloud/web/electron-browser.ts` calls), prints with
 * `page.pdf({ preferCSSPageSize: true })`, and measures the produced PDF with
 * pdf.js (page box, page count, text positions).
 *
 * Scenarios: 1 item, 3 items, 40 items, a wrapping long name, an Urdu name, a
 * logo image, a 500-item receipt that exceeds the 2000mm clamp (the ONLY case
 * allowed to span multiple pages), paper widths 58 / 72 / 80mm, fixed-sheet
 * mode (A5) and the 10 cm ruler test print.
 *
 * Asserts per receipt PDF:
 *   - width  = configured paper width ±0.5mm
 *   - height = measured receipt height + bottom feed ±2mm (roll) / sheet size (sheet)
 *   - exactly ONE page for 1 & 3 items; multiple pages only when clamped
 *   - no URL / date / page-number header or footer text
 *   - first text line within 8mm of the top; blank space above it stays tiny
 *     (configured top padding, never a centred page box)
 *
 * PDFs + PNGs are saved to E:\temp\proof (override with ROKAR_PROOF_DIR).
 *
 * Usage:
 *   node scripts/test_webPrintChrome.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const PROOF_DIR = process.env.ROKAR_PROOF_DIR || 'E:\\temp\\proof';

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

const mmFromPt = (pt) => (pt * 25.4) / 72;
const mmToPx = (mm) => (mm * 96) / 25.4;

/** CRC32 for the tiny PNG logo generator. */
function crc32(buf) {
  let c;
  const table = crc32.table || (crc32.table = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })());
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A real RGBA PNG (dark frame on white) as a data URL, for the logo receipt. */
function makePngDataUrl(width, height) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const p = row + 1 + x * 4;
      const dark = x > 6 && x < width - 7 && y > 6 && y < height - 7 ? 30 : 250;
      raw[p] = dark;
      raw[p + 1] = dark;
      raw[p + 2] = dark;
      raw[p + 3] = 255;
    }
  }
  const idat = zlib.deflateSync(raw);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const png = Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
  return 'data:image/png;base64,' + png.toString('base64');
}

function makeItem(i, nameOverride) {
  return {
    product_name: nameOverride || `Item ${i}`,
    unit_name: 'Piece',
    qty: (i % 3) + 1,
    unit_price: 50 + (i % 7) * 10,
    discount: i % 4 === 0 ? 10 : 0,
    tax_rate: 0,
    line_total: ((i % 3) + 1) * (50 + (i % 7) * 10) - (i % 4 === 0 ? 10 : 0),
  };
}

function makeSale(items) {
  const subtotal = items.reduce((s, it) => s + it.line_total + it.discount, 0);
  const discount_amount = items.reduce((s, it) => s + it.discount, 0);
  const total_amount = subtotal - discount_amount;
  return {
    invoice_no: 'INV-20261015-0042',
    created_at: '2026-10-15T21:14:00Z',
    customer_name: 'Walk-in',
    customer_id: 1,
    customer_balance: 0,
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

const BASE_SHOP = {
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

/** Bundle the SHIPPED shared modules for execution inside the print iframe. */
function bundleWebPrintModules() {
  const esbuild = require('esbuild');
  const entry = `
    export * from './src/shared/webPrintDocument';
    export { applyWebPrintPageSize, waitForPrintAssets, measureBodyContentPx } from './src/shared/printPageStamp';
  `;
  const result = esbuild.buildSync({
    stdin: { contents: entry, resolveDir: PROJECT_ROOT, loader: 'ts' },
    bundle: true,
    write: false,
    format: 'iife',
    globalName: '__rokarWebPrint',
    platform: 'browser',
    target: 'es2020',
    logLevel: 'silent',
  });
  return result.outputFiles[0].text;
}

/**
 * Load the prepared print document in the WEB's hidden 10x600 iframe, wait for
 * fonts + images (the shipped `waitForPrintAssets`), measure + stamp the page
 * with the shipped `applyWebPrintPageSize`, and return the final HTML + numbers.
 */
async function buildInWebIframe(page, bundle, preparedHtml, settings) {
  await page.evaluate((html) => {
    const old = document.getElementById('printFrame');
    if (old) old.remove();
    const frame = document.createElement('iframe');
    frame.id = 'printFrame';
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:10px;height:600px;border:0;';
    document.body.appendChild(frame);
    frame.srcdoc = html;
  }, preparedHtml);

  await page.waitForFunction(
    () => {
      const f = document.getElementById('printFrame');
      return !!(
        f &&
        f.contentDocument &&
        f.contentDocument.body &&
        f.contentDocument.readyState === 'complete' &&
        f.contentDocument.querySelector('style[data-rokar-web-print]')
      );
    },
    { timeout: 15000 }
  );

  await page.evaluate((b) => {
    const frame = document.getElementById('printFrame');
    const script = frame.contentDocument.createElement('script');
    script.textContent = b;
    frame.contentDocument.head.appendChild(script);
  }, bundle);

  return page.evaluate(async (s) => {
    const frame = document.getElementById('printFrame');
    const doc = frame.contentDocument;
    const api = frame.contentWindow.__rokarWebPrint;
    const rootHeightPx = doc.documentElement.scrollHeight;
    await api.waitForPrintAssets(doc);
    const bodyRect = doc.body.getBoundingClientRect();
    const measured = api.measureBodyContentPx(doc);
    const firstChild = doc.body.firstElementChild;
    const firstChildTopMm = firstChild
      ? api.mmFromPx(firstChild.getBoundingClientRect().top - bodyRect.top)
      : null;
    const logoImg = doc.querySelector('img.logo');
    const logo = logoImg
      ? {
          complete: !!logoImg.complete,
          naturalWidth: logoImg.naturalWidth,
          naturalHeight: logoImg.naturalHeight,
          renderedHeightMm: api.mmFromPx(logoImg.getBoundingClientRect().height),
        }
      : null;
    const applied = api.applyWebPrintPageSize(doc, s);
    const styleEl = doc.querySelector('style[data-rokar-web-print]');
    const styleText = styleEl ? styleEl.textContent : '';
    const titleText = doc.title;
    const expectedRollHeight = api.computeReceiptHeightMm(measured.heightPx, s.bottomFeedMm);
    return {
      rootHeightPx,
      bodyHeightPx: bodyRect.height,
      bodyMm: api.mmFromPx(bodyRect.height),
      measuredHeightPx: measured.heightPx,
      measuredMm: api.mmFromPx(measured.heightPx),
      expectedRollHeight,
      applied,
      styleText,
      titleText,
      logo,
      firstChildTopMm,
      html: '<!DOCTYPE html>\n' + doc.documentElement.outerHTML,
    };
  }, settings);
}

/** Inspect a PDF with pdf.js: page box, page count, text positions + text. */
async function inspectPdf(pdfjs, bytes) {
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  }).promise;
  const numPages = doc.numPages;
  const page1 = await doc.getPage(1);
  const vp = page1.getViewport({ scale: 1 });
  const widthMm = mmFromPt(vp.width);
  const heightMm = mmFromPt(vp.height);
  const tc = await page1.getTextContent();
  const items = tc.items
    .filter((it) => typeof it.str === 'string' && it.str.trim().length > 0)
    .map((it) => {
      const baseline = it.transform[5];
      const h = Number(it.height) || 0;
      return {
        str: it.str,
        x: it.transform[4],
        y: baseline,
        h,
        topMm: mmFromPt(vp.height - (baseline + h)),
        baselineTopMm: mmFromPt(vp.height - baseline),
        baselineBottomMm: mmFromPt(baseline),
      };
    });
  const text = items.map((it) => it.str).join(' ');
  const first = items[0] || null;
  const lowest = items.reduce((m, it) => Math.min(m, it.baselineBottomMm), Infinity);
  const top = items.reduce((m, it) => Math.min(m, it.topMm), Infinity);
  let page2 = null;
  if (numPages > 1) {
    const p2 = await doc.getPage(2);
    const vp2 = p2.getViewport({ scale: 1 });
    page2 = { widthMm: mmFromPt(vp2.width), heightMm: mmFromPt(vp2.height) };
  }
  await doc.destroy();
  return {
    numPages,
    widthMm,
    heightMm,
    text,
    items,
    firstText: first ? first.str : '',
    firstTopMm: Number.isFinite(top) ? top : null,
    firstBaselineTopMm: first ? first.baselineTopMm : null,
    lastBaselineBottomMm: Number.isFinite(lowest) ? lowest : null,
    page2,
  };
}

/** Today's date as Chrome's header would print it (locale variants). */
function todayHeaderVariants() {
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = String(d.getFullYear());
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mon = months[d.getMonth()];
  return [
    `${dd}/${mm}/${yyyy}`,
    `${mm}/${dd}/${yyyy}`,
    `${d.getDate()}/${d.getMonth() + 1}/${yyyy}`,
    `${d.getMonth() + 1}/${d.getDate()}/${yyyy}`,
    `${mon} ${d.getDate()}, ${yyyy}`,
    `${d.getDate()} ${mon} ${yyyy}`,
    `${dd}.${mm}.${yyyy}`,
  ];
}

function headerFooterArtifacts(text) {
  const hits = [];
  if (/https?:\/\//i.test(text)) hits.push('URL (http)');
  if (/file:\/\//i.test(text)) hits.push('URL (file:)');
  if (/about:blank/i.test(text)) hits.push('about:blank');
  if (/workers\.dev|localhost|rokar-pos/i.test(text)) hits.push('app URL');
  if (/\b1\/1\b/.test(text)) hits.push('page number 1/1');
  for (const v of todayHeaderVariants()) {
    if (text.includes(v)) hits.push(`today's date ${v}`);
  }
  return hits;
}

async function main() {
  const W = require(path.join(PROJECT_ROOT, 'dist', 'shared', 'webPrintDocument.js'));
  const { renderDocument } = require(path.join(PROJECT_ROOT, 'dist', 'shared', 'renderDocument.js'));
  const { defaultDocumentDesign } = require(path.join(PROJECT_ROOT, 'dist', 'shared', 'receiptDesign.js'));

  let puppeteer;
  try {
    puppeteer = require('puppeteer');
  } catch {
    console.log('  [SKIP] puppeteer is not installed — the real-Chrome check cannot run.');
    process.exit(1);
  }
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const bundle = bundleWebPrintModules();

  fs.mkdirSync(PROOF_DIR, { recursive: true });
  const tmpDir = path.join(os.tmpdir(), 'rokar-web-print-doc');
  fs.mkdirSync(tmpDir, { recursive: true });

  console.log('=== Rokar POS — web receipt print document (real headless Chrome) ===');
  console.log(`proof dir: ${PROOF_DIR}`);

  // The test must exercise the SHIPPED browser path, not a copy of it.
  section('The browser shim uses the tested print-document functions');
  const shimSrc = fs.readFileSync(path.join(PROJECT_ROOT, 'cloud', 'web', 'electron-browser.ts'), 'utf8');
  check('electron-browser calls prepareWebPrintHtml', shimSrc.includes('prepareWebPrintHtml(html, meta.webPrint)'));
  check('electron-browser calls waitForPrintAssets + applyWebPrintPageSize', shimSrc.includes('waitForPrintAssets(doc)') && shimSrc.includes('applyWebPrintPageSize(doc, meta.webPrint)'));
  check('electron-browser handles printing:printWebTest', shimSrc.includes("'printing:printWebTest'"));
  check('electron-browser no longer waits a blind 80ms for receipts', !/setTimeout\(doPrint, 80\)\s*;?\s*\/\/\s*receipt/i.test(shimSrc));

  const browser = await puppeteer.launch({
    headless: 'shell',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  const report = [];
  try {
    const hostPage = await browser.newPage();
    await hostPage.setContent('<!DOCTYPE html><html><body style="margin:0"></body></html>', { waitUntil: 'load' });

    const logoUrl = makePngDataUrl(120, 48);
    const longName =
      'Premium Bakery Rusk Family Pack Deluxe Whole Wheat Double Baked Extra Large Value Size Limited Edition 1kg';
    const urduItems = [
      { ...makeItem(1), product_name: 'چینی سفید (کلوگرام)', unit_name: 'Kilogram', qty: 1, unit_price: 190, line_total: 190 },
      { ...makeItem(2), product_name: 'بریڈ بن', unit_name: 'Piece', qty: 2, unit_price: 120, line_total: 240 },
      { ...makeItem(3), product_name: 'دودھ 1 لیٹر', unit_name: 'Piece', qty: 1, unit_price: 260, line_total: 260 },
    ];

    const scenarios = [
      { name: 'roll80_1item', title: '80mm roll — 1 item', paper: 'thermal80', settings: { width: '80' }, sale: makeSale([makeItem(1, 'Sugar 1kg')]), expect: { pages: 1, minPages: 1, maxPages: 1 } },
      { name: 'roll80_3items', title: '80mm roll — 3 items', paper: 'thermal80', settings: { width: '80' }, sale: makeSale([makeItem(1, 'Premium Bakery Rusk Family Pack'), makeItem(2, 'Sugar'), makeItem(3, 'Biscuits')]), expect: { pages: 1, minPages: 1, maxPages: 1 } },
      { name: 'roll80_40items', title: '80mm roll — 40 items', paper: 'thermal80', settings: { width: '80' }, sale: makeSale(Array.from({ length: 40 }, (_, i) => makeItem(i + 1, `Grocery item ${i + 1}`))), expect: { pages: 1, minPages: 1, maxPages: 1 } },
      { name: 'roll80_longname', title: '80mm roll — wrapping long product name', paper: 'thermal80', settings: { width: '80' }, sale: makeSale([makeItem(1, longName), makeItem(2, 'Sugar'), makeItem(3, 'Biscuits')]), expect: { pages: 1, minPages: 1, maxPages: 1 } },
      { name: 'roll80_urdu', title: '80mm roll — Urdu item names', paper: 'thermal80', settings: { width: '80' }, sale: makeSale(urduItems), shop: { ...BASE_SHOP, name: 'کیفے روکسٹ' }, expect: { pages: 1, minPages: 1, maxPages: 1 } },
      { name: 'roll80_logo', title: '80mm roll — logo image', paper: 'thermal80', settings: { width: '80' }, sale: makeSale([makeItem(1, 'Sugar'), makeItem(2, 'Biscuits'), makeItem(3, 'Tea')]), shop: { ...BASE_SHOP, logo: logoUrl }, expect: { pages: 1, minPages: 1, maxPages: 1, logo: true, topLogo: true } },
      { name: 'roll80_huge500', title: '80mm roll — 500 items (height clamp exceeded → multiple pages)', paper: 'thermal80', settings: { width: '80' }, sale: makeSale(Array.from({ length: 500 }, (_, i) => makeItem(i + 1, `Bulk item ${i + 1}`))), expect: { pages: 2, minPages: 2, maxPages: 99, clamped: true } },
      { name: 'roll58_3items', title: '58mm roll — 3 items', paper: 'thermal58', settings: { width: '58' }, sale: makeSale([makeItem(1, 'Sugar'), makeItem(2, 'Biscuits'), makeItem(3, 'Tea')]), expect: { pages: 1, minPages: 1, maxPages: 1 } },
      { name: 'roll72_3items', title: '72mm roll — 3 items', paper: 'thermal80', settings: { width: '72' }, sale: makeSale([makeItem(1, 'Sugar'), makeItem(2, 'Biscuits'), makeItem(3, 'Tea')]), expect: { pages: 1, minPages: 1, maxPages: 1 } },
      { name: 'sheetA5_3items', title: 'Fixed sheet A5 — receipt anchored at the TOP', paper: 'thermal80', settings: { width: '80', paperMode: 'sheet', sheetPaper: 'a5' }, sale: makeSale([makeItem(1, 'Sugar'), makeItem(2, 'Biscuits'), makeItem(3, 'Tea')]), expect: { pages: 1, minPages: 1, maxPages: 1, sheet: true } },
    ];

    for (const sc of scenarios) {
      section(sc.title);
      const settings = W.resolveWebPrintSettings(sc.settings);
      const design = defaultDocumentDesign('receipt', sc.paper);
      const shop = sc.shop || BASE_SHOP;
      const html = renderDocument('receipt', sc.sale, design, shop, { paper: sc.paper });
      const prepared = W.prepareWebPrintHtml(html, settings);
      const built = await buildInWebIframe(hostPage, bundle, prepared, settings);

      check('print document title is neutral (empty)', built.titleText === '', JSON.stringify(built.titleText));
      check('prepared HTML has no <title>receipt</title>', !/<title>\s*receipt\s*<\/title>/i.test(built.html), '');
      check('injected @page rule is a valid two-length rule with margin 0', /@page\s*\{\s*size:\s*[\d.]+mm\s+[\d.]+mm;\s*margin:\s*0mm;\s*\}/.test(built.styleText), (built.styleText.match(/@page[^{]*\{[^}]*\}/) || [''])[0]);
      check(
        'receipt wrapper measured from the body, not the 600px iframe',
        built.bodyHeightPx > 0 &&
          (sc.expect.clamped
            ? built.measuredMm > 2000 && built.rootHeightPx === Math.round(built.bodyHeightPx)
            : built.measuredMm < 2000 && built.rootHeightPx >= 600),
        `body=${built.measuredMm.toFixed(1)}mm (${Math.round(built.bodyHeightPx)}px) root=${Math.round(built.rootHeightPx)}px`
      );
      check(
        'first content element is anchored at the top of the receipt wrapper (≤ 3mm)',
        built.firstChildTopMm !== null && built.firstChildTopMm >= 0 && built.firstChildTopMm <= 3,
        `${built.firstChildTopMm === null ? 'none' : built.firstChildTopMm.toFixed(2)}mm`
      );

      const pageWidth = settings.sheetMode ? settings.sheetWidthMm : settings.widthMm;
      const expectedHeight = settings.sheetMode ? settings.sheetHeightMm : built.expectedRollHeight;
      if (sc.expect.sheet) {
        check('fixed-sheet mode keeps the sheet height (not measured)', built.applied.heightMm === settings.sheetHeightMm, `${built.applied.heightMm}mm`);
      } else {
        check(
          'applied page height = computeReceiptHeightMm(measured px, feed)',
          built.applied.heightMm === built.expectedRollHeight,
          `${built.applied.heightMm}mm (measured ${built.measuredMm.toFixed(2)}mm + feed ${settings.bottomFeedMm}mm → ${built.expectedRollHeight}mm)`
        );
      }
      check('applied page width = configured paper width', built.applied.widthMm === pageWidth, `${built.applied.widthMm}mm`);

      if (sc.expect.logo) {
        const logoHtml = /<img[^>]*class="logo"[^>]*src="data:image\/png/i.test(html);
        check('receipt HTML carries the logo <img>', logoHtml, '');
        check('logo image decoded before measuring (img.decode)', !!built.logo && built.logo.complete && built.logo.naturalWidth === 120 && built.logo.naturalHeight === 48, JSON.stringify(built.logo));
      }

      // Print through the SAME @page rule.
      const printPage = await browser.newPage();
      await printPage.setContent(built.html, { waitUntil: 'load' });
      const pdfBytes = await printPage.pdf({ preferCSSPageSize: true, printBackground: true });
      await printPage.close();
      const pdfPath = path.join(PROOF_DIR, `webprint_${sc.name}.pdf`);
      fs.writeFileSync(pdfPath, pdfBytes);

      // PNG render for visual review (same document at paper width).
      const shotPage = await browser.newPage();
      await shotPage.setViewport({ width: Math.ceil(mmToPx(pageWidth)) + 2, height: 900, deviceScaleFactor: 2 });
      await shotPage.setContent(built.html, { waitUntil: 'load' });
      await shotPage.screenshot({ path: path.join(PROOF_DIR, `webprint_${sc.name}.png`), fullPage: true });
      await shotPage.close();

      const pdf = await inspectPdf(pdfjs, pdfBytes);

      check(
        `PDF width = ${pageWidth}mm ±0.5mm`,
        Math.abs(pdf.widthMm - pageWidth) <= 0.5,
        `${pdf.widthMm.toFixed(2)}mm (${path.basename(pdfPath)})`
      );
      check(
        settings.sheetMode ? 'PDF height = sheet height ±0.5mm' : 'PDF height = measured receipt height + feed ±2mm',
        Math.abs(pdf.heightMm - expectedHeight) <= (settings.sheetMode ? 0.5 : 2),
        `${pdf.heightMm.toFixed(2)}mm vs expected ${expectedHeight}mm (measured body ${built.measuredMm.toFixed(2)}mm + feed ${settings.bottomFeedMm}mm)`
      );
      check(
        sc.expect.minPages === 1 ? 'PDF is exactly ONE page' : `PDF spans multiple pages (${sc.expect.minPages}+) — only when the height clamp is exceeded`,
        pdf.numPages >= sc.expect.minPages && pdf.numPages <= sc.expect.maxPages,
        `${pdf.numPages} page(s)`
      );
      if (sc.expect.clamped) {
        check('clamped page height is 2000mm ±2mm', Math.abs(pdf.heightMm - 2000) <= 2, `${pdf.heightMm.toFixed(2)}mm`);
        check('measured receipt really exceeded the clamp', built.measuredMm + settings.bottomFeedMm > 2000, `measured ${built.measuredMm.toFixed(1)}mm + feed ${settings.bottomFeedMm}mm`);
        if (pdf.page2) check('page 2 keeps the same 80mm width', Math.abs(pdf.page2.widthMm - 80) <= 0.5, `${pdf.page2.widthMm.toFixed(2)}mm`);
      }

      // First text line at the top.
      // A receipt with a logo image has the LOGO at the top (first content
      // element, asserted above) and the first TEXT line directly below it.
      const topPad = W.WEB_PRINT_TOP_PAD_MM;
      if (sc.expect.topLogo && built.logo) {
        const logoHeightMm = built.logo.renderedHeightMm;
        check(
          'first text line sits directly below the top logo (logo height + top pad + 3mm)',
          pdf.firstTopMm !== null && pdf.firstTopMm >= 0 && pdf.firstTopMm <= topPad + logoHeightMm + 3,
          `${pdf.firstTopMm === null ? 'none' : pdf.firstTopMm.toFixed(2)}mm (logo ${logoHeightMm.toFixed(2)}mm + pad ${topPad}mm) — "${pdf.firstText}"`
        );
      } else {
        check(
          'first text line starts within 8mm of the page top',
          pdf.firstTopMm !== null && pdf.firstTopMm >= -1 && pdf.firstTopMm <= 8,
          `${pdf.firstTopMm === null ? 'none' : pdf.firstTopMm.toFixed(2)}mm — "${pdf.firstText}"`
        );
        check(
          'blank space above the first line stays within the configured top padding (≤ top pad + 3mm leading)',
          pdf.firstTopMm !== null && pdf.firstTopMm <= topPad + 3,
          `${pdf.firstTopMm === null ? 'none' : pdf.firstTopMm.toFixed(2)}mm (top pad ${topPad}mm)`
        );
      }
      if (!settings.sheetMode && !sc.expect.clamped) {
        // baselineBottomMm = distance of the last text baseline from the page bottom.
        const gap = pdf.lastBaselineBottomMm;
        check(
          'content ends near the bottom of the roll page (last baseline within feed + 6mm of the bottom)',
          gap !== null && gap >= 0 && gap <= settings.bottomFeedMm + 6,
          gap === null ? 'none' : `${gap.toFixed(2)}mm from bottom (feed ${settings.bottomFeedMm}mm)`
        );
      }

      // No Chrome header / footer artifacts.
      const artifacts = headerFooterArtifacts(pdf.text);
      check('no URL / date / page-number header or footer text in the PDF', artifacts.length === 0, artifacts.length ? artifacts.join(', ') : 'clean');
      check('receipt text is present in the PDF', pdf.text.includes('Cafe Roast') || pdf.text.includes('Roast') || /[\u0600-\u06FF]/.test(pdf.text), pdf.text.slice(0, 60));

      report.push({
        scenario: sc.name,
        paperWidthMm: pageWidth,
        sheetMode: settings.sheetMode,
        feedMm: settings.bottomFeedMm,
        measuredBodyMm: Number(built.measuredMm.toFixed(2)),
        expectedHeightMm: expectedHeight,
        pdfWidthMm: Number(pdf.widthMm.toFixed(2)),
        pdfHeightMm: Number(pdf.heightMm.toFixed(2)),
        pdfPages: pdf.numPages,
        firstText: pdf.firstText,
        firstTextTopMm: pdf.firstTopMm === null ? null : Number(pdf.firstTopMm.toFixed(2)),
        firstContentTopMm: built.firstChildTopMm === null ? null : Number(built.firstChildTopMm.toFixed(2)),
        headerFooterArtifacts: artifacts,
        pdf: pdfPath,
      });
    }

    // ── The 10 cm ruler test print ─────────────────────────────────────────
    section('Test print — sample receipt with a 10 cm ruler line');
    {
      const settings = W.resolveWebPrintSettings({ width: '80' });
      const testDoc = W.buildWebTestReceiptHtml(settings, 'Cafe Roast');
      const prepared = W.prepareWebPrintHtml(testDoc, settings);
      const built = await buildInWebIframe(hostPage, bundle, prepared, settings);
      const printPage = await browser.newPage();
      await printPage.setContent(built.html, { waitUntil: 'load' });
      const pdfBytes = await printPage.pdf({ preferCSSPageSize: true, printBackground: true });
      await printPage.close();
      const pdfPath = path.join(PROOF_DIR, 'webprint_test_ruler_80mm.pdf');
      fs.writeFileSync(pdfPath, pdfBytes);
      const shotPage = await browser.newPage();
      await shotPage.setViewport({ width: Math.ceil(mmToPx(80)) + 2, height: 900, deviceScaleFactor: 2 });
      await shotPage.setContent(built.html, { waitUntil: 'load' });
      await shotPage.screenshot({ path: path.join(PROOF_DIR, 'webprint_test_ruler_80mm.png'), fullPage: true });
      await shotPage.close();
      const pdf = await inspectPdf(pdfjs, pdfBytes);
      check('ruler test print width = 80mm ±0.5mm', Math.abs(pdf.widthMm - 80) <= 0.5, `${pdf.widthMm.toFixed(2)}mm`);
      check('ruler test print height = measured + feed ±2mm', Math.abs(pdf.heightMm - built.expectedRollHeight) <= 2, `${pdf.heightMm.toFixed(2)}mm vs ${built.expectedRollHeight}mm`);
      check('ruler test print is ONE page', pdf.numPages === 1, `${pdf.numPages}`);
      check('ruler test print contains the 10 cm label', /10\s*cm/i.test(pdf.text) && /WEB PRINT TEST/i.test(pdf.text), pdf.text.slice(0, 90));
      check('ruler test print body is at least 100mm (ruler) + feed', built.measuredMm >= 100 && built.measuredMm < 200, `${built.measuredMm.toFixed(1)}mm`);
      check('ruler test print first line at the top', pdf.firstTopMm !== null && pdf.firstTopMm <= 8, `${pdf.firstTopMm === null ? 'none' : pdf.firstTopMm.toFixed(2)}mm`);
      report.push({
        scenario: 'test_ruler_80mm',
        paperWidthMm: 80,
        feedMm: settings.bottomFeedMm,
        measuredBodyMm: Number(built.measuredMm.toFixed(2)),
        expectedHeightMm: built.expectedRollHeight,
        pdfWidthMm: Number(pdf.widthMm.toFixed(2)),
        pdfHeightMm: Number(pdf.heightMm.toFixed(2)),
        pdfPages: pdf.numPages,
        firstText: pdf.firstText,
        firstTextTopMm: pdf.firstTopMm === null ? null : Number(pdf.firstTopMm.toFixed(2)),
        pdf: pdfPath,
      });
    }
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(PROOF_DIR, 'webprint_chrome_report.json'), JSON.stringify(report, null, 2));
  console.log(`\n${checks - failures}/${checks} checks passed.`);
  console.log(`(PDFs, PNGs + report written to ${PROOF_DIR})`);
  if (failures) {
    console.log(`FAILED: ${failures} check(s).`);
    process.exit(1);
  }
  console.log('ALL PASSED');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
