#!/usr/bin/env node
/**
 * The web RPC transport — the PURE suite.
 *
 * The browser talks to the Cloudflare Worker over POST /api/rpc. Chrome may
 * carry that over HTTP/3 (QUIC), and a QUIC connection that has been idle for
 * longer than the negotiated idle timeout is DEAD without the browser knowing:
 * the next POST on it fails with
 * `net::ERR_QUIC_PROTOCOL_ERROR.QUIC_NETWORK_IDLE_TIMEOUT` and Chrome does NOT
 * replay a POST. The app polls /api/rpc every minute, so a backgrounded tab
 * or a sleeping laptop hits exactly that case.
 *
 * The transport therefore retries - but a blind retry of a POST can run the
 * handler twice (a retried sale becomes TWO sales). These checks pin the two
 * halves of the fix:
 *
 *   1. the retry policy - what is replayed, what is not, and how many times;
 *   2. the request id - ONE id per logical call, the SAME on every attempt,
 *      so the server can recognise a replay and answer it from its cache.
 *
 * Usage (after `npm run build:main`):
 *   node scripts/test_rpcRetry.cjs
 */

const path = require('path');

const PROJECT_ROOT = path.resolve(__dirname, '..');

let checks = 0;
let failures = 0;

function check(name, condition, detail) {
  checks++;
  if (!condition) failures++;
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}${detail ? ' -- ' + detail : ''}`);
  return condition;
}

function section(title) {
  console.log(`\n=== ${title} ===`);
}

const {
  RPC_REQUEST_ID_HEADER,
  RPC_RETRY_DELAYS_MS,
  RPC_KEEPALIVE_PATH,
  RPC_KEEPALIVE_INTERVAL_MS,
  RPC_KEEPALIVE_BACKOFF_MAX,
  RpcTransportError,
  classifyRpcResponse,
  isRetryableRpcError,
  markRpcActivity,
  newRpcRequestId,
  rpcErrorStatus,
  rpcFailureMessage,
  rpcIdleMs,
  startRpcKeepAlive,
  withRpcRetry,
} = require(path.join(PROJECT_ROOT, 'dist', 'shared', 'rpcRetry.js'));

async function main() {
  console.log('=== Rokar POS - the web RPC transport (pure) ===');

  // ── A. The retry policy ──────────────────────────────────────────────────
  section('A. What gets replayed, and how often');

  {
    const attempts = [];
    const value = await withRpcRetry(
      async (id) => {
        attempts.push(id);
        return 'done';
      },
      { sleep: async () => {}, jitter: () => 0 }
    );
    check('a call that works is NOT retried', attempts.length === 1, `attempts=${attempts.length}`);
    check('the answer is returned untouched', value === 'done');
    check('the request id is not empty', typeof attempts[0] === 'string' && attempts[0].length > 8, attempts[0]);
  }

  {
    // A dropped connection: the first attempt throws like a dead QUIC session.
    const ids = [];
    const slept = [];
    const value = await withRpcRetry(
      async (id) => {
        ids.push(id);
        if (ids.length === 1) throw new TypeError('Failed to fetch');
        return 'recovered';
      },
      {
        sleep: async (ms) => {
          slept.push(ms);
        },
        jitter: () => 0,
      }
    );
    check('a network failure is replayed', ids.length === 2, `attempts=${ids.length}`);
    check('the replay succeeds and the value comes back', value === 'recovered');
    check('the SAME request id is used on every attempt', ids[0] === ids[1], `${ids[0]} vs ${ids[1]}`);
    check('the wait before the replay is the policy delay', slept.length === 1 && slept[0] === RPC_RETRY_DELAYS_MS[1], `slept=${JSON.stringify(slept)}`);
  }

  {
    // Every attempt fails: the transport must give up, not spin.
    const ids = [];
    let thrown = null;
    try {
      await withRpcRetry(
        async (id) => {
          ids.push(id);
          throw new TypeError('Failed to fetch');
        },
        { sleep: async () => {}, jitter: () => 0 }
      );
    } catch (e) {
      thrown = e;
    }
    check('a dead network gives up after the policy attempts', ids.length === RPC_RETRY_DELAYS_MS.length, `attempts=${ids.length}`);
    check('the failure is re-thrown to the caller', thrown instanceof Error && /Failed to fetch/.test(thrown.message), thrown && thrown.message);
    check('every attempt carried the SAME request id', new Set(ids).size === 1, `ids=${ids.length}`);
  }

  {
    // The server answered - that answer is the truth and must not be replayed.
    const ids = [];
    let thrown = null;
    try {
      await withRpcRetry(
        async (id) => {
          ids.push(id);
          throw new RpcTransportError('Trial ended', { retryable: false, status: 402, kind: 'rpc' });
        },
        { sleep: async () => {}, jitter: () => 0 }
      );
    } catch (e) {
      thrown = e;
    }
    check('a definite server answer is NOT replayed', ids.length === 1, `attempts=${ids.length}`);
    check('the server message survives', thrown && thrown.message === 'Trial ended', thrown && thrown.message);
    check('the status survives', thrown && rpcErrorStatus(thrown) === 402, String(thrown && rpcErrorStatus(thrown)));
  }

  {
    const waits = [];
    await withRpcRetry(
      async () => {
        throw new TypeError('Failed to fetch');
      },
      {
        sleep: async (ms) => {
          waits.push(ms);
        },
        jitter: () => 0,
      }
    ).catch(() => {});
    check('the waits grow (no hot loop)', JSON.stringify(waits) === JSON.stringify(RPC_RETRY_DELAYS_MS.slice(1)), `waits=${JSON.stringify(waits)}`);
  }

  // ── B. The response classification ───────────────────────────────────────
  section('B. What counts as a transport failure');

  {
    let ok = null;
    try {
      ok = classifyRpcResponse(200, { ok: true });
    } catch {
      ok = null;
    }
    check('a real answer passes through', ok !== null && ok.ok === true);
  }

  {
    let thrown = null;
    try {
      classifyRpcResponse(200, { ok: false, error: 'Not enough stock' });
    } catch (e) {
      thrown = e;
    }
    check('a JSON failure is NOT retryable', thrown !== null && isRetryableRpcError(thrown) === false, thrown && String(thrown.retryable));
    check('the server text is kept', thrown && thrown.message === 'Not enough stock', thrown && thrown.message);
  }

  {
    // The response body never arrived as JSON - a cut-off answer.
    let thrown = null;
    try {
      classifyRpcResponse(200, null);
    } catch (e) {
      thrown = e;
    }
    check('a missing body IS retryable', thrown !== null && isRetryableRpcError(thrown) === true);
    check('a missing body is reported as a network failure', thrown && thrown.kind === 'network', thrown && thrown.kind);
  }

  {
    let thrown = null;
    try {
      classifyRpcResponse(503, null);
    } catch (e) {
      thrown = e;
    }
    check('a gateway status IS retryable', thrown !== null && isRetryableRpcError(thrown) === true);
    check('a gateway status is reported as a gateway failure', thrown && thrown.kind === 'gateway', thrown && thrown.kind);
  }

  {
    // A 4xx is the server's answer even when the body did not arrive.
    let thrown = null;
    try {
      classifyRpcResponse(401, null);
    } catch (e) {
      thrown = e;
    }
    check('a 4xx without a body is NOT retryable', thrown !== null && isRetryableRpcError(thrown) === false);
  }

  {
    let thrown = null;
    try {
      classifyRpcResponse(401, { ok: false, error: 'Session expired' });
    } catch (e) {
      thrown = e;
    }
    check('a rejected session is an auth failure', thrown && thrown.kind === 'auth', thrown && thrown.kind);
    check('a rejected session is NOT retryable', thrown && isRetryableRpcError(thrown) === false);
  }

  // ── C. The honest messages ───────────────────────────────────────────────
  section('C. The messages the owner sees');

  {
    const net = new RpcTransportError('Network request failed', { kind: 'network' });
    const msg = rpcFailureMessage(net);
    check('a network failure is NOT reported as a server fault', /connection/i.test(msg), msg);
    const gateway = new RpcTransportError('x', { kind: 'gateway' });
    check('a gateway failure says "not saved"', /not saved/i.test(rpcFailureMessage(gateway)), rpcFailureMessage(gateway));
    const server = new RpcTransportError('Not enough stock', { kind: 'rpc' });
    check("a server's own answer is passed through", rpcFailureMessage(server) === 'Not enough stock', rpcFailureMessage(server));
  }

  // ── D. The request id ────────────────────────────────────────────────────
  section('D. The request id');

  {
    const a = newRpcRequestId();
    const b = newRpcRequestId();
    check('the id is a non-empty string', typeof a === 'string' && a.length > 8, a);
    check('two ids differ', a !== b, `${a} / ${b}`);
    check('the header name is the one the server reads', RPC_REQUEST_ID_HEADER === 'x-rokar-rpc-id', RPC_REQUEST_ID_HEADER);
  }

  // ── E. The keep-alive ────────────────────────────────────────────────────
  //
  // The edge ALWAYS advertises HTTP/3 for workers.dev and overwrites any
  // `alt-svc` a Worker sends, so the browser uses QUIC. A QUIC session idle for
  // ~60-70 s is dead without the browser knowing and the next POST on it dies
  // with net::ERR_QUIC_PROTOCOL_ERROR.QUIC_NETWORK_IDLE_TIMEOUT. The ping
  // keeps the session alive so no call ever lands on a dead connection.
  section('E. The keep-alive');

  {
    check('the ping is a static file on the edge (no Worker request)', RPC_KEEPALIVE_PATH === '/app/ping.txt', RPC_KEEPALIVE_PATH);
    check(
      'the ping interval is well under the measured ~60-70 s idle timeout',
      RPC_KEEPALIVE_INTERVAL_MS > 0 && RPC_KEEPALIVE_INTERVAL_MS <= 20000,
      `${RPC_KEEPALIVE_INTERVAL_MS}ms`
    );
    check('a failed ping backs off instead of firing every 15 s', RPC_KEEPALIVE_BACKOFF_MAX >= 2, RPC_KEEPALIVE_BACKOFF_MAX);
  }

  {
    // A fresh connection is NOT idle -> no ping needed.
    markRpcActivity();
    check('a just-used origin is not idle', rpcIdleMs() < 1000, `${rpcIdleMs()}ms`);
  }

  {
    // The ping fires when the origin has been idle, and it stops on request.
    const urls = [];
    let ticks = [];
    const stop = startRpcKeepAlive({
      intervalMs: 1000,
      path: '/app/ping.txt',
      fetchImpl: async (url) => {
        urls.push(url);
        return { ok: true };
      },
      setTimeoutImpl: (fn, ms) => {
        ticks.push(ms);
        return ticks.length;
      },
      clearTimeoutImpl: () => {},
    });
    check('the keep-alive schedules a timer', ticks.length === 1, `ticks=${ticks.length}`);
    check('the first wait is the interval', ticks[0] === 1000, `${ticks[0]}ms`);
    stop();
  }

  {
    // The origin has been quiet for a while -> the ping must go out.
    markRpcActivity(Date.now() - 10 * 60 * 1000);
    const urls = [];
    let next = null;
    const stop = startRpcKeepAlive({
      intervalMs: 1000,
      fetchImpl: async (url) => {
        urls.push(url);
        return { ok: true };
      },
      setTimeoutImpl: (fn) => {
        next = fn;
        return 1;
      },
      clearTimeoutImpl: () => {},
    });
    await next();
    check('an idle origin is pinged', urls.length === 1, `urls=${JSON.stringify(urls)}`);
    check('the ping asks for the static file', urls[0] === '/app/ping.txt', urls[0]);
    stop();
  }

  {
    // A FAILED ping must back off: pinging a dead connection every second
    // would print one red line every second.
    markRpcActivity(Date.now() - 10 * 60 * 1000);
    const waits = [];
    let next = null;
    const stop = startRpcKeepAlive({
      intervalMs: 1000,
      fetchImpl: async () => {
        throw new Error('connection gone');
      },
      setTimeoutImpl: (fn, ms) => {
        waits.push(ms);
        next = fn;
        return waits.length;
      },
      clearTimeoutImpl: () => {},
    });
    await next();
    await next();
    check('a failed ping waits longer than the interval', waits[1] > waits[0], `${waits[0]} -> ${waits[1]}`);
    check('the back-off is capped', waits[1] <= 1000 * RPC_KEEPALIVE_BACKOFF_MAX, `${waits[1]}ms`);
    stop();
  }

  {
    // A successful call marks the origin as used, so the keep-alive stays
    // quiet while the cashier is working.
    markRpcActivity();
    await withRpcRetry(async () => 'ok', { sleep: async () => {}, jitter: () => 0 });
    check('a successful call keeps the origin fresh', rpcIdleMs() < 1000, `${rpcIdleMs()}ms`);
  }

  console.log(`\n${checks - failures}/${checks} checks passed`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    process.exit(1);
  }
  console.log('ALL PASSED');
  process.exit(0);
}

main().catch((e) => {
  console.error('test_rpcRetry crashed:', e);
  process.exit(1);
});
