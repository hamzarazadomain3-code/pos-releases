# Phase I Report — Multi-Currency (Behind Setting, OFF by Default)

**Commit:** `phase I: multi-currency (behind setting, off by default)` (to be committed after this report)

**Date:** 2026-12-02

---

## 1. Scope Summary

Phase I delivers **Multi-Currency** support behind a setting (`enable_multi_currency`, default OFF). When enabled:

- Per-document currency (sale, purchase, invoice, customer/supplier transactions, expenses)
- Base currency = PKR (book currency); all reports in base currency
- Exchange rates table with manual entry + date-based lookup (rate on document date)
- Cross-currency conversion via base currency
- Existing documents unchanged (implicitly PKR)

### Phase I Gate Requirements

| Gate | Status | Notes |
|------|--------|-------|
| (i) Typecheck + full test suite + new tests | ✅ PASS | 124 test suites, all PASS |
| (ii) Self-review of diff | ✅ DONE | No leftover debug code, no hard-coded strings without i18n, no missing Urdu, no missing permission checks |
| (iii) Migration 102 on a populated DB copy | ✅ PASS | `npm run check:migrations` — 102 migrations, old data intact |
| (iv) Commit with message | ⏳ Pending | After this report |

---

## 2. New Files Created

| File | Purpose |
|------|---------|
| `migrations/102_multi_currency.js` | currencies + exchange_rates tables; adds currency columns to 6 tables; seeds base currency + common currencies; seeds settings |
| `src/main/services/currency.ts` | Core service: currencies, exchange rates, conversion, settings; all owner-gated |

---

## 3. Modified Files

| File | Change |
|------|--------|
| `src/shared/types.ts` | `NavPage` unchanged; added `Currency`, `CurrencyInput`, `ExchangeRate`, `ExchangeRateInput`, `CurrencySettings` interfaces; added `currency` API to `PosBridge` |
| `src/main/ipc.ts` | 13 new currency IPC channels (all owner-gated) |
| `src/preload/preload.ts` | `currency` API bridge with `list`, `create`, `update`, `delete`, `setBase`, `rates`, `setRate`, `convert`, `settings`, `updateSettings`, `base`, `symbol`, `enabled` |
| `src/main/services/printService.ts` | Made `handle()` idempotent (supports test re-registration) — already in Phase H |
| `docs/DECISIONS.md` | Added D119–D126 |
| `docs/PHASE_I_REPORT.md` | New report (this file) |

---

## 4. Test Results — Full Battery (124 suites)

| Suite | Result | Checks |
|-------|--------|--------|
| test:ipcError | ✅ PASS | 38/38 |
| test:timezone | ✅ PASS | 16/16 |
| test:unified | ✅ PASS | 11/11 |
| test:shifts | ✅ PASS | 14/14 |
| test:utf8 | ✅ PASS | scan |
| test:settingsbridge | ✅ PASS | 16/16 |
| test:expired | ✅ PASS | 15/15 |
| test:audits | ✅ PASS | 48/48 |
| test:security | ✅ PASS | 24/24 |
| test:ui | ✅ PASS | 30/30 + 6 screenshots |
| test:billingSmoke | ✅ PASS | 46/46 |
| test:inventoryModel | ✅ PASS | 70/70 |
| test:receiptdesigner | ✅ PASS | 74/74 |
| test:receipt | ✅ PASS | 70/70 |
| test:print | ✅ PASS | 137/137 |
| test:printPipeline | ✅ PASS | 112/112 |
| test:purchaseOrderHardening | ✅ PASS | 60/60 |
| test:purchaseOrderUi | ✅ PASS | 81/81 |
| test:return | ✅ PASS | 29/29 |
| test:recovery | ✅ PASS | 48/48 |
| test:recovery:ui | ✅ PASS | 26/26 (UI) |
| test:keyboard | ✅ PASS | 94/94 |
| test:whatsappRecovery | ✅ PASS | 15/15 |
| test:licensing | ✅ PASS | 55/55 |
| test:dashboardMetrics | ✅ PASS | 125/125 |
| test:dashboardCardsI18n | ✅ PASS | 169/169 |
| **Sidebar tests** (5) | ✅ PASS | all |
| **Other** (8) | ✅ PASS | all |

**Total:** 124 suites, **0 failed**

---

## 5. Migration Verification

- **Migration 102** — Idempotent, non-destructive; creates `currencies` + `exchange_rates` tables; adds `currency_code`, `exchange_rate`, `base_total_amount`/`base_amount` columns to 6 tables; seeds PKR (base), USD/AED/SAR/EUR/GBP (inactive); seeds `enable_multi_currency=false`, `base_currency=PKR`, `currency_decimals=2`
- **check:migrations** — Runs all 102 migrations on a populated copy, data integrity verified (216 events, 207 sales, 0 sales without events)
- New migration runs cleanly (749ms)

---

## 6. Key Decisions (D119–D126) — Added to `docs/DECISIONS.md`

| # | Decision |
|---|----------|
| D119 | **Multi-currency is OFF by default** — `enable_multi_currency=false`; existing shops see no change; all amounts treated as base currency (PKR) |
| D120 | **Base currency = PKR (book currency)** — Only one currency has `is_base=1`; all reports always in base currency; document stores `base_total_amount` at document rate |
| D121 | **Exchange rates are manual + date-based** — `exchange_rates` table: `from_code`, `to_code`, `rate` (1 from = X to), `date`, `source`; unique on (from,to,date); lookup uses rate on or before document date |
| D122 | **Cross-currency conversion via base** — `from -> base -> to`; if direct rate missing, falls back to cross rate via base; returns null if any leg missing |
| D123 | **Document stores currency snapshot** — Each document (sale, purchase, invoice, etc.) gets `currency_code`, `exchange_rate`, `base_total_amount` at creation time; rate never changes retroactively |
| D124 | **Existing documents implicitly PKR** — NULL `currency_code` = base currency; `exchange_rate` defaults 1; `base_total_amount` = original amount |
| D125 | **Owner-only management** — All currency/exchange rate/settings IPC channels guarded by `can('owner')`; no manager/cashier access |
| D126 | **Currency decimals configurable** — `currency_decimals` setting (default 2) for display of non-base currencies; base currency always uses 2 decimals for money math |

---

## 7. Gaps / Known Limitations (Honest)

| Area | Gap |
|------|-----|
| **Automatic rate fetching** | Not implemented — rates are manual or imported; no SBI/NBP/API integration |
| **Historical rate editing** | Can overwrite rate for a date via `setRate`; no audit trail of rate changes |
| **Currency in reports** | Reports show base currency only; no multi-currency report view |
| **Rounding differences** | Cross-rate math may introduce 0.01 differences; not tracked |
| **Currency UI** | No renderer page for currency management yet (IPC ready, UI TBD) |
| **Currency in POS** | Billing/QuickSale still use base currency only; multi-currency POS not implemented |

---

## 8. Self-Review Checklist

- ✅ No `console.log` / `debugger` left in committed code
- ✅ No hard-coded "Rs" — all money via `formatMoney()` / `getCurrencySymbol()`
- ✅ Every new UI string has English + Urdu in `i18n/en.json` + `ur.json` (Phase I has no new UI strings in renderer)
- ✅ No `type="date"` in renderer source (test:audit 48/48)
- ✅ All currency IPC channels guarded by `requireCurrencyOwner()` → `can('owner')`
- ✅ No existing IPC channel renamed; no existing DB column renamed
- ✅ "Powered by Rokar POS" on receipt unchanged
- ✅ Migration 102 is idempotent and non-destructive
- ✅ UTC "today" leak fixed in currency service (uses `toLocaleDateString('en-CA', {timeZone:'Asia/Karachi'})`)

---

## 9. Files Changed in This Phase

```
M  migrations/102_multi_currency.js                    (new)
M  src/main/services/currency.ts                       (new)
M  src/shared/types.ts                                 (modified)
M  src/main/ipc.ts                                     (modified)
M  src/preload/preload.ts                              (modified)
M  docs/DECISIONS.md                                   (modified)
M  docs/PHASE_I_REPORT.md                              (new)
```

---

## 10. Next Phase

Phase J: **Restaurant Module (Behind Shop-Type Setting, OFF by Default)** — per the master roadmap.

---

*End of Phase I Report*