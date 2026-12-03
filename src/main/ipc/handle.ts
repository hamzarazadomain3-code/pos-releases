import { ipcMain } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { wrapIpcHandler } from '../ipcError';

/**
 * Item 0.2 — the ONE registration helper.
 *
 * Every business handler is wrapped so internal faults are logged with an id
 * instead of leaking a stack trace into a toast. Expected validation errors
 * are rethrown unchanged.
 *
 * WHY IT LIVES IN ITS OWN FILE
 *
 * `ipc.ts` is being split into feature folders (`ipc/inventory.ts`,
 * `ipc/sales.ts`, `ipc/restaurant.ts`, …). Every feature module registers its
 * own channels, so the helper has to be shared — and there must be exactly
 * ONE of it, or one feature's channels would be wrapped differently from
 * another's.
 */
export function handle(
  channel: string,
  listener: (event: IpcMainInvokeEvent, ...args: any[]) => unknown
): void {
  // Remove any existing handler to allow idempotent registration (e.g. for tests)
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, wrapIpcHandler(channel, listener));
}
