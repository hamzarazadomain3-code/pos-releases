/**
 * UUIDv7 — the ONE id generator for everything the sync creates.
 *
 * RFC 9562 layout (48 bits of milliseconds, then random):
 *
 *   0                   1                   2                   3
 *   0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5 6 7 8 9 0 1 2 3 4 5 6 7 8 9 0 1
 *  +-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
 *  |                           unix_ts_ms                          |
 *  +-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
 *  |          unix_ts_ms           |  ver  |       rand_a          |
 *  +-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
 *  |var|                        rand_b                             |
 *  +-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
 *  |                            rand_b                             |
 *  +-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+-+
 *
 * Why v7 and not v4: the timestamp is IN the id, so an id sorts in creation
 * order and the server can tell which side is older without trusting any
 * clock. The random tail keeps two shops from colliding.
 *
 * Two functions:
 *   - `uuidv7(now, random)` — the PURE form (the timestamp and the randomness
 *     are injectable, so a test can pin it).
 *   - `newUuid()` — the one the app uses: the same, but MONOTONIC inside one
 *     millisecond, so two ids created in the same millisecond still sort in
 *     creation order.
 */

/** 74 random bits (12 for rand_a + 62 for rand_b). */
const RANDOM_MASK = (1n << 74n) - 1n;
/** The low 62 bits of rand_b. */
const RAND_B_MASK = (1n << 62n) - 1n;

/** 74 random bits from the injected randomness. */
function random74(random: () => number = Math.random): bigint {
  const a = BigInt(Math.floor(Math.max(0, Math.min(1, random())) * 0x100000000));
  const b = BigInt(Math.floor(Math.max(0, Math.min(1, random())) * 0x100000000));
  const c = BigInt(Math.floor(Math.max(0, Math.min(1, random())) * 0x100000000));
  return ((a << 64n) | (b << 32n) | c) & RANDOM_MASK;
}

/** The 48-bit millisecond timestamp as 12 hex characters. */
function timeHex(ms: number): string {
  const value = BigInt(Math.max(0, Math.floor(ms))) & 0xffffffffffffn;
  return value.toString(16).padStart(12, '0');
}

/**
 * Lay the bits out in the UUIDv7 shape.
 *
 * The version nibble (0111) and the variant bits (10) are fixed, so every id
 * this module produces is a valid UUIDv7.
 *
 *   bytes 0-5   the 48-bit timestamp
 *   byte  6     0111 (the version) + rand_a[11:8]
 *   byte  7     rand_a[7:0]
 *   byte  8     10 (the variant) + rand_b[61:56]
 *   bytes 9-15  rand_b[55:0]
 */
function formatUuidv7(ms: number, random: bigint): string {
  const r = random & RANDOM_MASK;
  const randA = (r >> 62n) & 0xfffn; // the top 12 bits
  const randB = r & RAND_B_MASK; // the low 62 bits
  const b6 = (0x70 | Number((randA >> 8n) & 0xffn)).toString(16).padStart(2, '0');
  const b7 = (randA & 0xffn).toString(16).padStart(2, '0');
  const b8 = (0x80 | Number((randB >> 56n) & 0x3fn)).toString(16).padStart(2, '0');
  const rest = (randB & 0xffffffffffffffn).toString(16).padStart(14, '0');
  const time = timeHex(ms);
  return `${time.slice(0, 8)}-${time.slice(8, 12)}-${b6}${b7}-${b8}${rest.slice(0, 2)}-${rest.slice(2, 14)}`;
}

/**
 * A UUIDv7 for a given instant.
 *
 * Pure: the same `(now, random)` always gives the same id, which is what the
 * tests need. Use {@link newUuid} in the app.
 */
export function uuidv7(now: number = Date.now(), random: () => number = Math.random): string {
  return formatUuidv7(now, random74(random));
}

// ── The monotonic generator the app uses ────────────────────────────────────
let lastMs = 0;
let lastRandom = 0n;

/**
 * A fresh UUIDv7 that always sorts AFTER the last one this process made.
 *
 * Inside one millisecond the random tail is incremented instead of redrawn,
 * so the ids keep the creation order even when a shop saves a hundred rows in
 * the same tick.
 */
export function newUuid(): string {
  const ms = Date.now();
  let random: bigint;
  if (ms === lastMs) {
    random = (lastRandom + 1n) & RANDOM_MASK;
  } else {
    random = random74();
  }
  lastMs = ms;
  lastRandom = random;
  return formatUuidv7(ms, random);
}

/** Is this string a UUIDv7 this module could have made? (the shape only) */
export function isUuidv7(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

/** The millisecond timestamp an id carries (the first 48 bits). */
export function uuidv7Timestamp(value: string): number | null {
  if (!isUuidv7(value)) return null;
  const hex = value.replace(/-/g, '').slice(0, 12);
  const ms = Number.parseInt(hex, 16);
  return Number.isFinite(ms) ? ms : null;
}
