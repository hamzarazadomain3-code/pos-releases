// rpcRetry — the ONE retry policy for every browser → Worker transport.
//
// WHY this exists
// ---------------
// The web app talks to the Cloudflare Worker over `POST /api/rpc`. Chrome may
// carry that request over HTTP/3 (QUIC) — the live worker advertises
// `alt-svc: h3=":443"`. A QUIC connection that has been idle for longer than
// the negotiated idle timeout is DEAD without the browser knowing, and the
// next request on it fails with
// `net::ERR_QUIC_PROTOCOL_ERROR.QUIC_NETWORK_IDLE_TIMEOUT`.
//
// Chrome does NOT replay a POST after such a failure (only idempotent methods
// are replayed automatically), so a single stale connection breaks one call.
// The app polled `/api/rpc` every 60 s (badges, dashboard, trial), and a
// backgrounded tab / a sleeping laptop / a Wi-Fi change makes exactly those
// calls land on the dead connection.
//
// WHY a retry needs an id
// -----------------------
// A blind retry of a POST can run the handler twice — a retried sale becomes
// TWO sales. So every logical call carries an id (`x-rokar-rpc-id`) that the
// shop's Durable Object remembers: a repeated id is answered from the cache
// instead of running the handler again. The id is generated ONCE per logical
// call and is the SAME on every attempt — that is what makes the retry safe.
//
// WHAT is retried
// ---------------
//   • a network failure (fetch threw — the QUIC case, an offline tablet, …)
//   • a gateway status (502 / 503 / 504)
//   • a response body that never arrived as JSON (a cut-off response)
// WHAT is NOT retried
// -------------------
//   • any answer the server actually gave: a 4xx, or `{ ok:false }` with a
//     JSON body. That answer is the truth — replaying it would only repeat it.

/** The header that carries the idempotency id. Mirrored by the Worker + the DO. */
export const RPC_REQUEST_ID_HEADER = 'x-rokar-rpc-id';

// ---------------------------------------------------------------------------
// The keep-alive — why the connection must never go idle
// ---------------------------------------------------------------------------
//
// The edge on `workers.dev` ALWAYS advertises HTTP/3 (`alt-svc: h3=":443"`) and
// it OVERWRITES a Worker's own `alt-svc` header (verified live: a Worker that
// answered `alt-svc: clear` still shipped `alt-svc: h3=":443"; ma=86400`), so
// the browser will always try QUIC for this origin. Measured on the live
// worker: a connection that has been idle for ~60-70 s is dead without the
// browser knowing, and the next POST on it fails with
// `net::ERR_QUIC_PROTOCOL_ERROR.QUIC_NETWORK_IDLE_TIMEOUT` (Chrome does not
// replay a POST).
//
// The app polls `/api/rpc` every 60 s — right at that edge — which is why one
// poll per minute died and the retry had to carry the call. The real fix is to
// stop the connection from EVER going idle: a tiny GET every 15 s keeps the
// QUIC session fresh, so the POST never lands on a dead connection. Measured
// live: after 90 s of pinging the POST answered in 46 ms.
//
// The ping is a STATIC FILE served by the edge, not a Worker route: it costs
// no Worker request, no Durable Object work and no account quota.

/** The static file the keep-alive pings. Served by the edge (no Worker). */
export const RPC_KEEPALIVE_PATH = '/app/ping.txt';

/**
 * How often the transport pings the origin. The measured idle timeout that
 * killed the calls was ~60-70 s, so the ping must stay well under it — 15 s
 * leaves a 4x margin even on a network with a shorter timeout.
 */
export const RPC_KEEPALIVE_INTERVAL_MS = 15000;

/**
 * How long the keep-alive waits after a FAILED ping. A dead QUIC session is
 * NOT discarded by the browser on the first failure (measured: the next
 * attempt failed too), so pinging every 15 s into a dead connection would
 * print one red line every 15 s. The ping therefore backs off.
 */
export const RPC_KEEPALIVE_BACKOFF_MAX = 4;

let lastRpcActivityAt = 0;

/** Remember that the origin was just used (a call succeeded, or a ping landed). */
export function markRpcActivity(at: number = Date.now()): void {
  lastRpcActivityAt = at;
}

/** How long the origin has been idle, in ms (0 when it was never used). */
export function rpcIdleMs(now: number = Date.now()): number {
  if (!lastRpcActivityAt) return Number.POSITIVE_INFINITY;
  return Math.max(0, now - lastRpcActivityAt);
}

export interface RpcKeepAliveOptions {
  /** How often to ping. Defaults to `RPC_KEEPALIVE_INTERVAL_MS`. */
  intervalMs?: number;
  /** The URL to ping. Defaults to `RPC_KEEPALIVE_PATH`. */
  path?: string;
  /** Injectable fetch (the tests). */
  fetchImpl?: (url: string, init?: RequestInit) => Promise<unknown>;
  /** Injectable timer (the tests). */
  setTimeoutImpl?: (fn: () => void, ms: number) => unknown;
  /** Injectable timer cancel (the tests). */
  clearTimeoutImpl?: (handle: unknown) => void;
}

/**
 * Keep the origin's connection alive so no `/api/rpc` call ever lands on a
 * dead QUIC session.
 *
 * The ping is fire-and-forget: it never throws and never surfaces anything to
 * the user — the app's own retry policy is what handles a call. A failed ping
 * means the connection is gone (a Wi-Fi change, a sleeping laptop); the ping
 * then backs off instead of printing a red line every 15 s.
 *
 * Returns a function that stops the keep-alive.
 */
export function startRpcKeepAlive(options: RpcKeepAliveOptions = {}): () => void {
  const intervalMs = Math.max(1000, options.intervalMs ?? RPC_KEEPALIVE_INTERVAL_MS);
  const path = options.path ?? RPC_KEEPALIVE_PATH;
  const doFetch =
    options.fetchImpl ??
    ((url: string) => fetch(url, { method: 'GET', cache: 'no-store' }));
  const setTimer =
    options.setTimeoutImpl ?? ((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms));
  const clearTimer =
    options.clearTimeoutImpl ?? ((handle: unknown) => globalThis.clearTimeout(handle as number));

  let stopped = false;
  let failures = 0;
  let handle: unknown = null;

  const schedule = (): void => {
    if (stopped) return;
    // The FIRST failure already doubles the wait: a dead QUIC session is not
    // discarded by the browser on the first failure, so pinging again after
    // 15 s would very likely fail again (and print another red line).
    const wait =
      failures > 0 ? intervalMs * Math.min(RPC_KEEPALIVE_BACKOFF_MAX, failures + 1) : intervalMs;
    handle = setTimer(() => {
      void tick();
    }, wait);
  };

  const tick = async (): Promise<void> => {
    if (stopped) return;
    // The origin was used a moment ago — the connection is fresh, nothing to do.
    if (rpcIdleMs() < intervalMs) {
      schedule();
      return;
    }
    try {
      await doFetch(path);
      markRpcActivity();
      failures = 0;
    } catch {
      // The connection is gone. Back off; the app's retry policy rebuilds it.
      failures += 1;
    }
    schedule();
  };

  schedule();
  return () => {
    stopped = true;
    if (handle !== null) clearTimer(handle);
  };
}

/**
 * The wait BEFORE each attempt, in ms. Index 0 is the first attempt (no wait).
 * Three attempts: now, +0.4 s, +1.2 s — long enough for Chrome to drop the
 * dead QUIC session and open a fresh one, short enough that a cashier does
 * not notice.
 */
export const RPC_RETRY_DELAYS_MS: readonly number[] = [0, 400, 1200];

/** How much random jitter (ms) is added to every wait after the first attempt. */
export const RPC_RETRY_JITTER_MS = 120;

export type RpcFailureKind = 'network' | 'gateway' | 'server' | 'auth' | 'rpc';

export interface RpcErrorOptions {
  /** Whether the transport may try again. Defaults to true (network-ish). */
  retryable?: boolean;
  /** The HTTP status, when the server answered at all. */
  status?: number;
  /** What kind of failure this is — used to pick an honest message. */
  kind?: RpcFailureKind;
}

/**
 * The error the transport throws.
 *
 * `retryable === false` means "the server answered; do not replay this".
 * Anything else (a plain `TypeError: Failed to fetch`, for instance) is
 * treated as retryable, because that is what a dropped connection looks like.
 */
export class RpcTransportError extends Error {
  readonly retryable: boolean;
  readonly status?: number;
  readonly kind: RpcFailureKind;

  constructor(message: string, options: RpcErrorOptions = {}) {
    super(message);
    this.name = 'RpcTransportError';
    this.retryable = options.retryable !== false;
    this.status = options.status;
    this.kind = options.kind ?? 'rpc';
    // Keep `instanceof` working when the class is compiled down to ES5.
    Object.setPrototypeOf(this, RpcTransportError.prototype);
  }
}

/** True when the failure may be replayed. Unknown errors count as network-ish. */
export function isRetryableRpcError(error: unknown): boolean {
  if (error instanceof RpcTransportError) return error.retryable;
  if (error && typeof error === 'object' && 'retryable' in error) {
    return Boolean((error as { retryable?: unknown }).retryable);
  }
  return true;
}

/** The HTTP status of a failed call, when the server answered at all. */
export function rpcErrorStatus(error: unknown): number | undefined {
  if (error instanceof RpcTransportError) return error.status;
  if (error && typeof error === 'object' && 'status' in error) {
    const status = (error as { status?: unknown }).status;
    if (typeof status === 'number') return status;
  }
  return undefined;
}

/**
 * A fresh id for ONE logical call.
 *
 * `crypto.randomUUID` needs a secure context; the app is always served over
 * https, but the fallback keeps the transport working in a plain http dev
 * host instead of throwing.
 */
export function newRpcRequestId(): string {
  try {
    const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
    if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
      const id = cryptoObj.randomUUID();
      if (typeof id === 'string' && id) return id;
    }
  } catch {
    /* fall through to the non-crypto id */
  }
  return `rpc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * The error a browser transport should show for a failed call.
 *
 * A network failure must never be reported as "wrong password" or as a
 * server fault — the owner needs to know the request never reached the shop.
 */
export function rpcFailureMessage(error: unknown, fallback = 'Request failed'): string {
  const kind = error instanceof RpcTransportError ? error.kind : undefined;
  if (kind === 'network') {
    return 'Connection problem — the request could not reach the server. Check the internet connection and try again.';
  }
  if (kind === 'gateway') {
    return 'The server is temporarily unreachable. The request was not saved — please try again.';
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  return message || fallback;
}

export interface RpcRetryOptions {
  /** The wait before each attempt. Defaults to `RPC_RETRY_DELAYS_MS`. */
  delays?: readonly number[];
  /** The sleep used between attempts (injectable for the tests). */
  sleep?: (ms: number) => Promise<void>;
  /** The jitter added to each wait (injectable for the tests). */
  jitter?: () => number;
  /** How many attempts to make. Defaults to the length of `delays`. */
  attempts?: number;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });

const defaultJitter = (): number => Math.floor(Math.random() * RPC_RETRY_JITTER_MS);

/**
 * Run `attempt` until it succeeds, retrying only the failures that are safe
 * to replay.
 *
 * `attempt` receives the request id — the SAME id on every attempt, so the
 * server can recognise a replay and answer it from its cache instead of
 * running the handler twice.
 */
export async function withRpcRetry<T>(
  attempt: (requestId: string) => Promise<T>,
  options: RpcRetryOptions = {}
): Promise<T> {
  const delays = options.delays ?? RPC_RETRY_DELAYS_MS;
  const sleep = options.sleep ?? defaultSleep;
  const jitter = options.jitter ?? defaultJitter;
  const attempts = Math.max(1, options.attempts ?? delays.length);
  const requestId = newRpcRequestId();

  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    const wait = delays[Math.min(i, delays.length - 1)] ?? 0;
    if (wait > 0) await sleep(wait + jitter());
    try {
      const result = await attempt(requestId);
      // The origin answered, so the connection is fresh — the keep-alive does
      // not need to ping while the app is busy.
      markRpcActivity();
      return result;
    } catch (error) {
      lastError = error;
      if (!isRetryableRpcError(error)) throw error;
      if (i === attempts - 1) break;
    }
  }
  throw lastError instanceof Error ? lastError : new RpcTransportError(String(lastError ?? 'Request failed'));
}

/**
 * The shared classification for a browser transport.
 *
 * `body` is the parsed JSON (null when the body was not JSON at all).
 * A server that answered with `{ ok:false }` is telling the truth — never
 * replay that. A missing body on a 5xx, or on a 200 whose body was cut off,
 * is a transport failure — replay it.
 */
export function classifyRpcResponse(
  status: number,
  body: { ok?: boolean; error?: string } | null
): { ok: true } {
  if (body && body.ok === true) return { ok: true };
  const message = (body && body.error) || `Request failed (${status})`;
  const gateway = status === 502 || status === 503 || status === 504;
  if (!body) {
    // No JSON at all. A 2xx whose body never arrived is a cut-off response,
    // and a 5xx is an edge error — both are worth a replay. A 4xx is the
    // server's answer even without a body, so it is NOT replayed.
    const clientError = status >= 400 && status < 500;
    throw new RpcTransportError(message, {
      retryable: !clientError,
      status,
      kind: gateway ? 'gateway' : clientError ? 'rpc' : 'network',
    });
  }
  // The server answered with a definite failure. Only the gateway statuses
  // are worth a replay; anything else is the truth.
  throw new RpcTransportError(message, {
    retryable: gateway,
    status,
    kind: status === 401 || status === 403 ? 'auth' : 'rpc',
  });
}
