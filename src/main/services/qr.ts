/**
 * QR Code generation for receipts (Phase H).
 *
 * The QR encodes a verification URL:
 *   https://verify.rokarpos.com/inv/{invoice_no}?sig={hmac}
 *
 * HMAC = HMAC-SHA256(qr_secret, invoice_no|total|date)
 *
 * The secret lives in secretVault (key: qr_secret). Generated on first use.
 *
 * No customer PII in the QR (D111).
 */
import { getSecretSetting, setSecretSetting } from './secretVault';
import crypto from 'crypto';

const QR_SECRET_KEY = 'qr_secret';

/** Get or create the HMAC secret for QR signing. */
export async function getOrCreateQrSecret(): Promise<string> {
  try {
    const existing = await getSecretSetting(QR_SECRET_KEY);
    if (existing) return existing;
  } catch {
    /* secretVault may not be ready yet on very first run */
  }
  // Generate a new 32-byte secret
  const secret = crypto.randomBytes(32).toString('hex');
  await setSecretSetting(QR_SECRET_KEY, secret);
  return secret;
}

/** Build the HMAC payload: invoice_no|total|date (date = YYYY-MM-DD). */
function buildPayload(invoiceNo: string, total: number, date: string): string {
  return `${invoiceNo}|${total.toFixed(2)}|${date}`;
}

/** Compute HMAC-SHA256(secret, payload) → hex. */
export function computeQrHmac(secret: string, payload: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

/**
 * Build the verification URL for a sale.
 * Returns the full URL with HMAC signature.
 */
export async function buildVerificationUrl(
  invoiceNo: string,
  total: number,
  date: string
): Promise<string> {
  const secret = await getOrCreateQrSecret();
  const payload = buildPayload(invoiceNo, total, date);
  const sig = computeQrHmac(secret, payload);
  const base = await getQrVerifyBaseUrl();
  return `${base}${encodeURIComponent(invoiceNo)}?sig=${sig}`;
}

/** Get the configured verification base URL (from admin_settings). */
async function getQrVerifyBaseUrl(): Promise<string> {
  const { getAdminSetting } = await import('./admin');
  const url = getAdminSetting('qr_verify_base_url');
  return url || 'https://verify.rokarpos.com/inv/';
}

/** Verify a signature (used by cloud verify page). */
export async function verifyQrSignature(invoiceNo: string, total: number, date: string, sig: string): Promise<boolean> {
  const secret = await getOrCreateQrSecret();
  const payload = buildPayload(invoiceNo, total, date);
  const expected = computeQrHmac(secret, payload);
  // timingSafeEqual THROWS when the buffers differ in length. A malformed QR
  // must be a clean "false", never an exception on the verification page.
  if (typeof sig !== 'string' || sig.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(sig, 'utf8'), Buffer.from(expected, 'utf8'));
  } catch {
    return false;
  }
}

/** Local QR image for receipts — no network, works fully offline. */
export async function buildVerificationQrDataUrl(
  invoiceNo: string,
  total: number,
  date: string
): Promise<string> {
  const url = await buildVerificationUrl(invoiceNo, total, date);
  const { toDataUrl } = await import('./printDocs');
  return toDataUrl({ bcid: 'qrcode', text: url, scale: 3, parsefnc: false });
}