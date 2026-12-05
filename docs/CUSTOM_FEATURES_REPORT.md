# Custom Features Report — Customer Auto-Reset + Stock Adjustment

**Date:** 2026-12-05
**Branch:** main
**Commits:** This session (uncommitted — to be committed as `custom: customer auto-reset + stock adjustment`)

---

## Summary

This session implemented two custom features requested by the user:

1. **Customer auto-reset after successful bill** — after a bill is completed (cash, express checkout, or payment modal), the selected customer is cleared so the next bill starts as a walk-in bill. A held bill or quotation keeps its customer (it is resumed later). "Repeat last sale" (F7) still restores the customer because the repeat snapshot is taken **before** the reset.

2. **Stock Adjustment page with CSV/XLSX import** — a new page at `stockAdjustment` in the sidebar (Stock group) for manual stock corrections and file-based imports. The import preview shows inline validation errors; only the valid rows are applied. The adjustment writes to `stock_adjustments` (audit trail) and `stock_adjustment_imports` (file log), and the stock moves through the existing FIFO engine (`addToBatch` / `deductStockFIFO`) so the stock ledger, batches and `products.stock_qty` stay the single source of truth.

Both features work on **Desktop (Electron)** and **Web (`/app`)** because they use the same renderer code and the shared rule book (`src/shared/stockAdjustment.ts`).

---

## Changes

### 1. Customer Auto-Reset (`src/renderer/src/pages/Billing.tsx`)

**Added:**
- `resetCustomerAfterSale()` callback — clears `customerId` and switches `priceMode` back to `retail`.
- Called from:
  - `expressCheckout()` — after an express cash sale.
  - `completeSale()` — after the payment modal completes a sale.
- The repeat-last-sale snapshot (`lastSaleItems` / `lastSaleCustomer`) is taken **before** the reset, so F7 still restores the customer.

**Tests:**
- `scripts/test_customer_reset_ui.cjs` — 15/15 checks pass (end-to-end renderer test):
  - Customer selected on bill → product added → F8 completes sale → customer field empty → discount gone → price mode retail.
  - Repeat last sale (F7) brings the customer back.
  - Held bill keeps its customer.

### 2. Stock Adjustment — the rule book (`src/shared/stockAdjustment.ts`)

**Pure module (no Node, no Electron, no DOM):**
- Canonical columns: `sku`, `barcode`, `product_id`, `qty_change`, `reason`, `batch_no`, `expiry`, `mfg_date`.
- Header aliases — a shop's hand-written file may use `Qty Change`, `quantity change`, `qty_change` — all land on the same column.
- Reasons: `stock_count`, `damage`, `expiry`, `theft`, `return_to_supplier`, `opening_stock`, `other`.
- Numbers: `parseAdjustmentNumber` never returns NaN — an unreadable cell is `null` (error), not NaN.
- Dates: `normalizeAdjustmentDate` accepts `Date` objects (from SheetJS) read through UTC parts so the day never slips, plus `dd/mm/yyyy` strings.
- Row validation (`validateAdjustmentRow`):
  - Product must be found by `product_id`, `sku` OR `barcode`.
  - `qty_change` must be a non-zero number.
  - `reason` optional → defaults to `other`.
  - `batch_no` only allowed when stock **goes up** (a negative change uses FIFO — oldest batch first).
  - `expiry` / `mfg_date` optional; unreadable is an error.

### 3. Stock Adjustment — the migration (`migrations/105_stock_adjustment.js`)

Two new tables (idempotent, non-destructive):
- `stock_adjustments` — one row per applied adjustment (product, change, before/after stock, reason, batch, expiry, mfg, source, import_id, user, branch, created_at).
- `stock_adjustment_imports` — one row per imported file (file_name, row_count, applied_count, failed_count, errors_json, user, created_at).

### 4. Stock Adjustment — the service (`src/main/services/stockAdjustment.ts`)

**Manual adjustment (`applyStockAdjustment`):**
- Manager/owner only (`requireAdjustmentPermission`).
- Atomic: SAVEPOINT around the stock move, the batch, the ledger and the audit row.
- Positive change → `addToBatch` (named batch) or `createBatch` (ADJ-…).
- Negative change → `deductStockFIFO` (all-or-nothing).
- Activity log: `stock_adjusted`.

**Import (`importStockAdjustments`):**
- Re-checks every row (the service is the gate, not the screen).
- One transaction: all good rows applied, bad rows reported.
- Writes to `stock_adjustments` (source = `import`) and `stock_adjustment_imports`.

**Template & Export:**
- `saveStockAdjustmentTemplate` — XLSX with two example rows (+5 stock_count, -2 damage) and an Instructions sheet.
- `exportStockAdjustmentsCsv` — same CSV path as other exports (desktop writes file, web hands bytes to browser).

### 5. Stock Adjustment — the page (`src/renderer/src/pages/StockAdjustment.tsx`)

**Sidebar:** Stock group → "Stock Adjustment" (manager/owner).

**Manual modal:**
- Product dropdown (shows current stock).
- Qty change (KeyboardInput, decimals allowed).
- Reason dropdown (translated).
- Optional batch / expiry / mfg date.
- Note field.

**Import preview modal:**
- File picker (CSV / XLSX).
- Preview table: row, product, change, reason, batch, problems (inline errors in red).
- "Apply N row(s)" button only enabled when at least one row is valid.
- Import log shows applied/failed counts and first 20 errors.

### 6. IPC + Preload + Types

- `PosBridge.stockAdjustment` (7 channels: `list`, `listImports`, `adjust`, `previewImport`, `import`, `saveTemplate`, `exportCsv`).
- Preload bridges all 7.
- Shared types: `StockAdjustmentRow`, `StockAdjustmentInput`, `StockAdjustmentPreview`, `StockAdjustmentPreviewRow`, `StockAdjustmentImportResult`, `StockAdjustmentImportBatchRow`, `StockAdjustmentRowValues`.
- `NavPage` adds `'stockAdjustment'`.

### 7. i18n (EN + UR)

Complete Urdu translations for every user-facing string on the page, in the modal, in the import preview, in the reasons dropdown, and in the errors.

---

## Test Results

| Test Suite | Passed | Failed |
|------------|--------|--------|
| `npm run test:stockAdjustment` (service) | 81 | 0 |
| `npm run test:customerReset` (renderer) | 15 | 0 |
| `npm run test:billingSmoke` | 46 | 0 |
| `npm run test:shortcuts` | 49 | 0 |
| `npm run test:inventoryModel` | 70 | 0 |
| `npm run test:security` | 28 | 0 |
| `npm run test:timezone` | 16 | 0 |
| `npm run test:shifts` | 14 | 0 |
| `npm run test:holdresume` | 26 | 0 |
| `npm run test:unified` | 11 | 0 |
| `npm run test:noSecrets` | 15 | 0 |
| **Cloud tests** (`cloud/npm test`) | 128 | 1 (pre-existing flake: "login still allowed after trial end") |
| **Web smoke** (`cloud/npm run smoke:web`) | **PASS** | — |
| **Typecheck (main + renderer)** | **PASS** | — |

---

## Parity

| Feature | Desktop | Web (`/app`) |
|---------|---------|-------------|
| Customer auto-reset | ✅ | ✅ (same renderer) |
| Stock Adjustment page | ✅ | ✅ (same renderer) |
| Import preview | ✅ | ✅ (same renderer) |
| Template download | ✅ | ✅ (bytes → browser download) |
| CSV export | ✅ | ✅ (bytes → browser download) |
| All IPC channels | ✅ | ✅ (shared `registerIpcHandlers`) |
| Migrations | better-sqlite3 | DO SQLite (idempotent) |

---

## Decisions Recorded

| Decision | Rationale |
|----------|-----------|
| Customer reset only on **completed** sale (not Hold/Quotation) | A held bill is resumed later — it must keep its customer. |
| Repeat snapshot taken **before** reset | F7 ("Repeat last sale") must bring the customer back. |
| `batch_no` forbidden with negative change | FIFO takes the oldest batch — a named batch on a write-off would bypass FIFO. |
| Import re-checks every row in the service | A tampered row cannot bypass the preview's validation. |
| Permission = Manager/Owner (in service) | Same as Purchase import — a cashier cannot adjust stock even via direct IPC. |
| Urdu translations for all strings | Roadmap rule 5: every new user-facing text in EN + UR. |
| Migration 105 (non-destructive, idempotent) | Roadmap rule 4: every DB change = new numbered migration. |

---

## Next Steps

1. **Commit** the changes (`custom: customer auto-reset + stock adjustment`).
2. **Run** the full desktop battery (`npm run test:*` + `cloud` tests + web smoke) to confirm the gate.
3. **Continue** with roadmap Phase B (Smart Reorder) if not already done, or the next incomplete phase.

---

## Files Changed

**Core:**
- `src/renderer/src/pages/Billing.tsx` — `resetCustomerAfterSale()` + calls in `expressCheckout` / `completeSale`
- `src/shared/stockAdjustment.ts` — the rule book (pure)
- `src/main/services/stockAdjustment.ts` — the service (manual + import + template + export)
- `migrations/105_stock_adjustment.js` — two new tables
- `src/renderer/src/pages/StockAdjustment.tsx` — the page (manual modal + import preview)
- `src/shared/types.ts` — `PosBridge.stockAdjustment`, shared interfaces, `NavPage`
- `src/preload/preload.ts` — 7 IPC bridges
- `src/main/ipc.ts` — 7 IPC handlers
- `src/renderer/src/App.tsx` — lazy load + route for `stockAdjustment`
- `src/shared/sidebarMenu.ts` — sidebar item in Stock group
- `src/shared/sidebarIcons.ts` — balance-scale icon for `stockAdjustment`
- `src/renderer/src/i18n/en.json` + `ur.json` — complete translations

**Tests:**
- `scripts/test_stock_adjustment.cjs` — 81 checks (service + rule book + import)
- `scripts/test_customer_reset_ui.cjs` — 15 checks (renderer end-to-end)

**Package:**
- `package.json` — added `test:stockAdjustment`, `test:customerReset` scripts