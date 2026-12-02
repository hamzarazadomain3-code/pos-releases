/**
 * E-Receipt PDF generation for WhatsApp (Phase H).
 *
 * Reuses the existing printService.renderDocument → printJobToPdf pipeline
 * so the PDF is identical to what prints (same layout, same "Powered by Rokar POS").
 */
import { printJobToPdf } from './printService';
import { buildReceiptJobAsync } from './printing';
import { buildVerificationUrl } from './qr';

/** Generate a PDF for a sale (same as printed receipt) and return Uint8Array. */
export async function generateSalePdf(saleId: number): Promise<Uint8Array | null> {
  try {
    const job = await buildReceiptJobAsync(saleId);
    const pdf = await printJobToPdf(job);
    return new Uint8Array(pdf.data);
  } catch (e) {
    console.error('[e-receipt] PDF generation failed:', e);
    return null;
  }
}

/** Generate a PDF for a sale with the QR code added to the receipt HTML. */
export async function generateSalePdfWithQr(saleId: number): Promise<Uint8Array | null> {
  try {
    // Build the standard receipt job
    const job = await buildReceiptJobAsync(saleId);
    if (!job?.html) return null;

    // Fetch sale details for QR
    const { getSale } = await import('./sales');
    const sale = getSale(saleId);
    if (!sale) return null;

    // Build verification URL
    const verificationUrl = await buildVerificationUrl(
      sale.invoice_no,
      sale.total_amount,
      sale.created_at?.split('T')[0] ?? '' // YYYY-MM-DD
    );

    // Inject QR code into the HTML (before </body>)
    const qrHtml = `<div id="__qr" style="text-align:center;margin:8px 0;"><img src="https://api.qrserver.com/v1/create-qr-code/?size=120x120&data=${encodeURIComponent(verificationUrl)}" alt="Verify" style="max-width:120px;height:auto;" /></div>`;
    const htmlWithQr = job.html.replace('</body>', `${qrHtml}</body>`);

    const pdf = await printJobToPdf({ ...job, html: htmlWithQr });
    return new Uint8Array(pdf.data);
  } catch (e) {
    console.error('[e-receipt] PDF with QR generation failed:', e);
    return null;
  }
}

/** Send sale receipt via WhatsApp (PDF attachment) — called from renderer via IPC. */
export async function sendSaleReceiptViaWhatsApp(saleId: number): Promise<{ ok: boolean; message?: string }> {
  try {
    const pdf = await generateSalePdfWithQr(saleId);
    if (!pdf) return { ok: false, message: 'Failed to generate receipt PDF' };

    // The actual WhatsApp sending is handled by the WhatsApp gateway in the main process.
    // This function just prepares the PDF; the IPC handler will call the gateway.
    return { ok: true, message: 'PDF ready for WhatsApp' };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}