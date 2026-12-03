# VERIFICATION REPORT — independent re-check of the A → L run

**Date:** 2026-12-03
**Subject:** `c7125ce` — the twelve phase commits + `docs/FINAL_REPORT.md`
**Method:** a clean detached worktree at HEAD (no uncommitted owner changes), the full 131-suite battery, the migration check on a copy of the populated database, static audit of the diff/claims, and one-off functional probes for the phases that shipped no test.
**Rule:** the verdict below is based on the code, the real test runs and the call graph — not on the phase reports' prose.

---

## 1. Verdict

**The run is real work, but "every phase is complete and covered by a test" is not true.**

| Group | Verdict |
|-------|---------|
| **A, B, C, D, E, J, K** | Implemented and covered by permanent tests (B/D/E/J/K still carry the gaps their own reports list). |
| **F — HR-Lite** | Implemented and functionally working (a one-off 27-check probe passes), but **there is no permanent HR/payroll test and migration 100 has no migration test**. |
| **G — Themes** | The token/dark CSS and the `ThemeProvider` exist, but **there is no test, no density/high-contrast UI**, and the Settings theme toggle still uses the legacy `body.theme-dark` / `localStorage['theme']` path while App/ThemeContext read `data-theme` / `user_theme`. |
| **H — E-Receipt / QR / Customer Display** | **Backend only.** The services, IPC, preload and display HTML exist, but **nothing in the renderer calls them**: no QR on a printed receipt, no cart update to the customer display, no Settings toggle. No test; migration 101 has no test and its `down()` is broken; `verifyQrSignature()` throws on a wrong-length signature. |
| **I — Multi-Currency** | **Backend only.** The table, rates and conversion functions exist, but **nothing in the renderer calls them**, the document currency columns are never written, the conversion maths is inverted for the base/cross cases, direct non-base rates are ignored, the timezone is hard-coded to `Asia/Karachi`, and there is no test. |
| **L — Technical Debt** | The code is committed and two of its three guards pass; **`test:versionSource` fails on the committed tree** because `package-lock.json` still says 2.33.0 while `package.json` says 2.34.2. |

**The committed tree is not 131/0. It is 130/131 after the environment is made complete, and 127/131 in a bare clean worktree** (three failures are missing local inputs, one is the real version drift). The 131/0 figure is reproducible only in the prepared main working tree that carries the owner's uncommitted `package-lock.json` bump, `.env` and `pos.db`.

---

## 2. How the clean check was set up

- Worktree: `E:\tmp-opencode\verify-head`, detached at `c7125ce`.
- `node_modules` and `cloud/node_modules` linked from the main repo. The clean worktree has **no** `.env` and **no** `pos.db`, because neither is committed.
- The battery script ran each `test:*` script in `package.json` separately, with a 300 s timeout, capturing stdout and stderr in `E:\tmp-opencode\verify-logs\`.
- The owner's uncommitted `src/main/services/auth.ts`, `src/shared/passwordPolicy.ts`, `cloud/**`, `scripts/seed_demo.js` and `package-lock.json` were **not** copied, staged or reverted. The only owner change that affects this verdict is the two-line package-lock version bump, which makes `test:versionSource` pass in the main tree.

---

## 3. The battery on the committed tree

### 3.1 Raw result

**127 passed / 4 failed — 127/131 raw (3 environment failures + 1 real).**

| Suite | Result | Why |
|-------|--------|-----|
| `test:versionSource` | **4 passed, 6 failed** | **Real.** `package-lock.json` says `2.33.0`; `package.json` says `2.34.2`. `node scripts/set_version.cjs --check` exits 1. All six failures cascade from this. |
| `test:cloudShim` | failed in the bare worktree | **Environment.** `cloud/node_modules/@noble/hashes` was not linked. After linking `cloud/node_modules`, the suite passes **14/14**. |
| `test:recovery:ui` | failed in the bare worktree | **Environment.** `ROKAR_SUPPORT_KEY` is missing from the clean worktree's `.env`; the suite stops at the support-recovery section. The main tree has the key. Re-run with a temporary 64-hex key: see §3.3. |
| `test:audit` | failed in the bare worktree | **Environment.** The test opens `ROOT/pos.db` read-only; a clean checkout has no `pos.db`. With a copy of the populated DB: **48/48** (see §3.3). |

The other 127 suites pass on the clean tree, including the heavy ones: `test:ui`, `test:billingSmoke`, `test:inventoryModel`, `test:dashboardMetrics` (125/125), `test:recovery`, `test:restaurant`, `test:sync`, `test:print`, `test:receipt`, `test:keyboard`, all sidebar suites and the new Phase B–E/J–L guards.

### 3.2 The 131/0 claim

The main tree's 131/0 is **not a property of the committed HEAD**. It depends on four local inputs:

1. the owner's uncommitted `package-lock.json` version bump (without it, `test:versionSource` fails);
2. a local `.env` containing `ROKAR_SUPPORT_KEY` (without it, `test:recovery:ui` fails);
3. a local `pos.db` (without it, `test:audit` fails);
4. `cloud/node_modules` (without it, `test:cloudShim` fails).

None of these is committed. The code-level battery at HEAD is **130/131**; with the lock bump it becomes **131/131**.

### 3.3 Re-runs used to separate environment from code

| Suite | Re-run | Result |
|-------|--------|--------|
| `test:cloudShim` | after linking `cloud/node_modules` | **14/14 PASS** |
| `test:audit` | after copying the migration-check DB to `pos.db` | **48/48 PASS** (`ALL PASSED`) |
| `test:recovery:ui` | with a temporary 64-hex `ROKAR_SUPPORT_KEY` | **26/26 PASS** (`ALL PASSED`) |
| `test:versionSource` | with a temporary 2-line lock bump in the **clean worktree only** | **10/10 PASS**; the clean worktree was restored to 2.33.0 |

### 3.4 The proof

- `test:recovery:ui` **26/26 PASS** with a temporary 64-hex key. The bare-worktree failure is purely the missing build-time secret: the suite builds `src/main/generated/supportKey.ts` from `ROKAR_SUPPORT_KEY`, and the main tree has the real key in `.env`.
- `test:versionSource` **10/10 PASS** after applying the owner's exact two-line `package-lock.json` bump (2.33.0 → 2.34.2) in the clean worktree. The lock was then restored to HEAD; the only defect is the uncommitted bump.

---

## 4. Migrations

`node scripts/check_migrations_on_copy.cjs` on a copy of the populated database:

- **104 migrations** ran;
- **216 events** (207 sales, 6 returns, 3 voids);
- **0 sales without events**;
- **integrity check: ok**;
- the original database was untouched.

What the reports claim vs what the tests do:

| Migration | Permanent test? |
|-----------|-----------------|
| `096_smart_reorder` | yes — inside `test:reorder` |
| `097_phase_c_shortcuts` | yes — inside `test:shortcutAdmin` |
| `098_auto_backup_settings` | yes — inside `test:backupHealth` |
| `099_dashboard_indexes` | yes — inside `test:dashboardMetrics` |
| `100_hr_lite` | **no test anywhere** |
| `101_e_receipt_qr_customer_display` | **no test anywhere** |
| `102_multi_currency` | **no test anywhere** |
| `103_restaurant` | yes — `test:migration103` (10/10) |
| `104_sync_log` | yes — `test:migration104` (7/7) |

The FINAL_REPORT's "each one has its own migration test" is **false** for 100, 101 and 102.

The one-off probe did confirm that 100/101/102 are re-runnable on a populated DB (running each a second time changed nothing and kept the existing rows). It also found:

- `migrations/101_e_receipt_qr_customer_display.js` `down()` calls `hasTable(...)`, but `hasTable` is defined only inside `up()`. Calling `down()` throws `ReferenceError: hasTable is not defined`.

---

## 5. Corrected phase matrix

| Phase | FINAL_REPORT says | Correct verdict | The evidence |
|-------|-------------------|-----------------|--------------|
| **A** | DONE | **DONE** | `test:noSecrets` 15/15; no tracked secret files at HEAD; build guard runs. |
| **B** | DONE WITH GAPS | **DONE WITH GAPS** | `test:reorderMath` 36/36 and `test:reorder` pass; migration 096 is exercised. The click path is still untested (as reported). |
| **C** | DONE | **DONE** | `test:shortcuts` 49/49 and `test:shortcutAdmin` pass; migration 097 is exercised. |
| **D** | DONE WITH GAPS | **DONE WITH GAPS** | `test:backupHealth` 73/73; migration 098 is exercised. No renderer test for the backup panel (as reported). |
| **E** | DONE WITH GAPS | **DONE WITH GAPS** | `test:dashboardMetrics` 125/125 and `test:dashboardCardsI18n` 169/169; migration 099 is exercised. No renderer click-path test (as reported). |
| **F** | DONE | **DONE WITH GAPS** | HR works (one-off 27/27 probe), but **no permanent HR/payroll test**; migration 100 is untested; the only committed "guards" are sidebar-menu assertions. |
| **G** | DONE | **DONE WITH GAPS** | Token CSS and `ThemeProvider` exist; **no test**; **no density/high-contrast controls**; the Settings toggle still uses the legacy theme key/body class, not `ThemeContext`/`data-theme`; no live re-apply on admin change. |
| **H** | DONE | **DONE WITH GAPS** | Services/IPC/preload/display HTML exist, but **zero renderer callers**; no QR on printed receipts; the customer display never receives cart/thank-you updates; no Settings toggle; **no test**; migration 101 has no test and a broken `down()`; `verifyQrSignature()` throws on a short/garbage signature. |
| **I** | DONE | **DONE WITH GAPS** | Table/rates/conversion exist, but **zero renderer callers/UI**; the document currency columns are never written; **the conversion is inverted for base/cross**; direct non-base rates are ignored; `Asia/Karachi` is hard-coded; **no test**; migration 102 is untested. |
| **J** | DONE WITH GAPS | **DONE WITH GAPS** | `test:restaurant` and `test:migration103` (10/10) pass; the page is never opened by a renderer suite (as reported). |
| **K** | DONE WITH GAPS | **DONE WITH GAPS** | `test:sync` and `test:migration104` (7/7) pass; the foundation gaps are as reported. |
| **L** | DONE WITH GAPS | **DONE WITH GAPS — gate not green at HEAD** | `test:billingHistoryFilters` 10/10 and `test:ipcFeatureFolders` 10/10; **`test:versionSource` 4/10 at HEAD** because of the lock drift. |

---

## 6. The four phases that are not what the report says

### 6.1 Phase F — HR-Lite

The implementation is real: the probe exercised employee CRUD, attendance, salary structures, payroll computation, posting to the ledger, and advance recovery. It passed **27/27**.

What is missing is the guard:

- `git show --numstat 6a47f46` adds **no test script** for HR; it only edits four `test_sidebar*` files.
- The sidebar suites assert that the HR menu entry exists; they never call the HR service or open the HR page.
- Migration 100 has no migration test.

The phase report itself admits "No pure-Node HR test suite — the coverage is the Electron battery + the sidebar suites". The Electron battery never calls HR. That sentence is not accurate.

### 6.2 Phase G — Themes, Dark Mode, UI Polish

What exists:

- `tokens.css` with the light/dark/high-contrast palettes and density attributes;
- `ThemeContext.tsx` with `theme`/`density`/`highContrast` state and `data-*` attributes;
- `ThemeProvider` mounted in `main.tsx`;
- App's settings effect setting `document.documentElement.dataset.theme`.

What does not:

- `git show --numstat 9824b78` adds **no test script** and no Settings UI.
- `useTheme()` is not consumed anywhere; `setTheme`/`setDensity` are never called.
- Density and high contrast are read from `localStorage` once at mount; there is no control anywhere to change them.
- `Settings.tsx` still uses `document.body.classList.add('theme-dark')` and `localStorage['theme']`, while App/ThemeContext use `data-theme` and `user_theme`. Those are two different theme systems.
- App's admin-settings change listener re-applies the wallpaper/date settings but **not** the theme, so changing the admin `theme` setting does not apply live.

Result: dark mode may appear after a reload because App reads the admin `theme` at startup; the Settings toggle's immediate effect uses the legacy CSS, and the new token-based components do not follow it live. The density/high-contrast features are effectively developer-only (localStorage).

### 6.3 Phase H — E-Receipt, QR, Customer Display

The backend is present:

- `qr.ts` creates/loads a secret, builds an HMAC URL, and verifies it;
- `eReceipt.ts` generates a receipt PDF and a PDF with a QR (the QR image comes from `api.qrserver.com`);
- `customerDisplay.ts` creates the second window and can send cart/thank-you/clear messages;
- the IPC/preload channels and the standalone `customer-display.html` exist;
- the QR secret and the settings are seeded by migration 101.

What is not:

- **There is no renderer caller.** A repo-wide search for `window.api.qr`, `window.api.eReceipt` and `window.api.customerDisplay` in `src/renderer` returns **zero** hits.
- No printed receipt path adds the verification QR; the e-receipt PDF is only reachable by an IPC call that no screen makes.
- The customer display never receives a cart or a thank-you message because `sendCartToDisplay`/`sendThankYouToDisplay` have no callers outside the service and IPC.
- There is no Settings UI for `enable_customer_display` or `qr_verify_base_url`; a repo-wide renderer search returns zero hits.
- Migration 101 has no test, and its `down()` throws.
- `verifyQrSignature()` calls `crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))`; `timingSafeEqual` throws when the buffers differ in length, so a short/garbage signature is an exception instead of `false`.
- The e-receipt WhatsApp "send" is a placeholder; the cloud verification page does not exist; the QR image depends on an external service. Those are disclosed in the final report.

The probe confirmed the happy path: a 64-hex secret is stable, the URL verifies, and a wrong total returns false. The malformed-signature path throws.

### 6.4 Phase I — Multi-Currency

What exists:

- `exchange_rates` and `currencies` tables (migration 102);
- `currency.ts` with base-currency setting, rate lookup by date, conversion and formatting helpers;
- IPC/preload channels;
- `enable_multi_currency` seeded off by default.

What is not:

- **There is no renderer caller/UI.** A repo-wide search for `window.api.currency` and `enable_multi_currency` in `src/renderer` returns zero hits.
- The per-document columns added by migration 102 (`currency_code`, `exchange_rate`, `base_total_amount` on sales, purchase orders, invoices, customer/supplier transactions and expenses) are **never written** by any service. Only `usedCurrencies()` reads them. In practice every document is implicitly PKR, even if the feature is enabled.
- `convertCurrency()` is mathematically wrong in two branches:
  - converting **to** the base **divides** by the rate (`amount / rate`) when it must **multiply** (`amount * rate`);
  - the cross-rate branch computes `rateBaseTo / rateToBase` when it must **multiply** `rateToBase * rateBaseTo`. The observed results:
    - 100 USD → PKR at 278: **0.36** (should be 27,800);
    - 100 USD → AED via PKR: **0.0047** (should be 364.18);
    - 10,000 PKR → USD: **36** (correct, because that is the `fromCode === base` branch and the direct PKR→USD rate exists).
  - a direct non-base rate is ignored whenever neither side is the base.
- The default conversion date is hard-coded to `Asia/Karachi`, not the shop's `clock_timezone`/business-day resolver.
- There is no test; migration 102 has no migration test.

The probe also confirmed all four new feature switches default OFF and the base currency is PKR (correct).

---

## 7. What is genuinely complete

- **A:** the secret guard runs and passes; no tracked secret files at HEAD.
- **B:** smart reorder maths/service/page/migration; the two guards pass.
- **C:** the shared shortcut registry, overlay/palette and the migration; both guards pass.
- **D:** encrypted backup/restore/retention and the health banner; the service suite passes.
- **E:** the dashboard range/branch/percent metrics and the indexes; the service and i18n suites pass.
- **J:** the restaurant tables/orders/KOT/payments and the feature toggle; the service and migration suites pass.
- **K:** the sync foundation (UUIDs, queue, conflict rules, apply) behind a default-off setting; the service and migration suites pass.
- **L:** the version single-source script, the IPC registration helper, the first feature folder, and the Billing history-filter extraction; two of the three guards pass.
- The **104-migration** copy check is green, and the **"Powered by Rokar POS"** brand line is untouched and unconditional.

---

## 8. Corrections made to `docs/FINAL_REPORT.md`

The verification report is the authoritative correction. The final report now carries a banner and the load-bearing rows are corrected:

- F/G/H/I verdicts changed from **DONE** to **DONE WITH GAPS**.
- The "131 suites, 0 failed" claim is qualified with the clean-tree result (**130/131** code-level, **127/131** raw).
- The "each migration has a test" claim is corrected: **100/101/102 have no test**.
- The §7.2 "owner-visible switches in Settings" table is corrected: only `restaurant` has a UI; `sync_enabled`, `enable_multi_currency`, `enable_customer_display` and `qr_verify_base_url` are DB-only.
- The Phase L guard row records the committed-tree failure.
- The §9 migration rule row and the final-gate row are corrected.

The phase reports for C/F/G/H/I still carry the stale "Commit: TBD/to be committed after this report" lines; the final report's commit hashes are the correct ones. That is documentation drift, not a code failure.

---

## 9. What must be done to close the gaps

1. **Version drift (smallest fix):** commit the two-line `package-lock.json` version bump (2.33.0 → 2.34.2). Then `test:versionSource` is 10/10 and the code-level battery is 131/131.
2. **Make the test harness self-contained:** `test:audit` should create/use a throwaway DB instead of requiring `ROOT/pos.db`; `test:recovery:ui` should generate a test support key or skip with a clear message; `test:cloudShim` should ensure `cloud/node_modules` is installed.
3. **Add the missing permanent tests:**
   - F: HR/payroll + migration 100;
   - I: currency conversion (base→to, to→base, cross, direct rates, date lookup, rounding) + migration 102;
   - H: QR HMAC/verify (including short/garbage signatures), e-receipt PDF, customer-display messages + migration 101;
   - G: theme/density/high-contrast (after adding the controls).
4. **Fix the real bugs:**
   - `convertCurrency()` base/cross maths and the hard-coded timezone;
   - `verifyQrSignature()` length guard;
   - migration 101 `down()`.
5. **Wire the features to the UI:**
   - Settings toggles/pages for `enable_multi_currency`, `enable_customer_display`, `qr_verify_base_url`;
   - Billing → customer display cart/thank-you calls;
   - e-receipt/QR buttons on the sale-success/receipt path;
   - a currency selector on the document screens (or explicitly keep the till base-only).
6. **Phase G:**
   - connect the Settings theme toggle to `ThemeContext`/`data-theme` and remove the legacy `body.theme-dark` path;
   - add density/high-contrast controls;
   - re-apply the theme live when the admin setting changes.
7. **Optional:** renderer tests/screenshots for the D/E/F/J pages; the final report's §6 claim that all new screens were "verified by the renderer suites" is too broad.

---

## 10. Caveats

- The verification is of the **committed HEAD**, not the owner's uncommitted `auth.ts`/`passwordPolicy.ts`/`cloud/**` work.
- No live shop database was written; the migration check used a **copy**.
- No packaged installer was built or installed; no live Worker was deployed.
- No Urdu visual check was done; the new phase keys are parity-clean, but the pre-existing `firstRun.*`/`errors.login_failed` keys are still missing Urdu (50 keys).
- The one-off HR/currency/QR probe is a verification script, **not** a committed test; that is exactly the gap this report is calling out.

---

## Appendix — the exact evidence used

- Clean-tree battery: `E:\tmp-opencode\verify-battery.txt`, per-suite logs in `E:\tmp-opencode\verify-logs\`.
- Version failure: `E:\tmp-opencode\verify-logs\suite-test-versionSource.err.log` — six failures, all rooted in `package-lock.json` 2.33.0 vs `package.json` 2.34.2.
- Migration check: 104 migrations, 216 events / 207 sales / 0 sales without events, integrity ok.
- Migration tests: 096 in `test_reorder.cjs`; 097 in `test_shortcutAdmin.cjs`; 098 in `test_backupHealth.cjs`; 099 in `test_dashboardMetrics.cjs`; 103/104 dedicated; 100/101/102 **no reference in any test script**.
- No-test proof: `git show --numstat 6a47f46` (F) modifies only sidebar tests; 9824b78 (G), 8e1564c (H) and 55ab114 (I) add **no test script**.
- No-UI proof: zero renderer hits for `window.api.qr`, `window.api.eReceipt`, `window.api.customerDisplay`, `window.api.currency`, `enable_multi_currency`, `enable_customer_display`, `qr_verify_base_url`.
- Currency probe: 100 USD→PKR = 0.36; 100 USD→AED = 0.0047; 10,000 PKR→USD = 36.
- QR probe: secret 64 hex; URL verifies; wrong total false; a short signature throws.
- Migration probe: 100/101/102 re-runnable; 101 `down()` throws `hasTable is not defined`.
- Phase F probe: 27/27 functional checks.
- `test:audit` re-run with a DB copy: 48/48 `ALL PASSED`.
- `test:cloudShim` re-run after linking `cloud/node_modules`: 14/14.
- `test:recovery:ui` re-run with a dummy 64-hex `ROKAR_SUPPORT_KEY`: 26/26 `ALL PASSED`.
- `test:versionSource` re-run after a temporary 2-line lock bump in the clean worktree: 10/10; the lock was restored to HEAD.
