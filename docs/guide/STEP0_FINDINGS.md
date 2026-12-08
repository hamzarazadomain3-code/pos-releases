# STEP 0 — Recon findings (client guide run)

App: **Rokar POS v2.36.4** (`package.json:3`)
Branch: `feature/client-guide` (from `main` @ `5f8c985`)

All paths below are relative to the `pos-app` repository root.

## 1. Routes, sidebar and role guard

| What | File:line | Notes |
| --- | --- | --- |
| Sidebar groups and items (single source) | `src/shared/sidebarMenu.ts:54-114` | Daily work, Stock, Sales and marketing, Money and reports, Setup |
| Routes that are not sidebar entries | `src/shared/sidebarMenu.ts:126` | `barcode` (legacy deep link; now Label Studio → Quick Labels) |
| Visible menu for a role | `src/shared/sidebarMenu.ts:165-187` | Role + feature toggle + per-route narrowing |
| Route guard | `src/shared/sidebarMenu.ts:205-217` | Same rules as the menu |
| Default landing page per role | `src/shared/sidebarMenu.ts:231-235` | cashier → billing, manager/owner → dashboard |
| Page-after-login setting | `src/shared/sidebarMenu.ts:237-289` | `auto`, `billing`, `dashboard`, `last` |
| Phone bottom bar | `src/shared/sidebarMenu.ts:297-307` | Slots come from `mobilePinned` |

Sidebar routes present in this build:

- Always present: `billing`, `quickSale`, `returns`, `udhaar`, `shifts`,
  `inventory`, `purchases`, `reorder`, `audits`, `fifoStock`, `stockLedger`,
  `stockAdjustment`, `labelStudio`, `quotations`, `promotions`, `commissions`,
  `dashboard`, `reports`, `customReports`, `expenses`, `invoiceAdmin`, `hr`,
  `settings`, `users`, `admin`.
- Feature-gated (must be enabled in Admin → Features): `transfers`,
  `branches` (`multi_branch`), `restaurant` (`restaurant`).
- Not in sidebar: `barcode` (legacy deep link only).

Role minimums (same file):

- Cashier: `billing`, `quickSale`.
- Manager: `returns`, `udhaar`, `shifts`, all Stock pages, `quotations`,
  `promotions`, `commissions`, `dashboard`, `reports`, `customReports`,
  `expenses`, `invoiceAdmin`.
- Owner: `branches`, `hr`, `restaurant`, `settings`, `users`, `admin`.

## 2. Keyboard shortcut registry

`src/shared/shortcuts.ts` is the single source of truth.

| What | File:line |
| --- | --- |
| Action list | `src/shared/shortcuts.ts:75-120` |
| Default bindings | `src/shared/shortcuts.ts:127-129` |
| Resolve admin binding then default | `src/shared/shortcuts.ts:156-158` |
| All combos (primary + alt) | `src/shared/shortcuts.ts:169-177` |
| Per-screen filtering | `src/shared/shortcuts.ts:141-150` |
| Billing footer hint rows | `src/shared/shortcuts.ts:187-191` |
| Global actions (F1, Ctrl+K, assistant) | `src/shared/shortcuts.ts:198-200` |

Key actions used by the guide (ids, never hardcoded keys):

`billing_search`, `billing_new`, `billing_repeat`, `billing_express`,
`billing_hold`, `billing_held`, `billing_quick_sale`, `billing_discount`,
`new_product`, `new_customer`, `save`, `save_print`, `print`, `new_return`,
`customer_search`, `bill_focus`, `search`, `cash_drawer`, `open_shift`,
`close_shift`, `hold_bill`, `recall_bill`, `reports`, `settings`,
`admin_panel`, `assistant_open`, `command_palette`, `help`.

Browser-reserved replacements live in `BROWSER_SAFE_KEYS`
(`src/shared/shortcuts.ts`, after line 260). The guide never hardcodes a key:
the PDF builder resolves `{shortcut:<id>}` against this registry.

## 3. i18n

| What | File:line |
| --- | --- |
| English strings | `src/renderer/src/i18n/en.json` |
| Urdu strings | `src/renderer/src/i18n/ur.json` |
| Nav labels | `src/renderer/src/i18n/en.json:380-411` |
| Sidebar group labels | `src/renderer/src/i18n/en.json:413-419` |
| Language switch labels | `src/renderer/src/i18n/en.json:420-431` |
| Common buttons | `src/renderer/src/i18n/en.json:432-456` |
| Form labels | `src/renderer/src/i18n/en.json:457-473` |
| Billing checkout labels | `src/renderer/src/i18n/en.json:474-494` |
| Keyboard help strings | `src/renderer/src/i18n/en.json:353-370` |
| Purchases labels (full page) | `src/renderer/src/i18n/en.json:2-300` |
| Reorder labels | `src/renderer/src/i18n/en.json:301-352` |
| Settings section titles | `src/renderer/src/i18n/en.json` (`settings.general`, `settings.appearance`, `settings.language`) |

Important: many screens still carry English literals in their page source
(e.g. `Inventory`, `Udhaar / Khata`, `Reports & Analytics`). The guide records
the on-screen literal and, where possible, its source file:line. The content
test checks exact labels against a curated label map derived from the real
screens.

## 4. F1 help and application menu

| What | File:line |
| --- | --- |
| F1 help dialog | `src/renderer/src/components/KeyboardHelp.tsx:34-120` |
| Keyboard provider (Ctrl+K, F1, Escape) | `src/renderer/src/keyboard/KeyboardProvider.tsx:37-216` |
| Global help provider mount | `src/renderer/src/App.tsx` (KeyboardProvider) |
| App menu (View only; no Help menu yet) | `src/main/appMenu.ts:45-65` |
| Menu installed | `src/main/main.ts:222-224` |
| Support Recovery item | `src/main/appMenu.ts:56-63` |

Item 6 must add a **Help** menu and a guide link inside the F1 dialog. There is
no existing Help menu to extend.

## 5. Printing and file-open plumbing (for Item 6/7)

| What | File:line |
| --- | --- |
| Print engine / PDF export | `src/main/services/printService.ts` |
| IPC registration | `src/main/ipc.ts` (`registerIpcHandlers`) |
| Preload bridge | `src/preload/preload.ts` |
| electron-builder extraResources | `package.json` (`build.extraResources`, currently fonts/voice/migrations/puppeteer-cache) |
| Existing safe external open helper | `src/main/ipc.ts` / `src/main/appMenu.ts` (verify before adding a new one) |

## 6. Capture and seeding infrastructure (reused, not reinvented)

| What | File:line |
| --- | --- |
| Demo seed (real services) | `scripts/seed_demo.js:147-323` |
| Back-dating helper | `scripts/seed_demo.js:118-145` |
| Screenshot capture (Electron) | `scripts/capture_screens.js` |
| Off-screen window + anti-throttle | `scripts/capture_screens.js:478-501` |
| Ready-selector polling | `scripts/capture_screens.js:130-141` |
| Unpainted-frame detection | `scripts/capture_screens.js:357-403` |
| capturePage retry (`UnknownVizError`) | `scripts/capture_screens.js:406-447` |
| Login + forced first-run password handling | `scripts/capture_screens.js:205-262` |
| Real-renderer UI driving pattern | `scripts/test_recovery_ui.js` |

Chosen approach recorded for Item 2: **Electron BrowserWindow** (same approach
as `scripts/capture_screens.js`), not Playwright. Puppeteer (24.38.0) is present
via whatsapp-web.js and is used only for PDF rendering in Item 4 (Chromium
`page.pdf`), which is the repo's "real headless Chrome" path also used by
`scripts/test_webPrintPage.js`.

## 7. Web build

| What | Path |
| --- | --- |
| Worker source | `cloud/` |
| Built web app (assets) | `cloud/web-dist/app/` |
| Web app source (Vite) | `cloud/web/` |
| Lite web SPA | `cloud/src/web/app.js` |

The web build is a **client for the Cloudflare Worker** (`/api/rpc`). A signed-in
Billing screenshot requires a deployed shop session. The guide therefore uses
the **desktop renderer at phone width** for the responsive layout shot and
records the true web-build capture as NOT CAPTURED with the real reason
(`web build needs a Worker-backed session`), unless a safe local session is
possible later.

## 8. Rokar marketing site

Source found **outside this repository** at `E:\antigravty\rokar-site`
(Vite 6 + React 19 + wouter site, not the POS repo):

| What | File:line (site repo) |
| --- | --- |
| Package/scripts | `package.json:1-21` |
| Routes (wouter) | `src/App.tsx` |
| Navbar | `src/components/Navbar.tsx` |
| Footer | `src/components/Footer.tsx` |
| Download section | `src/components/Download.tsx` |
| Site content / version | `src/content.json` (`site.latestVersion`) |
| Sitemap | `public/sitemap.xml` |
| Robots | `public/robots.txt` |
| Sitemap generator | `scripts/generate-sitemap.mjs` (or `build/` equivalent — verify) |

Rule consequence: Item 7 is built as a **downloadable, ready-to-paste package**
in this repo (`docs/guide/site-dist/` + snippet + README). The external site repo
is **not modified** in this run; the site part is reported PARTIAL (source not
in this repo). If the owner later authorises editing `E:\antigravty\rokar-site`,
the prepared snippet can be applied directly.

## 9. Privacy / forbidden strings

Existing guard: `scripts/check-forbidden-strings.js` (wired into
`npm run typecheck`, `package.json:14`). Its list is *shop identity/content*:
`Faqirwali`, `Haroonabad`, `Chishtian`, `Dharanwala`, `Al Baghdad`,
`03001234567`, `03706863313`, `Come again soon`, `Thank you! Visit again`,
hardcoded `Rokar POS` defaults in receipt renderers, and `SOFTWARE BY`.

The client guide additionally scans every generated PNG's captured DOM text and
every PDF's extracted text for: password **values**, SMTP credentials, API key
values, licence key values, and the identity numbers above. Bare UI labels
(`Forgot password?`, `SMTP host`, `License`) are quoted UI text required by the
guide; the scan targets secret-shaped values and real identity strings. This
interpretation is recorded in `REPORT.md` so the check is strict where it
matters (no real shop data or secrets) without banning the app's own screen
labels. A hit on an actual value fails the build.

## 10. Stray untracked files (never touch, never commit)

`phase12_payment_gap.js`, `step0_db_check.js`, `test_dateParse.ts`,
`test_reconcile.js`, `verify_db_copy.js`.

Also never open/commit the live `pos.db`, `pos.db-wal`, `pos.db-shm` in the
repository root. All seeding runs against a fresh `POS_DB_PATH` in a temp folder.
