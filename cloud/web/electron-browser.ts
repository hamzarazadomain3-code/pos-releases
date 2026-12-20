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
import { clientGuideSiteUrl, type ClientGuideLanguage } from '../../src/shared/clientGuide';
import { paperWidthMm } from '../../src/shared/printPageSize';
import {
  applyWebPrintPageSize,
  stampPageSize,
  waitForPrintAssets,
} from '../../src/shared/printPageStamp';
import {
  prepareWebPrintHtml,
  type WebPrintSettings,
} from '../../src/shared/webPrintDocument';
import {
  RPC_REQUEST_ID_HEADER,
  RpcTransportError,
  classifyRpcResponse,
  rpcErrorStatus,
  rpcFailureMessage,
  startRpcKeepAlive,
  withRpcRetry,
} from '../../src/shared/rpcRetry';

const LITE_SESSION_KEY = 'rokar_web_session'; // shared with the lite dashboard SPA at "/"
const RENDERER_SESSION_KEY = 'pos_session'; // read by src/renderer/src/App.tsx
const SHOP_KEY = 'rokar_web_shop';

// The QUIC keep-alive.
//
// The edge ALWAYS advertises HTTP/3 for this origin and it overwrites any
// `alt-svc` a Worker sends (verified live), so the browser uses QUIC whether we
// like it or not. A QUIC session that has been idle for ~60-70 s is dead
// without the browser knowing, and the next POST on it dies with
// net::ERR_QUIC_PROTOCOL_ERROR.QUIC_NETWORK_IDLE_TIMEOUT (Chrome never
// replays a POST). The app polls /api/rpc every 60 s — right at that edge.
//
// A tiny GET every 15 s keeps the session alive, so no call ever lands on a
// dead connection. The ping is a static file served by the edge, so it costs no
// Worker request and no Durable Object work. See src/shared/rpcRetry.ts.
startRpcKeepAlive();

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

/**
 * One call to the worker's `/api/rpc`.
 *
 * Chrome carries this origin over HTTP/3 (QUIC) whenever it can, and a QUIC
 * connection that has been idle for longer than the negotiated idle timeout is
 * dead without the browser knowing — the next POST on it fails with
 * `net::ERR_QUIC_PROTOCOL_ERROR.QUIC_NETWORK_IDLE_TIMEOUT` and Chrome does NOT
 * replay a POST. The app polls `/api/rpc` every minute (badges, dashboard,
 * trial), so a backgrounded tab or a sleeping laptop hits exactly that case.
 *
 * So the call is retried — with the SAME request id on every attempt, so the
 * Durable Object answers a replay from its cache instead of running the
 * handler twice (a retried sale must not become two sales). See
 * `src/shared/rpcRetry.ts` for the one policy.
 */
async function rpc(channel: string, args: unknown[]): Promise<unknown> {
  const token = currentToken();
  if (!token) throw new Error('Not signed in');
  try {
    return await withRpcRetry(async (requestId) => {
      let res: Response;
      try {
        res = await fetch('/api/rpc', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer ' + token,
            [RPC_REQUEST_ID_HEADER]: requestId,
          },
          body: JSON.stringify({ channel, args }),
        });
      } catch {
        // The connection died (the QUIC idle-timeout case, an offline tablet).
        throw new RpcTransportError('Network request failed', { retryable: true, kind: 'network' });
      }
      const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: unknown; error?: string } | null;
      // Throws for every failure; only a real `{ ok:true }` gets through.
      classifyRpcResponse(res.status, body);
      return (body as { data?: unknown }).data;
    });
  } catch (e) {
    const kind = e instanceof RpcTransportError ? e.kind : 'network';
    throw new RpcTransportError(rpcFailureMessage(e), {
      retryable: false,
      status: rpcErrorStatus(e),
      kind,
    });
  }
}

async function currentUser(): Promise<unknown> {
  if (!currentToken()) return null;
  try {
    return await rpc('auth:currentUser', []);
  } catch (e) {
    // A rejected session (401/403) means "signed out". A network failure does
    // NOT — it must never look like a sign-out, or one dropped connection
    // signs the cashier out of the till.
    const status = rpcErrorStatus(e);
    if (status === 401 || status === 403) return null;
    throw e;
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
    // Signing in is safe to replay, so the same retry policy applies. The
    // message matters: a dropped connection must NOT be reported as "Invalid
    // username or password" — that sends the owner hunting for the wrong fault.
    body = await withRpcRetry(async (requestId) => {
      let res: Response;
      try {
        res = await fetch('/api/login', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            [RPC_REQUEST_ID_HEADER]: requestId,
          },
          body: JSON.stringify({ shop, username, password }),
        });
      } catch {
        throw new RpcTransportError('Network request failed', { retryable: true, kind: 'network' });
      }
      const parsed = (await res.json().catch(() => null)) as typeof body;
      if (!parsed) {
        throw new RpcTransportError(`Sign-in failed (${res.status})`, {
          retryable: res.status >= 500,
          status: res.status,
          kind: res.status >= 500 ? 'gateway' : 'rpc',
        });
      }
      return parsed;
    });
  } catch (e) {
    return { ok: false, message: rpcFailureMessage(e, 'Could not sign in — please try again.') };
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
  'printing:printWebTest',
]);

/**
 * The channels that ask for a PREVIEW rather than a print.
 *
 * On the desktop the preview is its own window with a toolbar; in the browser
 * it is the in-app overlay below, so the owner can see the real paper width
 * BEFORE the browser's print dialog opens.
 */
const PREVIEW_CHANNELS = new Set<string>([
  'printing:previewReceipt',
  'printing:previewInvoice',
  'printing:previewBarcodeBatch',
]);

interface WebPrintDocument {
  ok?: boolean;
  html?: string;
  title?: string;
  paper?: string;
  /** Exact page size for labels/sheets; roll receipts are measured below. */
  paperWidthMm?: number;
  pageHeightMm?: number;
  /** Trailing feed / cut margin for a receipt roll (mm). */
  bottomFeedMm?: number;
  /**
   * Web receipt printing settings. Present on RECEIPT documents only; when
   * present the browser builds the dedicated print document (valid two-length
   * @page, measured height, top-anchored wrapper, neutral title).
   */
  webPrint?: WebPrintSettings;
  /** Non-fatal notes from the server (e.g. receipt paper is set to A4). */
  warnings?: string[];
  message?: string;
}

/** A document that declares a fully fixed paper size needs no measuring. */
const FIXED_PAGE_RE = /@page\s*\{[^}]*\bsize\s*:\s*[\d.]+mm\s+[\d.]+mm/i;

/**
 * Stamp `@page { size: Wmm Hmm }` onto a roll document.
 *
 * The rule is the shared one (`src/shared/printPageStamp.ts`), so the browser
 * and the desktop compute the SAME geometry: the width is the physical paper
 * (80/58), never a stale design value, and the height is the body's laid-out
 * border box — never `documentElement.scrollHeight`, which reports the hidden
 * iframe's 600px viewport (159mm) instead of the receipt's real height.
 */
function stampWebPageSize(doc: Document, source: string, meta: WebPrintDocument): void {
  stampPageSize(doc, source, {
    paper: meta.paper ?? null,
    bottomFeedMm: meta.bottomFeedMm,
    paperWidthMm: meta.paperWidthMm,
    pageHeightMm: meta.pageHeightMm,
  });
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
function printHtmlInBrowser(html: string, meta: WebPrintDocument = {}): Promise<void> {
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
          if (meta.webPrint) {
            // Dedicated receipt print document: fonts + images have settled,
            // so the measured body height is final. Writes the valid two-length
            // `@page { size: Wmm Hmm; margin: 0 }` + top-anchored wrapper CSS.
            applyWebPrintPageSize(doc, meta.webPrint);
          } else if (!FIXED_PAGE_RE.test(html)) {
            stampWebPageSize(doc, html, meta);
          }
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
      if (meta.webPrint) {
        // Wait for `document.fonts.ready` + `img.decode()` before measuring.
        void waitForPrintAssets(doc).then(doPrint, doPrint);
      } else {
        // Legacy path (labels / invoices / calibration sheets): let any
        // injected barcode images decode before the page is measured.
        setTimeout(doPrint, 80);
      }
    };

    // Receipt documents are printed from a DEDICATED standalone document (the
    // receipt markup + its own injected print CSS + neutral title) — never the
    // app DOM and never the raw builder HTML with its invalid `@page auto`.
    frame.srcdoc = meta.webPrint ? prepareWebPrintHtml(html, meta.webPrint) : html;
  });
}

/**
 * The paper size the BROWSER must be told to use.
 *
 * A web page cannot force the browser's print dialog onto 80mm paper — the
 * dialog picks the paper from the selected printer. The app can only tell the
 * owner what to choose, and make sure the DOCUMENT is laid out for that paper.
 */
function browserPaperHint(doc: WebPrintDocument): string {
  const wp = doc.webPrint;
  if (wp) {
    if (wp.sheetMode) {
      const label =
        wp.sheetPaper === 'a5' ? 'A5' : wp.sheetPaper === 'label' ? '100×150mm label sheet' : 'A4';
      return `In the print dialog choose your printer and ${label} paper (Margins: None, Scale: 100%, Headers and footers: off).`;
    }
    return `In the print dialog choose your receipt printer and ${wp.widthMm}mm paper (Margins: None, Scale: 100%, Headers and footers: off).`;
  }
  if (doc.paper === 'thermal80') {
    return 'In the print dialog choose your thermal printer and 80mm paper (Margins: None, Scale: 100%, Headers and footers: off).';
  }
  if (doc.paper === 'thermal58') {
    return 'In the print dialog choose your thermal printer and 58mm paper (Margins: None, Scale: 100%, Headers and footers: off).';
  }
  if (doc.paper === 'a4') {
    return 'In the print dialog choose A4 paper (Margins: None, Scale: 100%, Headers and footers: off).';
  }
  return 'In the print dialog choose the matching paper size (Margins: None, Scale: 100%, Headers and footers: off).';
}

/**
 * An in-app preview of the document, so the owner can SEE the roll width
 * before the browser's print dialog opens.
 *
 * The browser's own preview cannot be styled or sized by the page, and its
 * default (A4, fit-to-page) is exactly what made an 80mm receipt look like a
 * full sheet. This preview shows the receipt at its real paper width and
 * repeats the one instruction the browser needs from the owner.
 */
function showWebPreview(doc: WebPrintDocument): Promise<void> {
  return new Promise((resolve) => {
    const webPrint = doc.webPrint;
    const previewWidthMm = webPrint
      ? webPrint.sheetMode
        ? webPrint.sheetWidthMm
        : webPrint.widthMm
      : doc.paperWidthMm ?? paperWidthMm(doc.paper ?? '') ?? 80;
    const overlay = document.createElement('div');
    overlay.setAttribute('data-rokar-preview', '1');
    overlay.style.cssText = [
      'position:fixed', 'inset:0', 'z-index:2147483000',
      'background:rgba(15,23,42,0.55)', 'display:flex',
      'align-items:center', 'justify-content:center', 'padding:16px',
    ].join(';');
    const panel = document.createElement('div');
    panel.style.cssText = [
      'background:#fff', 'border-radius:10px', 'max-width:min(560px,100%)',
      'max-height:100%', 'display:flex', 'flex-direction:column',
      'box-shadow:0 20px 60px rgba(0,0,0,.35)', 'overflow:hidden',
    ].join(';');
    const head = document.createElement('div');
    head.style.cssText = [
      'padding:12px 16px', 'border-bottom:1px solid #e2e8f0',
      'font:600 14px/1.3 Arial,sans-serif', 'color:#0f172a',
      'display:flex', 'align-items:center', 'justify-content:space-between', 'gap:12px',
    ].join(';');
    const title = document.createElement('span');
    title.textContent = `${doc.title || 'Document'} preview`;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = 'Close';
    closeBtn.style.cssText = 'font:12px Arial,sans-serif;padding:4px 10px;cursor:pointer;border:1px solid #cbd5e1;border-radius:6px;background:#fff;';
    head.appendChild(title);
    head.appendChild(closeBtn);

    const hint = document.createElement('div');
    hint.style.cssText = [
      'padding:8px 16px', 'background:#f8fafc', 'border-bottom:1px solid #e2e8f0',
      'font:12px/1.4 Arial,sans-serif', 'color:#334155',
    ].join(';');
    hint.textContent = browserPaperHint(doc);

    const body = document.createElement('div');
    body.style.cssText = 'padding:16px;overflow:auto;background:#e2e8f0;display:flex;justify-content:center;';
    const frame = document.createElement('iframe');
    frame.setAttribute('title', 'Print preview');
    frame.style.cssText = [
      `width:${Math.max(120, Math.round((previewWidthMm * 96) / 25.4))}px`,
      'height:520px', 'border:0', 'background:#fff',
    ].join(';');
    body.appendChild(frame);

    const foot = document.createElement('div');
    foot.style.cssText = 'padding:12px 16px;border-top:1px solid #e2e8f0;display:flex;gap:8px;justify-content:flex-end;';
    const printBtn = document.createElement('button');
    printBtn.type = 'button';
    printBtn.textContent = 'Print';
    printBtn.style.cssText = 'font:600 13px Arial,sans-serif;padding:7px 16px;cursor:pointer;border:0;border-radius:6px;background:#2563eb;color:#fff;';
    foot.appendChild(printBtn);

    panel.appendChild(head);
    panel.appendChild(hint);
    panel.appendChild(body);
    panel.appendChild(foot);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);

    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      try {
        overlay.remove();
      } catch {
        /* ignore */
      }
      resolve();
    };
    closeBtn.onclick = finish;
    overlay.onclick = (e) => {
      if (e.target === overlay) finish();
    };
    printBtn.onclick = async () => {
      printBtn.disabled = true;
      try {
        await printHtmlInBrowser(doc.html || '', doc);
      } finally {
        finish();
      }
    };
    // The preview iframe shows the document as it prints. Receipt documents
    // are prepared through the SAME dedicated print-document builder that
    // printHtmlInBrowser uses, so the preview width matches the configured web
    // print width; other documents keep the stamped rule.
    frame.srcdoc = webPrint ? prepareWebPrintHtml(doc.html || '', webPrint) : doc.html || '';
    try {
      frame.addEventListener('load', () => {
        if (webPrint) return;
        const inner = frame.contentDocument;
        if (!inner) return;
        try {
          if (!FIXED_PAGE_RE.test(doc.html || '')) stampWebPageSize(inner, doc.html || '', doc);
        } catch {
          /* ignore */
        }
      });
    } catch {
      /* ignore */
    }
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
  const warnings = Array.isArray(doc.warnings) ? doc.warnings.slice() : [];
  // A preview opens the in-app preview (so the owner can see the real paper
  // width first); every other channel prints straight away, as it does on the
  // desktop.
  if (PREVIEW_CHANNELS.has(channel)) {
    await showWebPreview(doc);
    return { ok: true, message: 'Preview opened.', warnings };
  }
  await printHtmlInBrowser(doc.html, doc);
  // The browser picks the paper, not the app, so the owner gets told exactly
  // what to choose in the dialog that is now open.
  warnings.push(browserPaperHint(doc));
  return { ok: true, message: 'Print dialog opened.', warnings };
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
    // The client guide: the browser has no bundled PDF, so it opens the copy
    // on the Rokar website. The desktop opens the local file instead.
    case 'guide:open': {
      const requested = String(args[0] ?? 'auto');
      const language: ClientGuideLanguage =
        requested === 'en' || requested === 'ro' || requested === 'bi' ? requested : 'en';
      const url = clientGuideSiteUrl(language);
      try {
        window.open(url, '_blank', 'noopener,noreferrer');
      } catch {
        /* a blocked popup is not a crash — the owner can open the site by hand */
      }
      return { ok: true, opened: 'web', target: url, reason: 'ok', message: '' };
    }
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
