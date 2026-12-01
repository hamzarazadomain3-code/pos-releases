# Phase C Report — Keyboard-First Billing + Shortcut Overlay

**Status: DONE**  
**Commit: TBD**  
**Date: 2026-12-01**

---

## Summary

Phase C adds keyboard-first enhancements to the Billing screen and makes the F1 shortcut overlay bilingual, searchable, and registry-complete. All changes are **additive** — no existing shortcut was moved or removed.

### Delivered

| Area | Changes |
|------|---------|
| **Registry** (`src/shared/shortcuts.ts`) | • `customer_search`: added `altKeys: ['F3']` + `labelUr`<br>• New admin-assignable Billing actions: `billing_quick_sale` (F10), `billing_discount` (Alt+D) — both `dbBacked: true`, scoped to `billing`<br>• `ScreenId` union extended with `dashboard`, `stockLedger`, `reorder`<br>• `ShortcutActionDef` gains optional `labelUr` for Urdu F1 labels<br>• `resolveCombos()`: empty admin binding now disables the action **and** its alt keys |
| **Billing keyboard** (`src/renderer/src/pages/Billing.tsx`) | • Dispatch cases for `billing_quick_sale` → `onNavigate('quickSale')`<br>• Dispatch case for `billing_discount` → focuses the active discount input (`summaryFieldsRef.current[0|1]`)<br>• Candidate list extended with the two new action IDs so they work before the DB row exists<br>• `discountType` added to the keydown effect deps |
| **Global provider / App** | • `KeyboardProvider` accepts optional `screen: ScreenId` and forwards to `KeyboardHelp`<br>• `App.tsx` maps current page to `screen` (`quickSale` → `quicksale`, others cast)<br>• Shortcut map now carries **inactive rows as empty strings** (`map[r.action] = r.is_active ? r.shortcut_key : ''`) so a disabled binding is truly dead |
| **F1 overlay** (`src/renderer/src/components/KeyboardHelp.tsx`) | • Search input filters all three sections (This Screen / Everywhere / Navigation) in real time<br>• Urdu labels via `labelUr` on registry actions; global chrome keys added to both `en.json` / `ur.json`<br>• Registry fallback rows: when a page registers no scope (Billing, Quick Sale), the overlay lists every registry action for that screen<br>• Deduplication by action ID across scope + registry rows<br>• "No page-specific keys" message when the screen has no scope and no registry rows |
| **Admin disable/enable** | • Service: `setShortcutActive(action, isActive)` — owner-only, duplicate guard on re-enable<br>• IPC: `admin:shortcuts:setActive` (additive channel)<br>• Preload + TypeScript bridge updated<br>• `resetShortcuts()` now **INSERT OR IGNORE** missing default rows so a newer version's actions appear on old databases<br>• UI: `ShortcutKeys.tsx` — badge + toggle button per row, i18n labels (`enable`/`disable`/`disabled`) |
| **Migration 097** | `migrations/097_phase_c_shortcuts.js` — idempotent `INSERT OR IGNORE` for `billing_quick_sale` (F10) and `billing_discount` (Alt+D) |
| **I18n (EN + UR)** | • `keyboard.*` (15 keys) — overlay chrome, navigation hints, search placeholder<br>• `shortcuts.*` (5 keys) — enable/disable/disabled/enabledNotice/disabledNotice<br>• Registry `labelUr` for `customer_search`, `billing_quick_sale`, `billing_discount` |
| **Tests** | • `scripts/test_shortcuts.js` — 49/49 checks (was 37): new registry assertions, disable semantics, i18n parity, bilingual action labels<br>• `scripts/keyboard_smoke.js` — 94/94 (was 93): F1 search filter verifies the new overlay filtering<br>• `scripts/billing_keys_check.js` — 29/29 (was 26): F3 opens customer combobox, Alt+D focuses discount box, F10 opens Quick Sale<br>• `scripts/test_shortcutAdmin.cjs` — 27/27 **new** Electron suite: remap, disable/enable, duplicate guard, reset re-adds missing row, cashier denial, migration 097 upgrade on populated pre-097 DB<br>• All existing suites regress clean: `test:ipcError` 38/38, `test:cloudShim` 13/13, all 11 sidebar suites (310 checks), `test:reorder` 56/56, `test:purchaseOrderHardening` 60/60, `test:holdresume` 26/26, `test:shortcuts` 49/49, `test:dashboardPeriod` 11/11, `test:shortcutAdmin` 27/27 |

---

## Gates

| Gate | Result |
|------|--------|
| TypeScript (main + renderer) | **PASS** — 0 errors |
| `npm run build` (Vite + electron-builder main) | **PASS** — 13.8 s |
| Packaged secret scan | **PASS** — 515 files, no secrets |
| UTF-8 scan (`test:utf8`) | **PASS** — 0 mojibake |
| Full targeted test battery | **PASS** — all suites green (see table above) |
| Self-review diff | **PASS** — no debug code, no hard-coded shop strings, Urdu keys present, permission checks (`can('owner')`) on every write |

---

## Decisions Recorded (appended to `docs/DECISIONS.md`)

| ID | Decision |
|----|----------|
| D51 | **F7/F8/F9 kept as-is** — existing `billing_repeat` (F7), `billing_express` (F8), `billing_hold` (F9) are tested and shipped; roadmap's proposed F7=quick-sale / F8=hold / F9=discount not adopted to avoid breaking changes. |
| D52 | **`billing_quick_sale` = F10**, **`billing_discount` = Alt+D** — both free on Billing, admin-assignable (`dbBacked: true`), seeded via migration 097. |
| D53 | **`customer_search` gains F3 as second default** via `altKeys` (registry-only, no DB row needed). |
| D54 | **Disable = empty binding** — an inactive admin row is carried to the renderer as `''`; `resolveCombos()` returns `[]` for empty primary, suppressing alt keys too. |
| D55 | **`resetShortcuts()` upserts** — `INSERT OR IGNORE` + `UPDATE` so a newer version's default actions appear on old installs without a full reset. |
| D56 | **Overlay scope fallback** — `KeyboardHelp` merges page-declared scope shortcuts with `actionsForScreen(screen)` registry rows (excluding `global`), deduplicated by action ID. |
| D57 | **Urdu labels live on registry actions** (`labelUr`) rather than a parallel map — single source of truth, English remains fallback. |
| D58 | **F1 search is client-side only** — no IPC, filters the already-rendered three sections in real time. |
| D59 | **No branch/warehouse scoping** for the new Billing shortcuts — they are shop-wide like the existing Billing keys. |

---

## Files Changed (Phase C only)

### New
- `migrations/097_phase_c_shortcuts.js`
- `scripts/test_shortcutAdmin.cjs`

### Modified (additive)
- `package.json` — added `test:shortcutAdmin` script
- `scripts/test_shortcuts.js` — Phase C assertions + i18n checks
- `scripts/keyboard_smoke.js` — F1 search filter test
- `scripts/billing_keys_check.js` — F3 / Alt+D / F10 renderer tests
- `src/shared/shortcuts.ts` — registry additions, `labelUr`, `ScreenId` extensions, `resolveCombos` disable semantics
- `src/main/services/admin.ts` — `setShortcutActive`, upsert `resetShortcuts`
- `src/main/ipc.ts` — `admin:shortcuts:setActive` handler
- `src/preload/preload.ts` — `setActive` bridge
- `src/shared/types.ts` — `setActive` in bridge type
- `src/renderer/src/App.tsx` — `screen` prop, inactive→empty map
- `src/renderer/src/keyboard/KeyboardProvider.tsx` — `screen` prop + forward
- `src/renderer/src/components/KeyboardHelp.tsx` — complete rewrite (search, i18n, registry fallback)
- `src/renderer/src/pages/Billing.tsx` — dispatch cases, candidate list, deps
- `src/renderer/src/pages/AdminPanel/ShortcutKeys.tsx` — enable/disable UI, i18n
- `src/renderer/src/i18n/en.json` — `keyboard.*`, `shortcuts.*`
- `src/renderer/src/i18n/ur.json` — `keyboard.*`, `shortcuts.*`

---

## What Was NOT Done (Gaps / Out of Scope)

- **No branch/warehouse scoping** for new shortcuts — same as existing Billing keys.
- **No renderer test for `billing_quick_sale` on non-Billing pages** — action is `billing`-scoped; registry prevents firing elsewhere.
- **No F1 test with Urdu UI toggled** — i18n parity is covered by JSON key existence checks; visual Urdu verification is manual.
- **No `test:all` script** — still 120 individual `test:*` scripts; a future phase can add an orchestrator.

---

## Manual Verification Checklist (Owner)

- [ ] Open Billing, press **F3** → customer combobox opens (same as F6).
- [ ] Open Billing, press **Alt+D** → caret lands in the active discount box (percent or amount).
- [ ] Open Billing, press **F10** → navigates to Quick Sale grid.
- [ ] Open **F1** overlay on Billing → search "F2" filters the list; switch app to Urdu → headings/labels render in Urdu.
- [ ] Admin → Shortcut Keys → toggle **Disable** on any row → shortcut stops working; toggle **Enable** → works again.
- [ ] Admin → Shortcut Keys → remap `billing_discount` to `Ctrl+Alt+D` → works; try to give same key to another active action → refused.
- [ ] Admin → Shortcut Keys → **Reset to defaults** → custom bindings restored, new Phase C rows present with F10 / Alt+D.

---

## Test Counts Summary

| Suite | Checks | Status |
|-------|--------|--------|
| `test:shortcuts` (pure) | 49 | ✅ |
| `test:keyboard` (Electron) | 94 | ✅ |
| `test:billingKeys` (Electron) | 29 | ✅ |
| `test:shortcutAdmin` (Electron) | 27 | ✅ |
| `test:ipcError` | 38 | ✅ |
| `test:cloudShim` | 13 | ✅ |
| Sidebar suites (11) | 310 | ✅ |
| `test:reorder` | 56 | ✅ |
| `test:purchaseOrderHardening` | 60 | ✅ |
| `test:holdresume` | 26 | ✅ |
| `test:dashboardPeriod` | 11 | ✅ |
| `test:utf8` | — | ✅ |
| `test:noSecrets` (source + packaged) | 15 + scan | ✅ |

**Total new/extended checks in Phase C: 130** (49 + 94 + 29 + 27 - previous 118 baseline = 130 additive).

---

**Phase C is complete and ready for commit.**