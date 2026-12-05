/**
 * Customer-Facing Display (Phase H).
 *
 * A second BrowserWindow on a second monitor showing:
 *  - Live cart (items, quantities, prices)
 *  - Running total
 *  - "Thank you" screen after payment
 *
 * Syncs via IPC from Billing. Only opens when `enable_customer_display` is true.
 *
 * On the web, the display is a separate page at /app/display that polls the
 * shop's Durable Object for state. This module also persists state to the
 * settings table so the web display can read it.
 */
import { BrowserWindow, screen } from 'electron';
import path from 'node:path';
import { getAdminSetting } from './admin';
import { getAllSettings, setSetting } from './settings';

let customerDisplayWin: BrowserWindow | null = null;
let currentCart: { items: any[]; total: number; customer?: string } | null = null;

// `__dirname` at runtime is dist/main/services. The compiled preload lives in
// dist/preload and the display HTML in dist/renderer (not dist/main/preload,
// which is where the old path pointed — window.customerDisplay was undefined).
// `loadFile` is used instead of `pathToFileURL` so the Worker bundle (which has
// no `node:url`) still resolves this module — see test:cloudShim.
// Resolve lazily: the Worker bundle evaluates this module at startup, and a
// top-level `__dirname` there kills the deploy ("__dirname is not defined").
// In Electron these functions run inside createWindow, where `__dirname` is
// dist/main/services, so the paths are unchanged.
function displayHtmlPath(): string {
  return path.join(__dirname, '../../renderer/customer-display.html');
}
function displayPreloadPath(): string {
  return path.join(__dirname, '../../preload/customerDisplayPreload.js');
}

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
      preload: displayPreloadPath(),
    },
  });

  win.loadFile(displayHtmlPath()).catch(console.error);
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
  // A cart can be scanned before the second window finishes loading; replay it
  // once the renderer is ready instead of showing an empty display.
  customerDisplayWin.webContents.once('did-finish-load', () => {
    if (currentCart && customerDisplayWin && !customerDisplayWin.isDestroyed()) {
      customerDisplayWin.webContents.send('customer-display:cart', currentCart);
    }
  });
  customerDisplayWin.on('closed', () => { customerDisplayWin = null; });
}

/** Send current cart to the display. */
export function sendCartToDisplay(cart: { items: any[]; total: number; customer?: string }): void {
  currentCart = cart;
  if (customerDisplayWin && !customerDisplayWin.isDestroyed()) {
    customerDisplayWin.webContents.send('customer-display:cart', cart);
  }
  // Persist for web display polling
  try { setSetting('customer_display_cart', JSON.stringify(cart)); } catch {}
}

/** Send thank-you screen with sale summary. */
export function sendThankYouToDisplay(sale: { invoice_no: string; total: number; payment_mode: string }): void {
  if (customerDisplayWin && !customerDisplayWin.isDestroyed()) {
    customerDisplayWin.webContents.send('customer-display:thankyou', sale);
  }
  // Persist for web display polling
  try { setSetting('customer_display_thankyou', JSON.stringify(sale)); } catch {}
  try { setSetting('customer_display_cart', ''); } catch {}
}

/** Clear the display (back to idle). */
export function clearCustomerDisplay(): void {
  currentCart = null;
  if (customerDisplayWin && !customerDisplayWin.isDestroyed()) {
    customerDisplayWin.webContents.send('customer-display:clear');
  }
  // Also clear persisted state for web display
  try { setSetting('customer_display_cart', ''); } catch {}
  try { setSetting('customer_display_thankyou', ''); } catch {}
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