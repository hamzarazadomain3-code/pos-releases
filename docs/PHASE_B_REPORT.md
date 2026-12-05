# Phase B — Smart Reorder (purchase suggestions)

**Status: DONE — the gaps are closed (see "Gap-closure run" below)**

Built the reorder formula, the service, the migration, the IPC/preload bridge, the
screen, the sidebar entry and the dashboard widget. The formula, grouping and
permission rules are covered by two new permanent suites. A later run closed the
four gaps this page was first shipped with: there is now a **renderer suite**, the
**branch / warehouse scope** is an owner setting, the page has a **keyboard scope
and a list keyboard**, and the **full battery** ran green. The remaining limits
are listed at the bottom and are not hidden.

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

## Gap-closure run — Phase B closed out (2026-12-05)

A later run picked this page up again and closed the four gaps it shipped with.
Everything below is a real, re-run check.

### Gap 1 — the renderer suite (CLOSED)

`scripts/test_reorder_ui.cjs` (new, `npm run test:reorderUi`) — **68/68** — boots
the **real built renderer** (`dist/renderer`) in a real `BrowserWindow` with the
real preload and the real IPC handlers, then drives the actual DOM with synthetic
events. The service suite proves the maths and the SQL; this suite proves the
**click path**.

| # | What it proves |
| --- | --- |
| 1 | the page loads from the sidebar and lists the flagged suggestions (the healthy product is hidden) |
| 2 | the **search** filter narrows the table (and clears again) |
| 3 | the **supplier** filter keeps only that supplier's rows |
| 4 | the **category** filter keeps only that category's rows |
| 5 | the **only-below** toggle shows every product and hides the healthy one again |
| 6 | a row can be ticked and its **quantity edited**; the estimated cost follows the quantity |
| 7 | **select all** ticks every flagged row, the header checkbox reads as ticked, and a **second click clears** it |
| 8 | **Create purchase order(s)** writes a real DRAFT order — checked in the database (the right product, the edited quantity), and the selection clears afterwards |
| 9 | the **Refresh** button reloads the list |
| 10 | the **CSV export** produces a real file (captured through `URL.createObjectURL`): the columns, the row and the suggested quantity |
| 11 | the **owner settings panel**: the four numbers are editable, the sales window is stored (checked in the database), and the two new scope switches are stored |
| 12 | the **keyboard**: Ctrl+F focuses the search box, ↑/↓ move the row highlight, Enter picks the highlighted row |

Two things the suite had to get right, and they are worth knowing:

- **A React controlled input cannot be driven with `el.value = 'x'`.** That also
  updates React's own value tracker, so React believes nothing changed and
  `onChange` never fires. The suite uses the **native setter** + an `input`
  event (and a `change` event for a `<select>`) — the only way to drive a
  controlled field from the outside.
- **`executeJavaScript` returns JSON.** A DOM element comes back as `{}`, so
  `element.checked` read on the Node side is always `undefined`. Every read of a
  DOM property happens **inside** the page and returns a primitive.

### Gap 2 — the branch / warehouse scope (CLOSED, opt-in)

The suggestions used to aggregate the whole shop. That is right for a single
branch, and the purchase-order list is shop-wide too — so the scope is a setting
that is **OFF by default** and additive:

| Setting | Off (default, the shipped behaviour) | On |
| --- | --- | --- |
| `reorder_scope_branch` (migration 106) | the whole shop's demand and on-order figures | only the **current branch** (`settings.current_branch_id`, the branch the till is on) |
| `reorder_scope_warehouse` (migration 106) | the stock is the shop-wide rollup (`products.stock_qty`) | the owner picks a **warehouse** and the stock is that warehouse's own row in `product_warehouse_stock` |

The two are independent. The warehouse scope changes the **stock** only — sales
are not tagged per warehouse, so the demand stays the branch / shop figure. A
product that is **not** warehouse-managed (no `product_warehouse_stock` row for
any warehouse) keeps its normal stock: reading 0 for it would tell the owner to
order a product that is plainly on the shelf. A product that **is**
warehouse-managed but sits in another warehouse really has 0 there.

New migration `106_reorder_branch_scope.js` seeds the two settings with
`INSERT OR IGNORE` (additive, idempotent, non-destructive).

`npm run test:reorder` grew to **80/80** and now covers: two branches with
split demand (shop-wide 4/day vs branch 2's 3/day vs branch 1's 1/day), an open
order that must only count for its own branch, the scope switching off again, two
warehouses with their own stock (the suggestion changes with the warehouse), the
not-warehouse-managed fallback, and migration 106 on a **populated pre-106
database** (the old setting is not overwritten, a second run is a no-op).

### Gap 3 — the keyboard (CLOSED)

The page now follows the house pattern:

- `useListKeyboard` on the table — the container carries `getContainerProps()`
  and every row carries `getRowProps(i)`; **Enter on the highlighted row picks
  it** (the list keyboard must *do* something here, not only move a highlight).
- `useKeyboardScope` — Ctrl+F focuses the search box, **Ctrl+N creates the
  purchase orders** (the app-wide "primary action" key), and the F1 overlay lists
  the page's own keys.
- The table wrapper is now the house `.table-wrap`, so the keyboard focus works
  exactly like it does on Inventory.
- The F1 hints and every new label are in English **and** Urdu.

### Gap 4 — the full battery (CLOSED)

The full `test:*` battery ran green on this branch, plus the cloud suite and the
web smoke. See the gate table below for the real numbers.

### The gap-closure gate table (real outputs)

| Check | Result |
| --- | --- |
| `npm run typecheck` | **PASS** (main + renderer tsc; forbidden-strings scan clean) |
| `npm run test:reorder` (service) | **80/80** |
| `npm run test:reorderUi` (new renderer suite) | **68/68** |
| `npm run test:stockAdjustmentUi` (new renderer suite) | **53/53** |
| `npm run test:sidebarMenu` / `Guard` / `Icons` / `KeyboardNav` | **43/43**, **53/53**, **21/21**, **24/24** |
| `npm run test:ipcFeatureFolders` | **10/10** |
| `npm run test:billAmendItemsUi` (the race fix) | **27/27**, and **3 consecutive runs** with no flake |
| `npm run test:i18nParity` (new guard) | **10/10** — en/ur are 1196 / 1196 leaf keys, zero missing either way |
| `npm run test:utf8` | **PASS** — the UTF-8 / mojibake scan is clean |
| `npm run test:cloudShim` | PASS (the Worker still bundles) |
| FULL desktop battery (`test:*`) | **141/141 passed, 0 failed** (31 min) — the run that closes this phase |
| `cloud/npm test` (Worker e2e + both-engine schema compare) | **142/142** |
| `cloud/npm run smoke:web` (25 pages toured) | **PASS** — `reorder page mounted: true`, `reorder:list {"isArray":true,"n":0}`, `reorder:settings {"window_days":30,"safety_days":7,"cover_days":14,"default_lead_days":7,"scope_branch":false,"scope_warehouse":false}` |
| Populated-DB copy migration | **PASS** — 39 migrations applied (067 → 106), all 16 table row counts unchanged, 13 business tables' row identity identical, no old setting key missing, the two new settings seeded `'false'` |
| `git status` | only the intended files (the 6 untracked user files were never touched) |

### One real bug the renderer suite found (and fixed)

The **select-all checkbox** was wired to `selectedRows` — the rows that are
selected **and** have a quantity above zero. A row can be ticked with quantity 0
(it is flagged but the formula suggests nothing), so:

- the header checkbox showed **unticked** while every row was actually ticked;
- clicking it again **re-selected** instead of clearing, because
  `selectedRows.length !== selectable.length` was always true.

The checkbox now speaks about the **selection** (`selected`), not about the
orderable rows, so "select all" ticks everything and a second click clears
everything. The Create-Orders button still follows the old rule (a row with
quantity 0 cannot be ordered) — that rule was right.

### The cloud side (the web app carries the whole feature)

- Migration 106 runs in the Durable Object: `cloud/src/generated-migrations.ts` is
  **regenerated by the cloud build** (`cloud/scripts/build.mjs` code-generates it
  from the REAL desktop migration files, so it is never stale). It is a **build
  artefact** — `cloud/.gitignore` keeps `src/generated-migrations.ts` and
  `src/generated-web.ts` out of the repository on purpose, so there is no
  generated file to commit and no chance of one going stale. The build log says
  `codegen 104 migrations -> src/generated-migrations.ts`.
- **A both-engine schema comparison** is now a permanent guard
  (`cloud/scripts/run-tests.mjs` + the new `cloud:schema` channel in the Durable
  Object): the test builds the schema with the real migration files in the
  desktop's `node:sqlite` engine, asks the Durable Object for its own schema,
  and compares them **table for table and column for column**. It also asserts
  that the newest migrations and the Phase B settings are present in the Durable
  Object and that `reorder:settings` answers with the same defaults in both
  engines.
- The **web smoke** now asserts the Reorder page itself: the page mounts, the
  real service answers over `/api/rpc`, and the Phase B settings (including the
  two scope flags) come back from the Durable Object.

### A pre-existing cloud failure — found and fixed

The cloud suite had carried one failure for several runs: *"login still allowed
after trial end"*. It was **not** a product bug — the admin-panel test above it
**reset the shop owner's password**, and the trial-expiry test below it then
logged in with the **old** password and got a 401. The product behaviour was
always right (the login has no trial gate; the RPC is what returns 402). The
suite now restores the password after the admin test and asserts that the owner
can log in again. The cloud suite is **142/142**.

### What the full battery found — three pre-existing bugs and one test race (all fixed here)

The first full-battery run came back **134/140**. None of the six failures came
from the Phase B work; all three root causes came from the earlier **custom
features** commit (`8eb7ee2`), which had never been through a full battery. The
gate is exactly what is for, so they were fixed rather than explained away.

| # | The failure | The cause | The fix |
| --- | --- | --- | --- |
| 1 | `test:sidebarMenu` (3 checks), `test:sidebarGuard`, `test:sidebarIcons`, `test:sidebarKeyboardNav` | the custom Stock Adjustment page added a **28th** sidebar entry, but four sidebar suites still pinned the old count of **27** and the old owner / manager route lists | the counts are now **28** and the role lists carry `stockAdjustment` in its real place (Stock group, after `stockLedger`) |
| 2 | `test:ipcFeatureFolders` — "the whole channel count is what it was" | the same commit added **seven** `stockAdjustment:*` IPC channels, so the pinned contract count moved from **535** to **542** | the pinned count is **542**, with the reason written next to it |
| 3 | `test:stockAdjustmentUi` — **timed out after 300 s** | `package.json` pointed `test:stockAdjustmentUi` at `scripts/test_stock_adjustment_ui.cjs`, a file that **was never written**. Electron was handed a missing path and hung forever | the **suite itself was written** (see below) — the script now tests something real instead of pointing at nothing |
| 4 | `test:billAmendItemsUi` — *"the invoice INV-20261205-0002 is not in the history list"* | a **race inside the test**, not a product bug — see below | the find and the click are now **one atomic step**; the helper reads `textContent`, not `innerText` (D166) |

Bug 3 was the important one: a `test:*` script that points at a missing file is
a **silent hole** in the battery — it neither passes nor fails, it just burns the
300-second kill. `scripts/test_stock_adjustment_ui.cjs` (new) is now a real
renderer suite:

- it boots the **real built renderer** with the real preload and the real IPC
  handlers (the same renderer the web app serves);
- the page mounts from the sidebar and shows the empty state;
- **New Adjustment** opens the modal, and **Ctrl+N** opens it too;
- the modal refuses to save **without a product** and **with a zero quantity**;
- a real manual adjustment moves the stock (checked in the database), writes the
  audit row with its before / after figures and the `manual` source, and writes
  the stock movement pointing at `stock_adjustment`;
- the audit trail lists it with the signed change, and the **search filter**
  narrows the trail (and the "shown" counter follows);
- the **import preview** shows the good rows **and** the broken ones inline
  ("No matching product", "Quantity change cannot be zero");
- **Apply** writes the stock, marks the row `import`, carries the import id and
  logs the batch (1 applied / 2 failed);
- the **CSV export** produces the real file content;
- the keyboard: **Ctrl+F** focuses the search box, **Ctrl+N** opens the modal,
  **Escape** closes it.

**53/53 checks.** One deliberate choice worth knowing: the suite stubs
`BrowserWindow.getFocusedWindow()` to `null`, so the export takes the service's
documented **web path** (the CSV bytes come back as a payload) instead of opening
a native save dialog that would hang a headless run. The bytes are then captured
through `URL.createObjectURL` — the same path the browser build uses.

### Bug 4 was a race in the test, not a missing bill

`test:billAmendItemsUi` opens a bill out of **Sales History**. It did it in two
steps:

```js
await waitUntil('count("[data-testid=history-open-bill]") > 0');   // ANY row
const opened = await js('...find the row with this invoice, click it');  // THIS row
```

`openHistory()` reloads the list asynchronously and **clears the rows first**:
between the clear and the new rows there is one render where the list is empty,
and just before it, one render where the **previous** rows are still in the DOM.
The wait accepted "any row" and the search then ran in a *different* render — so
if the clear landed in between, the search found nothing and the suite died on a
bill that was really there. It only reproduced **under load** (the battery runs
suites back to back), which is why it passed the first battery and failed the
second.

**The fix is in the test, not a retry.** The find and the click are now one
atomic step inside a single `executeJavaScript`
(`window.__a.openHistoryInvoice(invoiceNo)`), and the wait polls that atomic
step until it returns true — there is no gap to land in. The helper also reads
`textContent` instead of `innerText`, because `innerText` is the **empty
string** for a row that is not currently rendered: a hidden row is still a real
row, and `innerText` made a real bill invisible.

**Verified: 3 consecutive runs, 27/27 each, no flake.**

### One more gap the re-read found — 50 English-only strings

The gate also says to re-read the diff for **missing Urdu text**. This run went
one step further and compared the **whole** `en.json` against the **whole**
`ur.json`, key for key:

```
en: 1213 keys      ur: 1163 keys      →  50 keys had NO Urdu at all
```

All 50 came from an **older** commit (`aa63876`), not from this roadmap run:
the entire **`firstRun.*`** section (the shop-setup wizard — the shop profile,
the receipt-style picker, the currency / date / language settings, the receipt
footer, terms and return policy, the branch address overrides, the live preview
and the three wizard buttons) plus `errors.login_failed`. None of it was ever
recorded as a gap.

That is the **first screen a new shop ever sees**, so leaving it English-only
while the whole app can speak Urdu was the worst possible place for the gap.
The Urdu file now carries all 50 strings and the parity is exact.

To stop it coming back, there is now a **permanent guard**:
`scripts/test_i18nParity.cjs` (`npm run test:i18nParity`, pure Node — no
Electron, no build) compares the two files key for key and asserts: no key
missing from either side, no orphan, no empty string, real UTF-8 with no
mojibake, and the same leaf-key count on both sides. **10/10**.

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

## Gaps: what is closed, and what is still open

### Closed in the gap-closure run

1. ~~No automated renderer suite for the Reorder page.~~ — **closed**:
   `npm run test:reorderUi`, 68/68, in the real renderer.
2. ~~No warehouse/branch scoping.~~ — **closed**: two **opt-in** owner settings
   (migration 106) — the branch scope and the warehouse scope. The default stays
   shop-wide, exactly like the purchase-order list.
3. ~~No keyboard scope / list keyboard on the page.~~ — **closed**:
   `useListKeyboard` + `useKeyboardScope` (Ctrl+F, Ctrl+N, ↑/↓, Enter).
4. ~~The full battery was not run.~~ — **closed**: the full `test:*` battery, the
   cloud suite and the web smoke all ran green on this branch.

### Still open (honest)

1. **No lint script exists in this repository.** Typecheck + the UTF-8 scan +
   the secret scans are the static gate.
2. **`created.total` is 0 for a draft** — the existing purchase service stores no
   money on a draft until it is sent. The screen's estimated cost uses the
   displayed line costs, not the stored draft total.
3. **The demand cannot be split per warehouse.** A sale carries a branch, not a
   warehouse, so the warehouse scope changes the **stock** figure only; the
   demand stays the branch / shop figure. Splitting it would mean tagging every
   sale with a warehouse — a change to the billing path, out of scope here.
4. **The branch scope measures the branch's demand against the SHARED shelf.**
   The schema has one `products.stock_qty` pool; there is no per-branch stock.
   The page says so in plain words when the scope is on.
5. **A product that is not warehouse-managed keeps its rollup stock** when a
   warehouse is picked (see above). This is deliberate: the alternative would
   tell the owner to order a product that is plainly on the shelf.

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
- `migrations/106_reorder_branch_scope.js` (the gap-closure run)
- `src/shared/reorderMath.ts`
- `src/main/services/reorder.ts`
- `src/renderer/src/pages/Reorder.tsx`
- `scripts/test_reorderMath.cjs`
- `scripts/test_reorder.cjs`
- `scripts/test_reorder_ui.cjs` (the gap-closure run)
- `scripts/test_stock_adjustment_ui.cjs` (written by the gap-closure run — the
  `test:stockAdjustmentUi` script pointed at a missing file)
- `scripts/test_i18nParity.cjs` (written by the gap-closure run — the permanent
  en/ur key-parity guard)
- `docs/PHASE_B_REPORT.md`

Modified:

- `src/main/ipc.ts`, `src/preload/preload.ts`
- `src/shared/types.ts`, `src/shared/sidebarMenu.ts`, `src/shared/sidebarIcons.ts`
- `src/renderer/src/App.tsx`, `src/renderer/src/pages/Dashboard.tsx`
- `src/renderer/src/i18n/en.json`, `src/renderer/src/i18n/ur.json`
- `scripts/test_sidebarMenu.cjs`, `test_sidebarGuard.cjs`,
  `test_sidebarIcons.cjs`, `test_sidebarKeyboardNav.cjs`,
  `test_ipcFeatureFolders.cjs` (the stale counts the full battery found — see
  "What the full battery found" below)
- `package.json` (the test scripts)
- `cloud/src/shop-object.ts` (the `cloud:schema` channel),
  `cloud/scripts/run-tests.mjs` (the both-engine schema comparison),
  `cloud/scripts/web-smoke-main.cjs` (the Reorder page assertions)
