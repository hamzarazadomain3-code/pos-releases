/**
 * Customer-Facing Display (Phase H).
 *
 * A second BrowserWindow on a second monitor showing:
 *  - Live cart (items, quantities, prices)
 *  - Running total
 *  - "Thank you" screen after payment
 *
 * Syncs via IPC from Billing. Only opens when `enable_customer_display` is true.
 */
import { BrowserWindow, screen } from 'electron';
import { getAdminSetting } from './admin';
import { getDb } from '../db';

let customerDisplayWin: BrowserWindow | null = null;
let currentCart: { items: any[]; total: number; customer?: string } | null = null;

const DISPLAY_URL = `file://${__dirname}/../../../dist/renderer/customer-display.html`;

async function isEnabled(): Promise<boolean> {
  const val = getAdminSetting('enable_customer_display');
  return val === 'true' || val === '1';
}

function createWindow(): BrowserWindow {
  const displays = screen.getAllDisplays();
  const external = displays.find((d) => d.bounds.x !== 0 || d.bounds.y !== 0) || displays[0];
  const { width, height } = external.workArea;

  const win = new BrowserWindow({
    x: external.bounds.x,
    y: external.bounds.y,
    width,
    height,
    fullscreen: true,
    frame: false,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: `${__dirname}/../preload/customerDisplayPreload.js`,
    },
  });

  win.loadURL(DISPLAY_URL).catch(console.error);
  return win;
}

/** Ensure the display window exists and is shown. */
export async function ensureCustomerDisplay(): Promise<void> {
  if (!(await isEnabled())) return;
  if (customerDisplayWin && !customerDisplayWin.isDestroyed()) {
    if (!customerDisplayWin.isVisible()) customerDisplayWin.show();
    return;
  }
  customerDisplayWin = createWindow();
  customerDisplayWin.once('ready-to-show', () => customerDisplayWin?.show());
  customerDisplayWin.on('closed', () => { customerDisplayWin = null; });
}

/** Send current cart to the display. */
export function sendCartToDisplay(cart: { items: any[]; total: number; customer?: string }): void {
  currentCart = cart;
  if (customerDisplayWin && !customerDisplayWin.isDestroyed()) {
    customerDisplayWin.webContents.send('customer-display:cart', cart);
  }
}

/** Send thank-you screen with sale summary. */
export function sendThankYouToDisplay(sale: { invoice_no: string; total: number; payment_mode: string }): void {
  if (customerDisplayWin && !customerDisplayWin.isDestroyed()) {
    customerDisplayWin.webContents.send('customer-display:thankyou', sale);
  }
}

/** Clear the display (back to idle). */
export function clearCustomerDisplay(): void {
  currentCart = null;
  if (customerDisplayWin && !customerDisplayWin.isDestroyed()) {
    customerDisplayWin.webContents.send('customer-display:clear');
  }
}

/**
 * The IPC channels live in `ipc.ts` (the owner-gated Phase H handlers).
 *
 * They used to be registered HERE as well — at module load, unguarded. The
 * module-level registration ran first and was then silently overridden by
 * ipc.ts's (the shared helper removes the old handler first), so the two
 * registrations only ever hid a latent "a second handler for this channel"
 * crash. Fixed in Phase L: there is now ONE registration per channel.
 */

/** Cleanup on app quit. */
export function disposeCustomerDisplay(): void {
  if (customerDisplayWin && !customerDisplayWin.isDestroyed()) {
    customerDisplayWin.destroy();
  }
  customerDisplayWin = null;
}