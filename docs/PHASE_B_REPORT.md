# Phase B — Smart Reorder (purchase suggestions)

**Status: DONE WITH GAPS**

Built the reorder formula, the service, the migration, the IPC/preload bridge, the
screen, the sidebar entry and the dashboard widget. The formula, grouping and
permission rules are covered by two new permanent suites. The gaps are listed at
the bottom and are not hidden.

---

## What shipped

### 1. One formula, pure and testable — `src/shared/reorderMath.ts`

```
avg_daily      = units sold in the window / window days   (completed sales only)
usable_stock   = stock − batches expiring before the lead time ends
reorder_point  = avg_daily × (lead_time + safety_days)
target_stock   = avg_daily × (lead_time + cover_days)
suggested_qty  = max(0, target_stock − usable_stock − on_order)
                 rounded UP to the purchase pack, when the product has one
```

- A product with **no sales history** suggests 0 but still flags
  `below_min_stock` when it is under its manual minimum.
- **Negative stock** floors the usable stock at 0 and is labelled `negative`.
- **Expiring stock** cannot exceed the stock on hand and is labelled
  `expiring_soon` only when it actually changes the suggestion.
- `pack_size <= 1` means "no pack" (ceil to a whole base unit).
- Every input is clamped; garbage input never produces NaN.

The service feeds this function from the database; the screen only displays its
result. There is no second copy of the maths.

### 2. Service — `src/main/services/reorder.ts`

- `listReorderSuggestions(opts)` — active, non-test products; filters by
  supplier / search / `onlyBelow`; sorts flagged rows first, then by suggested
  quantity; capped at 2000.
- `countReorderSuggestions()` — the dashboard number.
- `getReorderSettings()` / `setReorderSettings(patch)` — settings live in
  `admin_settings`; the writer is owner-gated by the existing `setAdminSetting`.
- `createReorderPurchaseOrders(items, opts)` — groups by
  `products.last_supplier_id`, merges duplicate product lines, and creates one
  **draft** purchase order per supplier through the EXISTING
  `createPurchaseOrder()` service. Products with no supplier are skipped with
  `no_supplier`; invalid rows with `invalid_qty` / `not_found` / `inactive`.
- **Permission:** every entry point uses `requirePurchasePermission()` (manager
  rank). A cashier gets a real error from the service, not only a hidden button.

### 3. Migration — `migrations/096_smart_reorder.js`

Additive and idempotent:

- `products.lead_time_days INTEGER DEFAULT NULL`
- `suppliers.lead_time_days INTEGER DEFAULT NULL`
- indexes `idx_sale_items_product`, `idx_purchase_items_product`
- settings `reorder_window_days=30`, `reorder_safety_days=7`,
  `reorder_cover_days=14`, `reorder_default_lead_days=7`

It **reuses** `products.min_stock_level`, `products.reorder_qty` and
`products.last_supplier_id` instead of adding duplicate columns (see
`docs/DECISIONS.md` D46).

### 4. UI

- **New page** `src/renderer/src/pages/Reorder.tsx` (lazy route `reorder`):
  suppliers/category/search filters, "only below reorder point" toggle, per-row
  quantity, select-all, estimated cost, CSV export, and "Create purchase
  order(s)". Flagged products with no sales history can still be selected and
  given a quantity.
- **Settings panel** on the same page: sales window, safety days, cover days,
  default lead time. Owner can edit; manager sees a read-only notice.
- **Sidebar:** "Reorder" under Stock (`minRole: manager`), with its own
  refresh-cycle icon (no shared icon).
- **Dashboard:** a banner when the count is above zero; clicking it opens the
  page. Cashiers never see it (the service refuses the count and the dashboard
  catches to 0).
- **i18n:** 38 `reorder.*` keys plus `navigation.reorder`, in English **and**
  Urdu. CSV headers and reason badges are translated too.

### 5. IPC / preload / types

- Channels: `reorder:list`, `reorder:count`, `reorder:settings`,
  `reorder:setSettings`, `reorder:createOrders`.
- Preload bridge `window.api.reorder.*`.
- Shared types: `ReorderSettings`, `ReorderSuggestion`, `ReorderListOptions`,
  `ReorderCreateResult`; `NavPage` gained `'reorder'`.

---

## Gate results (real outputs)

| Check | Result |
| --- | --- |
| `npm run typecheck` | PASS (main + renderer; forbidden strings clean) |
| `npm run build` | PASS (Vite + packaged secret scan, **514** files) |
| `npm run test:reorderMath` (new) | **36/36** |
| `npm run test:reorder` (new, Electron) | **56/56** |
| `test:utf8` | exit 0 |
| `test:noSecrets` | **15/15** |
| `test:shortcuts` | **37/37** |
| `test:holdresume` | **26/26** |
| `test:ipcError` | **38/38** |
| `test:dashboardPeriod` | **11/11** |
| `test:sidebarMenu` / `Guard` / `Landing` | **42/42**, **50/50**, **22/22** |
| `test:sidebarGroups` / `Icons` / `Footer` | **35/35**, **21/21**, **30/30** |
| `test:sidebarBadges` / `KeyboardNav` | **37/37**, **24/24** |
| `test:sidebarSearch` / `Brand` / `Drawer` | **12/12**, **16/16**, **8/8** |
| `test:purchaseOrderHardening` (incl. en/ur parity) | **60/60** |
| `test:cloudShim` | PASS |
| `test:keyboard` (real renderer) | **93/93** |
| `test:ui` (real renderer) | **30/30** |

### What the new suites prove

`test_reorderMath.cjs` (36 checks) covers: no sales history, the manual minimum,
the core formula, the on-order offset, a fully covered product, expiring stock,
the expiry clamp, pack rounding (12-box), negative stock, healthy stock, and
garbage input (NaN / Infinity / negative average).

`test_reorder.cjs` (56 checks) runs the **real** service against a throwaway DB:
settings and schema, real suppliers/products/sales/an open PO/a near-expiry
batch/a product with a 12-pack, every formula result through the public API,
supplier/search/onlyBelow filters, dashboard count, supplier grouping into one
draft PO, duplicate-line merging, the existing draft rule (a draft stores 0 until
it is sent), an ordered PO carrying its money total, the cashier refusal on both
list and create, and migration 096 on a **populated pre-096 database** (old row
survives, existing setting is not overwritten, a second run is a no-op).

### Migration-on-populated-data proof

The gate asks for migrations to run on a copy of a populated test DB. The suite
creates a pre-096 schema, inserts an old product / supplier / setting, runs
migration 096, verifies the old data and the existing setting, then runs it a
second time and verifies it is a no-op. The fresh database used by the rest of
the suite also runs all 96 migrations through the real `initDatabase()`.

---

## Deviations from the roadmap sketch

- The roadmap named `products.min_stock` / `products.preferred_supplier_id`.
  The live schema already has `min_stock_level` / `last_supplier_id`; adding
  duplicates would create two answers to one question. Reused them.
- `lead_time_days` defaults to **NULL**, not 7, so the shop-wide default setting
  stays live until a product/supplier overrides it.
- Added `reorder_default_lead_days` as a fourth setting (the sketch had three);
  the fallback lead time needs a home, and keeping it out of code makes it
  tunable by the owner.
- The suggestion row is snake_case (`product_id`, `suggested_qty`, …) to match
  every other row type in this codebase, not the camelCase sketch.

---

## Gaps (honest)

1. **No automated renderer suite for the Reorder page.** The page typechecks,
   builds and loads in the real app, but no `test:reorderUi` clicks its filters
   or the create button. The service path is fully tested; the click path is not.
2. **No warehouse/branch scoping.** Suggestions aggregate the whole shop. Sales
   and open POs are not filtered by `branch_id`/warehouse. Fine for the
   single-shop default, wrong for a multi-branch shop; deferred.
3. **No keyboard scope / list keyboard on the page yet.** It uses plain inputs
   and does not register `useKeyboardScope` / `useListKeyboard`.
4. **The full 120-suite battery was not run.** The suites above are the ones that
   touch the changed code plus the permanent guards. `test:ui` and `test:keyboard`
   were run because the renderer changed.
5. **No lint script exists in this repository.** Typecheck + the UTF-8 scan +
   the secret scans are the static gate.
6. **`created.total` is 0 for a draft** — the existing purchase service stores no
   money on a draft until it is sent. The screen's estimated cost uses the
   displayed line costs, not the stored draft total.

---

## Owner manual actions

- None required to use the page. Optionally set a supplier/product lead time so
  the formula stops using the shop default.
- Phase A's credential-rotation list still applies (see
  `docs/PHASE_A_REPORT.md`).

---

## Files

Added:

- `migrations/096_smart_reorder.js`
- `src/shared/reorderMath.ts`
- `src/main/services/reorder.ts`
- `src/renderer/src/pages/Reorder.tsx`
- `scripts/test_reorderMath.cjs`
- `scripts/test_reorder.cjs`
- `docs/PHASE_B_REPORT.md`

Modified:

- `src/main/ipc.ts`, `src/preload/preload.ts`
- `src/shared/types.ts`, `src/shared/sidebarMenu.ts`, `src/shared/sidebarIcons.ts`
- `src/renderer/src/App.tsx`, `src/renderer/src/pages/Dashboard.tsx`
- `src/renderer/src/i18n/en.json`, `src/renderer/src/i18n/ur.json`
- `scripts/test_sidebarMenu.cjs`, `test_sidebarGuard.cjs`,
  `test_sidebarIcons.cjs`, `test_sidebarKeyboardNav.cjs`
- `package.json` (two test scripts)
