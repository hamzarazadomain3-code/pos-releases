/**
 * Single Renderer for All Document Types (Phase 1)
 *
 * This is the ONE source of truth for rendering any document type.
 * It replaces: buildDesignedReceiptAsync, renderAppliedReceipt, buildInvoiceHtml,
 * buildReceiptHtml, previewDesign, and all udhaar/label printers.
 *
 * Text Resolution Order (strict):
 * 1. Template block override (if key EXISTS on block, even empty string) → use it
 * 2. Branch override (if exists on block.branchOverrides[branchId]) → use it
 * 3. Shop Profile (from settings) → use it
 * 4. Empty string → skip block entirely (and its blank line)
 *
 * NEVER use `||` for user-editable text; use `hasOwnProperty` / `!== undefined`.
 * Empty string = skip block and its blank line.
 */

import {
  applyTokens,
  blockStyleCss,
  BLOCK_LABELS,
  DEFAULT_META_LABELS,
  DEFAULT_TABLE_COLUMN_LABELS,
  RECEIPT_BRAND_NAME,
  type Block,
  type BlockType,
  type DocumentDesign,
  type DocumentPaper,
  type DocumentType,
  type GlobalOptions,
  type TableColumnKey,
  type TableOptions,
} from './receiptDesign';

// ============================================================================
// Types
// ============================================================================

/** Shop profile from settings */
export interface ShopProfile {
  name: string;
  address: string;
  phone: string;
  whatsapp: string;
  taxNo: string;
  ntn: string;
  strn: string;
  logo: string;
  logoGrayscale: boolean;
  logoMaxHeightPx: number;
  receiptHeaderLines: string;
  receiptTermsText: string;
  /** Footer message line (receipt_footer_text). Empty prints nothing. */
  receiptFooterText: string;
  receiptSoftwareBy: string;
  receiptShowSoftwareCredit: boolean;
  receiptShowItemsSummary: boolean;
  receiptShowPaymentMethod: boolean;
  showTaxOnReceipt: boolean;
  currency: string;
  loyaltyEnabled: boolean;
  pointsPerRupee: number;
  fbrInvoiceUrl: string;
  /** Per-branch overrides keyed by branch id */
  branchOverrides?: Record<string, Partial<ShopProfile>>;
}

/** Sale data for rendering */
export interface SaleData {
  invoice_no: string;
  created_at: string;
  customer_name: string;
  customer_phone?: string;
  customer_id?: number;
  customer_balance?: number;
  cashier: string;
  status: string;
  items: Array<{
    product_name: string;
    unit_name?: string;
    qty: number;
    display_qty?: number;
    unit_price: number;
    discount: number;
    tax_rate?: number;
    line_total: number;
    promo_name?: string;
  }>;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  service_charge: number;
  freight: number;
  total_amount: number;
  paid: number;
  payments: Array<{ mode: string; amount: number; reference?: string }>;
  returned_amount: number;
  branch: string;
  /** For credit slip / udhaar */
  prev_balance?: number;
  new_balance?: number;
  loyalty_points?: number;
}

/** Render context passed to all block renderers */
export interface RenderContext {
  sale: SaleData;
  shop: ShopProfile;
  design: DocumentDesign;
  paper: DocumentPaper;
  documentType: DocumentType;
  branchId?: string | number | null;
  assets: Record<string, string>;
  duplicate: boolean;
  money: (n: number) => string;
  currency: string;
  narrow: boolean;
  sheet: boolean;
  paperWidthMm: number;
  paperHeightMm: number;
  contentMm: number;
  dateFormat: string;
  metaLabels: Record<string, string>;
  columnLabels: Record<string, string>;
  tokens: Record<string, string>;
  urduFontFamily: string;
  /** Optional URL to an embedded Urdu font (woff2/ttf). When set, an @font-face
   *  rule emitting this URL is prepended to the document CSS. */
  urduFontUrl?: string;
}

// ============================================================================
// Text Resolution - THE CORE LOGIC
// ============================================================================

/**
 * Get the effective text for a block following the resolution order:
 * 1. Template block override (if key EXISTS on block, even empty string)
 * 2. Branch override (if exists on block.branchOverrides[branchId])
 * 3. Shop Profile value
 * 4. Empty string (skip block)
 *
 * @param ctx Render context
 * @param blk The block being rendered
 * @param shopKey The key in shop profile to fall back to
 * @returns The resolved text, or undefined if should skip
 */
function resolveBlockText(
  ctx: RenderContext,
  blk: Block,
  shopKey: keyof ShopProfile
): string | undefined {
  // 1. Template block override - use hasOwnProperty to detect EXPLICIT set (even empty string)
  if (Object.prototype.hasOwnProperty.call(blk, 'text') && blk.text !== undefined) {
    // If explicitly set to empty string, skip the block
    if (blk.text === '') return undefined;
    return applyTokens(blk.text, ctx.tokens);
  }

  // 2. Branch override
  if (ctx.branchId && blk.branchOverrides && Object.prototype.hasOwnProperty.call(blk.branchOverrides, String(ctx.branchId))) {
    const branchText = blk.branchOverrides[String(ctx.branchId)];
    if (branchText === '') return undefined;
    return applyTokens(branchText, ctx.tokens);
  }

  // 3. Shop Profile
  const shopValue = ctx.shop[shopKey];
  if (shopValue !== undefined && shopValue !== '') {
    return applyTokens(String(shopValue), ctx.tokens);
  }

  // 4. Empty - skip block
  return undefined;
}

/**
 * Get the effective text for a block with a custom shop key (for blocks like header_note)
 * that don't have a direct 1:1 mapping to shop profile.
 */
function resolveCustomText(
  ctx: RenderContext,
  blk: Block,
  fallback: string
): string | undefined {
  // 1. Template block override
  if (Object.prototype.hasOwnProperty.call(blk, 'text') && blk.text !== undefined) {
    if (blk.text === '') return undefined;
    return applyTokens(blk.text, ctx.tokens);
  }

  // 2. Branch override
  if (ctx.branchId && blk.branchOverrides && Object.prototype.hasOwnProperty.call(blk.branchOverrides, String(ctx.branchId))) {
    const branchText = blk.branchOverrides[String(ctx.branchId)];
    if (branchText === '') return undefined;
    return applyTokens(branchText, ctx.tokens);
  }

  // 3. Fallback (from settings)
  if (fallback !== '') {
    return applyTokens(fallback, ctx.tokens);
  }

  return undefined;
}

// ============================================================================
// Token Map
// ============================================================================

function buildTokens(ctx: RenderContext): Record<string, string> {
  const { sale, shop, design, documentType } = ctx;
  const { date, time } = fmtDate(sale.created_at, design.global.dateFormat || 'dd/mm/yyyy');
  const balance = Math.max(0, sale.total_amount - sale.paid);
  const prevBalance = (sale.prev_balance ?? 0);
  const newBalance = (sale.new_balance ?? 0);
  const savings = (sale.discount_amount || 0) + (sale.items?.reduce((s, it) => s + (it.discount || 0), 0) || 0);
  const loyaltyEnabled = shop.loyaltyEnabled;
  const pointsPerRupee = shop.pointsPerRupee;
  const loyaltyPoints = loyaltyEnabled ? Math.floor(sale.total_amount * pointsPerRupee) : 0;

  return {
    shop: shop.name,
    address: shop.address,
    phone: shop.phone,
    whatsapp: shop.whatsapp,
    tax_no: shop.taxNo,
    ntn: shop.ntn,
    strn: shop.strn,
    customer: sale.customer_name || 'Walk-in',
    cashier: sale.cashier,
    invoice: sale.invoice_no,
    date,
    time,
    total: moneyWithSymbol(ctx, sale.total_amount),
    paid: moneyWithSymbol(ctx, sale.paid),
    balance: moneyWithSymbol(ctx, balance),
    branch: sale.branch,
    prev_balance: moneyWithSymbol(ctx, prevBalance),
    new_balance: moneyWithSymbol(ctx, newBalance),
    loyalty_points: String(loyaltyPoints),
    savings: moneyWithSymbol(ctx, savings),
    custom1: '',
    custom2: '',
    custom3: '',
  };
}

function moneyWithSymbol(ctx: RenderContext, n: number): string {
  const body = ctx.money(n);
  return ctx.design.global.currencyPosition === 'after'
    ? `${body} ${ctx.currency}`
    : `${ctx.currency} ${body}`;
}

// ============================================================================
// Date Formatting
// ============================================================================

function fmtDate(iso: string, format: string): { date: string; time: string } {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return { date: '', time: '' };
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = String(d.getFullYear());
  const date =
    format === 'MM/DD/YYYY' ? `${mm}/${dd}/${yyyy}` :
    format === 'YYYY-MM-DD' ? `${yyyy}-${mm}-${dd}` :
    `${dd}/${mm}/${yyyy}`;
  let h = d.getHours();
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  const time = `${h}:${String(d.getMinutes()).padStart(2, '0')} ${ampm}`;
  return { date, time };
}

// ============================================================================
// Escape HTML
// ============================================================================

function esc(s: string | null | undefined): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ============================================================================
// Block Renderers
// ============================================================================

function renderLogo(ctx: RenderContext, blk: Block): string {
  const src = blk.src || ctx.shop.logo;
  if (!src) return '';
  const st = blk.style || {};
  const threshold = Number.isFinite(st.threshold) ? Math.max(0, Math.min(100, Number(st.threshold))) : 50;
  const filter = st.grayscale
    ? ` style="filter: grayscale(100%) contrast(${100 + threshold}%);"`
    : '';
  return `<img class="logo" src="${esc(src)}" alt=""${filter} onerror="this.style.display='none'" />`;
}

function renderShopName(ctx: RenderContext): string {
  return `<h1 class="shop-name">${esc(ctx.shop.name)}</h1>`;
}

function renderAddress(ctx: RenderContext, blk: Block): string {
  const text = resolveBlockText(ctx, blk, 'address');
  if (!text) return '';
  // A Shop Profile address is a multi-line textarea. Each non-empty line is its
  // own centred line; blank lines are dropped so an empty value can never leave
  // a gap behind.
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<div class="shop-line">${esc(line)}</div>`)
    .join('');
}

function renderPhoneWhatsApp(ctx: RenderContext, blk: Block): string {
  // A block-level text override replaces the whole line (one phone line, not a
  // duplicated "phone · WhatsApp: phone" pair). Empty string = print nothing.
  const hasOverride = Object.prototype.hasOwnProperty.call(blk, 'text') && blk.text !== undefined;
  if (hasOverride) {
    const t = applyTokens(blk.text ?? '', ctx.tokens);
    return t ? `<div class="shop-line">${esc(t)}</div>` : '';
  }
  // Branch override wins over Shop Profile, same order as resolveBlockText.
  if (ctx.branchId && blk.branchOverrides && Object.prototype.hasOwnProperty.call(blk.branchOverrides, String(ctx.branchId))) {
    const t = applyTokens(blk.branchOverrides[String(ctx.branchId)] ?? '', ctx.tokens);
    return t ? `<div class="shop-line">${esc(t)}</div>` : '';
  }
  const parts: string[] = [];
  if (ctx.shop.phone) parts.push(ctx.shop.phone);
  if (ctx.shop.whatsapp) parts.push(`WhatsApp: ${ctx.shop.whatsapp}`);
  return parts.length ? `<div class="shop-line">${parts.map((p) => esc(p)).join(' &middot; ')}</div>` : '';
}

function renderTaxNo(ctx: RenderContext, blk: Block): string {
  const ntn = resolveBlockText(ctx, blk, 'ntn');
  const strn = resolveBlockText(ctx, blk, 'strn');
  const parts: string[] = [];
  if (ntn) parts.push(`NTN: ${ntn}`);
  if (strn) parts.push(`STRN: ${strn}`);
  return parts.length ? `<div class="shop-line">${esc(parts.join('  |  '))}</div>` : '';
}

function renderHeaderNote(ctx: RenderContext, blk: Block): string {
  const text = resolveCustomText(ctx, blk, ctx.shop.receiptHeaderLines);
  if (!text) return '';
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.length ? lines.map((l) => `<div class="hdr-line">${esc(l)}</div>`).join('') : '';
}

function renderMeta(ctx: RenderContext): string {
  const { sale, metaLabels } = ctx;
  const { date, time } = fmtDate(sale.created_at, ctx.dateFormat);
  const left =
    `<b>${metaLabels.customerLabel}</b><span>${esc(sale.customer_name || 'Walk-in')}</span>` +
    `<b>${metaLabels.invoiceLabel}</b><span class="inv-no">${esc(sale.invoice_no)}</span>` +
    `<b>${metaLabels.dateLabel}</b><span class="meta-dt">${esc(date)} ${esc(time)}</span>` +
    (metaLabels.cashierLabel ? `<b>${metaLabels.cashierLabel}</b><span>${esc(sale.cashier)}</span>` : '');
  return `<div class="meta">${left}</div>`;
}

/**
 * Shared column widths for the items table.
 *
 * 80mm (no discount):  # 6%  Item 34%  Qty 12%  Rate 20%  Amount 28%
 * 58mm:                # 8%  Item 40%  Qty 14%  Rate 19%  Amount 19%
 *
 * Optional columns (unit/tax/disc) take width from the item name, never from
 * the money columns, so a 1,234,567.00 amount can never overlap the rate. When
 * an existing template stores an explicit width it still wins (see
 * `renderItemsTable`), and malformed widths are ignored instead of producing
 * `NaN%`.
 */
function defaultColumnWidths(active: TableColumnKey[], narrow: boolean): Record<TableColumnKey, number> {
  const raw: Record<string, number> = narrow
    ? { no: 8, qty: 14, rate: 19, amt: 19, unit: 8, tax: 8, disc: 8 }
    : { no: 6, qty: 12, rate: 20, amt: 28, unit: 10, tax: 8, disc: 8 };

  const fixed = active.filter((k) => k !== 'name');
  const out = { no: 0, name: 0, unit: 0, qty: 0, rate: 0, disc: 0, tax: 0, amt: 0 } as Record<TableColumnKey, number>;

  let sum = 0;
  for (const k of fixed) {
    out[k] = raw[k] ?? 8;
    sum += out[k];
  }

  // Keep at least 16% for the item name; shrink the numeric columns evenly if
  // a template enables every optional column at once.
  const maxFixed = 84;
  if (sum > maxFixed) {
    const scale = maxFixed / sum;
    sum = 0;
    for (const k of fixed) {
      out[k] = Math.max(4, Math.round(out[k] * scale));
      sum += out[k];
    }
  }

  out.name = Math.max(12, 100 - sum);

  // Absorb integer-rounding drift in the name column so the row is exactly 100%.
  const drift = 100 - (sum + out.name);
  if (drift !== 0) out.name = Math.max(8, out.name + drift);
  return out;
}

function renderItemsTable(ctx: RenderContext): string {
  const { sale, design } = ctx;
  const cols = design.table.columns.filter((c) => c.enabled).map((c) => c.key);
  if (!cols.includes('name')) return '';

  const anyDisc = sale.items.some((it) => it.discount > 0);
  const active = cols.filter((c) => c !== 'disc' || (anyDisc && !ctx.narrow));

  // Qty is part of the printed contract (the customer must always see how much
  // was bought) even if an old template saved it disabled.
  if (!active.includes('qty')) {
    const at = active.indexOf('name');
    active.splice(at >= 0 ? at + 1 : active.length, 0, 'qty');
  }

  const head: Record<TableColumnKey, string> = {
    no: ctx.columnLabels.no || DEFAULT_TABLE_COLUMN_LABELS.no,
    name: ctx.columnLabels.name || DEFAULT_TABLE_COLUMN_LABELS.name,
    unit: ctx.columnLabels.unit || DEFAULT_TABLE_COLUMN_LABELS.unit,
    qty: ctx.columnLabels.qty || DEFAULT_TABLE_COLUMN_LABELS.qty,
    rate: ctx.columnLabels.rate || DEFAULT_TABLE_COLUMN_LABELS.rate,
    disc: ctx.columnLabels.disc || DEFAULT_TABLE_COLUMN_LABELS.disc,
    tax: ctx.columnLabels.tax || DEFAULT_TABLE_COLUMN_LABELS.tax,
    amt: ctx.columnLabels.amt || DEFAULT_TABLE_COLUMN_LABELS.amt,
  };

  // Group columns are all except 'name' (which spans multiple columns)
  // The 'no' column is separate, so group = active excluding 'name'
  const group = active.filter((c) => c !== 'name');

  const fallbackWidths = defaultColumnWidths(active, ctx.narrow);
  const colgroup = active
    .map((c) => {
      const cfg = design.table.columns.find((x) => x.key === c);
      const explicit = cfg?.width ? Number(String(cfg.width).replace('%', '')) : NaN;
      const width = Number.isFinite(explicit) && explicit > 0 ? explicit : fallbackWidths[c];
      return `<col class="c-${c}" width="${width}%">`;
    })
    .join('');

  const headRow = design.table.showHeader
    ? `<thead><tr>${active.map((c) => `<th class="${c === 'name' ? '' : 'r'}">${head[c]}</th>`).join('')}</tr></thead>`
    : '';

  const cellsFor = (it: SaleData['items'][number]): string =>
    active
      .filter((c) => c !== 'name')
      .map((c) => {
        if (c === 'no') return `<td class="r no"></td>`; // Empty cell for serial number in vals row
        if (c === 'unit') return `<td class="r unit-c">${esc(it.unit_name || '')}</td>`;
        if (c === 'qty') {
          const q = it.unit_name && it.display_qty != null ? it.display_qty : it.qty;
          return `<td class="r qty">${esc(String(q))}</td>`;
        }
        if (c === 'rate') {
          const t = ctx.money(it.unit_price);
          return `<td class="r rate${numCls(t)}">${t}</td>`;
        }
        if (c === 'disc') {
          const t = ctx.money(it.discount);
          return `<td class="r disc${numCls(t)}">${it.discount ? t : ''}</td>`;
        }
        if (c === 'tax') return `<td class="r tax">${it.tax_rate ? `${it.tax_rate}%` : ''}</td>`;
        const t = ctx.money(it.line_total);
        return `<td class="r amt${numCls(t)}">${t}</td>`;
      })
      .join('');

  const rows = sale.items
    .map((it, i) => {
      const unitUnder =
        it.unit_name && it.unit_name.toLowerCase() !== 'piece' ? `<div class="unit">${esc(it.unit_name)}</div>` : '';
      const noCell = active.includes('no') ? `<td class="r no">${i + 1}</td>` : '';
      const nameCell = `<td class="name" colspan="${group.length}">${esc(it.product_name)}${unitUnder}</td>`;
      return `<tr class="item-row">${noCell}${nameCell}</tr><tr class="item-vals">${cellsFor(it)}</tr>`;
    })
    .join('');

  const count = sale.items.length;
  const qty = sale.items.reduce(
    (sum, it) => sum + (it.display_qty != null && it.unit_name ? it.display_qty : it.qty),
    0
  );

  const summary = ctx.shop.receiptShowItemsSummary === false
    ? ''
    : `<div class="items-summary">Items: ${count}, Qty: ${Number.isInteger(qty) ? qty : qty.toFixed(3)}</div>`;

  return `<table class="items">${colgroup ? `<colgroup>${colgroup}</colgroup>` : ''}${headRow}<tbody>${rows}</tbody></table>${summary}`;
}

/**
 * Thermal receipt item list — TWO lines per item, the reference layout:
 *   1. `n. name` (wraps)
 *   2. `qty unit × rate [− disc] [+ tax%]` left, line amount right
 *
 * A flex row (not a fixed table) is what makes a column collision impossible:
 * the left cell shrinks and wraps (`min-width:0`), the right cell never wraps
 * (`flex:none`). This is the ONLY fix for the "PARTICULARSTY" overprint and
 * the merged `1 2,100.002,100.00` rate/amount values.
 *
 * Sheet documents (A4/A5 invoices, purchase orders) keep the table renderer —
 * only roll receipts use this layout.
 */
function renderItemsFlex(ctx: RenderContext): string {
  const { sale, design } = ctx;
  const cols = design.table.columns.filter((c) => c.enabled).map((c) => c.key);
  if (!cols.includes('name')) return '';

  const showNo = cols.includes('no');
  // Per-line tokens live in the second (qty × rate) line, never in the header:
  // the reference header is the compact `ITEM / QTY × RATE = AMOUNT` and the
  // long "PARTICULARS" word is what wrapped into "PARTIC / ULARS" on 80mm.
  const showDisc = cols.includes('disc');
  const showTax = cols.includes('tax');

  const lbl = (k: TableColumnKey, dflt: string): string => ctx.columnLabels[k] || dflt;
  const rawName = lbl('name', 'Item');
  const nameLabel = rawName.trim().toUpperCase() === 'PARTICULARS' ? 'Item' : rawName;
  const headLeft = `${showNo ? `${lbl('no', '#')} ` : ''}${nameLabel}`;
  const headRight = `${lbl('qty', 'Qty')} × ${lbl('rate', 'Rate')} = ${lbl('amt', 'Amount')}`;

  const head = design.table.showHeader
    ? `<div class="row items-hd"><span>${esc(headLeft)}</span><span>${esc(headRight)}</span></div>`
    : '';

  const rows = sale.items
    .map((it, i) => {
      const useUnit = !!it.unit_name && it.unit_name.toLowerCase() !== 'piece';
      const qty = it.unit_name && it.display_qty != null ? it.display_qty : it.qty;
      const qtyText = `${qty}${useUnit ? ` ${it.unit_name}` : ''}`;
      const disc = cols.includes('disc') && it.discount > 0 ? ` − ${ctx.money(it.discount)}` : '';
      const tax = cols.includes('tax') && Number(it.tax_rate || 0) > 0 ? ` + ${it.tax_rate}%` : '';
      const promo = it.promo_name ? `<div class="unit">${esc(it.promo_name)}</div>` : '';
      return (
        `<div class="item">` +
        `<div class="item-name">${showNo ? `${i + 1}. ` : ''}${esc(it.product_name)}</div>` +
        `<div class="row item-sub"><span>${esc(qtyText)} × ${ctx.money(it.unit_price)}${disc}${tax}</span>` +
        `<span class="item-amt">${ctx.money(it.line_total)}</span></div>` +
        promo +
        `</div>`
      );
    })
    .join('');

  const count = sale.items.length;
  const qty = sale.items.reduce(
    (sum, it) => sum + (it.display_qty != null && it.unit_name ? it.display_qty : it.qty),
    0
  );
  const summary =
    ctx.shop.receiptShowItemsSummary === false
      ? ''
      : `<div class="row items-summary"><span>Items: ${count}, Qty: ${Number.isInteger(qty) ? qty : qty.toFixed(3)}</span></div>`;

  return `<div class="items">${head}${rows}${summary}</div>`;
}

function numCls(t: string): string {
  return t.length > 7 ? ' lg' : '';
}

/** Same shrink rule for a plain money value (no currency symbol). */
function numClsPlain(t: string): string {
  return t.length > 10 ? ' lg' : '';
}

function renderTotals(ctx: RenderContext): string {
  const { sale, design, metaLabels } = ctx;
  const receipt = ctx.documentType === 'receipt';
  const money = (n: number) => ctx.money(n);
  const cell = (n: number) => `<td class="r${numClsPlain(money(n))}">${money(n)}</td>`;
  const rows: string[] = [`<tr><td>${metaLabels.subtotal}</td>${cell(sale.subtotal)}</tr>`];

  // A receipt always shows Discount and Tax (0.00 included) so the customer can
  // see the whole calculation; sheet documents keep the old conditional rows.
  const disc = Number(sale.discount_amount || 0);
  const showDisc = receipt || (design.table.columns.some((c) => c.key === 'disc' && c.enabled) && disc !== 0);
  if (showDisc) {
    const t = disc > 0 ? '-' + money(disc) : money(disc);
    rows.push(`<tr><td>${metaLabels.discount}</td><td class="r${numClsPlain(t)}">${t}</td></tr>`);
  }
  if (ctx.shop.showTaxOnReceipt !== false && (receipt || sale.tax_amount > 0)) {
    rows.push(`<tr><td>${metaLabels.tax}</td>${cell(sale.tax_amount)}</tr>`);
  }
  if (sale.service_charge > 0) rows.push(`<tr><td>${metaLabels.serviceCharge}</td>${cell(sale.service_charge)}</tr>`);
  if (sale.freight > 0) rows.push(`<tr><td>${metaLabels.freight}</td>${cell(sale.freight)}</tr>`);
  rows.push(`<tr class="net"><td>${metaLabels.netTotal}</td><td class="r${numCls(moneyWithSymbol(ctx, sale.total_amount))}">${moneyWithSymbol(ctx, sale.total_amount)}</td></tr>`);
  return `<table class="totals">${rows.join('')}</table>`;
}

function renderPayment(ctx: RenderContext): string {
  const { sale, metaLabels } = ctx;
  const receipt = ctx.documentType === 'receipt';
  const paid = sale.paid;
  const change = Math.max(0, paid - sale.total_amount);
  const balance = Math.max(0, sale.total_amount - paid);
  const rows: string[] = [];
  const cell = (label: string, n: number) => {
    const t = ctx.money(n);
    return `<tr><td class="pm">${label}</td><td class="r${numClsPlain(t)}">${t}</td></tr>`;
  };

  // A receipt always shows Paid + Balance (0.00 included); other documents keep
  // the old "only when non-zero" behaviour.
  if (receipt || paid !== 0) rows.push(cell(metaLabels.paid, paid));
  if (change > 0) rows.push(cell(metaLabels.change, change));
  if (receipt || balance > 0) rows.push(cell(metaLabels.balance, balance));
  if (sale.returned_amount > 0) rows.push(cell(metaLabels.return, sale.returned_amount));
  if (ctx.shop.receiptShowPaymentMethod !== false) {
    for (const p of sale.payments) {
      rows.push(cell(esc(String(p.mode).toUpperCase()), p.amount));
    }
  }
  return rows.length ? `<table class="pay">${rows.join('')}</table>` : '';
}

function renderQr(ctx: RenderContext, blk: Block): string {
  return ctx.assets[blk.id] ? `<img class="blk-image" src="${ctx.assets[blk.id]}" alt="" />` : '';
}

function renderFooterNote1(ctx: RenderContext, blk: Block): string {
  const text = resolveBlockText(ctx, blk, 'receiptTermsText');
  if (!text) return '';
  return `<div class="foot-note">${esc(text).replace(/\n/g, '<br />')}</div>`;
}

function renderFooterNote2(ctx: RenderContext, blk: Block): string {
  // Footer message (receipt_footer_text). Empty = print nothing, no default.
  const text = resolveBlockText(ctx, blk, 'receiptFooterText');
  if (!text) return '';
  return `<div class="foot-msg">${esc(text)}</div>`;
}

function renderSoftwareCredit(ctx: RenderContext, blk: Block): string {
  if (ctx.shop.receiptShowSoftwareCredit === false) return '';
  const text = resolveBlockText(ctx, blk, 'receiptSoftwareBy');
  if (!text) return '';
  return `<div class="foot-sw">${esc(text)}</div>`;
}

function renderReturnBanner(ctx: RenderContext, blk: Block): string {
  const { sale, metaLabels } = ctx;
  if (sale.status === 'returned' || sale.total_amount < 0) {
    return `<div class="return-banner">${metaLabels.return}</div>`;
  }
  return '';
}

function renderLoyalty(ctx: RenderContext, blk: Block): string {
  const { sale, shop, tokens } = ctx;
  if (!shop.loyaltyEnabled) return '';
  const pointsPerRupee = shop.pointsPerRupee;
  const points = Math.floor(sale.total_amount * pointsPerRupee);
  if (points === 0) return '';
  const text = applyTokens(blk.text || '', tokens);
  return text ? `<div class="blk-loyalty">${esc(text)}</div>` : '';
}

function renderSavings(ctx: RenderContext, blk: Block): string {
  const { sale, tokens } = ctx;
  const savings = (sale.discount_amount || 0) + (sale.items?.reduce((s, it) => s + (it.discount || 0), 0) || 0);
  if (savings <= 0) return '';
  const text = applyTokens(blk.text || '', tokens);
  return text ? `<div class="blk-savings">${esc(text)}</div>` : '';
}

function renderReturnPolicy(ctx: RenderContext, blk: Block): string {
  const { tokens } = ctx;
  const text = applyTokens(blk.text || '', tokens);
  if (!text) return '';
  return `<div class="blk-return-policy">${esc(text).replace(/\n/g, '<br />')}</div>`;
}

function renderThankYou(ctx: RenderContext, blk: Block): string {
  const { tokens } = ctx;
  const text = applyTokens(blk.text || '', tokens);
  return text ? `<div class="blk-thank-you">${esc(text)}</div>` : '';
}

function renderFbrQr(ctx: RenderContext, blk: Block): string {
  if (!ctx.sheet) return '';
  return ctx.assets[blk.id] ? `<img class="blk-image" src="${ctx.assets[blk.id]}" alt="FBR e-Invoice QR" />` : '';
}

function renderBanner(ctx: RenderContext, blk: Block): string {
  const { tokens } = ctx;
  const text = applyTokens(blk.text || '', tokens);
  return text ? `<div class="banner">${esc(text)}</div>` : '';
}

function renderText(ctx: RenderContext, blk: Block): string {
  const { tokens } = ctx;
  return blk.text
    ? `<div class="blk-text">${esc(applyTokens(blk.text, tokens)).replace(/\n/g, '<br />')}</div>`
    : '';
}

function renderTwoCol(ctx: RenderContext, blk: Block): string {
  const { tokens } = ctx;
  return `<table class="two-col"><tr><td>${esc(applyTokens(blk.label || '', tokens))}</td><td class="r">${esc(
    applyTokens(blk.value || '', tokens)
  )}</td></tr></table>`;
}

function renderDivider(ctx: RenderContext, blk: Block): string {
  const v = blk.variant || 'solid';
  if (v === 'blank') return `<div class="spacer" style="height:1.5mm"></div>`;
  if (v === 'double') return `<div class="div-double"></div>`;
  if (v === 'dashed') return `<div class="line"></div>`;
  return `<div class="div-solid"></div>`;
}

function renderImage(ctx: RenderContext, blk: Block): string {
  return blk.src ? `<img class="blk-image" src="${esc(blk.src)}" alt="" onerror="this.style.display='none'" />` : '';
}

function renderBarcode(ctx: RenderContext, blk: Block): string {
  return ctx.assets[blk.id] ? `<img class="blk-image" src="${ctx.assets[blk.id]}" alt="" />` : '';
}

function renderSpacer(ctx: RenderContext, blk: Block): string {
  return `<div class="spacer" style="height:${Number(blk.heightMm ?? 3)}mm"></div>`;
}

// ============================================================================
// Main Render Function
// ============================================================================

/**
 * Renders a single block based on its type.
 * Returns empty string if block should be skipped (no content).
 */
function renderBlock(ctx: RenderContext, blk: Block): string {
  if (!blk.enabled) return '';

  let inner = '';

  switch (blk.type) {
    case 'logo':
      inner = renderLogo(ctx, blk);
      break;
    case 'shop_name':
      inner = renderShopName(ctx);
      break;
    case 'address':
      inner = renderAddress(ctx, blk);
      break;
    case 'phone_whatsapp':
      inner = renderPhoneWhatsApp(ctx, blk);
      break;
    case 'tax_no':
      inner = renderTaxNo(ctx, blk);
      break;
    case 'header_note':
      inner = renderHeaderNote(ctx, blk);
      break;
    case 'meta':
      inner = renderMeta(ctx);
      break;
    case 'items_table':
      // Roll receipts use the reference 2-line flex list (no fixed columns to
      // collide); sheet documents keep the table layout.
      inner = ctx.documentType === 'receipt' && !ctx.sheet ? renderItemsFlex(ctx) : renderItemsTable(ctx);
      break;
    case 'totals':
      inner = renderTotals(ctx);
      break;
    case 'payment':
      inner = renderPayment(ctx);
      break;
    case 'qr':
      inner = renderQr(ctx, blk);
      break;
    case 'footer_note_1':
      inner = renderFooterNote1(ctx, blk);
      break;
    case 'footer_note_2':
      inner = renderFooterNote2(ctx, blk);
      break;
    case 'software_credit':
      inner = renderSoftwareCredit(ctx, blk);
      break;
    case 'return_banner':
      inner = renderReturnBanner(ctx, blk);
      break;
    case 'loyalty':
      inner = renderLoyalty(ctx, blk);
      break;
    case 'savings':
      inner = renderSavings(ctx, blk);
      break;
    case 'return_policy':
      inner = renderReturnPolicy(ctx, blk);
      break;
    case 'thank_you':
      inner = renderThankYou(ctx, blk);
      break;
    case 'fbr_qr':
      inner = renderFbrQr(ctx, blk);
      break;
    case 'banner':
      inner = renderBanner(ctx, blk);
      break;
    case 'text':
      inner = renderText(ctx, blk);
      break;
    case 'two_col':
      inner = renderTwoCol(ctx, blk);
      break;
    case 'divider':
      inner = renderDivider(ctx, blk);
      break;
    case 'image':
      inner = renderImage(ctx, blk);
      break;
    case 'barcode':
      inner = renderBarcode(ctx, blk);
      break;
    case 'spacer':
      inner = renderSpacer(ctx, blk);
      break;
    default:
      return '';
  }

  if (!inner) return '';

  const css = blockStyleCss(blk.style);
  return `<div class="blk"${css ? ` style="${css}"` : ''}>${inner}</div>`;
}

/**
 * Build CSS for the document
 */
function buildCss(ctx: RenderContext): string {
  const base = Number(ctx.design.global.baseFontSizePx || 13);
  const sz = (n: number) => (ctx.narrow ? n - 2 : n);
  const body = sz(base);
  const margin = ctx.design.global.marginMm ?? (ctx.sheet ? 8 : 4);
  const pageRule = ctx.sheet
    ? `@page { size: ${ctx.paperWidthMm}mm ${ctx.paperHeightMm}mm; margin: ${margin}mm; }`
    : `@page { size: ${ctx.paperWidthMm}mm auto; margin: 0; }`;
  const bodyRule = ctx.sheet
    ? `width: ${ctx.contentMm}mm; margin: 0 auto; padding: 0;`
    : `width: ${ctx.contentMm}mm; margin: 0 auto; padding: 1mm ${margin}mm 1.5mm;`;

  return `
${ctx.urduFontUrl ? `@font-face { font-family: 'Noto Nastaliq Urdu'; src: url('${ctx.urduFontUrl}') format('truetype'); font-weight: 100 900; font-style: normal; font-display: block; }` : ''}
${pageRule}
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: #fff; }
body {
  ${bodyRule}
  font-family: Arial, Tahoma, 'Noto Nastaliq Urdu', 'Jameel Noori Nastaleeq', 'Urdu Typesetting', sans-serif;
  color: #000; line-height: 1.3;
  -webkit-print-color-adjust: exact; print-color-adjust: exact;
}
.logo { max-width: 60mm; max-height: ${ctx.shop.logoMaxHeightPx || 64}px; display: block; margin: 0 auto 1mm; object-fit: contain; }
.shop-name { font-size: ${sz(22)}px; font-weight: 800; text-align: center; line-height: 1.15; margin: 0 0 0.6mm; overflow-wrap: anywhere; }
.shop-line { text-align: center; font-size: ${sz(14)}px; font-weight: 700; line-height: 1.3; overflow-wrap: anywhere; }
.hdr-line { text-align: center; font-size: ${sz(14)}px; font-weight: 700; line-height: 1.3; overflow-wrap: anywhere; margin-top: 0.3mm; }
.banner, .return-banner { text-align: center; font-size: ${sz(16)}px; font-weight: 900; letter-spacing: 0.4px; border: 0.4mm solid #000; padding: 0.6mm 0; margin: 1mm 0 0.4mm; text-transform: uppercase; }
.duplicate-banner { text-align: center; font-size: ${sz(14)}px; font-weight: 900; letter-spacing: 1px; border: 0.4mm dashed #000; padding: 0.6mm 0; margin: 0.4mm 0; }
.line { border-top: 0.3mm dashed #000; margin: 1mm 0; }
.div-solid { border-top: 0.4mm solid #000; margin: 1mm 0; }
.div-double { border-top: 0.3mm solid #000; border-bottom: 0.3mm solid #000; height: 0.7mm; margin: 1mm 0; }
.meta { display: grid; grid-template-columns: auto 1fr; gap: 1px 3mm; }
.meta b { font-weight: 700; font-size: ${body}px; }
.meta span { text-align: right; overflow-wrap: anywhere; word-break: break-all; font-size: ${body}px; font-weight: 700; }
.mrow { font-size: ${body}px; font-weight: 700; line-height: 1.35; overflow-wrap: anywhere; }
.mrow .mlbl { font-weight: 800; }
.inv-no { font-size: ${body}px; font-weight: 800; text-align: right; overflow-wrap: anywhere; word-break: break-all; max-width: 100%; }
.meta-dt { font-size: ${ctx.narrow ? sz(11) : body}px; overflow-wrap: anywhere; word-break: break-all; }
.items-summary { font-size: ${body}px; font-weight: 700; text-align: right; margin-top: 0.5mm; }
/* Receipt item list — flex rows. The left side shrinks/wraps, the right side
   never wraps, so a long name or a large amount can never collide. */
.row { display: flex; justify-content: space-between; gap: 3mm; align-items: baseline; }
.row > *:first-child { min-width: 0; overflow-wrap: anywhere; }
.row > *:last-child { white-space: nowrap; text-align: right; flex: none; }
.items { margin: 0.8mm 0; font-variant-numeric: tabular-nums; }
.items-hd { font-size: ${sz(11)}px; font-weight: 800; text-transform: uppercase; border-top: 0.4mm solid #000; border-bottom: 0.3mm solid #000; padding: 0.4mm 0; margin-bottom: 0.4mm; }
.item { padding: 0.6mm 0; }
.item-name { font-size: ${Number(ctx.design.table.fontSizePx || base)}px; font-weight: ${ctx.design.table.boldItemNames ? 700 : 400}; line-height: 1.3; overflow-wrap: anywhere; word-break: break-word; }
.item-sub { font-size: ${sz(11)}px; font-weight: 700; line-height: 1.35; }
.item-amt { font-weight: 800; }
.items-summary { justify-content: flex-end; }
${ctx.design.table.rowSeparators ? '.item { border-bottom: 0.2mm dashed #000; }' : ''}
table.items { width: 100%; table-layout: fixed; border-collapse: collapse; margin: 0.8mm 0; font-variant-numeric: tabular-nums; }
table.items thead th { font-size: ${sz(12)}px; font-weight: 800; text-align: left; text-transform: uppercase; padding: 0.4mm 0.3mm; border-top: 0.4mm solid #000; border-bottom: 0.3mm solid #000; }
table.items th.r, table.items td.r { text-align: right; }
table.items td { font-size: ${Number(ctx.design.table.fontSizePx || base)}px; font-weight: ${ctx.design.table.boldItemNames ? 700 : 400}; vertical-align: top; padding: 0.4mm 0.3mm; line-height: 1.3; }
td.name { overflow-wrap: anywhere; word-break: break-word; }
td.qty, td.rate, td.disc, td.tax, td.amt, td.unit-c { white-space: nowrap; font-variant-numeric: tabular-nums; }
tr.item-vals td { padding-top: 0; }
tr.item-row td { padding-bottom: 0; }
td.amt, td.no { font-weight: 800; }
td.lg { font-size: ${sz(10)}px; }
.unit { font-size: ${sz(10)}px; font-weight: 700; }
${ctx.design.table.rowSeparators ? 'tr.item-vals td { border-bottom: 0.2mm dashed #000; }' : ''}
table.pay { width: 100%; border-collapse: collapse; margin-top: 0.8mm; }
table.totals { width: 100%; border-collapse: collapse; }
table.pay td { font-size: ${body}px; font-weight: 700; padding: 0.25mm 0; }
table.pay td.r { text-align: right; white-space: nowrap; font-weight: 800; padding-left: 2mm; }
table.totals td { font-size: ${body}px; font-weight: 700; padding: 0.3mm 0; }
table.totals td.r { text-align: right; white-space: nowrap; font-weight: 800; padding-left: 2mm; }
/* A long label (UDHAAR/BALANCE) may break instead of pushing the amount off
   the roll; the amount cell itself always stays on one line. */
table.pay td:first-child, table.totals td:first-child { overflow-wrap: anywhere; }
table.totals tr.net td { font-size: ${sz(17)}px; font-weight: 900; border-top: 0.5mm solid #000; padding-top: 0.6mm; }
table.totals tr.net td.lg { font-size: ${sz(12)}px; }
.two-col { width: 100%; border-collapse: collapse; font-size: ${body}px; font-weight: 700; }
.two-col td.r { text-align: right; white-space: nowrap; padding-left: 2mm; }
.blk-text, .foot-note { font-size: ${sz(11)}px; font-weight: 700; line-height: 1.35; overflow-wrap: anywhere; text-align: center; }
.foot-msg { font-size: ${sz(13)}px; font-weight: 800; text-align: center; }
.foot-sw { font-size: ${sz(11)}px; font-weight: 700; text-align: center; line-height: 1.3; margin-top: 0.8mm; }
// Phase 5 new blocks
.blk-loyalty { font-size: ${sz(13)}px; font-weight: 800; text-align: center; color: #000; margin: 1mm 0; padding: 0.8mm 0; border-top: 0.3mm dashed #000; border-bottom: 0.3mm dashed #000; }
.blk-savings { font-size: ${sz(13)}px; font-weight: 800; text-align: center; color: #006600; margin: 1mm 0; }
.blk-return-policy { font-size: ${sz(11)}px; font-weight: 700; text-align: center; line-height: 1.4; margin: 1mm 0; padding: 0.5mm 0; border-top: 0.3mm dashed #000; }
.blk-thank-you { font-size: ${sz(14)}px; font-weight: 800; text-align: center; margin: 1mm 0; padding: 1mm 0; border-top: 0.4mm solid #000; }
.blk-image { max-width: 100%; max-height: 30mm; display: block; margin: 0 auto; object-fit: contain; }
.spacer { display: block; }
.render-debug { margin-top: 2mm; padding-top: 0.6mm; border-top: 0.2mm dashed #888; font-size: 7px; line-height: 1.2; text-align: center; color: #555; word-break: break-all; }
[dir="rtl"] { font-family: ${esc(ctx.urduFontFamily || '')}, Arial, sans-serif; direction: rtl; }
`;
}

/**
 * Dev-only provenance line. Enabled with `POS_DEBUG_RENDER=1`; never rendered
 * in a normal run, so it cannot reach a customer's receipt. Shows which
 * renderer produced the document, the template/paper and where the address came
 * from (template override → branch override → Shop Profile → empty).
 */
function renderDebugFooter(ctx: RenderContext, templateId: string): string {
  if (process.env.POS_DEBUG_RENDER !== '1') return '';

  const addressBlock = ctx.design.sections.find((b) => b.type === 'address' && b.enabled);
  let source = ctx.shop.address !== '' ? 'profile' : 'empty';
  if (addressBlock) {
    if (Object.prototype.hasOwnProperty.call(addressBlock, 'text') && addressBlock.text !== undefined) {
      source = addressBlock.text === '' ? 'template(empty)' : 'template';
    } else if (
      ctx.branchId &&
      addressBlock.branchOverrides &&
      Object.prototype.hasOwnProperty.call(addressBlock.branchOverrides, String(ctx.branchId))
    ) {
      source = addressBlock.branchOverrides[String(ctx.branchId)] === '' ? 'branch(empty)' : 'branch';
    }
  }

  return (
    `<div class="render-debug">` +
    `renderer=renderDocument doc=${esc(ctx.documentType)} paper=${esc(String(ctx.paper))} ` +
    `template=${esc(templateId)} address=${esc(source)}` +
    `</div>`
  );
}

/**
 * Main entry point: renders a document to HTML string.
 * This is the ONE renderer used by ALL outputs (preview, print, designer, etc.)
 *
 * @param docType - Document type (receipt, invoice, etc.)
 * @param sale - Sale data
 * @param design - Document design (template)
 * @param shop - Shop profile from settings
 * @param options - Additional options (paper, branchId, assets, duplicate)
 */
export function renderDocument(
  docType: DocumentType,
  sale: SaleData,
  design: DocumentDesign,
  shop: ShopProfile,
  options: {
    paper?: DocumentPaper;
    branchId?: string | number | null;
    assets?: Record<string, string>;
    duplicate?: boolean;
    /**
     * The "AMENDED" marker for a bill that has been amended (e.g.
     * "AMENDED (1 amendment)"). It is printed ABOVE the duplicate stamp, so a
     * reprinted amended bill says both things on the paper.
     */
    amendmentLabel?: string | null;
    /** Template id, only used by the dev-only provenance footer. */
    templateId?: string;
    /** Optional URL to an embedded Urdu font; when supplied an @font-face rule is
     *  prepended to the document's CSS so Urdu joins offline. */
    urduFontUrl?: string;
  } = {}
): string {
  const paper = options.paper || (design.paper as DocumentPaper);
  const sheet = paper === 'a4' || paper === 'a5';
  const narrow = paper === 'thermal58';
  const spec = { thermal80: 80, thermal58: 58, a4: 210, a5: 148 } as Record<DocumentPaper, number>;
  // A ROLL's page width is a physical fact (the paper loaded in the printer).
  // A stale saved design that still carries `paperWidthMm: 210` from an A4
  // template must never turn an 80mm receipt into a full A4 page — the browser
  // then prints a whole sheet, which is exactly the reported bug. Sheet media
  // keeps its own fixed width.
  const widthMm = spec[paper];
  const heightMm = paper === 'a4' ? 297 : paper === 'a5' ? 210 : 0;
  const margin = design.global.marginMm ?? (sheet ? 8 : 4);
  const contentMm = sheet ? widthMm - 2 * margin : paper === 'thermal58' ? 48 : 72;

  // Build context
  const dateFormat = design.global.dateFormat || 'dd/mm/yyyy';
  const metaLabels: Record<string, string> = {
    customerLabel: design.global.metaLabels?.customerLabel ?? DEFAULT_META_LABELS.customerLabel,
    cashierLabel: design.global.metaLabels?.cashierLabel ?? DEFAULT_META_LABELS.cashierLabel,
    dateLabel: design.global.metaLabels?.dateLabel ?? DEFAULT_META_LABELS.dateLabel,
    timeLabel: design.global.metaLabels?.timeLabel ?? DEFAULT_META_LABELS.timeLabel,
    invoiceLabel: design.global.metaLabels?.invoiceLabel ?? DEFAULT_META_LABELS.invoiceLabel,
    subtotal: design.global.metaLabels?.subtotal ?? DEFAULT_META_LABELS.subtotal,
    discount: design.global.metaLabels?.discount ?? DEFAULT_META_LABELS.discount,
    tax: design.global.metaLabels?.tax ?? DEFAULT_META_LABELS.tax,
    serviceCharge: design.global.metaLabels?.serviceCharge ?? DEFAULT_META_LABELS.serviceCharge,
    freight: design.global.metaLabels?.freight ?? DEFAULT_META_LABELS.freight,
    netTotal: design.global.metaLabels?.netTotal ?? DEFAULT_META_LABELS.netTotal,
    paid: design.global.metaLabels?.paid ?? DEFAULT_META_LABELS.paid,
    change: design.global.metaLabels?.change ?? DEFAULT_META_LABELS.change,
    balance: design.global.metaLabels?.balance ?? DEFAULT_META_LABELS.balance,
    return: design.global.metaLabels?.return ?? DEFAULT_META_LABELS.return,
  };
  // Roll documents keep the shipped name-column wording: "PARTICULARS" on 80mm
  // and "ITEM" on the narrow 58mm roll. Resolved HERE (one place) so a template
  // that explicitly sets its own label always wins.
  const isRollDoc = docType === 'receipt' || docType === 'return' || docType === 'credit_slip';
  const defaultNameLabel = isRollDoc ? (narrow ? 'ITEM' : 'PARTICULARS') : DEFAULT_TABLE_COLUMN_LABELS.name;
  const columnLabels: Record<string, string> = {
    no: design.global.columnLabels?.no ?? DEFAULT_TABLE_COLUMN_LABELS.no,
    name: design.global.columnLabels?.name ?? defaultNameLabel,
    unit: design.global.columnLabels?.unit ?? DEFAULT_TABLE_COLUMN_LABELS.unit,
    qty: design.global.columnLabels?.qty ?? DEFAULT_TABLE_COLUMN_LABELS.qty,
    rate: design.global.columnLabels?.rate ?? DEFAULT_TABLE_COLUMN_LABELS.rate,
    disc: design.global.columnLabels?.disc ?? DEFAULT_TABLE_COLUMN_LABELS.disc,
    tax: design.global.columnLabels?.tax ?? DEFAULT_TABLE_COLUMN_LABELS.tax,
    amt: design.global.columnLabels?.amt ?? DEFAULT_TABLE_COLUMN_LABELS.amt,
  };

  const ctx: RenderContext = {
    sale,
    shop,
    design,
    paper,
    documentType: docType,
    branchId: options.branchId,
    assets: options.assets || {},
    duplicate: options.duplicate || false,
    money: makePlainMoney(design.global),
    currency: design.global.currencySymbol || shop.currency || 'Rs',
    narrow,
    sheet,
    paperWidthMm: widthMm,
    paperHeightMm: heightMm,
    contentMm,
    dateFormat,
    metaLabels,
    columnLabels,
    // Placeholder: token values need the full context (the previous version
    // called buildTokens({}) here, which crashed on every render).
    tokens: {},
    urduFontFamily: design.global.urduFontFamily || '',
    urduFontUrl: options.urduFontUrl,
  };
  // Now that the context exists, build the token map from it.
  ctx.tokens = buildTokens(ctx);

  const body = ctx.design.sections
    .filter((b) => b.enabled)
    .map((blk) => renderBlock(ctx, blk))
    .filter(Boolean)
    .join('\n');

  // Reprint stamp always sits at the very top; the amended marker sits right
  // above it so a reprinted amended bill says both things on the paper.
  const amendmentStamp = options.amendmentLabel
    ? `<div class="blk"><div class="duplicate-banner">${esc(options.amendmentLabel)}</div></div>\n`
    : '';
  const stamp = ctx.duplicate ? '<div class="blk"><div class="duplicate-banner">DUPLICATE COPY</div></div>\n' : '';
  const debug = renderDebugFooter(ctx, options.templateId || 'built-in');
  // Mandatory brand line — ALWAYS rendered for receipts, no setting/toggle/role
  // may hide it. Sanitizes any hostile CSS by using a dedicated class.
  const brandLine = ctx.documentType === 'receipt'
    ? `<div class="blk"><div class="foot-sw" style="margin-top:1.5mm;font-size:10px;letter-spacing:.2px;overflow-wrap:anywhere;text-align:center;">Powered by <b>${esc(RECEIPT_BRAND_NAME)}</b></div></div>\n`
    : '';

  return `<!doctype html>
<html><head><meta charset="utf-8" /><title>${docType}</title><style>${buildCss(ctx)}</style></head>
<body>${amendmentStamp}${stamp}${body}${brandLine}${debug}</body></html>`;
}

/** Money formatter without currency symbol (for table cells) */
function makePlainMoney(g: GlobalOptions): (n: number) => string {
  const decimalsRaw = Number(g.decimals);
  const decimals = Number.isFinite(decimalsRaw) ? Math.max(0, Math.min(4, Math.trunc(decimalsRaw))) : 2;
  const thousand = g.thousandSeparator !== false;
  return (n: number) => {
    const v = Number(n || 0);
    if (!thousand) return v.toFixed(decimals);
    return v.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  };
}