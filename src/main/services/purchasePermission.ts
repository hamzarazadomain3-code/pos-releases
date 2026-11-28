import { can } from './auth';

/**
 * The purchase permission, in ONE place.
 *
 * Phase 3 moved the role check INTO the services (not just the screens), so a
 * direct IPC call cannot do what the screen would refuse. This module exists so
 * the purchase services can all call the same check WITHOUT importing each
 * other (a service that imports `purchases.ts` and is imported BY `purchases.ts`
 * would be a cycle).
 *
 * The role map itself lives in `src/shared/roles.ts` and is read by the menu,
 * so the button the owner sees and the rule the service enforces can never
 * disagree.
 */
export function requirePurchasePermission(action = 'manage purchases'): void {
  if (!can('manager')) {
    throw new Error(`You do not have permission to ${action}.`);
  }
}
