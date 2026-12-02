/**
 * Kitchen Order Ticket (KOT) printing — Phase J.
 *
 * A KOT is a THIN ticket for the kitchen: the lines of a table order, the
 * modifiers ("no onion") and nothing else — no prices, no money. It prints on
 * its own printer slot (`kitchen_printer`), so the kitchen printer never
 * mixes with the till's receipt roll.
 *
 * The HTML is built in the main process (the renderer cannot print), and the
 * job goes through the ONE print engine (`printService`), so the printer
 * policy (auto / silent / dialog) is the shop's normal one.
 */
import { logActivity } from './activity';
import { logError } from '../logger';
import { getSessionUserId } from './auth';
import { printDocument, getConfiguredPaper } from './printService';
import type { PaperKind } from './printService';
import { esc } from './printDocs';
import { defaultKotTemplate, getKotTemplate, getTableOrder, getTableOrderItems } from './restaurant';
import type { KotTemplateRow, TableOrderRow, TableOrderItemRow } from '../../shared/types';

/** The paper the kitchen printer has loaded (the till's receipt paper by default). */
export function kotPaper(): PaperKind {
  const configured = getConfiguredPaper('receipt');
  if (configured === 'thermal58' || configured === 'thermal80') return configured;
  return 'thermal80';
}

function orderTime(order: TableOrderRow): string {
  const raw = String(order.created_at ?? '');
  const parsed = new Date(raw.includes('T') ? raw : raw.replace(' ', 'T'));
  if (Number.isFinite(parsed.getTime())) {
    return parsed.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }
  return '';
}

/**
 * The KOT HTML for one order.
 *
 * Pure: it takes the order, its lines and the template, so the test suite can
 * assert the markup without a printer.
 */
export function buildKotHtml(
  order: TableOrderRow,
  items: TableOrderItemRow[],
  template: KotTemplateRow | null
): string {
  const showTable = template ? template.show_table === 1 : true;
  const showTime = template ? template.show_time === 1 : true;
  const showQty = template ? template.show_qty === 1 : true;
  const showModifiers = template ? template.show_modifiers === 1 : true;
  const header = template?.header_text ?? 'KITCHEN ORDER';
  const footer = template?.footer_text ?? '---';
  const widthMm = kotPaper() === 'thermal58' ? 48 : 72;

  const rows = items
    .map((item) => {
      const qty = showQty ? `${Number(item.qty)} x ` : '';
      const modifier = showModifiers && item.modifier_notes
        ? `<div class="mod">* ${esc(item.modifier_notes)}</div>`
        : '';
      const unit = item.unit ? ` ${esc(item.unit)}` : '';
      return `<div class="row"><span class="qty">${esc(qty)}</span><span class="name">${esc(item.product_name)}${unit}</span></div>${modifier}`;
    })
    .join('\n');

  const meta = [
    showTable ? `<div>TABLE: ${esc(order.table_name ?? `#${order.table_id}`)}</div>` : '',
    showTime ? `<div>TIME: ${esc(orderTime(order))}</div>` : '',
    order.customer_name ? `<div>GUEST: ${esc(order.customer_name)}</div>` : '',
    order.covers ? `<div>COVERS: ${esc(String(order.covers))}</div>` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>Kitchen Order Ticket</title>
<style>
  @page { size: ${widthMm}mm auto; margin: 0; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 3mm 2mm;
    width: ${widthMm}mm;
    font-family: Arial, Tahoma, "Noto Nastaliq Urdu", sans-serif;
    font-size: 11pt;
    font-weight: 700;
    color: #000;
    background: #fff;
  }
  .head { text-align: center; font-size: 14pt; font-weight: 800; letter-spacing: 0.5px; }
  .meta { margin: 2mm 0; border-top: 1px solid #000; border-bottom: 1px solid #000; padding: 1.5mm 0; font-size: 11pt; }
  .row { display: flex; gap: 2mm; margin-top: 1.5mm; }
  .qty { min-width: 14mm; }
  .name { flex: 1; }
  .mod { margin: 0.5mm 0 0 16mm; font-size: 10pt; font-style: italic; }
  .foot { margin-top: 3mm; text-align: center; font-size: 10pt; }
</style>
</head>
<body>
  <div class="head">${esc(header)}</div>
  <div class="meta">${meta}</div>
  <div class="items">${rows || '<div class="row">No items</div>'}</div>
  <div class="foot">${esc(footer)}</div>
</body>
</html>`;
}

export interface KotPrintResult {
  ok: boolean;
  message?: string;
  /** The HTML that was sent to the printer (handy for the tests and a preview). */
  html?: string;
}

/**
 * Print the KOT of an order to the kitchen printer.
 *
 * The template decides the header/footer, the copies and what the ticket
 * shows; the printer slot is always the kitchen one (`kitchen_printer`).
 */
export async function printKot(orderId: number, templateId?: number): Promise<KotPrintResult> {
  try {
    const order = getTableOrder(orderId);
    if (!order) return { ok: false, message: 'Order not found' };
    if (order.status === 'paid' || order.status === 'cancelled') {
      return { ok: false, message: 'This order is closed — its kitchen ticket was already sent' };
    }
    const items = getTableOrderItems(orderId);
    if (items.length === 0) return { ok: false, message: 'The order has no items yet' };
    const template = templateId ? getKotTemplate(templateId) : defaultKotTemplate();
    const html = buildKotHtml(order, items, template);
    const result = await printDocument({
      html,
      paper: kotPaper(),
      printerKey: 'kitchen',
      copies: template?.copies ?? 1,
      jobName: `KOT — order #${orderId}`,
    });
    if (!result.ok) return { ok: false, message: result.message, html };
    logActivity('restaurant_kot_printed', 'table_order', orderId, `template=${template?.name ?? 'default'}`, getSessionUserId() ?? 1);
    return { ok: true, html };
  } catch (e) {
    logError('restaurant.printKot', e);
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
