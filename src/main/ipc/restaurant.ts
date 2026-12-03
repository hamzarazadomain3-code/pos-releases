import { can } from '../services/auth';
import {
  addTableOrderItem,
  createKotTemplate,
  createTable,
  createTableOrder,
  deleteKotTemplate,
  deleteTable,
  getTableOrder,
  getTableOrderItems,
  isRestaurantEnabled,
  listKotTemplates,
  listTableOrders,
  listTables,
  mergeTableOrders,
  payTableOrder,
  splitTableOrder,
  updateKotTemplate,
  updateTable,
  updateTableOrderStatus,
} from '../services/restaurant';
import { printKot } from '../services/restaurantKot';
import { handle } from './handle';

/**
 * The restaurant feature's IPC channels — Phase J's module, in its own
 * feature folder (the pattern the technical-debt phase starts).
 *
 * **The channel names are the contract.** The preload bridge, the renderer
 * and the web build all call them by these exact names, so they must never
 * change. `scripts/test_ipcFeatureFolders.cjs` pins them.
 *
 * The module is OFF by default: the toggle hides the menu, the route guard
 * refuses the page and every service call refuses. The management calls are
 * owner-gated (the owner owns the floor plan and the money rules).
 */
export function registerRestaurantIpc(): void {
  const requireRestaurantOwner = (): void => {
    if (!can('owner')) throw new Error('Only the owner can manage restaurant settings');
  };

  handle('restaurant:enabled', () => {
    return { enabled: isRestaurantEnabled() };
  });
  handle('restaurant:tables:list', () => {
    requireRestaurantOwner();
    return listTables();
  });
  handle('restaurant:tables:create', (_e, input) => {
    requireRestaurantOwner();
    return createTable(input);
  });
  handle('restaurant:tables:update', (_e, id: number, input) => {
    requireRestaurantOwner();
    return updateTable(id, input);
  });
  handle('restaurant:tables:delete', (_e, id: number) => {
    requireRestaurantOwner();
    return deleteTable(id);
  });
  handle('restaurant:orders:list', (_e, status?: string, tableId?: number) => {
    requireRestaurantOwner();
    return listTableOrders(status, tableId);
  });
  handle('restaurant:orders:get', (_e, id: number) => {
    requireRestaurantOwner();
    return getTableOrder(id);
  });
  handle('restaurant:orders:items', (_e, orderId: number) => {
    requireRestaurantOwner();
    return getTableOrderItems(orderId);
  });
  handle('restaurant:orders:create', (_e, input) => {
    requireRestaurantOwner();
    return createTableOrder(input);
  });
  handle('restaurant:orders:addItem', (_e, orderId: number, input) => {
    requireRestaurantOwner();
    return addTableOrderItem(orderId, input);
  });
  handle('restaurant:orders:updateStatus', (_e, orderId: number, status: 'open' | 'held' | 'paid' | 'cancelled') => {
    requireRestaurantOwner();
    return updateTableOrderStatus(orderId, status);
  });
  handle('restaurant:orders:pay', (_e, orderId: number, payments: Array<{ mode: string; amount: number; reference?: string; tip_amount?: number }>) => {
    requireRestaurantOwner();
    return payTableOrder(orderId, payments);
  });
  handle('restaurant:orders:split', (_e, fromOrderId: number, itemsToMove: Array<{ item_id: number; new_table_id: number }>) => {
    requireRestaurantOwner();
    return splitTableOrder(fromOrderId, itemsToMove);
  });
  handle('restaurant:orders:merge', (_e, fromOrderId: number, toOrderId: number) => {
    requireRestaurantOwner();
    return mergeTableOrders(fromOrderId, toOrderId);
  });
  handle('restaurant:kot:list', () => {
    requireRestaurantOwner();
    return listKotTemplates();
  });
  handle('restaurant:kot:create', (_e, input) => {
    requireRestaurantOwner();
    return createKotTemplate(input);
  });
  handle('restaurant:kot:update', (_e, id: number, input) => {
    requireRestaurantOwner();
    return updateKotTemplate(id, input);
  });
  handle('restaurant:kot:delete', (_e, id: number) => {
    requireRestaurantOwner();
    return deleteKotTemplate(id);
  });
  handle('restaurant:kot:print', (_e, orderId: number, templateId?: number) => {
    requireRestaurantOwner();
    return printKot(orderId, templateId);
  });
}
