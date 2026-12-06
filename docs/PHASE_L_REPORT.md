# Phase L Report — Technical Debt (version source of truth, the first feature folder, the first Billing extraction)

**Commit:** `phase L: technical debt (version source of truth, ipc feature folders, first billing extraction)`

**Date:** 2026-12-03

---

## 1. Scope Summary

Phase L pays down technical debt in three slices — the three the roadmap
names. It is an **honest subset**: the roadmap's list is long (a 5,300-line
`Billing.tsx` split into five hooks and three components, `ipc.ts`,
`types.ts` and `styles.css` split by feature), and this phase takes the
**first, safest slice of each**, with a permanent guard for every one.

| Slice | What it delivers | How far it goes |
|-------|------------------|-----------------|
| **L1 — The version single source of truth** | `package.json` is the only place the version is written; a script keeps `AGENTS.md` in step; a permanent guard pins it | **Complete** |
| **L2 — The feature-folder IPC split** | The shared `handle` helper moved to its own file; the **restaurant** feature moved to `src/main/ipc/restaurant.ts`; the channel names did not change by one character | **One feature proven** (the pattern, not all of them) |
| **L3 — The first `Billing.tsx` extraction** | The pure sales-history filter model moved to `src/renderer/src/pages/Billing/historyFilters.ts`, with a characterization test of its own | **The first of many** (the hooks and the components are still there) |

**Two real, pre-existing defects were found and fixed** by the new IPC
contract test — see §4.

---

## 2. What Ships

| Piece | Where |
|-------|-------|
| The version sync script (and its CI mode) | `scripts/set_version.cjs` |
| The version guard | `scripts/test_versionSource.cjs` |
| The **ONE** IPC registration helper | `src/main/ipc/handle.ts` |
| The restaurant feature's channels | `src/main/ipc/restaurant.ts` |
| The Billing history-filter model | `src/renderer/src/pages/Billing/historyFilters.ts` |
| The IPC contract guard | `scripts/test_ipcFeatureFolders.cjs` |
| The Billing model guard | `scripts/test_billingHistoryFilters.cjs` |

**No migration, no user-facing text, no new IPC channel name** — this phase
changes no behaviour the shop can see (apart from the two defect fixes in §4).

---

## 3. Test Results

### 3.1 The new suites

| Suite | Result | Checks |
|-------|--------|--------|
| `test:versionSource` | ✅ PASS | **10/10** |
| `test:billingHistoryFilters` | ✅ PASS | **10/10** |
| `test:ipcFeatureFolders` | ✅ PASS | **10/10** |

`test:versionSource` pins: package.json carries a usable version →
package-lock.json agrees → **AGENTS.md agrees** (the check that would have
caught the drift) → the script is a no-op when everything is in step → the
script **fixes** a drift → the script **touches nothing but the version line**
→ the script is idempotent → `--check` fails on a drift and passes when in
step → the script **never writes package-lock.json** → **no version is
hard-coded in `src/`**.

`test:billingHistoryFilters` bundles the extracted module with esbuild (the
same bundler Vite uses) and exercises it in plain Node: the empty form shows
every event type, every call returns a **fresh** form (the array is never
shared), the service's filters become the form, a missing value becomes an
empty string (never `"undefined"`), an empty event list becomes every event
type, the form becomes the service's filters, an empty text box means "no
restriction" (and an empty amount means `null`, not `0`), the round trip is
lossless — and `Billing.tsx` really imports the module and no longer defines
the converters itself.

`test:ipcFeatureFolders` pins the contract: the restaurant channel names
**exactly** (19 of them, each registered once) → they no longer live in
`ipc.ts` → `ipc.ts` calls the feature module → **exactly ONE `handle` helper**
in the whole main process (both shapes counted) → every feature module uses
it → **no channel is registered twice** → the total channel count → the
preload calls the same restaurant names → **the preload calls no channel the
main process does not register**.

### 3.2 The suites the changes touch

| Suite | Result |
|-------|--------|
| `test:restaurant` | ✅ 104/104 |
| `test:ipcError` | ✅ 38/38 |
| `test:cloudShim` | ✅ 14/14 |
| `test:licensing` | ✅ 55/55 |
| `test:ui` | ✅ 30/30 |
| `test:billingKeys` | ✅ 29/29 |
| `test:salesHistory` | ✅ 22/22 |
| `test:historyRoles` | ✅ 7/7 |

### 3.3 The full battery

**131 suites, 0 failed** (every `test:*` script in `package.json`, each run on
its own with a timeout, on the final Phase L code).

### 3.4 The migration on a populated shop

`npm run check:migrations` — **no migration was added in this phase**, and the
check is still green on a copy of the populated shop database (104 migrations,
216 events, 207 sales, 0 sales without events, integrity ok, original
untouched).

---

## 4. The self-review (the diff, read again)

| Check | Result |
|-------|--------|
| Leftovers / debug code | None — no `console.log`, no commented-out code, no TODO left in the new files |
| Hard-coded strings | The new files carry no user-facing text (no UI was added); the version script's messages are English, like every other script |
| Missing Urdu | Not applicable — this phase adds no screen and no user-facing text |
| Permission checks | No new channel was added; the one handler that WAS added (`auth:verifyForUser`) is the USER'S own password/PIN check for the auto-lock screen — the same service function the bill-approval flow already uses |
| The money | This phase moves no money and touches no price, tax or total |
| The one place | The `handle` helper is now genuinely ONE (the licensing service's private copy was removed); the version has ONE source; the history-filter model has ONE home |
| The channel names | **Unchanged.** The new suite pins all 19 restaurant names and the total count |

### The two pre-existing defects the new contract test found

| Defect | Why it mattered | The fix |
|--------|-----------------|---------|
| **`auth:verifyForUser` had NO handler** | The preload has always exposed it and the **auto-lock screen** always called it — so the promise rejected and **the lock screen could not be unlocked at all**. No suite had ever exercised that path | One line registers it (the service function was already imported). The channel name and the preload are untouched |
| **Four `customer-display:*` channels were registered twice** | Once at module load in `services/customerDisplay.ts` (unguarded) and once in `ipc.ts` (owner-gated). The module-level one ran first and was silently overridden, so it only hid a latent "a second handler for this channel" crash | The four module-level registrations are gone; `ipc.ts`'s owner-gated ones are the only registration. The registered-channel count moves **538 → 535** (four duplicates removed, one missing handler added) |

A third, smaller gap was closed in the **permanent guard** itself: the cloud-shim
suite did not understand the **inline** type modifier
(`import { a, type B } from 'electron'`), which esbuild erases exactly like a
whole `import type { … }` — so it asked the server shim for a type that does
not exist. It now skips inline type modifiers (and the new file follows the
repo's `import type` convention anyway).

---

## 5. The gaps (what this phase does NOT do)

| Gap | Why it matters | What it needs |
|-----|----------------|---------------|
| **`Billing.tsx` is still 5,340 lines** | The roadmap's split (five hooks + three components) is not done | The next slices: `useCart`, `usePayments`, `useHeldBills`, `CartTable`, `PaymentPanel`, `CustomerBar` — each with the renderer suites as its characterization harness |
| **Only ONE feature moved into a feature folder** | `ipc.ts` still holds ~500 channels | The same move for the other features (`ipc/inventory.ts`, `ipc/sales.ts`, …), one at a time |
| **`types.ts` is not split** | `src/shared/types.ts` is imported by every file; splitting it touches dozens of files at once | The same feature-folder treatment, once the IPC split has shown the pattern |
| **`styles.css` is not split** | The renderer's stylesheet is still one file | The same treatment |
| **The version is still written by hand in `package.json`** | The script keeps the mirrors in step, but nothing bumps the version itself | A `npm version`-style wrapper if the owner wants one command |
| **`package-lock.json` is only checked, never written** | npm owns that file's format, so a drift has to be fixed by `npm install` | Nothing — the check tells the owner what to run |
| **The new tests are source-level guards** | They pin the contract (the channel names, the version, the module's behaviour), but they do not drive the app | The renderer suites already cover the app's behaviour end to end |
| **No screenshot** | Nothing user-facing changed | — |

---

## 6. What the owner has to do

**Nothing.** This phase changes no screen, no setting and no behaviour the shop
can see — apart from the two defect fixes in §4, which make the auto-lock
screen unlockable again and remove a latent crash.

---

## 7. The files

```
A  scripts/set_version.cjs                    (the version sync script)
A  scripts/test_versionSource.cjs             (the version guard, 10 checks)
A  src/main/ipc/handle.ts                     (the ONE registration helper)
A  src/main/ipc/restaurant.ts                 (the restaurant feature's channels)
A  src/renderer/src/pages/Billing/historyFilters.ts   (the extracted model)
A  scripts/test_billingHistoryFilters.cjs     (the model guard, 10 checks)
A  scripts/test_ipcFeatureFolders.cjs         (the IPC contract guard, 10 checks)
M  src/main/ipc.ts                            (the helper moved out; the restaurant channels moved out; the missing auth handler added)
M  src/main/services/licensing.ts             (its private handle helper removed — it uses the shared one)
M  src/main/services/customerDisplay.ts       (the four duplicate registrations removed)
M  src/renderer/src/pages/Billing.tsx         (the model moved out)
M  scripts/test_restaurant.cjs                (the static guard follows the channels to their new home)
M  scripts/test_cloudShim.cjs                 (the guard understands the inline type modifier)
M  package.json                               (set:version, check:version, the three new test scripts, the release chain syncs the version)
M  AGENTS.md                                  (the version line: v2.33.0 -> v2.34.2)
M  docs/DECISIONS.md                          (D152-D155)
```

---

## 9. The web parity (2026-12-05)

### 9.1 The gap this closes

Phase L shipped as "the same shared code" — the parity table said **✅ SAME
SHARED CODE** and noted that "no separate cloud suite was needed". That was
**half true**, and this slice is the honest correction.

| Claim | The truth |
|-------|----------|
| "the cloud pack already asserts `app:get-version` equals the package version" | **That claim was TRUE** — the pack already compared the value with `package.json`, and it passed. The Worker answers `app:get-version` from `cloud/src/dispatch.ts` (`WEB_VERSION = __APP_VERSION__`), **not** from the shim. So the web's version was never wrong. |
| "the version source of truth is proven" | **It was NOT enforced in the Worker.** `scripts/test_versionSource.cjs` scanned `src/` only. The cloud **electron shim** — the module that stands in for the whole `electron` package inside the Worker — carried its own hard-coded `getVersion: () => '2.15.1'`. Nothing on the web's current path reads it, so the stale number was **latent**, not live. But a stand-in that carries a number of its own is exactly the failure the ONE-source rule exists to prevent. |
| "the feature-folder split is shared code" | True in the file layout, **never proven on the web**. A folder that the Worker never resolved would have looked identical from the outside. |
| "the extracted filter model is shared code" | The model is shared between the renderer and the service — but on the web nobody had ever driven the **renderer's** copy (the browser path) or proved the **service's** copy narrows the web's query. |

**The honest size of the L1 defect.** The shim's `'2.15.1'` was **not** a live
bug on the web: the Worker answers `app:get-version` from `dispatch.ts` (which
already read the injected version), and the web's backup path is intercepted
by `shop-object.ts` **before** the desktop's backup service runs — so the one
desktop reader of `app.getVersion()` (`db.ts`'s `appVersion()`, which names the
`pre-migration-*.db` safety copies) was never reached. Had it been reached, it
would have stamped `2.15.1` into a file name.

So the L1 fix is **prevention, not a live bug fix**: the shim now reads the
injected version, and the guard that was supposed to prevent this is extended
to the Worker, so the next editor cannot put a number back into the shim.

### 9.2 What ships

| Piece | Where |
|-------|-------|
| The shim reads the version instead of carrying one | `cloud/src/shims/electron-server.ts` → `getVersion: () => APP_VERSION` |
| The injected constant (the ONE source) | `cloud/scripts/build.mjs` → `__APP_VERSION__` (already injected — it was simply not used) |
| The guard now covers the Worker | `scripts/test_versionSource.cjs` (10 → **11 checks**) |
| The web proof (L1 + L2 + L3) | `cloud/scripts/run-tests.mjs` (**10 new assertions**) |
| The browser proof (L3, the renderer's copy) | `cloud/scripts/web-smoke-main.cjs` (the Phase L section) |
| The repeatable-smoke fix | `cloud/scripts/web-smoke-main.cjs` (the high-contrast toggle) |
| The cloud typecheck fix | `cloud/src/shop-object.ts` |

**No migration, no user-facing text, no new IPC channel** — the pinned channel
count stays **550**, and no screen was added, so there is still **no Urdu to
translate**.

### 9.3 The three slices, proven on the web

**L1 — the ONE version source.** The cloud electron shim now answers the
injected version:

```ts
declare const __APP_VERSION__: string;
const APP_VERSION =
  typeof __APP_VERSION__ === 'string' && __APP_VERSION__ ? __APP_VERSION__ : 'dev';

export const app = {
  isPackaged: false,
  getVersion: (): string => APP_VERSION,
```

`typeof` comes first so the shim still loads in a context where the constant is
not injected (a plain Node import) instead of throwing a `ReferenceError`.

**The empirical proof that the literal really was in the shipped bundle.** The
pre-fix shim (the one in `HEAD`) and the current one were both run through the
**real** bundler:

```
=== esbuild the PRE-FIX shim ===
  getVersion: () => "2.15.1",

=== esbuild the CURRENT shim ===
const APP_VERSION = typeof __APP_VERSION__ === "string" && __APP_VERSION__ ? __APP_VERSION__ : "dev";
  getVersion: () => APP_VERSION,
```

So the stale number was really being shipped — it was simply not on the web's
**live** path (see §9.1). That is why the cloud pack's new assertion is
"the bundle carries **no stale version literal**" and not "the web reported
the wrong version": the web never reported it.

| Web assertion | Result |
|---------------|--------|
| the web reports the desktop's `package.json` version | **PASS** — `app:get-version` → `2.34.2` (the pack already asserted this; it is kept here as the Phase L row) |
| the **shipped Worker bundle** carries that version | **PASS** — the bundle contains `"2.34.2"` |
| **the bundle carries NO stale version literal** | **PASS** — `2.15.1` is **gone** from the bundle. **This is the assertion that proves the fix**: before it, the shim's own literal was in the shipped bundle |
| the guard (11th check) scans the shim's **code** (comments stripped) for a version literal and requires `__APP_VERSION__` | **PASS** — the comment that explains this very fix may name the old number; the **code** may not |

**L2 — the IPC feature folders.** The Worker bundles the **real**
`src/main/ipc.ts`, so a channel that lives in a feature folder and a channel
that lives in the root file must **both** resolve on the web:

| Web assertion | Result |
|---------------|--------|
| a **feature-folder** channel resolves (`restaurant:kot:list`) | **PASS** |
| a **root-file** channel resolves too (`inventory:list`) | **PASS** |

**L3 — the extracted Billing history-filter model.** The shared model
(`src/shared/salesHistory.ts` + `pages/Billing/historyFilters.ts`) drives both
the renderer's form and the service's query. On the web:

| Web assertion | Result |
|---------------|--------|
| `history:defaults` returns the shared model defaults (a same-day range + every event type) | **PASS** |
| `history:presetRange` answers from the shared model | **PASS** |
| `history:counts` counts the real sale through the shared model | **PASS** |
| `history:summary` counts the real sale (1 sale / 300) | **PASS** |
| the shared filter **narrows** the web summary (`minAmount: 999999999` → 0 / 0) | **PASS** |

### 9.4 The browser proof — the renderer's copy, in a real browser

The cloud pack proves the **service's** copy of the model. The **renderer's**
copy is a different file (`pages/Billing/historyFilters.ts`) and it only runs
in the browser, so the web smoke now drives it end to end:

1. the Billing page opens and its **History** modal opens;
2. the **Apply** button waits until it is **enabled** (it is disabled while the
   history loads — a click during the load is swallowed, so the smoke would
   have "passed" without ever querying anything);
3. **999** is typed into the *Min amount* box;
4. **Apply** is pressed;
5. the smoke **intercepts the RPC** the page makes and requires the service to
   receive `minAmount: 999` — a **number**, not the string `'999'`.

That last point is the whole assertion: the string → number conversion happens
**only** in the extracted model (`historyUiToService`). A number at the service
means the browser really ran the extracted module.

**Two races the smoke had to survive** (both are the smoke's own timing, not
app defects, and both are worth knowing):

| Race | What happens | How the smoke handles it |
|------|--------------|---------------------------|
| the **Apply button is disabled** while the history loads (`historyBusy`) | the click is swallowed and nothing is queried | wait for the button to become enabled first |
| `applyHistoryFilters` is **async** | a close that lands while the request is in flight is **undone** by the response — `setHistory(list.rows)` re-opens the modal | wait for the modal's own busy flag to clear before closing |

The second race had a real consequence worth recording: **an open Sales History
modal owns the keyboard** (Billing's window handler returns early while the
history is open), so a modal left open by the smoke made **every later Billing
chord** (`Ctrl+Alt+N`, `Ctrl+Alt+Shift+S`, the non-Latin one) look broken. The
smoke now closes the modal and **proves** it is closed (`0` overlays) before it
continues.

### 9.5 Two real defects this slice found (and fixed)

| Defect | Why it mattered | The fix |
|--------|-----------------|---------|
| **The cloud typecheck was RED** — `cloud/src/shop-object.ts:311`: `body.args?.[0]` on an `unknown` | This is Phase D's **web backup restore**. The error sat in the committed code since the web backup shipped, because **the cloud typecheck was never in the phase gate** — Phases A → K ran `cloud/npm test` + `cloud/npm run smoke:web`, never `cloud/npm run typecheck`. A red typecheck means the next editor's build could break without anyone noticing | The file's own pattern (`Array.isArray(body.args) ? body.args : []`, already used 20 lines below) now guards the index. **`cloud/npm run typecheck` is green and is part of the gate from now on.** |
| **The web smoke was NOT repeatable** | The high-contrast control is a **TOGGLE** and the choice is persisted in `localStorage` (`user_high_contrast`), so the **second** consecutive run of the smoke started with it **ON** and the click turned it **OFF** — the smoke failed for a reason that had nothing to do with the app. A guard that only passes on a clean profile is not a guard | When it is already ON, switch it OFF first, then click and require it to be ON. The smoke now passes **twice in a row** (and any number of times after that) |

Neither defect was caused by this slice's own changes: the typecheck error was
in **committed** code from Phase D (`git status` showed the file untouched
before the fix), and the smoke's toggle was in the committed smoke.

### 9.6 The test results

| Suite | Result |
|-------|--------|
| `npm run typecheck` (desktop main + renderer) | **PASS** |
| `cloud/npm run typecheck` | **PASS** (after the §9.5 fix — it was **red** before) |
| `npm run test:versionSource` | **11/11 PASS** (the 11th check is the Worker) |
| `npm run test:ipcFeatureFolders` | **10/10 PASS** (count still **550** — no channel added) |
| `npm run test:cloudShim` | **15/15 PASS** (the Worker still bundles with the shim change) |
| `npm run test:billingHistoryFilters` | **10/10 PASS** |
| `cloud/npm test` | **225/225 PASS** (10 new Phase L assertions) |
| `cloud/npm run smoke:web` | **PASS** — twice in a row, with the Phase L browser assertions |
| **Full desktop battery** | **142/142 PASS, 0 failed (48 min)** — see §9.6.1 |
| `npm run check:migrations` | **PASS** — no migration was added; a **copy** of the populated shop database migrates cleanly |

### 9.6.1 The full battery — the honest number

**142/142 passed, 0 failed, in 48 minutes.** Every `test:*` script in
`package.json` ran on its own with a 300 s timeout, on the final Phase L code.

This is the **first full battery in this whole run with zero failures**. The
Phase K battery reported **139/142** (two 300 s timeouts and one
timing-threshold miss on a loaded box) and Phase C reported **138/141** (three
`dashboardMetrics` timing failures under load); this run's machine was quiet,
so **none** of those environment artifacts appeared. Nothing was re-run
"standalone" to make this number look better — the numbers above are exactly
what the runner wrote (`E:\tmp-opencode\verify-logs-phasel\summary.json`, one
`.log`/`.err.log` per suite).

The battery did **not** cover the two defects in §9.5 — the cloud typecheck is
not a `test:*` suite, and the web smoke is not either. Those were found by
running the **web** half of the gate twice, which is now part of the gate
(D175).

### 9.7 The self-review (the diff, read again)

| Check | Result |
|-------|--------|
| Leftovers / debug code | **None.** The three temporary `DIAG` notes that were used to find the modal race are **gone**; the smoke keeps only the permanent `note('Phase L: …')` lines |
| Hard-coded strings | The **stale version literal is removed** — that was the point. The new code adds no user-facing text |
| Missing Urdu | Not applicable — this phase adds no screen and no user-facing text |
| Permission checks | No new channel; the `backup:restore` owner gate is **unchanged** (the fix only changed how the argument is read) |
| The money | This slice moves no money and touches no price, tax or total |
| The one place | The version now has **ONE** source **in the Worker too** — `package.json` → `__APP_VERSION__` → the shim. The guard proves the shim carries no number of its own |
| The contract | The channel count stays **550**; no existing channel, column or setting key was renamed |

### 9.8 The gaps (unchanged by this slice)

Everything in §5 still holds — the web parity made the three slices **real and
proven** on the web, not complete:

- **`Billing.tsx` is still 5,340 lines** — the first extraction is one module.
- **Only ONE feature moved into a feature folder** — `ipc.ts` still holds ~500 channels.
- **`types.ts` and `styles.css` are not split.**
- **The version is still written by hand in `package.json`** — the script keeps the
  mirrors in step, but nothing bumps the version itself.
- **The cloud typecheck is now in the gate**, but the **cloud suite itself** still
  has no renderer-level guard of its own — the browser proof lives in the smoke.

### 9.9 The files

```
M  cloud/src/shims/electron-server.ts         (getVersion reads the injected __APP_VERSION__)
M  cloud/src/shop-object.ts                   (the cloud typecheck fix — the file's own pattern)
M  scripts/test_versionSource.cjs             (the 11th check: the shim carries no version)
M  cloud/scripts/run-tests.mjs                (10 new Phase L assertions: L1 + L2 + L3)
M  cloud/scripts/web-smoke-main.cjs           (the Phase L browser assertions + the repeatable high-contrast toggle)
M  docs/DECISIONS.md                          (D174, D175)
M  docs/FINAL_REPORT.md                       (the Phase L parity row + the cloud-typecheck gap)
M  docs/PHASE_L_REPORT.md                     (this section)
```
