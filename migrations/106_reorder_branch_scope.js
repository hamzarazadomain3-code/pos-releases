/**
 * Migration 106 — Smart Reorder: the optional branch / warehouse scope
 * (Phase B, gap 2).
 *
 * TWO new admin settings and nothing else:
 *
 *   reorder_scope_branch   = 'false' | 'true'
 *   reorder_scope_warehouse = 'false' | 'true'
 *
 * When they are OFF (the default, and the shipped behaviour) the reorder
 * suggestions aggregate the WHOLE shop — exactly like the purchase-order
 * list, which is also shop-wide. A single-branch shop therefore sees no
 * change at all.
 *
 * `reorder_scope_branch = 'true'` takes the demand average and the "already
 * on order" figure from the CURRENT branch only
 * (`settings.current_branch_id`, the branch the till is on). The stock is
 * still the shared `products.stock_qty` pool.
 *
 * `reorder_scope_warehouse = 'true'` lets the owner pick a warehouse on the
 * page; the stock figure is then that warehouse's own row in
 * `product_warehouse_stock` instead of the shop-wide rollup. The demand is
 * still the branch / shop figure — sales are not tagged per warehouse.
 *
 * Both settings are seeded with INSERT OR IGNORE, so an existing value is
 * never overwritten, and a second run changes nothing.
 */

exports.up = function (db) {
  const hasTable = (t) =>
    !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t);

  if (!hasTable('admin_settings')) return;

  const seed = db.prepare('INSERT OR IGNORE INTO admin_settings (key, value) VALUES (?, ?)');
  seed.run('reorder_scope_branch', 'false');
  seed.run('reorder_scope_warehouse', 'false');
};
