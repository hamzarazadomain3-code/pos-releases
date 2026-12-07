/**
 * Page geometry for a ROLL print job.
 *
 * The desktop print engine measures the laid-out body and asks the printer for
 * exactly that much paper (see `resolveGeometry` in `printService.ts`). The web
 * app cannot ask the OS for the printer's paper, so it has to stamp the same
 * geometry onto the document's `@page` rule — and it must use the SAME maths.
 *
 * The browser version used to measure `documentElement.scrollHeight`. The root
 * element is at least as tall as the hidden iframe's viewport (600px), so every
 * short receipt became a 159mm page. `body`'s border box plus its margins is
 * the content height, which is what the cutter needs to know.
 *
 * Width is a PHYSICAL fact: an 80mm roll is 80mm wide, no matter what a stale
 * saved design says (`paperWidthMm: 210` from an A4 template used to turn a
 * thermal receipt into a full A4 page). Only a job without a known physical
 * paper falls back to the document's declared/measured width.
 */

/** Trailing feed (the cut margin) used when the shop has not configured one. */
export const DEFAULT_BOTTOM_FEED_MM = 4;
export const MIN_ROLL_HEIGHT_MM = 40;
export const MAX_ROLL_HEIGHT_MM = 2000;

const PHYSICAL_WIDTH_MM: Record<string, number> = {
  thermal58: 58,
  thermal80: 80,
};

const positive = (value: unknown): number | null => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** True when the job's paper is a receipt roll (not a label or sheet). */
export function isRollPaper(paper?: string | null): boolean {
  return paper === 'thermal58' || paper === 'thermal80';
}

/**
 * The physical width of a paper key in mm.
 *
 * Receipt rolls have a fixed width. Label keys (`38x25`, `50x30`, …) carry
 * their width in the key; anything else returns null so the caller can fall
 * back to the document's own CSS.
 */
export function paperWidthMm(paper?: string | null): number | null {
  if (!paper) return null;
  const physical = PHYSICAL_WIDTH_MM[paper];
  if (physical) return physical;
  const label = /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/i.exec(paper);
  return label ? Number(label[1]) : null;
}

export interface RollPageSizeInput {
  /** Paper key from the print job (`thermal58`, `thermal80`, a label size…). */
  paper?: string | null;
  /** Width the document itself declares, e.g. `@page { size: 80mm auto }`. */
  declaredWidthMm?: number | null;
  /** Measured content width in mm (used only when no physical/declared width). */
  measuredWidthMm?: number | null;
  /** Measured body height in mm (border box + vertical margins). */
  measuredHeightMm: number;
  /** Trailing feed / cut margin in mm. Ignored for non-thermal media. */
  bottomFeedMm?: number;
  minHeightMm?: number;
  maxHeightMm?: number;
}

export interface RollPageSize {
  widthMm: number;
  heightMm: number;
}

/**
 * Compute the `@page` size for a roll document.
 *
 * Rules (identical to the desktop's `resolveGeometry`):
 * - width is the physical paper when the job names one (80/58), otherwise the
 *   document's declared width, otherwise the measured content width;
 * - height is the measured content + the configured bottom feed;
 * - a thermal page is never shorter than `width + 2mm` — a page shorter than it
 *   is wide is treated as landscape and the driver rotates the receipt 90°;
 * - height is capped at 2000mm.
 */
export function computeRollPageSize(input: RollPageSizeInput): RollPageSize {
  const roll = isRollPaper(input.paper);
  const physical = roll ? paperWidthMm(input.paper) : null;
  const declared = positive(input.declaredWidthMm);
  const measured = positive(input.measuredWidthMm);
  const fallback = paperWidthMm(input.paper) ?? 80;
  const widthMm = clamp(Math.round(physical ?? declared ?? measured ?? fallback), 20, 400);

  // The minimum height is a RECEIPT rule (a roll page is never shorter than
  // 40mm). A label page is exactly the label height — a floor there would ask
  // the printer for a taller page than the stock.
  const minHeight = roll
    ? clamp(positive(input.minHeightMm) ?? MIN_ROLL_HEIGHT_MM, 1, MAX_ROLL_HEIGHT_MM)
    : 1;
  const maxHeight = clamp(
    positive(input.maxHeightMm) ?? MAX_ROLL_HEIGHT_MM,
    minHeight,
    10000
  );
  // The cut margin only belongs to a receipt roll; a label page ends at the
  // label pitch, so feeding it would make the printer skip a label.
  const rawFeed = Number(input.bottomFeedMm ?? DEFAULT_BOTTOM_FEED_MM);
  const feed = roll ? clamp(Number.isFinite(rawFeed) ? rawFeed : DEFAULT_BOTTOM_FEED_MM, 0, 30) : 0;
  const measuredHeight = Math.max(0, Number(input.measuredHeightMm) || 0);
  const portraitFloor = roll ? widthMm + 2 : 0;
  const heightMm = Math.round(
    clamp(Math.max(minHeight, portraitFloor, Math.ceil(measuredHeight) + feed), minHeight, maxHeight)
  );

  return { widthMm, heightMm };
}
