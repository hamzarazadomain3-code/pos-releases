// electron-browser — the browser stand-in for the `electron` module, so the REAL
// desktop preload (`src/preload/preload.ts`) runs unchanged in the web app and
// installs `window.api`. Every `ipcRenderer.invoke(channel, ...args)` then becomes
// a call to this worker's `/api/rpc`, which runs the identical desktop handler in
// the shop's Durable Object — i.e. the same services, the same return shapes.
//
// Auth is the single translation point: the desktop `auth:login` checks a local
// password hash and sets an in-process session, but a web shop authenticates
// against its ACCOUNTS row and receives a bearer token, so `auth:login` /
// `auth:logout` are handled here (POST /api/login) instead of via /api/rpc.

import JsBarcode from 'jsbarcode';
import { browserSafeShortcutRows } from '../../src/shared/shortcuts';

const LITE_SESSION_KEY = 'rokar_web_session'; // shared with the lite dashboard SPA at "/"
const RENDERER_SESSION_KEY = 'pos_session'; // read by src/renderer/src/App.tsx
const SHOP_KEY = 'rokar_web_shop';

// Injected at bundle time from the desktop package.json (see web/vite.config.mjs).
declare const __APP_VERSION__: string;
const WEB_VERSION = __APP_VERSION__;

interface LiteSession {
  token?: string;
  user?: { id: number; username: string; role: string };
  shop?: { slug?: string };
}

function readLite(): LiteSession | null {
  try {
    return JSON.parse(localStorage.getItem(LITE_SESSION_KEY) || 'null') as LiteSession | null;
  } catch {
    return null;
  }
}

function currentToken(): string | null {
  return readLite()?.token ?? null;
}

/** The shop this POS is bound to: `?shop=slug` in the URL, else the last one used. */
function resolveShopSlug(): string {
  try {
    const fromUrl = new URL(window.location.href).searchParams.get('shop');
    if (fromUrl) {
      localStorage.setItem(SHOP_KEY, fromUrl);
      return fromUrl;
    }
    return localStorage.getItem(SHOP_KEY) || readLite()?.shop?.slug || '';
  } catch {
    return '';
  }
}

async function rpc(channel: string, args: unknown[]): Promise<unknown> {
  const token = currentToken();
  if (!token) throw new Error('Not signed in');
  const res = await fetch('/api/rpc', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify({ channel, args }),
  });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: unknown; error?: string } | null;
  if (!body || !body.ok) throw new Error((body && body.error) || `Request failed (${res.status})`);
  return body.data;
}

async function currentUser(): Promise<unknown> {
  if (!currentToken()) return null;
  try {
    return await rpc('auth:currentUser', []);
  } catch {
    return null;
  }
}

async function webLogin(
  username: string,
  password: string
): Promise<{ ok: boolean; user?: unknown; message?: string }> {
  const shop = resolveShopSlug();
  if (!shop) {
    return { ok: false, message: 'Open Rokar POS from your shop dashboard so it knows which shop to sign in to.' };
  }
  let body: (Record<string, unknown> & { ok?: boolean; error?: string; token?: string; user?: unknown; shop?: unknown }) | null = null;
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ shop, username, password }),
    });
    body = (await res.json().catch(() => null)) as typeof body;
  } catch {
    body = null;
  }
  if (!body || !body.ok) {
    return { ok: false, message: (body && body.error) || 'Invalid username or password' };
  }
  // Keep the web session where the lite dashboard expects it, so signing in here
  // also signs in there (and vice versa).
  localStorage.setItem(LITE_SESSION_KEY, JSON.stringify({ token: body.token, user: body.user, shop: body.shop }));
  return { ok: true, user: body.user };
}

function clearAuth(): void {
  localStorage.removeItem(LITE_SESSION_KEY);
  localStorage.removeItem(RENDERER_SESSION_KEY);
}

/**
 * Seed the renderer's own session marker so `App.tsx`'s restore path runs and
 * calls `auth.refreshSession()`, which resolves the real POS user from the web
 * token. Without this the app would show its login screen even when signed in.
 */
export function seedRendererSession(): void {
  try {
    const lite = readLite();
    if (lite?.token && lite.user && !localStorage.getItem(RENDERER_SESSION_KEY)) {
      localStorage.setItem(RENDERER_SESSION_KEY, JSON.stringify({ user: lite.user, savedAt: Date.now() }));
    }
  } catch {
    /* private mode / storage disabled */
  }
}

const noop = (): void => {};

/**
 * WhatsApp receipts need a headless WhatsApp Web session, and only the WINDOWS
 * app can run one (the Worker has no browser to drive and the browser version
 * has no local Chrome to pair). Say so plainly instead of letting the desktop
 * handler answer "scan the QR code" — there is no QR to scan in a browser.
 */
const WEB_WHATSAPP_MESSAGE =
  'WhatsApp receipts need the Windows app — the browser version cannot link WhatsApp.';

// ── Printing ────────────────────────────────────────────────────────────────
// A browser cannot do Electron's hidden-print-window trick, but it can print an
// HTML document. These channels are handled here: the worker builds the exact
// document the desktop would (`cloud:print` → src/print-bridge.ts) and we render
// it into a hidden iframe and call the browser's own print dialog. Channels that
// genuinely need desktop hardware (cash drawer, file export, printer list) fall
// through to the worker, which answers with a helpful message.
const PRINT_DOC_CHANNELS = new Set<string>([
  'printing:printSale',
  'printing:previewReceipt',
  'printing:printInvoice',
  'printing:previewInvoice',
  'printing:printLabel',
  'printing:printBarcodeLabel',
  'printing:printBarcodeBatch',
  'printing:previewBarcodeBatch',
  'printing:printBarcodeBatchWithOptions',
  'printing:printCalibrationLabel',
  'printing:printDrawerSummary',
  'printing:printTestSheet',
]);

interface WebPrintDocument {
  ok?: boolean;
  html?: string;
  title?: string;
  paper?: string;
  message?: string;
}

/** A document that declares a fully fixed paper size needs no measuring. */
const FIXED_PAGE_RE = /@page\s*\{[^}]*\bsize\s*:\s*[\d.]+mm\s+[\d.]+mm/i;
/** A width declared by a document, e.g. `@page { size: 80mm auto }`. */
const DECLARED_WIDTH_RE = /@page\s*\{[^}]*\bsize\s*:\s*([\d.]+)mm/i;

/**
 * Stamp `@page { size: Wmm Hmm }` onto a document whose own CSS does not fix a
 * page size (thermal receipts, drawer summaries, labels). The desktop measures
 * the rendered DOM for exactly this reason — the roll height must come from the
 * laid-out content, never a guess.
 */
function stampPageSize(doc: Document, source: string): void {
  const root = doc.documentElement;
  const body = doc.body;
  if (!root || !body) return;
  const pxToMm = (px: number): number => (px * 25.4) / 96;
  const declared = DECLARED_WIDTH_RE.exec(source);
  const contentWidthPx = Math.max(
    root.scrollWidth,
    body.scrollWidth,
    Math.ceil(body.getBoundingClientRect().width)
  );
  const widthMm = declared ? Number(declared[1]) : Math.round(pxToMm(contentWidthPx));
  const heightMm = Math.round(pxToMm(Math.max(root.scrollHeight, body.scrollHeight)));
  const w = Math.min(400, Math.max(20, widthMm || 80));
  const h = Math.min(2000, Math.max(20, heightMm || 100));
  const style = doc.createElement('style');
  style.textContent = `@page { size: ${w}mm ${h}mm; margin: 0; }`;
  doc.head.appendChild(style);
}

/**
 * The worker builds label documents with bwip-js stubbed out (no rasteriser in a
 * Worker), so their barcode images come back empty. The browser CAN draw them, so
 * fill each label's barcode from the human-readable number the template already
 * prints. EAN-13 when the text is a checksum-valid 13-digit code, else CODE128 —
 * mirroring `symbologyFor()` on the desktop.
 */
function isEan13(text: string): boolean {
  if (!/^\d{13}$/.test(text)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(text[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10 === Number(text[12]);
}

function augmentLabelBarcodes(doc: Document): void {
  const cells = doc.querySelectorAll('.label .code');
  for (const code of Array.from(cells)) {
    if (code.querySelector('img')) continue; // a real image was already emitted
    const num = code.querySelector('.num');
    const value = (num?.textContent || '').trim();
    if (!value) continue;
    try {
      const canvas = document.createElement('canvas');
      JsBarcode(canvas, value, {
        format: isEan13(value) ? 'EAN13' : 'CODE128',
        displayValue: false,
        margin: 0,
        width: 2,
        height: 40,
      });
      const img = doc.createElement('img');
      img.src = canvas.toDataURL('image/png');
      img.alt = '';
      // The label CSS sizes `.code img` to the right height for the roll.
      code.insertBefore(img, num);
    } catch {
      /* an unencodable value just prints as text */
    }
  }
}

/** Print an HTML document with the browser's own dialog, via a hidden iframe. */
function printHtmlInBrowser(html: string): Promise<void> {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText =
      'position:fixed;left:-10000px;top:0;width:10px;height:600px;border:0;';
    document.body.appendChild(frame);

    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(guard);
      try {
        frame.remove();
      } catch {
        /* ignore */
      }
      resolve();
    };
    // Never leave the caller hanging if onload never fires.
    const guard = setTimeout(finish, 15000);

    frame.onload = () => {
      const win = frame.contentWindow;
      const doc = frame.contentDocument;
      if (!win || !doc) return finish();

      const doPrint = (): void => {
        try {
          if (!FIXED_PAGE_RE.test(html)) stampPageSize(doc, html);
          win.focus();
          win.print();
        } catch {
          /* ignore — the app keeps working, only the dialog is skipped */
        }
        // Chrome's print() blocks until the dialog closes; keep the frame a beat
        // longer so the print engine has finished rendering it.
        setTimeout(finish, 1000);
      };

      try {
        augmentLabelBarcodes(doc);
      } catch {
        /* ignore */
      }
      // Let any injected barcode images decode before the page is measured.
      setTimeout(doPrint, 80);
    };

    frame.srcdoc = html;
  });
}

async function webPrint(channel: string, args: unknown[]): Promise<unknown> {
  let doc: WebPrintDocument | null = null;
  try {
    doc = (await rpc('cloud:print', [channel, args])) as WebPrintDocument | null;
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
  if (!doc || !doc.ok || !doc.html) {
    return {
      ok: false,
      message: (doc && doc.message) || 'Could not prepare the document for printing.',
    };
  }
  await printHtmlInBrowser(doc.html);
  return { ok: true, message: 'Print dialog opened.' };
}

/**
 * The assistant, in the browser.
 *
 * The API key lives on the SERVER (the Worker holds it as a secret binding),
 * so these calls go to /api/assistant instead of /api/rpc — the Worker adds
 * the key to the provider request. The browser never carries the key.
 */
async function webAssistant(op: string, payload: Record<string, unknown>): Promise<unknown> {
  const token = currentToken();
  if (!token) throw new Error('Not signed in');
  const res = await fetch('/api/assistant', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify({ op, payload }),
  });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: unknown; error?: string } | null;
  if (!body || !body.ok) throw new Error((body && body.error) || `Request failed (${res.status})`);
  return body.data;
}

async function webInvoke(channel: string, ...args: unknown[]): Promise<unknown> {
  if (PRINT_DOC_CHANNELS.has(channel)) return webPrint(channel, args);
  switch (channel) {
    // The assistant: the key is a server secret, so the browser asks the server.
    case 'assistant:getSettings': {
      const data = (await webAssistant('status', {})) as Record<string, unknown>;
      // In the browser the key lives on the server — it is never in the shop and
      // never in the browser.
      return { ...data, keySource: 'server', keySourceLocal: 'none', keyEnvVar: '' };
    }
    case 'assistant:testConnection':
      return webAssistant('testConnection', {});
    // The real turn: the Worker holds the key and runs the turn inside the
    // shop's Durable Object — the browser never carries the key.
    case 'assistant:send':
      return webAssistant('send', (args[0] ?? { message: '' }) as Record<string, unknown>);
    case 'assistant:setKey':
      return {
        keySet: false,
        keyHint: '',
        message:
          'In the browser version the assistant key lives on the server (wrangler secret put ASSISTANT_API_KEY) — it is never stored in the shop.',
      };
    // The VOICE in the browser: there is no Windows recogniser here, so the
    // BROWSER'S own speech recognition does the listening (Chrome and Edge
    // have it). The audio never reaches the server — it never leaves the
    // browser at all.
    case 'assistant:voiceSupport':
      return { stt: 'browser', tts: true };
    case 'assistant:transcribe':
      // Never called in the browser (the browser listens by itself) — but if
      // it ever is, it must fail politely instead of shipping the audio to
      // the server.
      return {
        ok: false,
        text: '',
        message: 'The browser listens by itself — the recording never leaves this computer.',
      };
    // Handled in the browser: there is no Electron main process here.
    case 'app:get-version':
      return WEB_VERSION;
    case 'app:getLogPath':
      return '';
    case 'app:quit':
      return undefined;
    case 'updater:check':
    case 'updater:install':
      return undefined;
    case 'updater:getState':
      return { state: 'idle' };
    case 'auth:login':
      return webLogin(String(args[0] ?? ''), String(args[1] ?? ''));
    case 'auth:logout':
      clearAuth();
      return undefined;
    case 'auth:refreshSession':
    case 'auth:currentUser':
      return currentUser();
    // WhatsApp is a Windows-app-only feature (see WEB_WHATSAPP_MESSAGE).
    // `available: false` is the RUNTIME truth the renderer reads: it hides the
    // "send the bill on WhatsApp" row and tells the owner in Settings that the
    // feature needs the Windows app. No build flag, nothing that can drift.
    case 'whatsapp:status':
    case 'whatsapp:start':
      return { connected: false, phone: null, qr: null, error: WEB_WHATSAPP_MESSAGE, available: false };
    case 'whatsapp:send':
    case 'whatsapp:sendSaleReceipt':
      return { ok: false, message: WEB_WHATSAPP_MESSAGE };
    // `admin:shortcuts:getAll` is served with the browser-safe combos.
    //
    // A browser claims a set of chords before any page script runs (F5/F12,
    // Ctrl+T/W/N/L/R, Ctrl+Shift+S, Ctrl+J, ...), so those desktop defaults can
    // never reach the web app. The registry in `src/shared/shortcuts.ts` owns the
    // ONE translation table (`BROWSER_SAFE_KEYS`); this shim only applies it, so
    // the footer hint, the F1 overlay, Billing's handler and the desktop cannot
    // drift apart. Only a row still holding the seeded registry default is
    // rewritten - an owner's own binding is respected, and an explicitly empty
    // (disabled) binding stays empty.
    case 'admin:shortcuts:getAll':
      return browserSafeShortcutRows(await rpc(channel, args), 'web');

    // Web backup: the desktop uses file dialogs + fs. The browser has no fs,
    // so we export/import a SQL text dump via browser download/upload.
    case 'backup:run':
    case 'backup:runNow': {
      const result = await rpc(channel, args) as { ok: boolean; data?: { sql: string; filename: string }; error?: string };
      if (!result.ok || !result.data) {
        return { ok: false, message: result.error ?? 'Backup failed' };
      }
      // Trigger browser download
      const blob = new Blob([result.data.sql], { type: 'application/sql' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = result.data.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      return { ok: true, message: `Backup saved as ${result.data.filename}` };
    }
    case 'backup:restore': {
      // Open file picker for .sql or .db files
      return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.sql,.db,.enc';
        input.onchange = async () => {
          const file = input.files?.[0];
          if (!file) {
            resolve({ ok: false, message: 'Restore cancelled.' });
            return;
          }
          const text = await file.text();
          const result = await rpc('backup:restore', [text]) as { ok: boolean; data?: { message: string }; error?: string };
          if (!result.ok) {
            resolve({ ok: false, message: result.error ?? 'Restore failed' });
            return;
          }
          resolve({ ok: true, message: result.data?.message ?? 'Backup restored. Please reload.' });
        };
        input.click();
      });
    }
    default:
      // Everything else is the real desktop channel, run server-side.
      return rpc(channel, args);
  }
}

export const contextBridge = {
  exposeInMainWorld: (name: string, value: unknown): void => {
    (window as unknown as Record<string, unknown>)[name] = value;
  },
};

export const ipcRenderer = {
  // Read synchronously by src/preload/preload.ts to fill `app.platform`.
  __platform: 'web',
  invoke: (channel: string, ...args: unknown[]): Promise<unknown> => webInvoke(channel, ...args),
  send: noop,
  on: (_channel: string, _listener: unknown): void => {},
  once: noop,
  removeListener: noop,
};

export default { contextBridge, ipcRenderer };
