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
