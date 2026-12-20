#!/usr/bin/env node
/**
 * The WEB receipt print document — the PURE suite.
 *
 * Covers the shared helpers in `src/shared/webPrintDocument.ts` (compiled to
 * `dist/shared/webPrintDocument.js`):
 *   - mmFromPx()              — px → mm at 96 dpi, NaN/0/negative/huge/rounding
 *   - computeReceiptHeightMm() — measured px → mm + feed, clamp [40, 2000], NaN guard
 *   - buildPrintPageStyle()   — valid two-length @page rule with margin 0
 *   - resolveWebPrintSettings() — width 58/72/80, feed, sheet mode, defaults
 *   - prepareWebPrintHtml()   — dedicated print document: neutral title + injected
 *                               reset CSS + top-anchored wrapper
 *   - the REGRESSION guard    — fails if the print CSS reintroduces
 *                               visibility:hidden app hiding, min-height:100vh,
 *                               align-items:flex-end or margin-top:auto on the
 *                               receipt container.
 *
 * Usage (after `npm run build:main`):
 *   node scripts/test_webPrintDocument.cjs
 */

const fs = require('fs');
const path = require('path');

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

function near(a, b, eps = 1e-6) {
  return typeof a === 'number' && Number.isFinite(a) && Math.abs(a - b) <= eps;
}

/**
 * The forbidden print-CSS patterns. A print document that hides the app with
 * `visibility:hidden`, stretches to the viewport with `min-height:100vh`, or
 * bottom-aligns the receipt container with `align-items:flex-end` /
 * `margin-top:auto` re-creates the blank-paper bug this run fixes.
 */
const FORBIDDEN_PRINT_CSS = [
  { name: 'visibility:hidden app hiding', re: /visibility\s*:\s*hidden/i },
  { name: 'min-height:100vh', re: /min-height\s*:\s*100vh/i },
  { name: 'height:100vh', re: /(^|[;{\s])height\s*:\s*100vh/i },
  { name: 'align-items:flex-end', re: /align-items\s*:\s*flex-end/i },
  { name: 'margin-top:auto', re: /margin-top\s*:\s*auto/i },
  { name: 'forced page-break-before', re: /page-break-before\s*:\s*always/i },
  { name: 'forced page-break-after', re: /page-break-after\s*:\s*always/i },
  { name: 'position:fixed container', re: /position\s*:\s*fixed/i },
];

function forbiddenHits(css) {
  return FORBIDDEN_PRINT_CSS.filter((f) => f.re.test(String(css || ''))).map((f) => f.name);
}

function extractInjectedStyle(docHtml) {
  const m = /<style\s+data-rokar-web-print="1">([\s\S]*?)<\/style>/i.exec(docHtml);
  return m ? m[1] : '';
}

function run() {
  let W;
  try {
    W = require(path.join(PROJECT_ROOT, 'dist', 'shared', 'webPrintDocument.js'));
  } catch (e) {
    console.error('dist/shared/webPrintDocument.js not found — run `npm run build:main` first.');
    throw e;
  }

  console.log('=== Rokar POS — web receipt print document (pure helpers) ===');

  // ── 1. mmFromPx ──────────────────────────────────────────────────────────
  section('mmFromPx — px → mm at 96 dpi with NaN / zero / negative / huge guards');
  check('96px = 25.4mm', near(W.mmFromPx(96), 25.4, 1e-9), String(W.mmFromPx(96)));
  check('37.8px ≈ 10mm', near(W.mmFromPx(37.8), 10, 0.01), String(W.mmFromPx(37.8)));
  check('0px → 0', W.mmFromPx(0) === 0, String(W.mmFromPx(0)));
  check('NaN → 0', W.mmFromPx(NaN) === 0, String(W.mmFromPx(NaN)));
  check('negative → 0', W.mmFromPx(-120) === 0, String(W.mmFromPx(-120)));
  check('Infinity → 0', W.mmFromPx(Infinity) === 0, String(W.mmFromPx(Infinity)));
  check('undefined → 0', W.mmFromPx(undefined) === 0, String(W.mmFromPx(undefined)));
  const huge = W.mmFromPx(1e9);
  check(
    'huge px stays linear and finite (no clamp)',
    Number.isFinite(huge) && near(huge, (1e9 * 25.4) / 96, 1e-3),
    String(huge)
  );
  check(
    'rounding: 1px ≈ 0.2646mm',
    near(W.mmFromPx(1), 0.264583, 1e-5),
    String(W.mmFromPx(1))
  );

  // ── 2. computeReceiptHeightMm ────────────────────────────────────────────
  section('computeReceiptHeightMm — measured height + feed, clamp [40, 2000], NaN guard');
  check('NaN px → min 40mm', W.computeReceiptHeightMm(NaN, 6) === 40, String(W.computeReceiptHeightMm(NaN, 6)));
  check('0 px → min 40mm', W.computeReceiptHeightMm(0, 6) === 40, String(W.computeReceiptHeightMm(0, 6)));
  check('negative px → min 40mm', W.computeReceiptHeightMm(-500, 6) === 40, String(W.computeReceiptHeightMm(-500, 6)));
  check(
    '100mm receipt + 6mm feed = 106mm',
    W.computeReceiptHeightMm(377.95, 6) === 106,
    String(W.computeReceiptHeightMm(377.95, 6))
  );
  check(
    'rounds UP to whole mm (378px = 100.01mm + 6 → 107)',
    W.computeReceiptHeightMm(378, 6) === 107,
    String(W.computeReceiptHeightMm(378, 6))
  );
  check(
    'NaN feed falls back to default 6mm',
    W.computeReceiptHeightMm(377.95, NaN) === 106,
    String(W.computeReceiptHeightMm(377.95, NaN))
  );
  check('feed 0 adds nothing', W.computeReceiptHeightMm(377.95, 0) === 100, String(W.computeReceiptHeightMm(377.95, 0)));
  check('negative feed clamps to 0', W.computeReceiptHeightMm(377.95, -5) === 100, String(W.computeReceiptHeightMm(377.95, -5)));
  check('huge feed clamps to 30', W.computeReceiptHeightMm(377.95, 999) === 130, String(W.computeReceiptHeightMm(377.95, 999)));
  check(
    'fractional feed: 100mm + 6.5 → ceil(106.5) = 107',
    W.computeReceiptHeightMm(377.95, 6.5) === 107,
    String(W.computeReceiptHeightMm(377.95, 6.5))
  );
  check(
    'huge receipt clamps at max 2000mm',
    W.computeReceiptHeightMm(1e9, 6) === 2000,
    String(W.computeReceiptHeightMm(1e9, 6))
  );
  check(
    'custom min (120mm) floors a short receipt',
    W.computeReceiptHeightMm(378, 6, 120, 200) === 120,
    String(W.computeReceiptHeightMm(378, 6, 120, 200))
  );
  check(
    'custom max (500mm) caps a tall receipt',
    W.computeReceiptHeightMm(40000, 6, 40, 500) === 500,
    String(W.computeReceiptHeightMm(40000, 6, 40, 500))
  );
  check(
    'NaN min/max fall back to defaults 40/2000',
    W.computeReceiptHeightMm(378, 6, NaN, NaN) === 107,
    String(W.computeReceiptHeightMm(378, 6, NaN, NaN))
  );

  // ── 3. buildPrintPageStyle ───────────────────────────────────────────────
  section('buildPrintPageStyle — valid two-length @page with margin 0');
  const pageRuleShape = /^@page \{ size: [\d.]+mm [\d.]+mm; margin: [\d.]+mm; \}$/;
  const r80 = W.buildPrintPageStyle({ widthMm: 80, heightMm: 106, margin: 0 });
  check('80 x 106 margin 0', r80 === '@page { size: 80mm 106mm; margin: 0mm; }', r80);
  check('the rule is a valid two-length @page size', pageRuleShape.test(r80), r80);
  check('never `auto`', !/auto/i.test(r80), r80);
  const rRound = W.buildPrintPageStyle({ widthMm: 58, heightMm: 123.456, margin: 0 });
  check('rounds to 2 decimals', rRound === '@page { size: 58mm 123.46mm; margin: 0mm; }', rRound);
  check(
    'missing margin → 0mm',
    W.buildPrintPageStyle({ widthMm: 72, heightMm: 40 }) === '@page { size: 72mm 40mm; margin: 0mm; }'
  );
  check(
    'NaN / 0 / negative inputs fall back safely',
    W.buildPrintPageStyle({ widthMm: NaN, heightMm: -5, margin: -2 }) ===
      '@page { size: 80mm 40mm; margin: 0mm; }',
    W.buildPrintPageStyle({ widthMm: NaN, heightMm: -5, margin: -2 })
  );

  // ── 4. resolveWebPrintSettings ───────────────────────────────────────────
  section('resolveWebPrintSettings — width 58/72/80, feed, sheet mode, defaults');
  const def = W.resolveWebPrintSettings({});
  check('default width 80mm', def.widthMm === 80, String(def.widthMm));
  check('default bottom feed 6mm', def.bottomFeedMm === 6, String(def.bottomFeedMm));
  check('default roll mode', def.sheetMode === false, String(def.sheetMode));
  check('default content 72mm (80 − 2×4)', def.contentMm === 72 && def.sideMarginMm === 4, `${def.contentMm}/${def.sideMarginMm}`);
  check('page margin always 0', def.marginMm === 0, String(def.marginMm));
  const w58 = W.resolveWebPrintSettings({ receiptPaper: 'thermal58' });
  check('thermal58 paper → default width 58mm', w58.widthMm === 58 && w58.contentMm === 48 && w58.sideMarginMm === 5, `${w58.widthMm}/${w58.contentMm}/${w58.sideMarginMm}`);
  const w72 = W.resolveWebPrintSettings({ width: '72' });
  check('explicit 72mm → content 64mm', w72.widthMm === 72 && w72.contentMm === 64, `${w72.widthMm}/${w72.contentMm}`);
  check('garbage width → 80mm default', W.resolveWebPrintSettings({ width: 'xyz' }).widthMm === 80);
  check('unknown width number → 80mm default', W.resolveWebPrintSettings({ width: '100' }).widthMm === 80);
  check('explicit width wins over receiptPaper', W.resolveWebPrintSettings({ width: '58', receiptPaper: 'thermal80' }).widthMm === 58);
  check('feed 0 is kept', W.resolveWebPrintSettings({ bottomFeed: '0' }).bottomFeedMm === 0);
  check('feed 10 kept', W.resolveWebPrintSettings({ bottomFeed: '10' }).bottomFeedMm === 10);
  check('feed 99 clamps to 30', W.resolveWebPrintSettings({ bottomFeed: '99' }).bottomFeedMm === 30);
  check('feed -3 → default 6', W.resolveWebPrintSettings({ bottomFeed: '-3' }).bottomFeedMm === 6);
  check('feed abc → default 6', W.resolveWebPrintSettings({ bottomFeed: 'abc' }).bottomFeedMm === 6);
  const sheetA5 = W.resolveWebPrintSettings({ width: '80', paperMode: 'sheet', sheetPaper: 'a5' });
  check('sheet mode A5: 148 x 210mm', sheetA5.sheetMode && sheetA5.sheetWidthMm === 148 && sheetA5.sheetHeightMm === 210, `${sheetA5.sheetWidthMm}x${sheetA5.sheetHeightMm}`);
  check('sheet mode keeps the receipt wrapper width (72mm)', sheetA5.contentMm === 72, String(sheetA5.contentMm));
  const sheetLabel = W.resolveWebPrintSettings({ paperMode: 'sheet', sheetPaper: 'label' });
  check('sheet mode label stock: 100 x 150mm', sheetLabel.sheetWidthMm === 100 && sheetLabel.sheetHeightMm === 150, `${sheetLabel.sheetWidthMm}x${sheetLabel.sheetHeightMm}`);
  check('unknown sheet paper → A4', W.resolveWebPrintSettings({ paperMode: 'sheet', sheetPaper: 'letter' }).sheetPaper === 'a4');
  check('paperMode roll → sheetMode false', W.resolveWebPrintSettings({ paperMode: 'roll' }).sheetMode === false);
  for (const width of [58, 72, 80]) {
    const s = W.resolveWebPrintSettings({ width: String(width) });
    check(`width ${width}: content = width − 2×side margin`, s.contentMm === s.widthMm - 2 * s.sideMarginMm, `${s.widthMm} − 2×${s.sideMarginMm} = ${s.contentMm}`);
  }

  // ── 5. prepareWebPrintHtml ───────────────────────────────────────────────
  section('prepareWebPrintHtml — neutral title + injected reset CSS + top-anchored wrapper');
  const receiptHtml =
    '<!doctype html><html><head><meta charset="utf-8" /><title>receipt</title><style>' +
    '@page { size: 80mm auto; margin: 0; } html, body { background: #fff; } ' +
    'body { width: 72mm; margin: 0 auto; padding: 1mm 4mm 1.5mm; }' +
    '</style></head><body><div class="shop-name">Cafe Roast</div><div class="item">Sugar</div></body></html>';
  const prepared = W.prepareWebPrintHtml(receiptHtml, def);
  check('title is neutral (empty)', /<title><\/title>/i.test(prepared) && !/<title>receipt<\/title>/i.test(prepared), (prepared.match(/<title>[\s\S]*?<\/title>/i) || [''])[0]);
  const injected = extractInjectedStyle(prepared);
  check('injected <style data-rokar-web-print> exists', injected.length > 0, `${injected.length} chars`);
  const ownStyleEnd = prepared.indexOf('</style>');
  const injectedAt = prepared.indexOf('data-rokar-web-print="1"');
  check('injected style comes AFTER the document\'s own CSS', ownStyleEnd > 0 && injectedAt > ownStyleEnd, `own=${ownStyleEnd} injected=${injectedAt}`);
  check('injected style is inside <head>', injectedAt < prepared.indexOf('</head>'), `injected=${injectedAt} headEnd=${prepared.indexOf('</head>')}`);
  check('initial @page is a valid two-length rule', /@page \{ size: 80mm 40mm; margin: 0mm; \}/.test(injected), (injected.match(/@page[^\n]*/) || [''])[0]);
  check('reset CSS: html, body margin/padding 0, white, height auto, min-height 0', /html,\s*body\s*\{[^}]*margin:\s*0;[^}]*padding:\s*0;[^}]*background:\s*#fff;[^}]*height:\s*auto;[^}]*min-height:\s*0;/.test(injected), '');
  check('wrapper width = configured content width (72mm)', /body\s*\{[^}]*width:\s*72mm\s*!important/.test(injected), '');
  check('wrapper is horizontally centred, top margin 0', /body\s*\{[^}]*margin:\s*0 auto\s*!important/.test(injected), '');
  check('wrapper keeps only the configured padding (1mm 4mm 1.5mm)', /body\s*\{[^}]*padding:\s*1mm 4mm 1\.5mm\s*!important/.test(injected), '');
  check('wrapper has no forced page break', /page-break-before:\s*auto\s*!important/.test(injected) && /page-break-after:\s*auto\s*!important/.test(injected), '');
  check('rows avoid breaking inside', /break-inside:\s*avoid/.test(injected), '');
  check('receipt markup is preserved', prepared.includes('Cafe Roast') && prepared.includes('Sugar'), '');
  const prepared58 = W.prepareWebPrintHtml(receiptHtml, W.resolveWebPrintSettings({ width: '58' }));
  check('58mm settings: @page width 58mm + wrapper 48mm', /@page \{ size: 58mm 40mm; margin: 0mm; \}/.test(prepared58) && /width:\s*48mm\s*!important/.test(prepared58), '');
  const preparedA5 = W.prepareWebPrintHtml(receiptHtml, sheetA5);
  check('fixed sheet A5: @page is 148mm x 210mm (height NOT measured)', /@page \{ size: 148mm 210mm; margin: 0mm; \}/.test(preparedA5), (extractInjectedStyle(preparedA5).match(/@page[^\n]*/) || [''])[0]);
  const noTitle = W.prepareWebPrintHtml('<html><head><style>body{}</style></head><body>x</body></html>', def);
  check('document without <title> still gets a neutral title', /<title><\/title>/i.test(noTitle) && noTitle.indexOf('<title>') < noTitle.indexOf('</head>'), '');
  const updated = W.updatedWebPrintStyle(def, 123);
  check('updatedWebPrintStyle writes the measured height', updated.startsWith('@page { size: 80mm 123mm; margin: 0mm; }') && /width:\s*72mm\s*!important/.test(updated), updated.split('\n')[0]);

  // ── 6. Regression guard: forbidden print CSS ─────────────────────────────
  section('REGRESSION — print CSS must never hide the app or bottom-align the receipt');
  const printCss = [injected, extractInjectedStyle(prepared58), extractInjectedStyle(preparedA5), updated].join('\n');
  const hits = forbiddenHits(printCss);
  check('no forbidden print-CSS pattern in the generated print document', hits.length === 0, hits.length ? hits.join(', ') : 'none');
  check('no `visibility:hidden` anywhere in the injected style', !/visibility\s*:\s*hidden/i.test(printCss), '');
  check('no `min-height:100vh` in the injected style', !/min-height\s*:\s*100vh/i.test(printCss), '');
  check('no `align-items:flex-end` in the injected style', !/align-items\s*:\s*flex-end/i.test(printCss), '');
  check('no `margin-top:auto` in the injected style', !/margin-top\s*:\s*auto/i.test(printCss), '');
  // Negative control: the guard really fires when a bad rule is introduced.
  const badCss = 'body { min-height: 100vh; } .app { visibility: hidden; } .wrap { display:flex; align-items:flex-end; margin-top:auto; }';
  const badHits = forbiddenHits(badCss);
  check(
    'negative control: the guard catches visibility:hidden, min-height:100vh, align-items:flex-end, margin-top:auto',
    badHits.includes('visibility:hidden app hiding') &&
      badHits.includes('min-height:100vh') &&
      badHits.includes('align-items:flex-end') &&
      badHits.includes('margin-top:auto'),
    badHits.join(', ')
  );

  // ── 7. Test print (10 cm ruler) ──────────────────────────────────────────
  section('buildWebTestReceiptHtml — sample receipt with a 10 cm ruler line');
  const testDoc = W.buildWebTestReceiptHtml(def, 'Cafe <Roast> & Co');
  check('has a 100mm ruler', /class="ruler"[^>]*>/.test(testDoc) && /\.ruler\s*\{[^}]*height:\s*100mm/.test(testDoc), '');
  check('ticks at 0..100mm every 10mm', Array.from({ length: 11 }, (_, i) => `style="top:${i * 10}mm"`).every((t) => testDoc.includes(t)), '');
  check('labels the 10 cm mark', testDoc.includes('>10 cm<') && testDoc.includes('10 cm (100 mm)'), '');
  check('prints the printable width bar', /class="widthbar" style="width:72mm"/.test(testDoc), '');
  check('escapes the shop name', testDoc.includes('Cafe &lt;Roast&gt; &amp; Co') && !testDoc.includes('<Roast>'), '');
  const testPrepared = W.prepareWebPrintHtml(testDoc, def);
  check('test print goes through the same print-document builder', extractInjectedStyle(testPrepared).length > 0 && /<title><\/title>/i.test(testPrepared), '');

  // ── 8. Settings > Printing (web) panel + i18n (ITEM 4) ──────────────────
  section('Settings > Printing (web): hint, Test print button, i18n keys (no hardcoded text)');
  const settingsSrc = fs.readFileSync(path.join(PROJECT_ROOT, 'src', 'renderer', 'src', 'pages', 'Settings.tsx'), 'utf8');
  const enJson = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'src', 'renderer', 'src', 'i18n', 'en.json'), 'utf8'));
  const urJson = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'src', 'renderer', 'src', 'i18n', 'ur.json'), 'utf8'));
  const enWeb = (enJson.printing && enJson.printing.webPrint) || {};
  const urWeb = (urJson.printing && urJson.printing.webPrint) || {};
  const usedKeys = Array.from(new Set((settingsSrc.match(/printing\.webPrint\.[A-Za-z0-9_]+/g) || []))).map((k) => k.replace('printing.webPrint.', ''));
  check('Settings renders the web-only panel (settings-web-print) guarded by isWeb', /data-testid="settings-web-print"/.test(settingsSrc) && /isWeb\s*&&/.test(settingsSrc), '');
  check('panel shows the i18n hint (no hardcoded English hint in Settings.tsx)', settingsSrc.includes("t('printing.webPrint.hint')") && !settingsSrc.includes('Headers and footers: off, Paper: same as selected here'), '');
  check(
    'English hint matches the required sentence',
    enWeb.hint === 'In the print dialog choose the receipt printer, Margins: None, Headers and footers: off, Paper: same as selected here',
    JSON.stringify(enWeb.hint)
  );
  check('Urdu hint exists and is translated', typeof urWeb.hint === 'string' && urWeb.hint.length > 10 && urWeb.hint !== enWeb.hint, '');
  check('every printing.webPrint.* key used by Settings exists in BOTH en.json and ur.json', usedKeys.length >= 8 && usedKeys.every((k) => typeof enWeb[k] === 'string' && enWeb[k].length > 0 && typeof urWeb[k] === 'string' && urWeb[k].length > 0), `${usedKeys.length} keys: ${usedKeys.join(', ')}`);
  check(
    'en.json and ur.json carry the same printing.webPrint keys',
    JSON.stringify(Object.keys(enWeb).sort()) === JSON.stringify(Object.keys(urWeb).sort()),
    `${Object.keys(enWeb).length} / ${Object.keys(urWeb).length}`
  );
  check('Test print button is wired to window.api.printing.printWebTest()', /data-testid="web-print-test"/.test(settingsSrc) && settingsSrc.includes('window.api.printing.printWebTest()'), '');
  const shimSrc = fs.readFileSync(path.join(PROJECT_ROOT, 'cloud', 'web', 'electron-browser.ts'), 'utf8');
  const bridgeSrc = fs.readFileSync(path.join(PROJECT_ROOT, 'cloud', 'src', 'print-bridge.ts'), 'utf8');
  check("web shim routes 'printing:printWebTest' as a print-document channel", shimSrc.includes("'printing:printWebTest'") && /PRINT_DOC_CHANNELS[\s\S]*printing:printWebTest/.test(shimSrc), '');
  check('print bridge answers printing:printWebTest with buildWebTestReceiptHtml', /case 'printing:printWebTest'[\s\S]*?buildWebTestReceiptHtml\(/.test(bridgeSrc), '');

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures) {
    console.log(`FAILED: ${failures} check(s).`);
    process.exit(1);
  }
  console.log('ALL PASSED');
}

run();
