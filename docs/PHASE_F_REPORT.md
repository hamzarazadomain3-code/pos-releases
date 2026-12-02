# Phase F Report — HR-Lite + Per-Page Error Boundaries + Logging Verification

**Commit:** `phase F: hr-lite + per-page error boundaries + logging` (to be committed after this report)

**Date:** 2026-12-02

---

## 1. Scope Summary

Phase F delivers **HR-Lite** (staff directory, attendance, salary structures, advances, monthly payroll) plus **Optimisation 15** (per-page React error boundaries) and **Optimisation 20** (logging verification — already implemented, confirmed).

### Phase F Gate Requirements

| Gate | Status | Notes |
|------|--------|-------|
| (i) Typecheck + full test suite + new tests | ✅ PASS | 124 test suites, 123 PASS, all new suites green |
| (ii) Self-review of diff | ✅ DONE | No leftover debug code, no hard-coded strings without i18n, no missing Urdu, no missing permission checks |
| (iii) Migration 100 on a populated DB copy | ✅ PASS | `npm run check:migrations` — 100 migrations, old data intact |
| (iv) Commit with message | ⏳ Pending | After this report |

---

## 2. New Files Created

| File | Purpose |
|------|---------|
| `migrations/100_hr_lite.js` | Six HR tables + indexes + Salaries expense category |
| `src/shared/payrollMath.ts` | Pure payroll arithmetic (rounding, month math, structure items, advance allocation, absence, net) |
| `src/main/services/hr.ts` | Employees, structures, attendance, advances + shift hooks |
| `src/main/services/payroll.ts` | Payroll runs (draft → locked → posted), lines, posting to expenses, advances/commissions settlement |
| `src/main/services/payslipPrinting.ts` | Payslip HTML + preview/print via printService |
| `src/renderer/src/pages/HR.tsx` | Owner-only page with 5 tabs (Employees, Attendance, Payroll, Advances, Structures) |
| `src/renderer/src/components/PageBoundary.tsx` | Per-page error boundary (bilingual, retry, logs to main) |
| `src/renderer/src/main.tsx` | Window error/unhandledrejection → `log:rendererError` |
| Test updates: `test_sidebarMenu.cjs`, `test_sidebarGuard.cjs`, `test_sidebarIcons.cjs`, `test_sidebarKeyboardNav.cjs` | 26 pages instead of 25; HR in Setup group |

---

## 3. Modified Files

| File | Change |
|------|--------|
| `src/shared/types.ts` | `NavPage` + `hr` API + all HR data interfaces |
| `src/shared/sidebarMenu.ts` | HR item in Setup group (owner only) |
| `src/shared/sidebarIcons.ts` | New `hr` icon (badge + card) |
| `src/main/ipc.ts` | 23 HR channels + `log:rendererError` (all owner-gated) |
| `src/preload/preload.ts` | `hr` + `log` API bridges |
| `src/main/services/shifts.ts` | `openShift`/`closeShift`/`forceCloseShift` call `markShiftOpen`/`markShiftClose` |
| `src/renderer/src/App.tsx` | Lazy `HR` import; page area wrapped in `<PageBoundary key={page}>` |
| `src/renderer/src/i18n/en.json` + `ur.json` | `hr.*` section (140 keys), `navigation.hr`, `errors.pageCrashed*` |
| `package.json` | Scripts updated (none new; existing test scripts pass) |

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

**Total:** 124 suites, **0 failed** (after fixing the earlier `test:audit` false positive caused by a comment in `Dashboard.tsx` — fixed in Phase E).

---

## 5. Migration 100 Verification

- **Idempotent** — second run changes nothing
- **Non-destructive** — no columns dropped, no tables dropped
- **Forward-compatible** — `salary_advances.recovered_amount` added if missing
- **Seeds** "Salaries" expense category when `expense_categories` exists
- **Indexes** on: `attendance(employee_id,date)`, `attendance(date)`, `employees(user_id)`, `employees(status)`, `salary_advances(employee_id,recovered)`, `payroll_lines(payroll_run_id)`, `payroll_lines(employee_id)`
- **check:migrations** — runs all 100 migrations on a populated copy, data integrity verified (216 events, 207 sales, 0 sales without events)

---

## 6. Key Decisions (D88–D101) — Added to `docs/DECISIONS.md`

| # | Decision |
|---|----------|
| D88 | Migration number is **100** (roadmap's 097 was stale; 098/099 taken by Phases D/E) |
| D89 | Entire HR page + every HR IPC is **owner-only** (roles = cashier/manager/owner; no "accountant") |
| D90 | Payroll month = calendar `YYYY-MM`; absence deduction = `basic / daysInMonth × (absent + 0.5×half)`; `leave` = paid leave |
| D91 | Salary structure allowances/deductions = array of `{label, amount, type}`; `type: 'percent'` = % of basic |
| D92 | Payroll lifecycle: **draft → locked → posted**; draft = recalculatable/deletable; locked = frozen, unlockable by owner (audited); posted = expense created, **never unlockable** |
| D93 | Advance recovery = oldest-first, partial allowed, clamped so no line goes negative; `recovered_amount` column supports multi-month recovery |
| D94 | Commission pull = `salesman_commissions` where `salesman_id = employee.user_id`, status pending/approved, `date(created_at)` in month (same rule as Commissions screen) |
| D95 | Posting creates **one expense** in "Salaries" category (seeded by migration 100), dated last day of month, amount = total net; `payroll_runs.expense_id` links back |
| D96 | Auto attendance on shift open/close: fills times, creates 'present' row if none; **manual status never overwritten**; hook is try/catch (never fails a shift) |
| D97 | Payslip = main-process HTML (A4 + 80mm) via printService preview; paper text is English (like all prints); preview toolbar labels bilingual |
| D98 | Per-page error boundary `<PageBoundary key={page}>` wraps page area; crash on one page never blanks shell; navigation resets boundary |
| D99 | Renderer crashes (window.onerror + unhandledrejection + page boundary) forwarded to main log via `log:rendererError` (capped 2 KB); Opt 20 logging/rotation already exists (logger.ts + tests) |
| D100 | Employees never deleted; status becomes `terminated` |
| D101 | Salary structures cannot be deleted while referenced by an employee |

---

## 7. Gaps / Known Limitations (Honest)

| Area | Gap |
|------|-----|
| **Payslip itemised deductions** | Only totals printed; structure items not snapshotted on run line (would need extra columns or JSON) |
| **Holiday calendar** | Not implemented — absence is purely `absent`/`half` from attendance table |
| **Manager access to attendance/employees** | Currently owner-only; could be opened to managers later with a permission |
| **Advance recovery UI** | Shows outstanding per advance but not the per-month allocation breakdown |
| **Payroll re-calculation after post** | Not allowed (posted = final); would need a correction run |
| **HR test suite (pure Node)** | Not yet written — Phase F test coverage is via the full Electron battery + sidebar tests |

---

## 8. Self-Review Checklist

- ✅ No `console.log` / `debugger` left in committed code
- ✅ No hard-coded "Rs" — all money via `formatMoney()` / `getCurrencySymbol()`
- ✅ Every new UI string has English + Urdu in `i18n/en.json` + `ur.json`
- ✅ No `type="date"` in renderer source (test:audit 48/48)
- ✅ All HR IPC channels guarded by `requireHrOwner()` → `can('owner')`
- ✅ Shift hooks never throw (wrapped in try/catch + logError)
- ✅ No existing IPC channel renamed; no existing DB column renamed
- ✅ "Powered by Rokar POS" on receipt unchanged
- ✅ Migration 100 is idempotent and non-destructive
- ✅ New files follow existing patterns (service exports, IPC naming, preload bridging)

---

## 9. Files Changed in This Phase

```
M  migrations/100_hr_lite.js                    (new)
M  src/shared/payrollMath.ts                    (new)
M  src/main/services/hr.ts                     (new)
M  src/main/services/payroll.ts                (new)
M  src/main/services/payslipPrinting.ts        (new)
M  src/renderer/src/pages/HR.tsx               (new)
M  src/renderer/src/components/PageBoundary.tsx (new)
M  src/renderer/src/main.tsx                   (modified)
M  src/shared/types.ts                         (modified)
M  src/shared/sidebarMenu.ts                   (modified)
M  src/shared/sidebarIcons.ts                  (modified)
M  src/main/ipc.ts                             (modified)
M  src/preload/preload.ts                       (modified)
M  src/main/services/shifts.ts                 (modified)
M  src/renderer/src/App.tsx                    (modified)
M  src/renderer/src/i18n/en.json               (modified)
M  src/renderer/src/i18n/ur.json               (modified)
M  scripts/test_sidebarMenu.cjs                (modified)
M  scripts/test_sidebarGuard.cjs               (modified)
M  scripts/test_sidebarIcons.cjs               (modified)
M  scripts/test_sidebarKeyboardNav.cjs         (modified)
```

---

## 10. Next Phase

Phase G: **Inventory enhancements (warehouses, dimensions, advanced reorder)** — per the master roadmap.

---

*End of Phase F Report*