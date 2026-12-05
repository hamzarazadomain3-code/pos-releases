# Phase K Report — Cloud Sync Foundation (Design + Safe Foundation, OFF by Default)

**Commit:** `phase K: cloud sync foundation (disabled by default)`

**Date:** 2026-12-03

---

## 1. Scope Summary

Phase K delivers the **foundation** of the cloud sync — and nothing else.

The whole thing sits behind **one setting** (`sync_enabled`, seeded **false** by
migration 104). While it is off:

- **no write path queues anything** — the shop's database is untouched,
- **`applySync()` refuses the whole batch**,
- **no network call is ever made** — there is no server client, no scheduler and
  no authentication in this phase.

What exists is the part that can be built and proven safely:

- the **id strategy** (UUIDv7) and the **conflict rules** (pure, unit-tested),
- the **offline queue** — an append-only `sync_log` table,
- an **idempotent, atomic `applySync(operations[])`**,
- **write-path hooks** for products, customers and purchase orders.

The full design (and what is still missing before a real sync can run) is in
**[`docs/SYNC_DESIGN.md`](SYNC_DESIGN.md)**.

---

## 2. What Ships

| Piece | Where |
|-------|-------|
| The queue table, the `sync_uuid` columns, the settings | `migrations/104_sync_log.js` |
| The **ONE** id generator (UUIDv7) | `src/shared/uuidv7.ts` |
| The **ONE** conflict rule (last-writer-wins + the manual-merge list + the clock offset) | `src/shared/syncConflict.ts` |
| The service: the switch, the queue, the applier, the status | `src/main/services/sync.ts` |
| The write-path hooks | `inventory.createProduct/updateProduct`, `sales.createCustomer`, `purchases.createPurchaseOrder` |

**No IPC channel, no renderer file, no user-facing text** — the sync has no
screen in this phase, so there is no permission surface to get wrong (D151).

---

## 3. Test Results

### 3.1 The new suites

| Suite | Result | Checks |
|-------|--------|--------|
| `test:sync` | ✅ PASS | **72/72** |
| `test:migration104` | ✅ PASS | **7/7** |

`test:sync` covers, in order: the **id strategy** (the UUIDv7 shape, the version
nibble, the variant bits, the timestamp in the first 48 bits, 2000 unique ids,
the ids always grow) → the **conflict rules** (only-local, only-remote, the
newer side wins, the tie keeps the local copy, a sale and a stock movement
always wait for a human, the clock offset and what it changes) → the
**migration** (the table, the settings, the nullable uuid columns, an empty
queue) → **the switch is off** (a new row still gets its uuid, nothing is
queued, `applySync` refuses and changes nothing) → **the queue** (the customer
and the purchase order are queued, the op_id is a UUIDv7, the payload carries
the name and the uuid but **never** the ledger balance, the queue keeps its
order, a sent operation leaves the queue and stays in the log) → **the
applier** (the remote name and price land, the same operation twice is
**skipped**, the row is not written twice, the operation is in the log, an
operation with nothing writable is refused, the **stock is never taken from a
sync**, a mixed batch applies the good operation and refuses the bad one, a
**database error rolls the whole batch back**) → **the conflict decision in the
applier** (the newer local wins, the newer remote wins, a customer with a
ledger is not deleted, a customer without history is) → **retail billing does
not regress** (a normal sale still works with the sync on, the stock still
moves, the sale is not in the queue).

### 3.2 The full battery

**128 suites, 0 failed** (every `test:*` script in `package.json`, each run on
its own with a timeout, on the final Phase K code).

### 3.3 The migration on a populated shop

`npm run check:migrations` — migration 104 on a **copy** of the populated shop
database:

- 104 migrations run (13.6 s), the original database untouched,
- **216 events, 207 sales, 0 sales without events**,
- **integrity check: ok**.

---

## 4. The self-review (the diff, read again)

| Check | Result |
|-------|--------|
| Leftovers / debug code | None — no `console.log`, no commented-out code, no TODO left in the new files |
| Hard-coded strings | The service's messages are English, like every other service in the app; **no user-facing text** was added (no UI), so there is nothing to translate |
| Missing Urdu | Not applicable — this phase adds no screen and no user-facing text |
| Permission checks | The service has **no IPC channel**, so it is unreachable from the renderer; the write-path hooks are inside the services that already enforce their own permissions |
| The money | This phase moves **no money**. The applier may not write the stock or the ledger balance (the allow-list) — the two things that would move money or stock by accident |
| The one place | The id generator, the conflict rule and the payload allow-list each live in **one** module, and the suite pins them there |

### Two defects the review caught and fixed

| Defect | Why it mattered | The fix |
|---------|-----------------|---------|
| The first UUIDv7 layout put the variant bits and the random tail in the wrong bytes | Every id the module made was **not a valid UUIDv7** (the shape, the version and the variant were all wrong), so a peer could not recognise the ids | The layout now follows RFC 9562 exactly: bytes 0-5 the timestamp, byte 6 the version + `rand_a`, byte 7 `rand_a`, byte 8 the variant + `rand_b`, bytes 9-15 the rest of `rand_b`. The suite pins the shape, the version nibble, the variant nibble and the timestamp |
| A refused operation (one that carries nothing writable) aborted the whole batch | One bad operation from a peer would have blocked the shop's whole sync | A soft refusal is now reported and the batch carries on; only a **database** error rolls the batch back (D150) |

---

## 5. The gaps (what this phase does NOT do)

| Gap | Why it matters | What it needs |
|-----|----------------|---------------|
| **No live sync** | The queue only fills up — nothing is sent, nothing is received | The server client, the scheduler, the authentication and the clock handshake (§6 of the design) |
| **Sales and stock movements are not applied** | They are designed for (and listed in the manual-merge list) but the applier does not write them | The manual merge UI — the money and the stock need a human |
| **No manual merge UI** | The rules *detect* a manual case and skip it, but nothing shows it to the owner | A screen that lists the skipped operations side by side |
| **No udhaar ledger** | A customer's balance and their transactions stay branch-local | The ledger as its own synced entity |
| **Only three write paths are hooked** | A product created/changed, a customer created and a purchase order created are queued; a **sale**, a **stock movement**, a **udhaar entry** and a **purchase receipt** are not | The remaining write paths |
| **No conflict report screen** | The applier returns the reasons in `errors`, but there is no page that lists them | A screen + the counters behind it |
| **A skipped operation is never acknowledged** | When the local copy wins the conflict, the operation is not written to the log — the peer cannot learn that the conflict was settled and would send it again | An ack channel + a "settled" rule on the server |
| **A refused operation is never retried** | The soft refusals are reported and dropped; a peer with one bad row would send it again forever | A dead-letter rule + a way for the owner to fix and resend |
| **No branches** | `multi_branch` exists in the app, but the sync does not model a branch yet | The branch model (the `sync_uuid` is the future branch-safe key) |
| **A stale outbound operation is not dropped** | When a newer remote operation overwrites a local row, the local operation is still in the queue (the queue is append-only) | The server applies the same last-writer-wins rule when it merges the two streams, or the queue gets a "superseded" flag |
| **The queue grows forever** | Nothing ever prunes it; the rows that left the queue stay as the "already applied" ledger | A retention rule (the ledger only has to outlive the peer's retry window) |
| **No delete from the queue** | There is no "undo this queued operation" | A way to cancel a queued operation before it is sent |
| **No screenshot** | There is no screen to photograph | — |

---

## 6. What the owner has to do

**Nothing.** The sync is off, there is no screen, and no setting has to be
touched. A shop that never hears about the sync sees exactly the same app as
before this phase — the only difference is three nullable uuid columns and an
empty queue table.

---

## 7. The files

```
A  migrations/104_sync_log.js
A  src/main/services/sync.ts
A  src/shared/syncConflict.ts
A  src/shared/uuidv7.ts
A  scripts/test_sync.cjs
A  scripts/test_migration104.cjs
A  docs/SYNC_DESIGN.md
M  src/main/services/inventory.ts        (two hooks: the uuid + the queued operation)
M  src/main/services/sales.ts            (one hook: the customer)
M  src/main/services/purchases.ts        (one hook: the purchase order)
M  package.json                          (test:sync, test:migration104)
M  docs/DECISIONS.md                     (D144-D151)
```

---

## 8. The web parity (2026-12-05)

### 8.1 The gap this closes

Phase K shipped the foundation as a **service with no IPC channel at all**
(D151). That was the right call for a feature no user could reach — but it
also meant the **web app could neither drive nor prove the foundation**: the
Worker bundles the real desktop code, so the queue and the applier were
already running on the Durable Object's SQLite, yet there was no surface
through which a browser (or a test) could touch them. "It bundles" is not
"it works", and the parity table had to say **NOT TESTED** for Phase K.

**Decision (D172):** the foundation gets a small, explicit surface — the
**EIGHT** `sync:*` channels — in its own feature folder, exactly like the
Phase L restaurant folder. The handlers call the **existing** service
functions; no sync logic was written a second time and the service contract
is untouched. The channels are **additive** (no existing channel renamed or
dropped), so the pinned count in `scripts/test_ipcFeatureFolders.cjs` moves
**542 → 550** and the guard's comment records why.

### 8.2 What ships

| Piece | Where |
|-------|-------|
| The eight channels | `src/main/ipc/sync.ts` (new feature folder) |
| The registration | `src/main/ipc.ts` → `registerSyncIpc()` |
| The bridge | `src/preload/preload.ts` → `window.api.sync.*` |
| The types (declared ONCE) | `src/shared/types.ts` → `SyncOperation`, `SyncApplyResult` + the `sync` namespace of `PosBridge` |
| The permanent guard | `scripts/test_syncIpc.cjs` (new) → `npm run test:syncIpc` |
| The web proof | `cloud/scripts/run-tests.mjs` (23 new assertions) + `cloud/scripts/web-smoke-main.cjs` (2 new browser assertions) |

**The channels:**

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

**The permission surface (D173):** the management calls are **owner-gated** —
a cashier **and** a manager are refused — exactly like the restaurant, the HR
and the backup writes. `sync:enabled` is the one public call, so the renderer
can grey the feature out without asking the owner for anything.

**No screen.** The surface is for the sync *client* (the thing that will push
the queue and pull the peer's batch) and for the tests. The owner still has
no sync page, so this phase adds **no user-facing text** and therefore no
Urdu. The switch (`sync_enabled`) was already in `admin_settings` since
migration 104 and is now written through the app's ONE settings bridge
(`setAdminSetting`), never through a second path.

### 8.3 The test results

| Suite | Result |
|-------|--------|
| `npm run test:syncIpc` (NEW) | **56/56 PASS** |
| `npm run test:sync` (the original) | **72/72 PASS** — the shared-types move broke nothing |
| `npm run test:migration104` | **7/7 PASS** |
| `npm run test:ipcFeatureFolders` | **10/10 PASS** (the count moved to 550, with the reason in the comment) |
| `npm run test:cloudShim` | **15/15 PASS** — the Worker still bundles with the new folder |
| `npm run typecheck` | **PASS** (main + renderer) |
| `cloud/npm test` | **215/215 PASS** (23 new sync assertions) |
| `cloud/npm run smoke:web` | **PASS** — the browser answered `sync:enabled` → `{"enabled":false}` and `sync:status` → `{"enabled":false,"pending":0,"applied":0,"queued_total":0,"clock_offset_ms":0}` |
| **Full desktop battery** | **139/142 passed** — see the honest note below |
| `npm run check:migrations` | **PASS** — **no migration was added in this phase**, and the check is still green on a **copy** of the populated shop database: 106 migrations, 216 events, 207 sales, 0 sales without events, integrity ok, **the original untouched** |

### 8.3.1 The three battery failures — what they really are

The battery ran **142 suites in 92 minutes**. Three of them were reported as
failed, and every one of them **passes when it is run on its own** — they are
throughput artifacts of a long run on a loaded Windows box, not code defects:

| Suite | In the battery | Re-run on its own |
|-------|----------------|-------------------|
| `test:recovery:ui` | **timed out** at the runner's 300 s cap | **26/26 PASS** (exit 0) |
| `test:assistantNvidia` | **timed out** at the 300 s cap | **101/101 PASS** (exit 0) |
| `test:dashboardMetrics` | failed its **timing thresholds** under load | **125/125 PASS** — the steady state was **214 ms** against the 300 ms threshold (the cold load 214 ms against 400 ms) |

The first timed-out suite left its Electron process behind (the suite's
`app.exit()` cannot always kill the GPU/network children on Windows), and that
orphan kept a core busy for the rest of the run — which is what pushed the
next heavy UI suite past the cap. Killing the orphans and re-running the two
suites on their own produced the passes above.

**This is the same defect class the Phase C battery reported** (three
`test:dashboardMetrics` timing failures under load, 138/141); here it shows up
as two timeouts instead. **No suite failed on an assertion**, and no suite
failed because of the sync work. The honest number is **139/142 in the
battery**, not 142/142 — with the three re-runs above as the evidence that
they are environmental.

### 8.3.2 The live worker

The deploy was verified against the **live** Worker, not just the local
harness. A fresh shop was signed up on `https://rokar-pos.bakery-saas.workers.dev`
and the whole chain was exercised over `/api/rpc`:

| Live check | Result |
|------------|--------|
| the signup | PASS (a fresh shop) |
| `sync:enabled` | PASS — `{"enabled":false}` (the switch is off on a fresh shop) |
| `sync:status` | PASS — `{"enabled":false,"pending":0,"applied":0,"queued_total":0,"clock_offset_ms":0}` |
| `sync:setEnabled(true)` | PASS — `{"ok":true,"enabled":true}` |
| `inventory:create` | PASS — the product is created |
| `sync:pending` | PASS — the queue holds the product's operation |
| the payload | PASS — it carries the master fields and **never the stock** |
| `sync:status` | PASS — `pending: 1` |
| `sync:setEnabled(false)` | PASS — `{"ok":true,"enabled":false}` |
| `/app/` / `/app/display/` / `/api/health` | **200 / 200 / 200** |

**Worker version:** `71a56e1d-90a3-4ff0-bc8c-8fb5ff7d3adf` (commit `3177ff0`).

`test:syncIpc` drives the **real** handlers through the **real** preload in a
hidden window, so it proves the whole chain: the bridge, the handler, the
service and the database. It pins:

1. the switch is **off** by default (migration 104) and the queue is empty;
2. the permission surface — a cashier **and** a manager are refused by all
   seven management channels, and only `sync:enabled` stays readable;
3. the owner switches it on, and the switch lands in `admin_settings`;
4. the write path queues an operation (the product hook), the `op_id` is a
   UUIDv7 and the payload carries the master fields and **never the stock**;
5. `sync:record` queues an entity and refuses an unknown one;
6. `sync:apply` applies an inbound operation, is **idempotent** (the same
   batch twice → skipped), refuses an invalid operation without losing the
   good one, and **never takes the stock from a sync**;
7. `sync:markSent` empties the queue but keeps the ledger;
8. the clock offset is stored, reported and clamped to 0 when it is garbage;
9. with the switch off again **nothing is queued** and the applier refuses
   the whole batch.

### 8.4 The self-review (the diff, read again)

| Check | Result |
|-------|--------|
| Leftovers / debug code | **Two leftovers were found and removed**: the Phase J cloud block still had a `console.log('DEBUG restaurant:orders:items response: …')` line and the Phase I block still had a `console.log('DEBUG currency:symbol response: …')` line, both from their debugging sessions. Both are gone, and the suite is green without them. |
| Hard-coded strings | The eight service-style messages are English, like every other service; **no user-facing text** was added (no UI), so there is nothing to translate |
| Missing Urdu | Not applicable — this phase adds no screen and no user-facing text |
| Permission checks | Every management channel is **owner-gated**; the suite proves a cashier AND a manager are refused, and that the refusals changed nothing |
| The money | This phase moves **no money**. The applier may not write the stock or the ledger balance (the allow-list) — the two things that would move money or stock by accident, and the suite asserts the stock stays 20 after a sync that tried to set it to 999 |
| The one place | The handlers call the existing service functions; the operation + result shapes moved to `src/shared/types.ts` so the service, the preload and the renderer cannot disagree. No sync logic was written twice |
| The contract | The channels are **additive**; the pinned count moved 542 → 550 with the reason recorded in the guard and in D172. No existing channel, column or setting key was renamed |

### 8.5 The gaps (unchanged by this slice)

Everything in §5 still holds — the web parity made the foundation **reachable
and proven**, not complete:

- **No live sync** — no server client, no scheduler, no authentication, no
  clock handshake. The queue only fills up.
- **No sales and no stock movements** in the applier — they need the manual
  merge UI.
- **No sync screen** — the owner still has no page; the surface is for the
  client and the tests.
- **No conflict report screen** — the applier returns the reasons in `errors`,
  nothing lists them.
- **A skipped operation is never acknowledged** and **a refused operation is
  never retried** — both need a server-side rule before a real sync runs.
- **No branches** in the sync model.

### 8.6 The files

```
A  src/main/ipc/sync.ts                    (the eight channels — the Phase L folder pattern)
A  scripts/test_syncIpc.cjs                (the permanent guard — 56 checks)
M  src/main/ipc.ts                         (registerSyncIpc())
M  src/preload/preload.ts                  (the window.api.sync bridge)
M  src/shared/types.ts                     (SyncOperation + SyncApplyResult + the PosBridge.sync namespace)
M  src/main/services/sync.ts               (the two shapes now come from shared/types.ts — one definition)
M  scripts/test_ipcFeatureFolders.cjs      (542 → 550, with the reason)
M  package.json                            (test:syncIpc)
M  cloud/scripts/run-tests.mjs             (23 new sync assertions; the Phase J DEBUG line removed)
M  cloud/scripts/web-smoke-main.cjs        (the browser asserts the sync channels)
M  docs/DECISIONS.md                       (D172, D173)
M  docs/FINAL_REPORT.md                    (the parity rows for D → K)
```
