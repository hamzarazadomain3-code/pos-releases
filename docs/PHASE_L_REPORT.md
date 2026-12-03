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
