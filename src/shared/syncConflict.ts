/**
 * The conflict rules of the cloud sync — PURE, so they can be unit-tested
 * without a database and reused by the main process and the renderer.
 *
 * The rules (see `docs/SYNC_DESIGN.md`):
 *
 *   - The SERVER is the time authority. The client keeps its clock offset
 *     (`sync_clock_offset_ms`) and every comparison is made in the server's
 *     clock, so a shop with a wrong clock still merges correctly.
 *   - Last-writer-wins PER ENTITY: a product changed here and a product
 *     changed there do not fight over one row — the newer change wins.
 *   - SALES and STOCK MOVEMENTS are never merged automatically: they carry
 *     lines and money, so a human has to look at them (the manual merge UI).
 */

/** Who wins a conflict. `manual` = a human has to decide. */
export type SyncWinner = 'local' | 'remote' | 'manual';

/** Why the conflict resolved the way it did. */
export type ConflictReason =
  | 'only_local'
  | 'only_remote'
  | 'remote_newer'
  | 'local_newer'
  | 'equal'
  | 'manual_merge'
  | 'unknown';

export interface SyncStamp {
  /** A timestamp on the LOCAL clock (the row's `updated_at`, the queue row). */
  updated_at?: string | null;
  /** A timestamp on the SERVER's clock — the authority. */
  server_time?: string | null;
}

export interface ConflictOptions {
  /** The offset to add to the local clock to get the server's clock (ms). */
  clockOffsetMs?: number;
}

export interface ConflictDecision {
  winner: SyncWinner;
  reason: ConflictReason;
  /** True when a human has to look at the two sides. */
  needs_manual_merge: boolean;
  /** Both sides in the SERVER's clock (ms), so the numbers can be shown. */
  local_time: number | null;
  remote_time: number | null;
  /** The offset that was used. */
  clock_offset_ms: number;
}

/**
 * The entities whose conflicts are NEVER resolved automatically.
 *
 * A sale carries lines, money and a drawer; a stock movement moves the stock.
 * Overwriting one silently would lose money or stock, so the sync leaves them
 * for the owner (the manual merge UI).
 */
export const MANUAL_MERGE_ENTITIES: readonly string[] = ['sale', 'stock_movement'];

/** Is this entity one that always needs a human? */
export function needsManualMerge(entity: string): boolean {
  return MANUAL_MERGE_ENTITIES.includes(String(entity));
}

/**
 * The offset (ms) to add to the LOCAL clock to get the SERVER's clock.
 *
 * The client asks the server for the time once, stores the difference, and
 * every later comparison uses it. A bad clock therefore costs nothing after
 * the first handshake.
 */
export function clockOffsetMs(serverIso: string, localNowMs: number = Date.now()): number {
  const server = Date.parse(serverIso);
  if (!Number.isFinite(server)) return 0;
  if (!Number.isFinite(localNowMs)) return 0;
  return server - localNowMs;
}

/** The server's clock right now, given the stored offset. */
export function serverNowMs(localNowMs: number = Date.now(), offsetMs: number = 0): number {
  return localNowMs + (Number.isFinite(offsetMs) ? offsetMs : 0);
}

/** The server's clock right now, as an ISO string. */
export function serverNowIso(localNowMs: number = Date.now(), offsetMs: number = 0): string {
  return new Date(serverNowMs(localNowMs, offsetMs)).toISOString();
}

/** The instant of a stamp, in the server's clock (ms), or null. */
function effectiveTime(stamp: SyncStamp | null | undefined, offsetMs: number): number | null {
  if (!stamp) return null;
  const server = stamp.server_time ? Date.parse(stamp.server_time) : NaN;
  if (Number.isFinite(server)) return server;
  const local = stamp.updated_at ? Date.parse(stamp.updated_at) : NaN;
  if (Number.isFinite(local)) return local + offsetMs;
  return null;
}

/**
 * Decide what happens to one entity when both sides changed it.
 *
 * - Only one side has it → that side wins.
 * - Both sides have it and the entity is a sale / a stock movement → a human
 *   decides (`manual`).
 * - Otherwise the newer side wins (last-writer-wins). When the two stamps are
 *   exactly equal the LOCAL side is kept: re-writing the same row would only
 *   churn the queue.
 */
export function resolveConflict(
  entity: string,
  local: SyncStamp | null | undefined,
  remote: SyncStamp | null | undefined,
  options: ConflictOptions = {}
): ConflictDecision {
  const offset = Number.isFinite(options.clockOffsetMs) ? Number(options.clockOffsetMs) : 0;
  const localTime = effectiveTime(local, offset);
  const remoteTime = effectiveTime(remote, offset);

  if (localTime === null && remoteTime === null) {
    return {
      winner: 'local',
      reason: 'unknown',
      needs_manual_merge: false,
      local_time: null,
      remote_time: null,
      clock_offset_ms: offset,
    };
  }
  if (localTime === null) {
    return {
      winner: 'remote',
      reason: 'only_remote',
      needs_manual_merge: false,
      local_time: null,
      remote_time: remoteTime,
      clock_offset_ms: offset,
    };
  }
  if (remoteTime === null) {
    return {
      winner: 'local',
      reason: 'only_local',
      needs_manual_merge: false,
      local_time: localTime,
      remote_time: null,
      clock_offset_ms: offset,
    };
  }

  if (needsManualMerge(entity)) {
    if (localTime === remoteTime) {
      return {
        winner: 'local',
        reason: 'equal',
        needs_manual_merge: false,
        local_time: localTime,
        remote_time: remoteTime,
        clock_offset_ms: offset,
      };
    }
    return {
      winner: 'manual',
      reason: 'manual_merge',
      needs_manual_merge: true,
      local_time: localTime,
      remote_time: remoteTime,
      clock_offset_ms: offset,
    };
  }

  if (remoteTime > localTime) {
    return {
      winner: 'remote',
      reason: 'remote_newer',
      needs_manual_merge: false,
      local_time: localTime,
      remote_time: remoteTime,
      clock_offset_ms: offset,
    };
  }
  if (localTime > remoteTime) {
    return {
      winner: 'local',
      reason: 'local_newer',
      needs_manual_merge: false,
      local_time: localTime,
      remote_time: remoteTime,
      clock_offset_ms: offset,
    };
  }
  return {
    winner: 'local',
    reason: 'equal',
    needs_manual_merge: false,
    local_time: localTime,
    remote_time: remoteTime,
    clock_offset_ms: offset,
  };
}
