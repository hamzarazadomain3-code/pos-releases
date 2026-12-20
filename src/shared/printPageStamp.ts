/**
 * Stamp the measured page size onto a print document.
 *
 * This is the BROWSER half of the roll geometry (the desktop half is
 * `resolveGeometry` in `printService.ts`). Both use `computeRollPageSize` from
 * `printPageSize.ts`, so the two can never drift.
 *
 * It lives in `shared/` (not in `cloud/web/`) for ONE reason: the shipped code
 * must be testable. The headless-Chrome check loads THIS file into a real page,
 * stamps a real receipt, prints it and measures the PDF's MediaBox — so the
 * test proves the code that ships, not a copy of it.
 */

import { computeRollPageSize, type RollPageSize } from './printPageSize';
import {
  buildPrintPageStyle,
  buildWebPrintCss,
  computeReceiptHeightMm,
  pageWidthMm,
  WEB_PRINT_STYLE_ATTR,
  type WebPrintSettings,
} from './webPrintDocument';

/** A width declared by a document, e.g. `@page { size: 80mm auto }`. */
const DECLARED_WIDTH_RE = /@page\s*\{[^}]*\bsize\s*:\s*([\d.]+)mm/i;

const pxToMm = (px: number): number => (px * 25.4) / 96;

export interface PageStampMeta {
  /** The paper key from the print job (`thermal58`, `thermal80`, …). */
  paper?: string | null;
  /** Trailing feed / cut margin for a receipt roll (mm). */
  bottomFeedMm?: number;
  /** Exact page size for labels/sheets (they are never measured). */
  paperWidthMm?: number;
  pageHeightMm?: number;
}

/**
 * Measure the document's body: its border box plus the vertical margins.
 *
 * `documentElement.scrollHeight` must NEVER be used for this — the root is at
 * least as tall as the viewport, so it reports the iframe's height (600px =
 * 159mm) instead of the receipt's real height.
 */
export function measureBodyContentPx(doc: Document): { widthPx: number; heightPx: number } {
  const body = doc.body;
  if (!body) return { widthPx: 0, heightPx: 0 };
  const rect = body.getBoundingClientRect();
  const view = doc.defaultView;
  const cs = view ? view.getComputedStyle(body) : null;
  const margin = (value: string | undefined): number => {
    const n = parseFloat(value || '');
    return Number.isFinite(n) ? n : 0;
  };
  const marginTop = margin(cs?.marginTop);
  const marginBottom = margin(cs?.marginBottom);
  return {
    widthPx: Math.max(body.scrollWidth, Math.ceil(rect.width)),
    heightPx: rect.height + marginTop + marginBottom,
  };
}

/**
 * Compute the page size for a document and stamp it as an `@page` rule.
 *
 * The rule is appended AFTER the document's own CSS, so it wins over the
 * invalid `@page { size: 80mm auto }` the receipt builder emits (Chrome drops
 * that declaration, leaving the page at the printer's default paper).
 */
export function stampPageSize(doc: Document, source: string, meta: PageStampMeta): RollPageSize {
  // Labels and sheets carry their exact geometry from the desktop engine.
  if (meta.paperWidthMm && meta.pageHeightMm) {
    const exact = { widthMm: Math.round(meta.paperWidthMm), heightMm: Math.round(meta.pageHeightMm) };
    appendPageRule(doc, exact.widthMm, exact.heightMm);
    return exact;
  }
  const declared = DECLARED_WIDTH_RE.exec(source || '');
  const measured = measureBodyContentPx(doc);
  const size = computeRollPageSize({
    paper: meta.paper,
    declaredWidthMm: declared ? Number(declared[1]) : null,
    measuredWidthMm: measured.widthPx > 0 ? pxToMm(measured.widthPx) : null,
    measuredHeightMm: measured.heightPx > 0 ? pxToMm(measured.heightPx) : 0,
    bottomFeedMm: meta.bottomFeedMm,
  });
  appendPageRule(doc, size.widthMm, size.heightMm);
  return size;
}

/** Append the measured page rule AFTER the document's own CSS, so it wins. */
export function appendPageRule(doc: Document, widthMm: number, heightMm: number): void {
  const style = doc.createElement('style');
  style.textContent = `@page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }`;
  doc.head.appendChild(style);
}

/**
 * Wait until the print document's web fonts and images have finished loading
 * and decoding. Measuring before they settle used to size the page from a
 * fallback font / a logo that had not decoded yet.
 */
export async function waitForPrintAssets(doc: Document): Promise<void> {
  const waits: Promise<unknown>[] = [];
  try {
    const fonts = (doc as Document & { fonts?: { ready?: Promise<unknown> } }).fonts;
    if (fonts && fonts.ready) waits.push(fonts.ready.catch(() => undefined));
  } catch {
    /* no FontFaceSet — nothing to wait for */
  }
  try {
    const images = Array.from(doc.images || []);
    for (const img of images) {
      if (typeof img.decode === 'function') {
        waits.push(img.decode().catch(() => undefined));
      } else if (!img.complete) {
        waits.push(
          new Promise<void>((res) => {
            img.addEventListener('load', () => res(), { once: true });
            img.addEventListener('error', () => res(), { once: true });
            setTimeout(res, 3000);
          })
        );
      }
    }
  } catch {
    /* ignore */
  }
  if (waits.length) {
    await Promise.race([
      Promise.all(waits),
      new Promise<void>((res) => setTimeout(res, 4000)),
    ]);
  }
  // One beat so style/layout settles after the fonts and images arrived.
  await new Promise<void>((res) => setTimeout(res, 60));
}

export interface WebPrintPageSize {
  widthMm: number;
  heightMm: number;
}

/**
 * Measure the receipt wrapper (body) of a prepared web print document and
 * write the final `@page { size: Wmm Hmm; margin: 0 }` + reset CSS into the
 * injected `<style data-rokar-web-print>` element.
 *
 * Roll mode: H = measured body px → mm + bottom feed, clamped [40mm, 2000mm].
 * Fixed-sheet mode: H is the sheet height (never measured) — the receipt stays
 * pinned to the TOP of the sheet by the injected CSS.
 */
export function applyWebPrintPageSize(doc: Document, settings: WebPrintSettings): WebPrintPageSize {
  const measured = measureBodyContentPx(doc);
  const heightMm = settings.sheetMode
    ? settings.sheetHeightMm
    : computeReceiptHeightMm(measured.heightPx, settings.bottomFeedMm);
  const widthMm = pageWidthMm(settings);
  let style = doc.querySelector(`style[${WEB_PRINT_STYLE_ATTR}]`) as HTMLStyleElement | null;
  if (!style) {
    style = doc.createElement('style');
    style.setAttribute(WEB_PRINT_STYLE_ATTR, '1');
    doc.head.appendChild(style);
  }
  style.textContent =
    `${buildPrintPageStyle({ widthMm, heightMm, margin: settings.marginMm })}\n` +
    buildWebPrintCss(settings);
  return { widthMm, heightMm };
}
