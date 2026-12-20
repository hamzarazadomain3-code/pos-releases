/**
 * The WEB receipt print document — the PURE helpers shared by:
 *   - the cloud print bridge (`cloud/src/print-bridge.ts`) which ships the
 *     configured web-print settings with every receipt document;
 *   - the browser print shim (`cloud/web/electron-browser.ts`) which builds the
 *     dedicated print document, measures it and prints it;
 *   - the unit + real-Chrome tests (`scripts/test_webPrintDocument.cjs`,
 *     `scripts/test_webPrintChrome.js`).
 *
 * Why this module exists: the browser prints through Chrome's own print dialog,
 * so the ONLY thing the app controls is the document and its `@page` rule.
 * The receipt builders emit `@page { size: 80mm auto }` which is INVALID CSS
 * (Chrome drops it), and the dialog's paper (chosen by the printer driver) can
 * be much taller than the receipt — so Chrome centred the short page box on a
 * long sheet and left blank paper above/below it. Here the page box is ALWAYS a
 * valid two-length `@page { size: Wmm Hmm; margin: 0 }` where H is the measured
 * receipt height + the cut feed, and the receipt wrapper is pinned to the TOP
 * of the page (no min-height, no flex alignment, no auto top margin).
 *
 * Everything in this file is dependency-free and DOM-free (the DOM measurement
 * stays in `printPageStamp.ts`), so it runs in Node, the Worker and the browser.
 */

export type WebPrintWidthMm = 58 | 72 | 80;
export type WebPrintSheetPaper = 'a4' | 'a5' | 'label';

export interface WebPrintWidthSpec {
  /** Physical roll paper width in mm. */
  widthMm: WebPrintWidthMm;
  /** Printable side margin on EACH edge (mm) = (widthMm - contentMm) / 2. */
  sideMarginMm: number;
  /** Receipt wrapper width = paper width minus the printable side margins (mm). */
  contentMm: number;
  /** CSS body padding (mm) — the same convention as the receipt builders. */
  padMm: number;
}

/**
 * The three roll widths the web print setting offers. 58 and 80 match the
 * desktop `PAPER_SPECS` printable widths (48 / 72mm); 72mm is the common
 * "3 inch" roll and keeps the 4mm side margin (64mm printable).
 */
export const WEB_PRINT_WIDTHS: Record<WebPrintWidthMm, WebPrintWidthSpec> = {
  58: { widthMm: 58, sideMarginMm: 5, contentMm: 48, padMm: 4 },
  72: { widthMm: 72, sideMarginMm: 4, contentMm: 64, padMm: 4 },
  80: { widthMm: 80, sideMarginMm: 4, contentMm: 72, padMm: 4 },
};

/** Fixed-length sheet stocks for the "fixed length paper (sheet)" mode. */
export const WEB_PRINT_SHEETS: Record<WebPrintSheetPaper, { widthMm: number; heightMm: number }> = {
  a4: { widthMm: 210, heightMm: 297 },
  a5: { widthMm: 148, heightMm: 210 },
  // Common 4x6in shipping/label sheet stock: fixed height, receipt at the top.
  label: { widthMm: 100, heightMm: 150 },
};

export const DEFAULT_WEB_PRINT_WIDTH_MM: WebPrintWidthMm = 80;
export const DEFAULT_WEB_PRINT_BOTTOM_FEED_MM = 6;
export const MIN_WEB_PRINT_BOTTOM_FEED_MM = 0;
export const MAX_WEB_PRINT_BOTTOM_FEED_MM = 30;
export const MIN_WEB_RECEIPT_HEIGHT_MM = 40;
export const MAX_WEB_RECEIPT_HEIGHT_MM = 2000;
export const WEB_PRINT_PAGE_MARGIN_MM = 0;
/** Top/bottom body padding the receipt builders use (`padding: 1mm … 1.5mm`). */
export const WEB_PRINT_TOP_PAD_MM = 1;
export const WEB_PRINT_BOTTOM_PAD_MM = 1.5;

/** Admin setting keys (Settings → Printing → Receipt printing on web). */
export const WEB_PRINT_SETTING_KEYS = {
  width: 'web_print_width_mm',
  bottomFeed: 'web_print_bottom_feed_mm',
  paperMode: 'web_print_paper_mode',
  sheetPaper: 'web_print_sheet_paper',
} as const;

export interface WebPrintSettings {
  /** Configured roll paper width (58 | 72 | 80 mm). */
  widthMm: WebPrintWidthMm;
  /** Trailing feed below the receipt (cut position), mm. */
  bottomFeedMm: number;
  /** Fixed-length sheet mode (A4 / A5 / label sheet): height is NOT measured. */
  sheetMode: boolean;
  sheetPaper: WebPrintSheetPaper;
  sheetWidthMm: number;
  sheetHeightMm: number;
  /** Injected `@page` margin — always 0 so Chrome's own header/footer area is gone. */
  marginMm: number;
  /** Receipt wrapper width = configured paper width minus printable margins (mm). */
  contentMm: number;
  /** Body side padding (mm). */
  padMm: number;
  /** Printable margin on each side of the paper (mm). */
  sideMarginMm: number;
}

/** Raw admin-setting strings the resolver reads. */
export interface WebPrintRawSettings {
  width?: string | null;
  bottomFeed?: string | null;
  paperMode?: string | null;
  sheetPaper?: string | null;
  /** Receipt paper key (thermal58 / thermal80 / a4 / a5) — supplies the default width. */
  receiptPaper?: string | null;
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

const round2 = (n: number): number => Math.round(n * 100) / 100;

const fmt = (n: number): string => String(round2(n));

function parseWidth(raw: unknown): WebPrintWidthMm | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const n = Number(s);
  if (n === 58 || n === 72 || n === 80) return n;
  return null;
}

function parseFeed(raw: unknown): number | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return null;
  return round2(clamp(n, MIN_WEB_PRINT_BOTTOM_FEED_MM, MAX_WEB_PRINT_BOTTOM_FEED_MM));
}

/**
 * Resolve the raw admin settings into the complete web-print configuration.
 *
 * Defaults: width follows the shop's receipt paper (thermal58 → 58mm, anything
 * else → 80mm), bottom feed 6mm, roll mode. Garbage is ignored, never trusted.
 */
export function resolveWebPrintSettings(raw: WebPrintRawSettings = {}): WebPrintSettings {
  const width =
    parseWidth(raw.width) ??
    (String(raw.receiptPaper ?? '').trim() === 'thermal58' ? 58 : DEFAULT_WEB_PRINT_WIDTH_MM);
  const spec = WEB_PRINT_WIDTHS[width];
  const bottomFeedMm = parseFeed(raw.bottomFeed) ?? DEFAULT_WEB_PRINT_BOTTOM_FEED_MM;
  const sheetMode = String(raw.paperMode ?? '').trim() === 'sheet';
  const sheetKey = String(raw.sheetPaper ?? '').trim();
  const sheetPaper: WebPrintSheetPaper =
    sheetKey === 'a5' || sheetKey === 'label' ? sheetKey : 'a4';
  const sheet = WEB_PRINT_SHEETS[sheetPaper];
  return {
    widthMm: width,
    bottomFeedMm,
    sheetMode,
    sheetPaper,
    sheetWidthMm: sheet.widthMm,
    sheetHeightMm: sheet.heightMm,
    marginMm: WEB_PRINT_PAGE_MARGIN_MM,
    contentMm: spec.contentMm,
    padMm: spec.padMm,
    sideMarginMm: spec.sideMarginMm,
  };
}

/**
 * CSS px → mm at the CSS reference resolution (96 dpi).
 * Non-finite and negative input is treated as 0 (never NaN).
 */
export function mmFromPx(px: number): number {
  const n = Number(px);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return (n * 25.4) / 96;
}

/**
 * The measured page height for a roll receipt: measured px → mm, plus the
 * bottom feed (cut margin), rounded UP to whole mm so the last line can never
 * be clipped, clamped to [min, max]. Any NaN / zero / negative measurement
 * falls back to the minimum height.
 */
export function computeReceiptHeightMm(
  px: number,
  feedMm: number,
  min: number = MIN_WEB_RECEIPT_HEIGHT_MM,
  max: number = MAX_WEB_RECEIPT_HEIGHT_MM
): number {
  const minRaw = Number(min);
  const lo =
    Number.isFinite(minRaw) && minRaw > 0
      ? clamp(round2(minRaw), 1, 10000)
      : MIN_WEB_RECEIPT_HEIGHT_MM;
  const maxRaw = Number(max);
  const hi =
    Number.isFinite(maxRaw) && maxRaw >= lo
      ? clamp(round2(maxRaw), lo, 10000)
      : Math.max(lo, MAX_WEB_RECEIPT_HEIGHT_MM);
  const feedRaw = Number(feedMm);
  const feed = Number.isFinite(feedRaw)
    ? clamp(feedRaw, MIN_WEB_PRINT_BOTTOM_FEED_MM, MAX_WEB_PRINT_BOTTOM_FEED_MM)
    : DEFAULT_WEB_PRINT_BOTTOM_FEED_MM;
  const mm = mmFromPx(px);
  const height = Math.ceil(mm + feed);
  return Math.round(clamp(height, lo, hi));
}

export interface PrintPageStyleInput {
  widthMm: number;
  heightMm: number;
  margin?: number;
}

/**
 * The injected `@page` rule. ALWAYS a valid two-length size (Chrome drops
 * `size: 80mm auto`) and `margin: 0` so Chrome's own header/footer area is gone.
 */
export function buildPrintPageStyle({ widthMm, heightMm, margin }: PrintPageStyleInput): string {
  const wRaw = Number(widthMm);
  const hRaw = Number(heightMm);
  const mRaw = Number(margin);
  const w = Number.isFinite(wRaw) && wRaw > 0 ? clamp(round2(wRaw), 10, 500) : DEFAULT_WEB_PRINT_WIDTH_MM;
  const h = Number.isFinite(hRaw) && hRaw > 0 ? clamp(round2(hRaw), 10, 5000) : MIN_WEB_RECEIPT_HEIGHT_MM;
  const m = Number.isFinite(mRaw) && mRaw > 0 ? clamp(round2(mRaw), 0, 100) : WEB_PRINT_PAGE_MARGIN_MM;
  return `@page { size: ${fmt(w)}mm ${fmt(h)}mm; margin: ${fmt(m)}mm; }`;
}

/**
 * The print-document CSS injected AFTER the receipt's own CSS:
 *   - a clean white root with no minimum height (never the 600px iframe);
 *   - the receipt wrapper (body) at the configured content width, centred
 *     horizontally and pinned to the TOP — no flex alignment, no auto top
 *     margin, no min-height, no forced page break around it;
 *   - page breaks allowed only BETWEEN rows/items, never inside one.
 */
export function buildWebPrintCss(settings: WebPrintSettings): string {
  const contentMm = fmt(settings.contentMm);
  const padMm = fmt(settings.padMm);
  return `
html, body { margin: 0; padding: 0; background: #fff; height: auto; min-height: 0; }
html { height: auto !important; min-height: 0 !important; }
body {
  width: ${contentMm}mm !important;
  max-width: ${contentMm}mm !important;
  min-width: 0 !important;
  min-height: 0 !important;
  height: auto !important;
  margin: 0 auto !important;
  padding: ${fmt(WEB_PRINT_TOP_PAD_MM)}mm ${padMm}mm ${fmt(WEB_PRINT_BOTTOM_PAD_MM)}mm !important;
  display: block !important;
  float: none !important;
  position: static !important;
  page-break-before: auto !important;
  page-break-after: auto !important;
  break-before: auto !important;
  break-after: auto !important;
}
table.items tr, .item, .row, .blk { break-inside: avoid; page-break-inside: avoid; }
img { max-width: 100%; }
`.trim();
}

export const WEB_PRINT_STYLE_ATTR = 'data-rokar-web-print';

/** The initial height used before the browser has measured the receipt. */
export function initialPageHeightMm(settings: WebPrintSettings): number {
  return settings.sheetMode
    ? settings.sheetHeightMm
    : computeReceiptHeightMm(0, settings.bottomFeedMm);
}

/** The `@page` width for the configured mode (sheet stock or roll width). */
export function pageWidthMm(settings: WebPrintSettings): number {
  return settings.sheetMode ? settings.sheetWidthMm : settings.widthMm;
}

/**
 * Build the standalone print document: the receipt markup + ONE injected
 * `<style data-rokar-web-print>` carrying the valid `@page` rule and the reset
 * CSS, and a NEUTRAL (empty) `<title>` so Chrome's header never prints the
 * receipt title or the URL.
 */
export function prepareWebPrintHtml(html: string, settings: WebPrintSettings): string {
  const source = String(html ?? '');
  const pageRule = buildPrintPageStyle({
    widthMm: pageWidthMm(settings),
    heightMm: initialPageHeightMm(settings),
    margin: settings.marginMm,
  });
  const style = `<style ${WEB_PRINT_STYLE_ATTR}="1">\n${pageRule}\n${buildWebPrintCss(settings)}\n</style>`;
  // Neutral title: replace every existing <title>…</title> with an empty one.
  let out = source.replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, '<title></title>');
  if (!/<title\b/i.test(out)) {
    out = /<\/head>/i.test(out) ? out.replace(/<\/head>/i, '<title></title></head>') : `<title></title>${out}`;
  }
  if (/<\/head>/i.test(out)) return out.replace(/<\/head>/i, `${style}</head>`);
  if (/<html\b[^>]*>/i.test(out)) return out.replace(/<html\b[^>]*>/i, (m) => `${m}<head>${style}</head>`);
  return `<!doctype html><html><head><meta charset="utf-8" />${style}</head><body>${out}</body></html>`;
}

/** Update the injected style's `@page` rule + CSS in place (after measuring). */
export function updatedWebPrintStyle(
  settings: WebPrintSettings,
  heightMm: number
): string {
  const pageRule = buildPrintPageStyle({
    widthMm: pageWidthMm(settings),
    heightMm,
    margin: settings.marginMm,
  });
  return `${pageRule}\n${buildWebPrintCss(settings)}`;
}

const escHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * The web "Test print" receipt: a short sample with a 10 cm (100 mm) vertical
 * ruler line (ticks every 10 mm, labelled 0…10 cm) so the owner can measure the
 * printed paper with a real ruler and confirm the print scale is 100%.
 * A vertical ruler fits every roll width (58/72/80mm), where a 100mm horizontal
 * line would be clipped on a thermal roll.
 */
export function buildWebTestReceiptHtml(settings: WebPrintSettings, shopName?: string): string {
  const ticks: string[] = [];
  for (let i = 0; i <= 10; i++) {
    const top = i * 10;
    const label = i === 10 ? '10 cm' : i === 0 ? '0' : `${i}`;
    ticks.push(
      `<span class="tick${i % 5 === 0 ? ' major' : ''}" style="top:${top}mm"></span>` +
        `<span class="lbl" style="top:${top}mm">${label}</span>`
    );
  }
  const shop = escHtml(String(shopName || '').trim() || 'Rokar POS');
  return `<!doctype html>
<html><head><meta charset="utf-8" /><title>Test</title><style>
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: #fff; }
body { font-family: Arial, Tahoma, sans-serif; color: #000; line-height: 1.3; font-weight: 700; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.shop { font-size: 18px; font-weight: 800; text-align: center; overflow-wrap: anywhere; }
.ttl { font-size: 13px; font-weight: 800; text-align: center; margin-top: 0.5mm; }
.rule { border-top: 0.4mm solid #000; margin: 1.2mm 0; }
.ruler { position: relative; height: 100mm; width: 22mm; margin: 1mm 0 1mm 1mm; border-left: 0.4mm solid #000; }
.tick { position: absolute; left: 0; width: 3mm; border-top: 0.3mm solid #000; }
.tick.major { width: 6mm; }
.lbl { position: absolute; left: 8mm; font-size: 10px; line-height: 1; transform: translateY(-50%); white-space: nowrap; }
.note { font-size: 11px; text-align: center; }
.widthbar { height: 0; border-top: 0.4mm solid #000; margin: 1.5mm 0 0.6mm; }
.small { font-size: 10px; text-align: center; }
</style></head><body>
<div class="shop">${shop}</div>
<div class="ttl">WEB PRINT TEST</div>
<div class="rule"></div>
<div class="ruler" aria-hidden="true">${ticks.join('')}</div>
<div class="note">Ruler line = 10 cm (100 mm)</div>
<div class="small">If the printed ruler is not 10 cm, the print scale is not 100%.</div>
<div class="widthbar" style="width:${fmt(settings.contentMm)}mm"></div>
<div class="small">Printable width: ${fmt(settings.contentMm)} mm</div>
</body></html>`;
}
