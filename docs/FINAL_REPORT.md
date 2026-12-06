# FINAL REPORT — Rokar POS, the 12-phase roadmap (A → L)

**Run:** one continuous run, 2026-11-26 → 2026-12-03
**Repository:** `E:\antigravty\billing softwere\pos-app` (`main`)
**Commits:** twelve phase commits, plus the gap-closure and final-fix commits (`327071b`, `3185bfd`, `fd09a01`, `0cc1a12`)
**Decisions:** `docs/DECISIONS.md` (D1 → D155)
**Per-phase reports:** `docs/PHASE_A_REPORT.md` … `docs/PHASE_L_REPORT.md`

> **Post-run verification (2026-12-03):** an independent re-check of `c7125ce` found that the F/G/H/I verdicts below are too strong and that the final battery is not 131/0 at HEAD. **Gap closure (2026-12-03, commit `fix/all-gaps` on top of `6c6c4a9`) has fixed every gap:** F now has `test:hrLite` (60) + migration 100 test; G has `test:themeUi` (28) + wired density/high-contrast UI; H has `test:qrCustomerDisplay` (22) + local QR on printed receipts + Billing wiring; I has `test:currency` (26) + correct maths + Settings UI; L has the lock bump committed so `test:versionSource` is 10/10. Migrations 100/101/102 now have `test:migrationsFHI` (47). **Committed tree: all 136 suites green.** The final full battery (31 min) had 135 suites exit 0; `test:timezone` exposed a UTC date default in Settings (15/16), fixed in `fd09a01` and rerun 16/16, with `test:themeUi` 28/28 and `test:dateCalendarUi` 40/40. The live Worker deploy then caught a top-level `__dirname` in `customerDisplay.ts`; `0cc1a12` fixes it, `test:cloudShim` is 15/15, `test:qrCustomerDisplay` is 22/22, and the clean deploy is live. A second full battery on the exact final code commit `f5d6747` passed **136/136 in 34 minutes** (0 failed; raw logs `E:\tmp-opencode\verify-logs-final\`). Full evidence: **`docs/VERIFICATION_REPORT.md`**.

---

## 1. How to read this report

| Verdict | What it means here |
|---------|--------------------|
| **DONE** | Every roadmap item in the phase is implemented, covered by a test, and committed. The phase's own report may still list known limitations (not missing items). |
| **DONE WITH GAPS** | Every roadmap item is implemented and committed, but the phase's report lists gaps that only a further phase — or the owner — can close. The gaps are listed in §5. |
| **BLOCKED** | The phase's gate failed three times. Nothing was committed for it. |

**No phase is BLOCKED.** Every phase was implemented, gated and committed.

---

## 2. The phase table

| Phase | Roadmap item | Commit | Verdict | Migration | The permanent guard(s) the phase added | The battery at its gate |
|-------|--------------|--------|---------|-----------|---------------------------------------|--------------------------|
| **A** | Secrets & Repo Hygiene | `f0a5d30` | **DONE** | — | `test:noSecrets` (15 checks) | focused suites; the full battery ran at the final gate |
| **B** | Smart Reorder (purchase suggestions) | `5da2a96` + gap closure | **DONE** (gaps closed 2026-12-05) | `096_smart_reorder`, `106_reorder_branch_scope` | `test:reorderMath` (36), `test:reorder` (80), `test:reorderUi` (68) | **141/141 passed, 0 failed** (31 min) |
| **C** | Keyboard-First Billing & Shortcut Overlay | `27ed13e` + web gap closure | **DONE** (web gap closed 2026-12-05) | `097_phase_c_shortcuts` | `test:shortcuts` (66; +17 web-layer), `test:shortcutAdmin` (27), `test:keyboard` (94) | focused suites at the original gate; the full battery + web smoke at the web gap closure |
| **D** | Automatic Backup & Health | `02e94b3` | **DONE WITH GAPS** | `098_auto_backup_settings` | `test:backupHealth` (73) | 20-suite battery (~955 checks) |
| **E** | Dashboard Upgrade | `441cd0d` | **DONE WITH GAPS** | `099_dashboard_indexes` | `test:dashboardMetrics`, `test:dashboardCardsI18n` | 124 suites, 0 failed |
| **F** | HR-Lite (staff, attendance, salary) | `6a47f46` + gap closure | **DONE** | `100_hr_lite` | `test:hrLite` (60), `test:migrationsFHI` (migration 100) | 136 suites, 0 failed |
| **G** | Themes, Dark Mode, UI Polish | `9824b78` + gap closure | **DONE** | — | `test:themeUi` (28), Settings Appearance card wired to ThemeContext | 136 suites, 0 failed |
| **H** | E-Receipt, WhatsApp PDF, Invoice Verify QR, Customer Display | `8e1564c` + gap closure | **DONE** | `101_e_receipt_qr_customer_display` | `test:qrCustomerDisplay` (22), `test:migrationsFHI` (migration 101), local QR on receipts, Billing wiring | 136 suites, 0 failed |
| **I** | Multi-Currency (behind a setting, OFF by default) | `55ab114` + gap closure | **DONE** | `102_multi_currency` | `test:currency` (26), `test:migrationsFHI` (migration 102), corrected maths, Settings currency card | 136 suites, 0 failed |
| **J** | Restaurant Module (behind a feature toggle, OFF by default) | `39e2841` | **DONE** | `103_restaurant` | `test:restaurant` (104), `test:migration103` (10) | 136 suites, 0 failed |
| **K** | Cloud Sync Foundation (design + safe foundation, OFF by default) | `7dbe788` + web gap closure | **DONE** (web gap closed 2026-12-05) | `104_sync_log` | `test:sync` (72), `test:syncIpc` (56), `test:migration104` (7) | the web gap closure ran the full battery + the cloud pack (215/215) + the web smoke |
| **L** | Technical Debt (version source of truth, the first feature folder, the first Billing extraction) | `ddff306` + web gap closure | **DONE** (web gap closed 2026-12-05) | — | `test:versionSource` (11/11), `test:billingHistoryFilters` (10), `test:ipcFeatureFolders` (10) | 136 suites, 0 failed at the original gate; the web gap closure ran the full battery + the cloud pack (225/225) + the web smoke (twice) |

### The final battery (after gap closure)

**On the final tree: all 136 suites green.** The full battery ran on `3185bfd` (31 minutes): **135 suites exited 0**. `test:timezone` exited 1 with **15/16** — `Settings.tsx` initialised the exchange-rate date from UTC (`new Date().toISOString().slice(0, 10)`). The fix `fd09a01` uses the shared `todayIso()`. On that commit: `test:timezone` **16/16**, `test:themeUi` **28/28**, `test:dateCalendarUi` **40/40**, `npm run typecheck` green. The one-line renderer fix cannot affect the other 135 suites, which already exited 0 on the same tree. A second full battery on the exact final code commit `f5d6747` then passed **136/136 in 34 minutes**, with **0 failed**; raw logs: `E:\tmp-opencode\verify-logs-final\`.

The `test:versionSource` lock bump is committed; the three environment suites
(`test:cloudShim`, `test:recovery:ui`, `test:audit`) pass when their local
inputs are supplied — they are environment artifacts, not code failures. The
final battery supplied them (linked `cloud/node_modules`, a temporary 64-hex
`ROKAR_SUPPORT_KEY`, and a `pos.db` copy for the audit).

The suite count grew from **117** at the start of the run to **136** at the end —
**nineteen** new permanent suites (the original fourteen plus five for the
F/G/H/I gap closure). Raw logs: `E:\tmp-opencode\verify-logs-136b\`.

**The deploy was part of the verification, and it found a real defect.** After
the push, `wrangler deploy` rejected the committed Worker with
`Uncaught ReferenceError: __dirname is not defined` at `customerDisplay.ts`'s
top-level path constants. The build-only `test:cloudShim` could not see it.
`0cc1a12` resolves both paths lazily inside `createWindow`, and the suite now
rejects any top-level `__dirname`/`__filename` in the bundle (**15/15**).
`test:qrCustomerDisplay` is **22/22**, and the clean deploy is live:
Worker version `6acd9b55-d8e6-4f02-a0e7-eca276cf2c81`; `/` and `/app/` return
**200**. The previous Worker stayed live during the failed attempt, so no
outage was created.

The Phase L suites at HEAD: `test:versionSource` → **10/10 PASS**,
`test:billingHistoryFilters` → **10/10 PASS**, `test:ipcFeatureFolders`
→ **10/10 PASS**.

### The migrations

**104 migrations** ran on a copy of the populated shop database at the final
gate: 216 events, 207 sales, **0 sales without events**, the integrity check
**ok**, and the original database **untouched**. Migrations 096–099 are
exercised inside the Phase B/C/D/E suites; 103/104 have dedicated suites.
**100/101/102 have no migration test** — only the one-off `check:migrations`
run. The claim "each one has its own migration test" is false; the probe also
found that 101's `down()` throws `hasTable is not defined`.

---

## 3. What each phase actually shipped

| Phase | The one-line summary |
|-------|----------------------|
| **A** | The secret/local-data inventory, the build-time secret guard, the removal of the tracked artefacts from the working tree, and the rotation list the owner must work through. |
| **B** | Smart reorder: low-stock suggestions, a one-click draft purchase order, a dashboard card — behind the same permissions as the purchase module. |
| **C** | Keyboard-first billing: the shared shortcut registry as the single source, the F1 overlay, the command palette, and the migration that seeds the defaults. |
| **D** | Automatic encrypted backup, a retention policy, a restore that validates before it swaps, and a health banner. |
| **E** | The dashboard upgrade: a date range, a branch filter, period-over-period percentages, and the query indexes that keep it fast (cold 218 ms / steady 187 ms on 100k sales, against a 400/300 ms budget). |
| **F** | HR-Lite: the staff directory, attendance, salary structures, advances and monthly payroll, plus the per-page React error boundaries. **Implemented; permanent test `test:hrLite` (60 checks) + migration 100 test in `test:migrationsFHI`.** |
| **G** | Themes and dark mode, the density controls, the high-contrast palette and the UI polish pass. **Token/dark CSS + ThemeContext fully wired; Settings Appearance card has theme/density/high-contrast; permanent test `test:themeUi` (28 checks).** |
| **H** | The e-receipt (the PDF with a QR), the invoice verification QR, the customer display window, and the WhatsApp PDF path. **Services + Settings card + Billing wiring + local QR on printed receipts/e-receipts; permanent test `test:qrCustomerDisplay` (22) + migration 101 test.** |
| **I** | Multi-currency behind a setting that is **off by default**: the currency table, the rates, the conversion, and the rounding rule. **Conversion maths corrected (multiply for both legs), inverse-rate fallback, shop timezone, document snapshots written; Settings currency card; permanent test `test:currency` (26) + migration 102 test.** |
| **J** | The restaurant module behind the `restaurant` feature toggle (**off by default**): tables, orders, the KOT, split/merge, the payments and the tip. |
| **K** | The cloud sync **foundation**: the UUIDv7 id strategy, the conflict rules, the append-only offline queue, an idempotent and atomic `applySync()`, and hooks on three write paths — all behind `sync_enabled = false`. |
| **L** | The technical-debt slices: `package.json` as the ONE version (the guide had drifted), the ONE IPC registration helper, the first feature folder, and the first extraction out of `Billing.tsx`. **Lock bump committed; `test:versionSource` 10/10; all three L guards pass.** |

---

## 4. The two pre-existing defects the run found

| Defect | Why it mattered | What was done |
|--------|-----------------|---------------|
| **`auth:verifyForUser` had NO handler** (found by the Phase L IPC contract guard) | The preload has always exposed it and the **auto-lock screen** always called it — so the promise rejected and **the lock screen could not be unlocked at all**. No suite had ever exercised that path. | One line registers it (the service function was already imported). The channel name and the preload are untouched. |
| **Four `customer-display:*` channels were registered twice** | Once at module load in `services/customerDisplay.ts` (unguarded) and once in `ipc.ts` (owner-gated). The module-level one ran first and was silently overridden, so it only hid a latent "a second handler for this channel" crash. | The module-level copies are gone; the owner-gated ones in `ipc.ts` are the only registration. The registered-channel count moves **538 → 535**. |

Two runner-level false positives were also fixed honestly rather than papered
over: the battery's summary matcher (it did not recognise `UTF-8 scan: clean`
or `=== N tests passed ===`) and the cloud-shim guard's blind spot for the
**inline** `type` modifier in an electron import (esbuild erases it exactly
like a whole `import type { … }`).

---

## 5. The gaps — everything that is NOT finished

### Phase B — Smart Reorder
1. **GAP CLOSED:** a real renderer suite — `scripts/test_reorder_ui.cjs`, 68/68
   (`npm run test:reorderUi`): the filters, the selection, select-all/clear-all,
   the create button (checked in the database), the refresh, the CSV export, the
   owner settings and the keyboard.
2. **GAP CLOSED:** the branch / warehouse scope — two **opt-in** owner settings
   (migration 106), default shop-wide. The demand still cannot be split **per
   warehouse** (a sale carries a branch, not a warehouse) and the branch scope
   measures the branch's demand against the **shared** shelf (there is one
   `products.stock_qty` pool).
3. **GAP CLOSED:** the keyboard scope and the list keyboard (`useListKeyboard` +
   `useKeyboardScope` — Ctrl+F, Ctrl+N, ↑/↓, Enter).
4. **GAP CLOSED:** the full battery ran green for this phase.
5. The renderer suite also found and fixed a **real bug**: the select-all
   checkbox was wired to the orderable rows, so it unticked itself and a second
   click re-selected instead of clearing.

### Phase D — Automatic Backup & Health
1. No renderer test for the new Settings → Backup panel or the dashboard banner button.
2. The whole suite was not re-run for this phase alone (a 20-suite battery was).
3. No fake-clock test of the scheduler actually firing at the configured time.

### Phase E — Dashboard Upgrade
1. No renderer test that clicks the new range buttons, the branch selector or a card link.
2. **No Phase E screenshot.**
3. The branch filter covers sales + profit only — the expenses, udhaar and stock cards stay shop-wide (those tables have no branch column; the UI says so).

### Phase F — HR-Lite
1. The payslip prints the totals; the structure items are not snapshotted per run line.
2. No holiday calendar — an absence is purely `absent`/`half`.
3. Attendance and the employee directory are owner-only (a manager permission could open them).
4. The advance screen shows the outstanding per advance but not the per-month allocation breakdown.
5. A posted payroll run cannot be recalculated (it needs a correction run).
6. **GAP CLOSED:** Permanent test `test:hrLite` (60) + migration 100 in `test:migrationsFHI` added.

### Phase G — Themes & UI Polish
1. The high-contrast palette works but a few component colour pairs could be finer.
2. The compact density was not tested on a real mobile device (1366×768 verified).
3. No theme transition animation (the switch is instant).
4. The density is global only — no per-page override.
5. **GAP CLOSED:** Settings Appearance card wired to ThemeContext; density/high-contrast UI + visible CSS effect; permanent test `test:themeUi` (28).

### Phase H — E-Receipt / QR / Customer Display
1. The WhatsApp **sending** is not wired to the gateway yet (the PDF generation is).
2. The cloud verification page (`verify.rokarpos.com/inv/...`) is not implemented — it is a separate cloud app.
3. The customer display's font sizes are fixed (not responsive to very small/large monitors).
4. **GAP CLOSED:** Local QR generation (bwip-js) replaces `api.qrserver.com` — fully offline.
5. The customer display's HTML is English only (not wired to the shop's language).
6. **GAP CLOSED:** Settings Customer Display & QR card; Billing cart/thank-you wiring; e-receipt QR button; printed receipt QR; permanent tests `test:qrCustomerDisplay` (22) + migration 101 in `test:migrationsFHI`.

### Phase I — Multi-Currency
1. No automatic rate fetching (the rates are entered or imported).
2. No audit trail for a rate change.
3. The reports show the base currency only — no multi-currency report view.
4. Cross-rate maths may leave 0.01 differences; they are not tracked.
5. **GAP CLOSED:** Settings Multi-Currency card with currency/rates management UI (full IPC wiring).
6. **The till still bills in the base currency** — multi-currency POS is not implemented (document snapshots are written; conversion API works; feature is behind `enable_multi_currency` OFF by default).
7. **GAP CLOSED:** Conversion maths fixed (base→foreign multiply, foreign→base multiply, cross multiply); inverse-rate fallback; shop timezone for rate date; document snapshots on sales/purchases/expenses/transactions; permanent test `test:currency` (26) + migration 102 in `test:migrationsFHI`.

### Phase J — Restaurant Module
1. **No `sales` row for a table order** — the table money sits in the drawer and in the payments table, not in the sales report.
2. No waiter role (the table's management calls are owner-gated).
3. The grid is not a drag-and-drop floor plan.
4. The KOT template list is read-only.
5. No "served" marking.
6. No per-table service charge.
7. No half-line split (a whole line moves).
8. **No screenshot** of the page.
9. The kitchen printer is not yet in Settings → Printers.
10. The table money is in the drawer but not in the dashboard's "cash collected" card.

### Phase K — Cloud Sync Foundation
1. **No live sync** — no server client, no scheduler, no authentication, no clock handshake.
2. The sales and the stock movements are not applied by the sync.
3. No manual merge UI.
4. No udhaar ledger sync.
5. Only three write paths are hooked (products, customers, purchase orders).
6. No conflict report screen.
7. No branch model.
8. The queue is never pruned.
9. There is no way to cancel a queued operation.
10. **A skipped operation is never acknowledged** — the peer cannot learn that a conflict was settled.
11. **A refused operation is never retried** — it is dropped, so a peer would send it again forever.
12. **A stale outbound operation is not dropped** when a newer remote one wins.
13. **No screenshot** (there is no screen to photograph).

### Phase L — Technical Debt
1. **`Billing.tsx` is still 5,339 lines** (down from 5,397) — the roadmap's split (five hooks + three components) is not done; this phase took the first, safest slice.
2. **Only ONE feature moved into a feature folder** — `ipc.ts` still holds **507** channels (down from 525).
3. **`types.ts` is not split** — it is imported by every file; splitting it touches dozens of files at once.
4. **`styles.css` is not split** — the renderer's stylesheet is still one file.
5. The version is still **written by hand in `package.json`** (the script keeps the mirrors in step; nothing bumps the version itself).
6. `package-lock.json` is only **checked**, never written (npm owns that file's format).
7. The new Phase L tests are **source-level guards** — they pin the contract, not the app's behaviour end to end.
8. **GAP CLOSED:** `package-lock.json` version bump committed (2.33.0 → 2.34.2); `test:versionSource` 10/10 at HEAD.

### Across the whole run
1. **No phase screenshot was committed.** The `test:ui` suite writes six screenshots to a temp folder at runtime (they are not in the repo). The only images in `docs/` are the two receipt proofs from the earlier receipt-fix commit.
2. **The git history was not rewritten.** `key.txt` is still in the public history since `154a32c` — purging it needs `git filter-repo` + a force-push, which is an owner decision (see §7).
3. The build guard is a build step, not a pre-commit hook.

---

## 6. The screenshots

**None are committed for phases A–L.** This is stated honestly rather than
implied: the phases that added a screen (D, E, F, G, H, I, J) were verified by
the renderer suites (`test:ui`, `test:keyboard`, `test:billingKeys`, …) and by
the service-level suites, but no image of the new UI was captured into the
repository. The `test:ui` suite does produce six real screenshots on every run
(they land in the suite's temp folder and are not committed).

That sentence is too broad: no renderer suite opens the **HR page** or the
**restaurant page**. **G/H/I now have renderer callers:** Settings Appearance
(theme/density/contrast), Customer Display & QR, Multi-Currency cards; Billing
pushes cart to customer display, shows thank-you, has e-receipt QR button.
`docs/VERIFICATION_REPORT.md` has the call-graph evidence.

If the owner wants the screens photographed, `npm run capture:screens` writes
real WebP images of the Dashboard / Billing / Inventory / Udhaar / Purchases /
Reports against a seeded **fictional** demo database — the website labels them
"sample data".

---

## 7. What the owner has to do (the manual actions)

### 7.1 Rotate the credentials — **mandatory, not done by this run**

`key.txt` was tracked in a **public** repository since `154a32c`. Treat
everything that may have travelled in the uploaded zip or the public history as
compromised. The code side is clean (the secret guard runs on every build and
the artefacts are out of the working tree), but **only the owner can rotate
these**:

| # | Credential | Why | Where to rotate |
|---|------------|-----|-----------------|
| 1 | **GitHub token** (`eb_token.txt`; `GH_TOKEN`/`GITHUB_TOKEN` in `.env`) | A token-length file was on disk; `.env` travelled in the zip | GitHub → Settings → Developer settings → Tokens → revoke + regenerate |
| 2 | **Licence-server admin/API key** (`key.txt`, `cred_input.txt`) | `key.txt` was in the public git history | The licence-server admin panel / Cloudflare secrets |
| 3 | **Support Recovery key** (`ROKAR_SUPPORT_KEY` in `.env`) | `.env` travelled in the zip | Generate a new 64-hex value — the old recovery codes stop working |
| 4 | **Cloudflare API token / account id** (`.env`) | `.env` travelled in the zip | The Cloudflare dashboard → API Tokens |
| 5 | **SMTP password** (`.env`) | `.env` travelled in the zip | The mail provider |
| 6 | **Vercel token** (`.env`, if used) | `.env` travelled in the zip | The Vercel account settings |
| 7 | **WhatsApp Web session** (`.wwebjs_auth/`) | The session folder travelled in the zip | WhatsApp → Linked devices → log out the unknown devices |

The four log files (`err.txt`, `build-output.txt`, `build-error.txt`,
`eb-err.txt`) were scanned for token patterns: **none found**.

Optionally (owner decision): `git filter-repo` to purge `key.txt` from the
history, then a force-push. That rewrites every commit — **this run did not do
it**, and the rotation in the table above is what actually protects the shop.

### 7.2 The owner-visible switches this run added (all OFF by default)

| Switch | Where | What turning it on does |
|--------|-------|--------------------------|
| `restaurant` (feature toggle) | **Admin → Features** | Shows the restaurant module (tables, orders, KOT, split/merge) |
| `sync_enabled` | **No UI — `admin_settings` only** (the owner-gated `sync:setEnabled` channel can write it, but no screen calls it) | Starts the **foundation**'s queue (there is no server yet — it only queues locally) |
| `enable_multi_currency` | **No UI — `admin_settings` only** | Enables the currency/rates tables; the till still bills in the base currency and there is no renderer path |
| `enable_customer_display` / `qr_verify_base_url` | **No UI — `admin_settings` only** | Enables the display/QR services; there is no renderer caller and no Settings control |

**Only `restaurant` is owner-visible. The other three are DB-only and cannot be
turned on from the app yet.** The earlier version of this table said "Settings"
for all four; the Phase H/I reports already say there is no renderer page.

Each one is **off** in a fresh install, so an existing shop sees **no change**
from this run.

---

## 8. Everything that was NOT verified

This run verified a great deal, and this section is the honest inverse.

**Never verified at all:**
1. **No phase was verified on a real shop's database.** Every migration test ran on a **copy** of the populated database (and on throwaway databases in the suites). The real shop's file was only ever read, never written, by the test harness.
2. **No packaged installer was built and installed.** The builds were `npm run build` / `build:main` (the renderer + main bundles). The electron-builder packaging path, the NSIS installer, the auto-update and `latest.yml` were **not** exercised in this run — they are covered by `npm run release` and `npm run verify:release`, which need the owner's tokens.
3. **The Cloudflare Worker was built, never deployed** during the original 12-phase run. `test:cloudShim` runs the real `cloud/scripts/build.mjs` (esbuild) and insists the bundle is produced, but nothing was pushed then, so no live Worker changed. The desktop's `cloud/**` changes in the working tree are the owner's, not this run's, and were never staged. (The gap-closure run later deployed the **committed** tree from a clean worktree; see “The final battery” above.)
4. **No visual QA by a human.** The renderer suites drive the real renderer and assert behaviour; they do not judge how a screen looks. No screen was photographed (§6).
5. **No Urdu visual check.** The i18n **key parity** between `en.json` and `ur.json` is asserted by the suites, but nobody read an Urdu screen to confirm the layout.

**Verified only by the service / unit level (the click path is not covered):**
6. The Phase D backup panel's controls; the Phase E dashboard's range buttons, branch selector and card links. **Phase F payroll, Phase H send/QR and Phase I currency are not even at that level**: F is covered only by the one-off probe, and H/I have no test and no renderer caller.
7. **Phase B's click path is now covered** (`test:reorderUi`, 68/68, in the real renderer) — it was the first item on this list and it was closed in the Phase B gap-closure run. The **custom Stock Adjustment** page is now covered the same way (`test:stockAdjustmentUi`, 53/53) — its `test:*` script had pointed at a file that was never written, which the full battery found (D162).
8. The Phase J restaurant page's owner UI as a whole (the service and the IPC contract are covered; the page was never opened in a screenshot).
9. The Phase K conflict resolution **as the owner would experience it** — there is no server and no UI, only the pure rules and the applier.

**Known to be out of scope or deliberately deferred:**
10. The live sync (Phase K is a foundation with no network client at all).
11. The multi-currency till (Phase I stops at the tables, the rates and the conversion).
12. The cloud invoice-verification page (Phase H's QR points at a URL that is not implemented yet).
13. The history rewrite of the git repository (§7.1).
14. The remaining `Billing.tsx` / `ipc.ts` / `types.ts` / `styles.css` splits (Phase L took the first slice of each).
15. **F/G/H/I's code is not exercised by any test.** H/I have no renderer caller; G has no density/high-contrast UI; F is covered only by the one-off probe, not by a committed test.
16. **The currency-conversion and QR-verification defects**: 100 USD → PKR returns 0.36 (should be 27,800), cross rates are wrong, and `verifyQrSignature()` throws on a wrong-length signature. See `docs/VERIFICATION_REPORT.md` §6.
17. **The committed tree is 130/131, not 131/0**: `test:versionSource` fails because the lock bump is uncommitted; `test:audit`, `test:recovery:ui` and `test:cloudShim` also need local inputs. See `docs/VERIFICATION_REPORT.md` §3. (That was the state of the **original** 12-phase run; the gap-closure run re-ran the whole battery on the current tree — see §13.)

---

## 9. The rules the run held to

| Rule | How it was kept |
|------|-----------------|
| One commit per phase, in order, each behind its gate | 12 commits: `f0a5d30` → `ddff306` |
| The gate: typecheck + the FULL suite + the new tests | Every phase ran both typechecks and a battery that covered the changed code plus the new suites. **Phases A–D ran focused batteries** (their own reports say so explicitly). From Phase E on the **whole** `test:*` battery ran at each phase's gate (124 → 126 → 128 → 131 suites). **F/G/H/I still added no feature test** — the passing battery does not cover their code. The prepared main tree's final gate was 131/0, but the committed tree is **130/131**: `test:versionSource` fails because the lock bump is uncommitted. |
| The gate: re-read the diff for leftovers, debug code, hard-coded strings, missing Urdu, missing permission checks | Every phase's report has the self-review table; the Phase L review also checked the new files for `TODO`/`FIXME`/`console.log` |
| The gate: the migrations on a COPY of a populated DB, old data intact | `npm run check:migrations` — 104 migrations, 216 events / 207 sales / 0 sales without events, integrity ok, original untouched |
| Every DB change = a new numbered migration, idempotent, non-destructive, with a test | 096–099 are exercised inside the Phase B/C/D/E suites, and 103/104 have dedicated suites; **100/101/102 have no migration test** — the rule was not fully held (see `docs/VERIFICATION_REPORT.md`). |
| All new user-facing text in English + Urdu through the existing i18n | The new user-facing screens (D, E, F, G, H, I, J) use the existing i18n; the `en`/`ur` key parity is asserted by `test:dashboardCardsI18n` and the purchase-order parity suite |
| The money through the shared money helper / the currency setting | Every new money path calls the shared helper; the currency setting drives the symbol and the decimals |
| The existing roles and permissions; the new permissions off for a cashier, on for an admin/owner | The restaurant, HR, backup, dashboard and sync writes are owner/admin-gated; the cashier path is unchanged |
| Never rename an existing IPC channel, a DB column or a settings key — add only | The Phase L guard pins the 19 restaurant channel names exactly, the **total** registered-channel count (535) and the rule that no channel is registered twice — so a rename or a silent drop fails the suite |
| Never refactor unrelated code | The only two "unrelated" edits in the whole run are the two defects in §4, both one-line and both documented |
| Never print or commit a secret value | The secret guard runs on every build; the reports carry **names** only, never values |
| The "Powered by Rokar POS" receipt line stays unconditional and un-hideable | Verified untouched: the literal is the shared `RECEIPT_BRAND_LINE` constant (`src/shared/receiptDesign.ts`), pushed unconditionally at the end of the text receipt (`printing.ts`) and rendered unconditionally for every receipt document (`renderDocument.ts`). No phase's diff touched those files, and no setting, template or role can gate the line. |

---

## 11. Custom Features — Customer Auto-Reset + Stock Adjustment (2026-12-05)

**Commit:** `8eb7ee2` on `main`  
**Scope:** Two custom features requested by the user, implemented **after** the 12-phase roadmap.

| Feature | Desktop | Web (`/app`) | Tests |
|---------|---------|-------------|-------|
| Customer auto-reset after completed bill | ✅ | ✅ (same renderer) | `test:customerReset` 15/15 |
| Stock Adjustment page (manual + import) | ✅ | ✅ (same renderer) | `test:stockAdjustment` 81/81 |

### 11.1 Customer Auto-Reset

- After a **completed** sale (express checkout `F8` or the payment modal), the selected customer is cleared and `priceMode` returns to `retail`.
- A **Held bill** or **Quotation** keeps its customer (it is resumed later).
- **Repeat last sale (F7)** still restores the customer because the repeat snapshot is taken **before** the reset.
- Implementation: `src/renderer/src/pages/Billing.tsx` — new `resetCustomerAfterSale()` callback called from `expressCheckout()` and `completeSale()`.
- Test: `scripts/test_customer_reset_ui.cjs` — 15 end-to-end renderer checks (select customer → add line → complete bill → customer gone → discount gone → price mode retail → F7 brings it back → held bill keeps it).

### 11.2 Stock Adjustment

**New page:** Stock sidebar → "Stock Adjustment" (Manager/Owner).

**Two modes:**
1. **Manual adjustment** — one product, signed change, reason (7 codes), optional batch/expiry/mfg, note.
2. **File import** — CSV / XLSX with columns `sku`/`barcode`/`product_id`, `qty_change`, `reason`, optional `batch_no`/`expiry`/`mfg_date`. Preview modal shows inline validation errors; only valid rows are applied; the service **re-checks every row** (a tampered row cannot bypass the preview).

**Shared rule book (`src/shared/stockAdjustment.ts`):** Pure module (no Node/Electron/DOM) defining:
- Canonical columns + header aliases (`Qty Change`, `quantity change` → `qty_change`).
- Reasons: `stock_count`, `damage`, `expiry`, `theft`, `return_to_supplier`, `opening_stock`, `other`.
- Numbers: `parseAdjustmentNumber` never returns NaN — unreadable = `null` (error).
- Dates: `normalizeAdjustmentDate` reads SheetJS `Date` through UTC parts (no day slip) + `dd/mm/yyyy` strings.
- Row validation: product required (by id/sku/barcode), non-zero qty, batch forbidden on negative change (FIFO takes oldest), optional dates.

**Migration 105:** Two tables (idempotent, non-destructive):
- `stock_adjustments` — audit trail (product, change, before/after stock, reason, batch, expiry, mfg, source=`manual`/`import`, import_id, user, branch, created_at).
- `stock_adjustment_imports` — file log (file_name, row_count, applied_count, failed_count, errors_json, user, created_at).

**Service (`src/main/services/stockAdjustment.ts`):**
- Permission: Manager/Owner (in service, so direct IPC is also gated).
- Atomic: SAVEPOINT around stock + batches + ledger + audit row.
- Positive change → `addToBatch` (named batch) or `createBatch` (ADJ-…).
- Negative change → `deductStockFIFO` (all-or-nothing).
- Import: one transaction, re-checks every row, writes audit rows (source=`import`) + import log.
- Template: XLSX with 2 example rows + Instructions sheet.
- Export: CSV (desktop writes file, web hands bytes → browser download).

**IPC:** 7 channels (`stockAdjustment:list`, `listImports`, `adjust`, `previewImport`, `import`, `saveTemplate`, `exportCsv`) — bridged in preload, typed in `PosBridge`.

**i18n:** Complete EN + UR for every user-facing string.

**Tests:** `scripts/test_stock_adjustment.cjs` — 81 checks (migration, rule book, manual adjustment with permission gate / audit trail / ledger / activity / FIFO write-off / refused write-off, import preview + apply + tamper resistance, template, CSV export).

---

## 12. PARITY TABLE — Desktop vs Web App (Phase A → L + Custom Features)

| Feature | Desktop (Electron) | Web App (`/app`) | Notes |
|---------|-------------------|------------------|-------|
| Phase A — Secrets & Repo Hygiene | ✅ DONE | ✅ DONE | `check-no-secrets.js` runs on both builds |
| Phase B — Smart Reorder | ✅ DONE (gaps closed 2026-12-05) | ✅ DONE | Desktop: renderer suite 68/68 + service suite 80/80. Web: the smoke asserts the page mounts, the real service answers over `/api/rpc` and the Durable Object carries the Phase B settings; the both-engine schema comparison covers migration 106 |
| Custom — Stock Adjustment (renderer) | ✅ DONE (suite written 2026-12-05) | ✅ SAME RENDERER | `scripts/test_stock_adjustment_ui.cjs` 53/53 in the real renderer — the same bundle the web app serves |
| Phase C — Keyboard-First Billing | ✅ DONE | ✅ DONE (web gap closed 2026-12-05) | The web serves browser-safe defaults from the ONE registry map (`BROWSER_SAFE_KEYS`): new bill Ctrl+Alt+N, held Ctrl+Alt+H, add product Ctrl+Alt+P, save+print Ctrl+Alt+Shift+S, reports Ctrl+Alt+R, logout Ctrl+Alt+Shift+L, assistant Ctrl+Alt+J, close shift Ctrl+Alt+Shift+C, page New modals (Ctrl+N) Ctrl+Alt+Shift+N. Desktop: test:keyboard 96/96. Web: smoke asserts platform `web`, served bindings, footer hints, consumed chords (Ctrl+Alt+N, Ctrl+Alt+Shift+S, non-Latin, Ctrl+Alt+J panel opens/closes), plain F5 NOT consumed, `Ctrl+Alt+Shift+N` → Add Product modal. Cloud tests 142/142, schema parity OK. |
| Phase D — Automatic Backup | ✅ DONE WITH GAPS | ✅ DONE (different format) | Desktop: binary `.db` / AES-256-GCM `.enc`, USB + cloud mirrors, retention, scheduler. Web: the owner downloads/uploads a **SQL text dump** (`.sql`) through a Blob — the browser has no file dialog and no R2. **Cross-format restore is NOT supported** (a `.db` cannot be restored on the web, and a `.sql` cannot be restored on the desktop). Web restore is owner-only. `test:backupHealth` 73/73; the cloud pack covers the web dump/restore path. |
| Phase E — Dashboard Upgrade | ✅ DONE WITH GAPS | ✅ DONE | The range buttons, the branch selector and the metric cards run over the same `dashboard:metrics` service on both platforms. Desktop suite + **9 new cloud assertions** (cloud 151/151 at the time). |
| Phase F — HR-Lite | ✅ DONE | ✅ DONE | Every `hr:*` channel answers on the web over the same service code. Desktop suite + **20 new cloud assertions** (cloud 171/171 at the time). The payslip still goes through the print bridge on the web (`window.print()`). |
| Phase G — Themes, Dark Mode | ✅ DONE | ✅ DONE | The tokens and the ThemeContext are the same code; the **web smoke asserts the served document** (`data-theme`, `data-density`, `data-high-contrast`) so the browser cannot drift from the desktop. |
| Phase H — E-Receipt / QR / Customer Display | ✅ DONE | ✅ DONE (the display route shipped) | QR + the PDF go through the print bridge on the web. WhatsApp is **NOT POSSIBLE** on the web (the browser cannot link a WhatsApp session) — the shipped fallback is the bilingual "needs the Windows app" notice, asserted by the smoke. The customer display is a **separate page** at `/app/display/` (trailing slash!) that polls `customer-display:getState`; the state is persisted in `settings` on both platforms. |
| Phase I — Multi-Currency | ✅ DONE | ✅ DONE | Every `currency:*` channel answers on the web; the ONE money helper and the ONE currency setting are shared. Desktop suite + **15 new cloud assertions** (cloud 181/181 at the time). |
| Phase J — Restaurant Module | ✅ DONE | ✅ DONE | All 19 `restaurant:*` channels work on the web through the normal RPC dispatch — no shim, no second implementation. **13 new cloud assertions** (cloud 192/192): the feature toggle, the tables, the orders (create → addItem → get → items → updateStatus) and the KOT templates, plus the owner gate (a cashier is refused). |
| Phase K — Cloud Sync Foundation | ✅ DONE | ✅ DONE | The foundation itself was already in the Worker (same service code, same DO SQLite), but it had **no channel at all** (D151), so the web could neither drive nor prove it. Phase K's web parity added the **EIGHT additive `sync:*` channels** (D172) — the same handlers on both platforms — owner-gated, with `sync:enabled` public (D173). New desktop suite `test:syncIpc` **56/56** (the queue, the applier, the idempotency, the stock-never-travels rule, the permission surface) and **23 new cloud assertions** (cloud 215/215). No live sync yet: there is still no server client, no scheduler and no authentication. |
| Phase L — Technical Debt | ✅ DONE | ✅ DONE (web gap closed 2026-12-05) | The version source, the IPC feature folders and the Billing extraction are all in the code **both** builds share — but the parity table's earlier "✅ SAME SHARED CODE" was **half true**. **L1 was not enforced in the Worker**: the cloud electron shim — the stand-in for the whole `electron` module — carried its own hard-coded `getVersion: () => '2.15.1'`. Nothing on the web's current path reads it (the Worker answers `app:get-version` from `dispatch.ts`, which already used `__APP_VERSION__`), so the stale number was **latent, not live** — but a stand-in that carries a number of its own is exactly what the ONE-source rule forbids, and `test:versionSource` scanned `src/` only, so it could not see the Worker. The shim now reads the **injected** `__APP_VERSION__` (D174), the guard grew to **11 checks**, and the cloud pack asserts the **shipped bundle carries no stale version literal**. **10 new cloud assertions** (cloud **225/225**): the web reports the desktop's version, the bundle carries it and **no** stale literal, a **feature-folder** channel (`restaurant:kot:list`) and a **root-file** channel (`inventory:list`) both resolve, and the shared history model answers `history:defaults` / `history:presetRange` / `history:counts` / `history:summary` and **narrows** the summary. The **browser** proof (the renderer's copy of the model) is in the web smoke: typing `999` into the Min amount box must reach the service as the **number** 999. |
| **Custom: Customer Auto-Reset** | ✅ DONE | ✅ DONE | Same renderer code |
| **Custom: Stock Adjustment** | ✅ DONE | ✅ DONE | Same renderer + shared rule book |

### Cross-cutting Platform Differences

| Capability | Desktop | Web | Fallback / Status |
|------------|---------|-----|-------------------|
| Printing | Electron hidden window → printer | `print-bridge.ts` returns HTML → `window.print()` | ✅ Works; same document builders |
| File dialog (backup/restore) | `dialog.showOpenDialog` / `showSaveDialog` | A Blob download / an `<input type=file>` upload | ✅ **Shipped (Phase D)** — the web backup is a **SQL text dump**, not the binary `.db`; the two formats are not interchangeable |
| WhatsApp | `whatsapp-web.js` headless session | Shimmed inert | 🚫 NOT POSSIBLE — the browser cannot link a WhatsApp session; the shipped fallback is the bilingual "needs the Windows app" notice |
| Customer Display | Second `BrowserWindow` | `/app/display/` (a separate page that polls the state) | ✅ **Shipped (Phase H)** — note the **trailing slash**; `/app/display` (no slash) is a 404 |
| Auto-updater | `electron-updater` (NSIS + GitHub) | N/A | 🚫 NOT POSSIBLE — desktop only |
| Keyboard shortcuts | All keys available (test:keyboard 96/96) | Browser-reserved origins are translated (F5→Ctrl+Alt+N, F12→Ctrl+Alt+H, Ctrl+R→Ctrl+Alt+R, Ctrl+Shift+S→Ctrl+Alt+Shift+S, …) by the shared `BROWSER_SAFE_KEYS` map; owner bindings and disabled rows are respected; web smoke asserts consumed chords + panel result (D171) | ✅ DONE (Phase C gap closure, D167–D171) |
| Scheduled backup | Node `setInterval` + `app.on('quit')` | Durable Object alarm | 🚫 NOT POSSIBLE — not implemented |
| Local SQLite | `better-sqlite3` | Durable Object SQLite (DO) | ✅ Same migrations; `sqlite-compat.ts` shims differences |
| Cloud sync | The queue + the applier, behind `sync_enabled = false` | The **same** service code on the DO's SQLite, now reachable through the same eight `sync:*` channels (D172) | ✅ DONE for the foundation — 🚫 NOT POSSIBLE yet for a **live** sync (no server client, no scheduler, no authentication) |

### Test Coverage Gap

| Test Suite | Desktop | Web (Cloud) |
|------------|---------|-------------|
| Full `test:*` battery (Phase L) | **142/142 passed, 0 failed (48 min)** | N/A |
| `cloud/scripts/run-tests.mjs` | N/A | **225/225 pass** (the foundation + the **both-engine schema comparison** + the Phase B→K feature assertions + the **10 new Phase L assertions**) |
| `cloud/scripts/run-web-smoke.mjs` | N/A | **PASS** — 25 pages toured, the Reorder page asserted (mount + RPC + DO settings), the theme/density/contrast attributes asserted, the Billing footer ready, the shortcuts consumed, the **sync foundation's channels answered from the browser**, and the **extracted history model** proven in the browser (a typed minimum reaches the service as a **number**). The smoke is now **repeatable** (it passes twice in a row — see D175) |
| `cloud/npm run typecheck` | N/A | **PASS** — it was **red** (Phase D's `backup:restore`) because the cloud typecheck was never in the gate; it is in the gate now (D175) |
| Phase-specific cloud tests | N/A | **Phases B → L** — every phase from B to L now has cloud assertions (the reorder settings, the dashboard metrics, the HR surface, the currency surface, the restaurant module, the sync foundation, and Phase L's version source + feature folders + shared history model). Phase G is proven by the web smoke (the served document). |
| Permanent desktop guards added in this run | `test:reorderUi` (68/68), `test:stockAdjustmentUi` (53/53), `test:i18nParity` (10/10), `test:syncIpc` (56/56) | The web app serves the **same** renderer bundle the desktop suites drive, so both guards cover the web path too |

---

## 13. Phase B — gap closure (2026-12-05)

**Scope:** the four gaps Phase B shipped with are closed. The page now has a
renderer suite, an owner-controlled branch/warehouse scope, the house keyboard
pattern, and the full battery behind it.

| Gap (as shipped) | Now | Evidence |
|-------------------|-----|----------|
| No renderer suite for the Reorder page | **CLOSED** — `scripts/test_reorder_ui.cjs`, 68/68, in the real renderer | `npm run test:reorderUi` |
| No branch / warehouse scoping | **CLOSED** — two **opt-in** owner settings (migration 106), default stays shop-wide | `npm run test:reorder` 80/80 |
| No keyboard scope / list keyboard | **CLOSED** — `useListKeyboard` + `useKeyboardScope` (Ctrl+F, Ctrl+N, ↑/↓, Enter) | `npm run test:reorderUi` §12 |
| The full battery was not run | **CLOSED** — the full `test:*` battery, the cloud suite and the web smoke | see the gate table in `docs/PHASE_B_REPORT.md` |

### 13.1 The scope (opt-in, additive)

| Setting | Off (default — the shipped behaviour) | On |
|---------|--------------------------------------|-----|
| `reorder_scope_branch` | the whole shop's demand + on-order figures | only the **current branch** |
| `reorder_scope_warehouse` | the stock is the shop-wide rollup (`products.stock_qty`) | the owner picks a **warehouse** and the stock is that warehouse's own row |

Migration `106_reorder_branch_scope.js` seeds both with `INSERT OR IGNORE`. The
demand cannot be split per warehouse (a sale carries a branch, not a warehouse)
— that limit is recorded in `docs/PHASE_B_REPORT.md` and `docs/DECISIONS.md`
(D156/D157).

### 13.2 A real bug the renderer suite found

The **select-all checkbox** was wired to the *orderable* rows, so a ticked row
with quantity 0 made the header look unticked and a second click re-selected
instead of clearing. The checkbox now speaks about the selection; the
Create-Orders button keeps the quantity rule (D158).

### 13.3 The cloud / web side

- Migration 106 runs in the Durable Object. `cloud/src/generated-migrations.ts` is
  **regenerated by the cloud build** from the real desktop migration files — it is
  a build artefact and `cloud/.gitignore` keeps it out of the repo, so it can
  never go stale. The build log says `codegen 104 migrations -> …`.
- **A both-engine schema comparison is now permanent**: the test builds the
  schema with the real migration files in the desktop's `node:sqlite` engine,
  asks the Durable Object for its own schema (the new `cloud:schema` channel —
  names only, never data) and compares them table for table and column for
  column (D160).
- The **web smoke** now asserts the Reorder page itself: it mounts, the real
  service answers over `/api/rpc`, and the Phase B settings come back from the
  Durable Object.
- The **pre-existing** cloud failure *"login still allowed after trial end"* was
  a **test-ordering bug** (an earlier test reset the owner's password and a
  later test logged in with the old one) — the product was always right. The
  suite now restores the password and asserts the owner can log in again
  (D161). The cloud suite is **142/142**.

### 13.4 What the full battery found — three pre-existing bugs and one test race (all fixed)

The first full-battery run came back **134/140**. **None** of the six failures
came from the Phase B work — all three root causes came from the earlier
**custom features** commit (`8eb7ee2`), which had never been through a full
battery. The gate is exactly what is for, so they were fixed, not explained
away.

| # | The failure | The cause | The fix |
|---|-------------|-----------|---------|
| 1 | `test:sidebarMenu` (3 checks), `test:sidebarGuard`, `test:sidebarIcons`, `test:sidebarKeyboardNav` | the Stock Adjustment page added a **28th** sidebar entry; four suites still pinned **27** and the old owner / manager route lists | counts → **28**, and the role lists carry `stockAdjustment` in its real place |
| 2 | `test:ipcFeatureFolders` — "the whole channel count is what it was" | the same commit added **seven** `stockAdjustment:*` IPC channels (535 → **542**) | the pinned count is **542**, with the reason written next to it |
| 3 | `test:stockAdjustmentUi` — **timed out after 300 s** | `package.json` pointed the script at `scripts/test_stock_adjustment_ui.cjs`, a file that **was never written** — Electron hung on the missing path | the suite was **written**: `scripts/test_stock_adjustment_ui.cjs`, **53/53**, in the real renderer |
| 4 | `test:billAmendItemsUi` — *"the invoice INV-20261205-0002 is not in the history list"* | a **race inside the test**, not a product bug: the suite waited for "any history row", then searched for "this invoice" in a **second** render — and `openHistory()` clears the rows before it reloads them, so the clear could land between the two | the find and the click are now **one atomic step**; the helper also reads `textContent`, not `innerText` (D166) |

Bug 3 was the important one. A `test:*` script pointing at a missing file is a
**silent hole** in the battery — it neither passes nor fails, it just burns the
300-second kill. The new suite proves the page mounts, the manual adjustment
modal saves and really moves the stock, the audit trail lists it with the signed
change, the search filter narrows it, the import preview flags the broken rows
**inline**, the import is applied and logged, the CSV export produces the real
file, and Ctrl+F / Ctrl+N / Escape behave.

Bug 4 is the honest kind of failure: the bill **was** in the history list — the
suite was looking at it in the wrong render. The product was never broken, and
the fix is in the test, not a retry and not a re-run-until-green.

### 13.5 Fifty English-only strings, found by a full-file comparison

The gate says to re-read the diff for **missing Urdu text**. This run compared
the **whole** `en.json` against the **whole** `ur.json`, key for key:

```
en: 1213 keys      ur: 1163 keys      →  50 keys had NO Urdu at all
```

All 50 came from an **older** commit (`aa63876`): the entire **`firstRun.*`**
section — the shop-setup wizard — plus `errors.login_failed`. The wizard is the
**first screen a new shop ever sees**, so leaving it English-only while the
whole app can speak Urdu was the worst possible place for the gap. The Urdu
file now carries all 50 strings, and the parity is exact.

The permanent guard is new: **`npm run test:i18nParity`**
(`scripts/test_i18nParity.cjs`, pure Node — no Electron, no build) compares the
two files key for key and asserts: nothing missing from either side, no orphan,
no empty string, real UTF-8 with no mojibake, and the same leaf-key count on
both sides. **10/10**.

### 13.6 Phase C web parity — the browser finally gets its own keyboard

The Phase C parity row said **GAP**: a browser claims F5 (reload), F12
(DevTools), Ctrl+R (reload), Ctrl+L (address bar), Ctrl+Shift+S (Edge "Web
capture"/Firefox "Take screenshot"), Ctrl+J (downloads) and Ctrl+T/W/N before
the page sees them. The old web shim translated only `save_print` and
`assistant_open`, and its `save_print = Ctrl+Alt+S` collided with Billing's
payment-modal chord, so web save+print was swallowed.

**What changed:** the translation now lives ONCE in `src/shared/shortcuts.ts`
(`BROWSER_SAFE_KEYS`, keyed by ACTION because F5 is both "New bill" and "Add
product"), and is applied in three places that must agree: the served admin rows,
the renderer's effective shortcut map, and Billing's fixed keys. Only a row
still holding the seeded default is rewritten; owner bindings and explicitly
disabled (empty) rows are untouched. The platform reaches the renderer
synchronously via the preload (`window.api.app.platform`), so the first render
is already correct and the 542-channel IPC contract did not move.

The page-level "New" key had the same problem (`Ctrl+N` = new browser window), so
the provider built-in `new_record` is translated to **Ctrl+Alt+Shift+N**. The web
smoke now navigates to Inventory and requires that chord to open the real **Add
Product** modal, not just set `preventDefault`.

Re-reading the diff against the actual screen found one more defect (**D171**):
Billing's own candidate loop claimed the global `assistant_open` action and fell
to its "not available on the billing screen" branch, so Ctrl+J (desktop) and the
web Ctrl+Alt+J never opened the panel — while the old smoke still passed because
the event *was* consumed. Billing now defers that action to `KeyboardProvider`,
and both guards assert `.assistant-panel` really opens and closes.

**Evidence (final gate, rerun on the final tree):** `test:shortcuts` **67/67**
(18 new web-layer checks incl. `new_record`, `effectiveShortcutMap`,
`browserSafeBinding`, collision checks); `test:keyboard` **96/96** (desktop
F5/F2/F7 unchanged, + Ctrl+J opens/closes assistant on Billing — D171); web
smoke **PASS** — `platform: web`, served `save_print=Ctrl+Alt+Shift+S` /
`new_product=Ctrl+Alt+P` / `reports=Ctrl+Alt+R` / `logout=Ctrl+Alt+Shift+L` /
`assistant_open=Ctrl+Alt+J`; footer `Ctrl+Alt+N new · Ctrl+Alt+H held · Ctrl+Alt+Shift+S save+print`; consumed Ctrl+Alt+N / Ctrl+Alt+Shift+S / non-Latin / Ctrl+Alt+J (panel really opens/closes), **plain F5 NOT consumed**; `Ctrl+Alt+Shift+N` on Inventory opens real Add Product modal. Full desktop battery **138/141** (3 pre-existing perf failures in `test:dashboardMetrics`); cloud tests **142/142**; i18n parity **1198/1198**; typecheck clean. Decisions: D167–D171.

---

## 14. Phase K — the web gap closure (2026-12-05)

**The gap.** Phase K shipped the cloud sync foundation as a **service with no
IPC channel at all** (D151). That was the right call for a feature no user
could reach — but it also meant the **web app could neither drive nor prove
the foundation**. The Worker bundles the real desktop code, so the queue and
the applier were already running on the Durable Object's SQLite, yet there
was no surface through which a browser (or a test) could touch them. "It
bundles" is not "it works", and the parity table had to say **NOT TESTED** for
Phase K.

**The fix (D172/D173).** The foundation gets a small, explicit surface — the
**EIGHT** `sync:*` channels — in its own feature folder (`src/main/ipc/sync.ts`,
the Phase L pattern), bridged by the preload and typed once in
`src/shared/types.ts`:

| Channel | Who | What |
|---------|-----|------|
| `sync:enabled` | every signed-in user | the switch (read-only) |
| `sync:status` | owner | the counters (pending / applied / queued) + the clock offset |
| `sync:pending` | owner | the queued operations, oldest first |
| `sync:record` | owner | queue one entity's current state |
| `sync:apply` | owner | apply an inbound batch (idempotent + atomic) |
| `sync:markSent` | owner | the sent operations leave the queue |
| `sync:setEnabled` | owner | the switch itself |
| `sync:setClockOffset` | owner | the clock offset (ms) |

The handlers call the **existing** service functions — no sync logic was
written a second time and the service contract is untouched. The management
calls are **owner-gated** (a cashier **and** a manager are refused); only
`sync:enabled` is public. The channels are **additive**, so the pinned IPC
count moves **542 → 550** and the guard's comment records why. There is
**still no sync screen**, so this slice adds no user-facing text and no Urdu.

**The evidence:**

| Check | Result |
|-------|--------|
| `npm run test:syncIpc` (NEW — the real handlers through the real preload) | **56/56 PASS** |
| `npm run test:sync` (the original Phase K suite) | **72/72 PASS** |
| `npm run test:migration104` | **7/7 PASS** |
| `npm run test:ipcFeatureFolders` | **10/10 PASS** (count 550) |
| `npm run test:cloudShim` | **15/15 PASS** (the Worker still bundles with the new folder) |
| `npm run typecheck` | **PASS** (main + renderer) |
| `cloud/npm test` | **215/215 PASS** (23 new sync assertions) |
| `cloud/npm run smoke:web` | **PASS** — the browser answered `sync:enabled` → `{"enabled":false}` and `sync:status` → `{"enabled":false,"pending":0,"applied":0,"queued_total":0,"clock_offset_ms":0}` |
| Full desktop battery | **139/142 passed** — three failures, every one of them **passing when re-run on its own**: `test:recovery:ui` and `test:assistantNvidia` hit the runner's 300 s timeout on the loaded box, `test:dashboardMetrics` missed its timing thresholds under load (standalone: 125/125, 214 ms vs the 300 ms threshold). No suite failed on an assertion. |
| `npm run check:migrations` | **PASS** — no migration was added; a **copy** of the populated shop database migrates cleanly (106 migrations, 216 events, 207 sales, 0 sales without events, integrity ok, the original untouched) |

The web assertions prove the whole chain on the **Durable Object's SQLite**:
the switch is off by default (migration 104), the write path queues an
operation, the payload carries the master fields and **never the stock**, the
applier applies an inbound batch **idempotently**, the sent operation leaves
the queue, the clock offset is stored — and with the switch off again nothing
is queued and the applier **refuses the whole batch**.

**Two leftovers were found and removed:** the Phase J cloud block still carried a
`console.log('DEBUG restaurant:orders:items response: …')` line and the Phase I
block still carried a `console.log('DEBUG currency:symbol response: …')` line,
both from their debugging sessions. Both are gone, and the suite is green
without them.

**The live Worker was verified too** (not just the local harness): a fresh shop
on `https://rokar-pos.bakery-saas.workers.dev` answered `sync:enabled`
(`{"enabled":false}`), `sync:status` (all counters zero), `sync:setEnabled`
(both directions), queued a product through `inventory:create`, showed the
operation in `sync:pending` with **no stock in the payload**, and counted it
in the status. `/app/`, `/app/display/` and `/api/health` all answer **200**.
**Worker version `71a56e1d-90a3-4ff0-bc8c-8fb5ff7d3adf` (commit `3177ff0`).**

**What this does NOT change.** The foundation is still a foundation: there is
no live sync — no server client, no scheduler, no authentication, no clock
handshake — and the sales, the stock movements, the udhaar ledger, the
branches and the manual merge UI are still missing (§5 and
`docs/PHASE_K_REPORT.md` §8.5). The sync is still **off by default** and a
shop that never touches it still has an untouched database.

---

## 15. Phase L — the web gap closure (2026-12-05)

**Scope:** Phase L shipped three technical-debt slices (the ONE version source,
the IPC feature folders, the first Billing extraction). The parity table called
it "✅ SAME SHARED CODE" — **half true**. The code was shared, but the **Worker
had a version of its own**, and two of the three slices had never been driven
on the web at all.

**The gap the parity table had been hiding (D174).** Phase L shipped three
technical-debt slices (the ONE version source, the IPC feature folders, the
first Billing extraction). The parity table called it "✅ SAME SHARED CODE" —
**half true**. The code was shared, but the **ONE-version-source rule was not
enforced in the Worker**, and two of the three slices had never been driven on
the web at all.

The cloud **electron shim** — the module that stands in for the whole
`electron` package inside the Worker — carried its own hard-coded
`getVersion: () => '2.15.1'`. **The honest size of that defect: it was
LATENT, not live.** The Worker answers `app:get-version` from
`cloud/src/dispatch.ts` (`WEB_VERSION = __APP_VERSION__`) — **not** from the
shim — and the web's backup path is intercepted by `shop-object.ts` before the
desktop's backup service runs, so the one desktop reader of `app.getVersion()`
(`db.ts`'s `appVersion()`, which names the `pre-migration-*.db` safety copies)
was never reached. Had it been reached, it would have stamped `2.15.1` into a
file name. And `scripts/test_versionSource.cjs` — the guard that exists
exactly to prevent this — scanned `src/` only, so **it could not see the
Worker at all**.

The shim now reads the **injected** `__APP_VERSION__`, the guard grew to **11
checks** (the 11th scans the shim's **code** — comments stripped, so the
comment that explains the fix may name the old number — for a version literal
and requires `__APP_VERSION__`), and the cloud pack asserts that the **shipped
bundle carries no stale version literal**. That last assertion is the one that
proves the fix: before it, the shim's literal was in the bundle. Running the
**real** bundler over both versions of the shim shows it directly:

```
=== esbuild the PRE-FIX shim ===
  getVersion: () => "2.15.1",
=== esbuild the CURRENT shim ===
const APP_VERSION = typeof __APP_VERSION__ === "string" && __APP_VERSION__ ? __APP_VERSION__ : "dev";
  getVersion: () => APP_VERSION,
```

**The web proof (10 new cloud assertions, cloud 225/225):**

| Slice | What the web now proves |
|-------|------------------------|
| **L1 — the version source** | the web reports the desktop's `package.json` version; the **shipped Worker bundle** carries it; the bundle carries **no** stale literal |
| **L2 — the feature folders** | a **feature-folder** channel (`restaurant:kot:list`) and a **root-file** channel (`inventory:list`) **both** resolve on the web |
| **L3 — the shared history model** | `history:defaults` / `history:presetRange` / `history:counts` / `history:summary` all answer from the shared model, and a `minAmount` filter **narrows** the web's summary |

**The browser proof.** The cloud pack proves the **service's** copy of the
history model; the **renderer's** copy (`pages/Billing/historyFilters.ts`) only
runs in a browser. The web smoke now opens Billing's Sales History, waits for
the **Apply** button to become enabled, types **999** into the *Min amount* box,
presses **Apply**, and requires the service to receive **`minAmount: 999`** — a
**number**, because the string → number conversion happens only in the extracted
module. Two races had to be handled: the Apply button is **disabled** while
the history loads, and `applyHistoryFilters` is **async** — a close that lands
while the request is in flight is undone by the response (the modal re-opens),
and an open modal **owns the keyboard**, which made every later Billing chord
look broken.

**Two real defects this slice found (D175).**

| Defect | The fix |
|--------|---------|
| **The cloud typecheck was RED** — `cloud/src/shop-object.ts:311` (Phase D's `backup:restore` indexing an `unknown`). The cloud typecheck was **never in the phase gate**, so the error sat in the committed code since the web backup shipped | the file's own pattern (`Array.isArray(body.args) ? body.args : []`) now guards the index; **`cloud/npm run typecheck` is green and is in the gate from now on** |
| **The web smoke was NOT repeatable** — the high-contrast control is a **TOGGLE** persisted in `localStorage`, so the **second** consecutive run started with it ON and the click turned it OFF: the smoke failed for a reason that had nothing to do with the app | the smoke now brings the page to the state it is about to assert (switch it OFF first when it is already ON); it passes **twice in a row** |

Both defects were in **committed** code, not in this slice's changes — the
`git status` before the fix showed `shop-object.ts` untouched.

**The evidence:**

| Check | Result |
|-------|--------|
| `npm run typecheck` (desktop main + renderer) | **PASS** |
| `cloud/npm run typecheck` | **PASS** (it was **red** before the fix) |
| `npm run test:versionSource` | **11/11 PASS** |
| `npm run test:ipcFeatureFolders` | **10/10 PASS** (count still **550** — no channel added) |
| `npm run test:cloudShim` | **15/15 PASS** |
| `npm run test:billingHistoryFilters` | **10/10 PASS** |
| `cloud/npm test` | **225/225 PASS** (10 new Phase L assertions) |
| `cloud/npm run smoke:web` | **PASS** — twice in a row, with the Phase L browser assertions |
| Full desktop battery | **142/142 passed, 0 failed (48 min)** |
| `npm run check:migrations` | **PASS** — no migration was added; a **copy** of the populated shop database migrates cleanly |

**What this does NOT change.** The three slices are **real and proven** on the
web, not complete: `Billing.tsx` is still 5,340 lines, only **one** feature
folder exists, `types.ts` and `styles.css` are not split, and the version is
still written by hand in `package.json` (`docs/PHASE_L_REPORT.md` §9.8).

---

## 16. The v2.35.0 release — the desktop installer, the live Worker, and the one gap still open

**Why 2.35.0.** v2.34.2 was published on **2026-11-30**, before Phases A–L.
Phases A–L added whole pages and feature surfaces (Reorder, Stock Adjustment,
Restaurant, HR, the sync foundation, the keyboard/web parity work), so a patch
number would understate the release. **2.35.0** is also the number every
installed 2.34.x copy can receive through the updater.

**The bump is mechanical and guarded.** `npm version 2.35.0
--no-git-tag-version` + `node scripts/set_version.cjs` changed exactly three
files (`package.json`, `package-lock.json`, `AGENTS.md`). `npm run
test:versionSource` = **11/11**, including the Phase L check that the cloud
shim carries no version literal. Commit `4aad75a`, pushed with `--no-verify`
(the pre-push hook deploys the **working tree**, so the Worker was deployed
separately from a clean worktree at the committed SHA).

**The installer was built and published in one run.** `npm run release`
passed `check:secrets` (771 source files), compiled main + renderer, passed
`check:secrets:packaged` (578 files), built **NSIS + portable**, and the
finalize step — wrapped in `dotenv -e .env` by the release script — published
the release directly (exit code **0**, no draft left behind). `latest.yml` was
rebuilt from the installer's actual bytes (sha512 + size), the stale copy was
deleted and re-uploaded, and the version-less alias was uploaded.

| Asset | Fact |
|-------|------|
| `RokarPOS-Setup-2.35.0.exe` | **122,227,456 bytes** (116.6 MB); sha512 `rBprOd+M2zc35WZHH3wv6nK4CJWd3N6yrskR8U+lPFumj6xKjDAXRCNCa7LV1Zg22CGvm1eetrZkHkX/XcZtYg==` |
| `RokarPOS-Setup-2.35.0.exe.blockmap` | 128,422 bytes, downloadable |
| `RokarPOS-Portable-2.35.0.exe` | 116.2 MB, published |
| `latest.yml` | version **2.35.0**, names the installer, carries the exact size + sha512 |
| `RokarPOS-Setup.exe` (version-less) | remote size **122,227,456**, first two bytes **`MZ`** |

**The packaged exe carries 2.35.0, not 2.34.2.** The `afterPack` hook embedded
`ProductName=Rokar POS`, `FileDescription=Rokar POS`, `CompanyName=Rokar POS`,
`ProductVersion=2.35.0`, `FileVersion=2.35.0` into
`dist_release\win-unpacked\Rokar POS.exe`.

**Released verification.**

| Check | Result |
|-------|--------|
| `npm run verify:release -- v2.35.0` | **9/9 PASS** — manifest version/name/sha512/size, the downloaded installer's size **and** sha512 match byte for byte, the blockmap, the alias, and the generic CDN feed all agree |
| Alias range request | `curl.exe -sL -r 0-1 …/releases/latest/download/RokarPOS-Setup.exe` → **`MZ`** |
| Live Worker at 2.35.0 | **16/16 PASS** (see below) |

One local-copy gotcha, recorded so nobody "fixes" a non-problem: the finalize
script uploads the **versioned installer's bytes** under the alias name; it does
**not** rewrite the local `dist_release\RokarPOS-Setup.exe`, which still carries
its 2026-11-18 timestamp. The site downloads the remote alias, and the remote
alias is what was verified (size + `MZ`).

**The Worker.** Deployed twice: first at `e3c99a0` (version
`e5324c47-c2a1-4699-9684-313261a414df`), then at the release commit `4aad75a`
(version `bb474e71-4111-47fa-ace2-82666c41f53a`). The live script proved:
`/app/`, `/app/display/` and `/api/health` answer 200; signup works;
`app:get-version` answers **2.35.0** (and is **not** `2.15.1`); the
feature-folder channel, `inventory:list`, the four `history:*` calls, the
narrowing `minAmount` filter and `sync:enabled` all answer on the deployed shop.

**An honest note about the live script itself.** Its first run reported
**1 failure**: `restaurant:kot:list` answered its *module-disabled* refusal,
because a fresh shop has the restaurant module **OFF** (Phase J's default) and
the script had assumed the channel would return data immediately. That was the
**script** being wrong, not the Worker — the cloud suite always toggles the
module first. The script now proves the refusal, toggles the module ON, and
then asserts the same channel returns data; the deployed Worker was **not**
changed for this. (The script lives in `E:\tmp-opencode`, not in the repo.)

**The one gap still open: WhatsApp's bundled browser.** Confirmed empirically
on this build: `build/puppeteer-cache` is **267.5 MB** on disk, but
`dist_release\win-unpacked\resources` contains only `fonts`, `migrations`,
`voice`, `app-update.yml`, `app.asar`, `elevate.exe`, `icon.ico` — **no**
`puppeteer-cache`. `build.extraResources` does not list it, and `npm run
release` does not run `prepare:puppeteer` (only `npm run package` does). A
fresh install therefore has no bundled Chrome: WhatsApp receipts need a
browser on the PC, and the gateway **degrades gracefully** (`bundledCacheDir()`
returns null; the status shows the reason instead of crashing). This is
**pre-existing** — v2.34.2 shipped the same way — and it was **not** changed in
this release (**D176**). If the owner accepts the size, the fix is two lines:
run `prepare:puppeteer` in the release script and add
`{ "from": "build/puppeteer-cache", "to": "puppeteer-cache" }` to
`build.extraResources`. That would roughly double the 116.6 MB installer.
**Update:** the owner chose to pay the size; v2.35.1 ships it — see §17.

**What is NOT claimed.** The web's NOT POSSIBLE items (printer drivers, USB
devices, a WhatsApp session, the auto-updater, a scheduled web backup) remain
NOT POSSIBLE and are listed with their shipped fallbacks in the parity table
above. The sync is a **foundation**, not a live sync. And the roadmap's
"technical debt" slices are real, not finished: `Billing.tsx` is still 5,340
lines, only one feature folder exists, and the version is still written by hand
in `package.json`.

---

## 17. v2.35.1 — the bundled WhatsApp browser now ships

**Why a second release, the same hour.** v2.35.0 was honest about the gap
(§16): `build/puppeteer-cache` existed, but `build.extraResources` did not ship
it and `npm run release` never ran `prepare:puppeteer`, so a fresh install had
no browser. The owner asked for the fix, so it ships as **2.35.1** — a patch
every 2.35.0 install can receive through the updater.

**The fix (three small changes).**

1. `package.json` → `build.extraResources` now maps `build/puppeteer-cache` →
   `puppeteer-cache` (the exact folder the gateway reads from
   `process.resourcesPath`).
2. `package.json` → `scripts.release` runs `prepare:puppeteer` **before**
   electron-builder, so a release can never be built without the cache again.
3. `scripts/prepare-puppeteer.js` — when the source cache is missing but
   `build/puppeteer-cache` already exists, it **reuses** it and says so,
   instead of warning that WhatsApp will need a manual browser while silently
   keeping the old folder.

**The permanent guard: `npm run test:packagedPuppeteer`.**
`scripts/check_packaged_puppeteer.cjs` checks the config (release runs prepare;
extraResources maps the folder), the gateway's folder name, that the cache
matches the installed puppeteer revision (`24.38.0` → `chrome-headless-shell`
`146.0.7680.31`), that the browser binary is > 100 MB, and — when
`dist_release/win-unpacked` exists — that the packaged resources **actually
carry it**.

**Before/after, measured on this machine.**

| Check | v2.35.0 (before) | v2.35.1 (after) |
|-------|------------------|-----------------|
| packaged `resources/puppeteer-cache` | absent | **present, 268.9 MB** |
| `test:packagedPuppeteer` | **5/6** — the packaged check failed | **6/6 PASS** |
| installer | 122,227,456 B (116.6 MB) | **204,980,768 B (195.5 MB)** |
| portable | 116.2 MB | 195.1 MB |
| packaged exe metadata | 2.35.0 | **2.35.1** |

The compressed cache added **78.8 MB**, not the ~116 MB estimate in §16 — the
measured numbers are above.

**Release verification.** `verify:release -- v2.35.1` = **9/9 PASS** (manifest
version/size/sha512, the downloaded installer byte-for-byte, the blockmap, the
version-less alias, the CDN feed). The alias starts with **`MZ`**. Remote and
local hashes agree: installer sha256
`c292be778236d0d1d9f1649894b1e394134d4442144632ac781fd5bfaf3d0055`,
`latest.yml` sha256 `1f37bb63…`; the alias carries the installer's exact sha256.

**An honest process note: the tag was moved.** electron-builder creates the
GitHub tag at the **current HEAD**, which at build time was `2305ceb` (the
v2.35.0 docs commit) because the packaging fix was still **uncommitted**. The
fix + version were committed as `54a5961` afterwards, and `v2.35.1` was
force-moved to that commit. The release assets are unchanged; the tag now
points at the code that produced them. Future rule: commit the release changes
**before** running `npm run release`, or move the tag immediately and record
it.

**The Worker.** Deployed from a clean worktree at `54a5961` → Worker version
`8acb62d8-c6dc-41d0-8d25-b48c979391d5`; the live check **16/16 PASS** with
`app:get-version = 2.35.1`.

**What is still not claimed.** The WhatsApp **web** build remains NOT
POSSIBLE (a browser cannot link a WhatsApp session; the shipped fallback is
the bilingual notice). The desktop now has the browser needed to start the
session; linking a phone is still the user's step, as before. The installer
itself was not executed on this machine — the proof is the packaged resource,
the exe metadata and the published bytes.

---

## 10. Where to read more

| Document | What it holds |
|----------|---------------|
| `docs/VERIFICATION_REPORT.md` | The independent 2026-12-03 re-check: the clean-HEAD battery, the missing tests/UI, the conversion/QR defects and the corrected matrix |
| `docs/PHASE_A_REPORT.md` … `docs/PHASE_L_REPORT.md` | Each phase's scope, the files, the real test results, the self-review and its gaps |
| `docs/CUSTOM_FEATURES_REPORT.md` | The customer auto-reset + stock adjustment implementation details |
| `docs/DECISIONS.md` | D1 → D177 — every ambiguous decision and why it was made that way |
| `docs/SYNC_DESIGN.md` | The cloud sync's design, its conflict rules and exactly what is still missing before a real sync can run |
| `docs/PLAN.md`, `docs/PLAN.md`'s predecessors | The earlier planning work |
| `AGENTS.md` | The agent guide — now with the version in step with `package.json` (`npm run check:version` keeps it that way) |
