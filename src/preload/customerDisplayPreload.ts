/**
 * Preload for Customer Display window (Phase H).
 * Minimal bridge: only receives cart/thankyou/clear from main.
 */
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('customerDisplay', {
  onCart: (cb: (cart: { items: any[]; total: number; customer?: string }) => void) => {
    ipcRenderer.on('customer-display:cart', (_e, cart) => cb(cart));
  },
  onThankYou: (cb: (sale: { invoice_no: string; total: number; payment_mode: string }) => void) => {
    ipcRenderer.on('customer-display:thankyou', (_e, sale) => cb(sale));
  },
  onClear: (cb: () => void) => {
    ipcRenderer.on('customer-display:clear', () => cb());
  },
});