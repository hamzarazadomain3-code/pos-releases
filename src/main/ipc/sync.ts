import { can } from '../services/auth';
import { setAdminSetting } from '../services/admin';
import {
  applySync,
  clockOffsetMs,
  isSyncEnabled,
  markSent,
  pendingOperations,
  recordEntity,
  syncStatus,
  type SyncOperation,
} from '../services/sync';
import { handle } from './handle';

/**
 * The cloud sync foundation's IPC channels — Phase K.
 *
 * **The channel names are the contract.** The preload bridge, the renderer and
 * the web build all call them by these exact names, so they must never change.
 *
 * The sync is OFF by default (`sync_enabled` = false, seeded by migration 104).
 * While it is off nothing is queued and `sync:apply` refuses the whole batch,
 * so a shop that never touches the sync has an untouched database.
 *
 * **The permission surface.** `sync:enabled` is a read-only flag every signed-in
 * user may see. Everything else — the queue, the applier and the switch — is
 * **owner-gated**, exactly like the restaurant, the HR and the backup writes:
 * a cashier AND a manager are refused, the owner (the admin of this app) is in.
 */
export function registerSyncIpc(): void {
  const requireSyncOwner = (): void => {
    if (!can('owner')) throw new Error('Only the owner can manage the cloud sync');
  };

  // The switch — readable by every signed-in user, like `restaurant:enabled`.
  handle('sync:enabled', () => {
    return { enabled: isSyncEnabled() };
  });

  // The counters (how much is queued, how much came in) + the clock offset.
  handle('sync:status', () => {
    requireSyncOwner();
    return { ...syncStatus(), clock_offset_ms: clockOffsetMs() };
  });

  // The queued operations that have not been sent yet — oldest first.
  handle('sync:pending', (_e, limit?: number) => {
    requireSyncOwner();
    return pendingOperations(limit);
  });

  // Queue one entity's current state (the write path does this on its own).
  handle('sync:record', (_e, entity: string, id: number, op: 'upsert' | 'delete' = 'upsert') => {
    requireSyncOwner();
    return recordEntity(entity, Number(id), op);
  });

  // Apply the operations that came from the server (idempotent + atomic).
  handle('sync:apply', (_e, operations: SyncOperation[]) => {
    requireSyncOwner();
    return applySync(Array.isArray(operations) ? operations : []);
  });

  // Mark the sent operations as sent — they leave the queue.
  handle('sync:markSent', (_e, opIds: string[], serverTime?: string | null) => {
    requireSyncOwner();
    return markSent(Array.isArray(opIds) ? opIds : [], serverTime ?? null);
  });

  // The switch itself. It lives in `admin_settings` (migration 104), so it is
  // written through the app's ONE settings bridge — `setAdminSetting` is
  // owner-gated too, and the two gates agree.
  handle('sync:setEnabled', (_e, enabled: boolean) => {
    requireSyncOwner();
    setAdminSetting('sync_enabled', enabled ? 'true' : 'false');
    return { ok: true, enabled: isSyncEnabled() };
  });

  // The clock offset (ms): the local clock + this = the server's clock.
  handle('sync:setClockOffset', (_e, offsetMs: number) => {
    requireSyncOwner();
    const value = Math.round(Number(offsetMs) || 0);
    setAdminSetting('sync_clock_offset_ms', String(value));
    return { ok: true, offset_ms: value };
  });
}
