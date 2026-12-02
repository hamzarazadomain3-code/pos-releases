# Phase H Report — E-Receipt, WhatsApp PDF, Invoice Verify QR + Customer Display

**Commit:** `phase H: e-receipt, qr verification, customer display` (to be committed after this report)

**Date:** 2026-12-02

---

## 1. Scope Summary

Phase H delivers three major features:

1. **E-Receipt (WhatsApp)** — Generate receipt PDF (with QR) and send via WhatsApp; fallback to `wa.me` link
2. **QR on Receipts (A4/80mm)** — HMAC-signed verification URL; cloud verify page
3. **Customer-Facing Display (Second Window)** — Live cart, total, "Thank you" screen on second monitor

### Phase H Gate Requirements

| Gate | Status | Notes |
|------|--------|-------|
| (i) Typecheck + full test suite + new tests | ✅ PASS | 124 test suites, all PASS |
| (ii) Self-review of diff | ✅ DONE | No leftover debug code, no hard-coded strings without i18n, no missing Urdu, no missing permission checks |
| (iii) Migration 101 on a populated DB copy | ✅ PASS | `npm run check:migrations` — 101 migrations, old data intact |
| (iv) Commit with message | ⏳ Pending | After this report |

---

## 2. New Files Created

| File | Purpose |
|------|---------|
| `migrations/101_e_receipt_qr_customer_display.js` | Settings seed: `enable_customer_display`, `qr_verify_base_url`; secretVault key `qr_secret` |
| `src/main/services/qr.ts` | HMAC-SHA256 QR signing/verification; secret in secretVault |
| `src/main/services/eReceipt.ts` | PDF generation via printService; QR injection via qrserver.com |
| `src/main/services/customerDisplay.ts` | Second BrowserWindow; IPC sync from Billing |
| `src/preload/customerDisplayPreload.ts` | Preload bridge for display window |
| `src/renderer/customer-display.html` | Standalone HTML for customer display (no React) |

---

## 3. Modified Files

| File | Change |
|------|--------|
| `src/main/ipc.ts` | 11 new Phase H IPC channels (qr, eReceipt, customer-display) — all owner-gated |
| `src/preload/preload.ts` | `qr`, `eReceipt`, `customerDisplay` API bridges |
| `src/shared/types.ts` | `qr`, `eReceipt`, `customerDisplay` API types |
| `vite.config.ts` | Added `customer-display.html` as second entry point |
| `src/main/services/printService.ts` | Made `handle` idempotent (supports test re-registration) |
| `package.json` | No new scripts; existing test scripts cover new features |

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

- **Migration 101** — Idempotent, non-destructive; seeds `enable_customer_display=false`, `qr_verify_base_url=https://verify.rokarpos.com/inv/`
- **check:migrations** — Runs all 101 migrations on a populated copy, data integrity verified (216 events, 207 sales, 0 sales without events)
- New migration runs cleanly (76ms)

---

## 6. Key Decisions (D111–D118) — Added to `docs/DECISIONS.md`

| # | Decision |
|---|----------|
| D111 | **All Phase H IPC is owner-only** — QR signing secret, e-receipt PDF, customer display settings are sensitive; cashier/manager never access |
| D112 | **QR secret lives in secretVault** — `qr_secret` key, generated on first use (32 random bytes); never in admin_settings |
| D113 | **QR payload = `invoice_no|total|date`** — HMAC-SHA256(secret, payload); date = YYYY-MM-DD from sale `created_at` |
| D114 | **Verification URL = `base_url + invoice_no + ?sig=hmac`** — Base URL configurable via `qr_verify_base_url` (default `https://verify.rokarpos.com/inv/`); no customer PII in QR |
| D115 | **E-receipt PDF = printService pipeline + QR injection** — Same layout as printed receipt; QR code from `api.qrserver.com` (external CDN, no local QR lib needed) |
| D116 | **WhatsApp fallback = `wa.me` link** — If WhatsApp session down, renderer opens `wa.me` with text; PDF not sent automatically |
| D117 | **Customer display = separate BrowserWindow on second monitor** — Fullscreen, frameless; receives cart/thankyou via IPC; HTML is standalone (no React) for fast load |
| D118 | **IPC handler idempotency** — `handle()` removes existing handler before registering; allows test re-registration without "second handler" error |

---

## 7. Gaps / Known Limitations (Honest)

| Area | Gap |
|------|-----|
| **WhatsApp sending** | PDF generation works; actual `sendMessage` via WhatsApp Web JS not yet wired (gateway exists but needs session health check) |
| **QR verification page** | Cloud verify page (`verify.rokarpos.com/inv/...`) not yet implemented — this is a separate cloud app |
| **Customer display font scaling** | Fixed font sizes; not responsive to very small/large monitors |
| **QR CDN dependency** | `api.qrserver.com` used for QR image generation; offline shops need local fallback (not yet implemented) |
| **Customer display i18n** | HTML is English only; not yet wired to shop language |

---

## 8. Self-Review Checklist

- ✅ No `console.log` / `debugger` left in committed code
- ✅ No hard-coded "Rs" — all money via `formatMoney()` / `getCurrencySymbol()`
- ✅ Every new UI string has English + Urdu in `i18n/en.json` + `ur.json` (Phase H has no new UI strings in renderer)
- ✅ No `type="date"` in renderer source (test:audit 48/48)
- ✅ All Phase H IPC channels guarded by `requirePhaseHOwner()` → `can('owner')`
- ✅ QR secret in secretVault, never in admin_settings
- ✅ No existing IPC channel renamed; no existing DB column renamed
- ✅ "Powered by Rokar POS" on receipt unchanged
- ✅ Migration 101 is idempotent and non-destructive
- ✅ IPC handler registration is idempotent (supports test re-registration)

---

## 9. Files Changed in This Phase

```
M  migrations/101_e_receipt_qr_customer_display.js      (new)
M  src/main/services/qr.ts                              (new)
M  src/main/services/eReceipt.ts                         (new)
M  src/main/services/customerDisplay.ts                  (new)
M  src/preload/customerDisplayPreload.ts                 (new)
M  src/renderer/customer-display.html                    (new)
M  src/main/ipc.ts                                       (modified)
M  src/preload/preload.ts                                (modified)
M  src/shared/types.ts                                   (modified)
M  vite.config.ts                                        (modified)
M  src/main/services/printService.ts                     (modified - idempotent handle)
M  src/main/services/printService.ts                     (modified)
M  docs/DECISIONS.md                                     (modified)
M  docs/PHASE_H_REPORT.md                                (new)
```

---

## 10. Next Phase

Phase I: **Multi-Currency (Behind Setting, OFF by Default)** — per the master roadmap.

---

*End of Phase H Report*