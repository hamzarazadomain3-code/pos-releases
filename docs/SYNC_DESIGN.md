# Cloud Sync — the design (Phase K)

**Status:** the foundation only. The sync is **OFF by default** and there is **no
live two-way sync** in this phase — no scheduler, no server client, no
authentication, no network call. What exists is the part that can be built and
proven safely: the id strategy, the offline queue, the conflict rules and an
idempotent applier.

**The switch:** `sync_enabled` in `admin_settings` (seeded **false** by
migration 104). While it is off:

- no write path queues anything (`recordOutbound()` is a no-op),
- `applySync()` refuses the whole batch,
- no network call is ever made.

A shop that never touches the sync has an untouched database.

---

## 1. The decisions

| Topic | Decision |
|-------|----------|
| **Conflict resolution** | **Last-writer-wins per entity.** Each row is compared on its own — a product changed here and a product changed there never fight over one row. The newer change wins; on an exact tie the local copy is kept (re-writing the same row would only churn the queue). |
| **Manual merge** | **Sales and stock movements are never merged automatically.** A sale carries lines, money and a drawer; a stock movement moves the stock. Overwriting one silently would lose money or stock, so the sync leaves them for the owner (the manual merge UI — **not built yet**, see §6). |
| **Offline queue** | An **append-only `sync_log` table** (`entity`, `entity_id` (the pk), `op`, `payload`, `created_at`) plus `op_id`, `direction`, `client_id`, `server_time` and `applied_at`. Nothing is ever updated in place except the `applied_at` stamp of a row that left the queue. |
| **Id strategy** | **UUIDv7** (48-bit millisecond timestamp + random) for everything the sync creates: the operation ids (the idempotency keys) and the `sync_uuid` of every synced row. The timestamp is IN the id, so an id sorts in creation order and the server can tell which side is older without trusting any clock. |
| **Clock skew** | The **server is the time authority**. The client stores its offset from the server (`sync_clock_offset_ms`) and every comparison is made in the server's clock, so a shop with a wrong clock still merges correctly. |
| **What syncs** | **Products, stock movements, sales, customers/udhaar and purchase orders.** This phase applies the first three entity kinds (products, customers, purchase orders); sales and stock movements are designed for but **not applied yet** — they need the manual merge UI. |
| **What does NOT sync** | **Settings, logs, the audit trail and the employees** — they are branch-local. A shop's own settings, its activity log and its users stay on its own till. |

---

## 2. The queue (`sync_log`)

Migration 104 creates the table. One row = one operation.

| Column | Meaning |
|--------|---------|
| `id` | The queue's order (the autoincrement). The operations leave the queue oldest-first. |
| `op_id` | The **UUIDv7** of the operation — the **idempotency key**. UNIQUE. |
| `direction` | `out` = the shop made it (it is waiting to be sent); `in` = it came from the server and was applied. |
| `entity` | `product`, `customer`, `purchase_order`, … |
| `entity_id` | The entity's id (or its uuid). |
| `op` | `upsert` or `delete`. |
| `payload` | The JSON snapshot — **the master fields only** (see §4). |
| `client_id` | The device that wrote it (`device_uuid`). |
| `created_at` | The local timestamp — the queue's order and the local "last writer" stamp. |
| `server_time` | The **server's** timestamp — the time authority. |
| `applied_at` | Set when the operation left the queue (`out`) or was applied (`in`). |

**The write paths that queue** (Phase K): a product created or changed, a
customer created, a purchase order created. The hooks are one line each, and
the payload is only built when the operation is really queued — so the hot
paths pay nothing while the sync is off.

**Every new row gets its `sync_uuid`**, even while the sync is off, so the rows
are ready the day the owner switches it on.

---

## 3. The applier — `applySync(operations[])`

```ts
applySync(operations: SyncOperation[]): { applied, skipped, failed, errors }
```

**Idempotent.** An operation whose `op_id` is already in `sync_log` is
**skipped**. Running the same batch twice changes nothing the second time —
that is what the UNIQUE `op_id` buys.

**Atomic.** The whole batch is **one transaction**. A database error (a
constraint, a broken row) rolls the **whole batch** back — the shop never sees
half a batch. A *soft* refusal (an unknown entity, an operation that carries
nothing writable, a row with history that must not be deleted) is reported and
the rest of the batch still goes through.

**Safe by allow-list.** A payload can only write the columns the entity
declares. The stock (`stock_qty`), the customer ledger balance and everything
else that is **derived** never travels with an entity — a synced product can
never overwrite the shop's stock.

**Conflicts are decided before the write.** The local side's stamp (the row's
`updated_at`, or the newest queued operation for it — whichever is later) is
compared with the remote side's `server_time` **in the server's clock**:

- the remote is newer → the remote is applied,
- the local is newer → the operation is **skipped** (the local copy was kept),
- the entity is a sale or a stock movement → the operation is **skipped** and
  reported: it needs a human.

---

## 4. What a payload may carry

| Entity | The table | The columns that travel |
|--------|-----------|--------------------------|
| `product` | `products` | `name`, `sku`, `barcode`, `sale_price`, `wholesale_price`, `cost_price`, `category_id`, `unit_id`, `tax_rate`, `tax_group_id`, `active`, `shelf_location`, `low_stock_threshold`, `expiry_date`, `sync_uuid` — **never** `stock_qty` (the stock comes from the stock movements) |
| `customer` | `customers` | `name`, `phone`, `address`, `sync_uuid` — **never** `balance` (it comes from the ledger) |
| `purchase_order` | `purchase_orders` | `supplier_id`, `status`, `total_amount`, `expected_date`, `notes`, `sync_uuid` |

A delete is applied only to a row **without history**: a product that was
sold or moved, a customer with a ledger, or a purchase order that was received
is never deleted by a sync (the operation is refused and reported).

---

## 5. What is NOT in this phase

- **No live sync.** Nothing is sent anywhere; there is no server client, no
  scheduler and no authentication. The queue only fills up.
- **No sales and no stock movements.** They are designed for (§1) but the
  applier does not write them — they need the manual merge UI.
- **No manual merge UI.** The conflict rules *detect* a manual case and skip
  it; nothing shows it to the owner yet.
- **No udhaar ledger.** A customer's balance and their transactions stay
  branch-local for now.
- **No conflict report screen.** The applier returns the reasons in
  `errors`, but there is no page that lists them.
- **A skipped operation is never acknowledged.** When the local copy wins the
  conflict, the operation is *not* written to `sync_log` — so the peer has no
  way to learn that the conflict was settled and would send it again. The
  server needs an ack channel (and a rule for what "settled" means) before a
  real sync can run.
- **A refused operation is never retried either.** The soft refusals (an
  unknown entity, nothing writable, a row with history) are reported in
  `errors` and dropped — the peer would send them again forever. A real sync
  needs a dead-letter rule and a way for the owner to fix and resend.
- **No branches.** `multi_branch` exists in the app, but the sync does not
  model a branch yet (the `sync_uuid` is the future branch-safe key).

---

## 6. What remains before a real sync can run

1. **The manual merge UI** — the sales and the stock movements that the
   applier skips have to be shown to the owner, side by side, with the money
   and the quantities.
2. **The scheduler** — a background job that takes the queue, sends it, marks
   the rows and pulls the other side's operations.
3. **The server client** — the HTTPS endpoint, the request/response shape, the
   batch size and the retry/back-off. The queue is the contract for it: the
   operations go out oldest-first, exactly as they were written.
4. **Authentication** — who may sync which shop, and how the shop is
   authorised. The `device_uuid` is already recorded as the `client_id`, but
   it is an identifier, not a credential.
5. **The clock handshake** — one call to the server for the time, and the
   offset stored in `sync_clock_offset_ms`. Without it, every comparison uses
   the local clock.
6. **Monitoring** — how much is queued, how long the oldest operation has been
   waiting, how many operations were refused and why. The counters are in
   `syncStatus()`; the screen is not built.
7. **The remaining write paths** — the sales, the stock movements, the udhaar
   ledger and the purchase-order receipts.
8. **The conflict report** — the refused and the skipped operations, listed
   for the owner.
9. **The stale outbound operation.** When a newer remote operation overwrites
   a local row, the local operation that is still sitting in the queue is
   **not** dropped — the queue is append-only. The server therefore has to
   apply the same last-writer-wins rule when it merges the two streams (it
   has both stamps), or the queue needs a "superseded" flag. Neither is built
   here.

---

## 7. The code

| File | What it is |
|------|------------|
| `migrations/104_sync_log.js` | The `sync_log` table, the `sync_uuid` columns, the settings (`sync_enabled` = false). |
| `src/shared/uuidv7.ts` | The **ONE** id generator: `uuidv7()` (pure, injectable) and `newUuid()` (monotonic inside a millisecond). |
| `src/shared/syncConflict.ts` | The **ONE** conflict rule: `resolveConflict()`, the clock offset helpers, the manual-merge list. Pure, so it is unit-tested without a database. |
| `src/main/services/sync.ts` | The service: the switch, the queue (`recordOutbound`, `pendingOperations`, `markSent`), the applier (`applySync`) and `syncStatus()`. |
| `scripts/test_sync.cjs` | The suite (70 checks): the id strategy, the conflict rules, the switch, the queue, the idempotency, the atomicity and the conflict decision in the applier. |
| `scripts/test_migration104.cjs` | The migration suite (7 checks): the table, the unique `op_id`, the nullable uuid columns, the settings, the idempotency. |
