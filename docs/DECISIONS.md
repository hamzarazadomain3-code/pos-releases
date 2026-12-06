# DECISIONS — Phase 0 (master-prompt run)

One entry per judgement call. Newest last. The master prompt's rule 2 requires
ambiguity to be decided here instead of guessed in code.

## D1 — Baseline is v2.32.0, not v2.22.0

The prompt says the app shows 2.22.0. The tree is **2.32.0** and
`PROGRESS.md` / `REPORT.md` record the runs that got it there. Treating the
older number as the baseline would mean re-implementing shipped work and
re-breaking it. **Decision:** the prompt's Phase 0 table is the spec; each item
is checked against the real code and only the missing part is built.

## D2 — One plan, one ledger, one report per phase

- `docs/PLAN.md` — architecture map, status matrix, order of work (this run).
- `PROGRESS.md` — the existing run ledger (kept, one row per shipped item).
- `REPORT.md` — the existing long-form reports (kept).
- `docs/PHASE0_REPORT.md` — written at the end of Phase 0 with real outputs.
- `CHANGELOG.md` — created in this run; one line per fixed item.

## D3 — Money stays REAL in Phase 0 (documented debt)

The schema stores money as SQLite `REAL` (`sale_items.unit_price`,
`line_total`, `sales.total_amount`, …) across 90 migrations and a live shop's
data. Converting every column to integer paisa is a data migration with
rounding decisions per column, and a mistake would change historical bills.
**Decision:** Phase 0 keeps the storage format, centralises rounding at the
existing computation points, and never introduces a new float-only money path.
A full paisa migration is deferred to its own phase with a populated-copy test
and a backup; it is listed as debt in `PLAN.md`.

## D4 — Mojibake is fixed at the source first

`reports.ts` and `Inventory.tsx` contain literal `â€"` / `â€¢` sequences (real
mojibake, confirmed by code points, not a console artefact). **Decision:** fix
the source strings to real UTF-8, add a permanent scan test, and only then
inspect stored DB text. A DB repair, if needed, gets a backup + an idempotent
migration that matches exact mojibake sequences — never a blanket re-encode.

## D5 — Item 0.1 needs no code change

The `si.price` → `si.unit_price` fix (A6) is already in the tree, with a
regression assertion in `scripts/test_audit_fixes.js`. **Decision:** do not
touch the working queries; verify them (done: `test:audit` 48/48,
`test_inventoryReports` 12/12) and record the remaining proof gap honestly —
no Electron test clicks every Reports tab yet.

## D6 — Test harness conventions

- Electron UI suites: real built renderer, `POS_DB_PATH` throwaway DB,
  `app.getAppPath()` pinned to the project root; PowerShell may report exit 1
  because of Electron's stderr banner — trust `$LASTEXITCODE` / the
  `ALL PASSED` line.
- Pure suites import `dist/shared/*` or `dist/main/services/*` after
  `npm run build:main`.
- Proofs: `E:\temp\proof\p0_<item>_*.txt`; a claim without a saved output is
  not DONE.

## D7 — Secrets

Secrets (SMTP password, API keys) must be masked in every view and log, and
encrypted with Electron `safeStorage` in the main process. The currently
exposed Gmail app password cannot be un-leaked by code: the owner must rotate
it (a CHANGELOG/owner note will say so without printing the value). No secret
is ever printed by tests or scripts.

## D8 — No new dependencies

Phase 0 uses what the repo already has (React, Vite, node:sqlite, pdfkit,
xlsx, bwip-js, qrcode, nodemailer, i18next). A new dependency needs a written
reason here first.

## D9 — IPC error wrapper shape (for 0.2)

The 383 handlers have mixed success shapes and callers depend on them.
**Decision:** do not change any success return value. Wrap handler
registration so a *thrown* error is logged in full to the main-process log
file, and reaches the renderer as a friendly, translated message plus a short
error id (e.g. `R-3F2A`) that the log can be searched by. Validation messages
that handlers already return deliberately (e.g. `{ ok:false, message }`) are
kept as they are.

## D10 — One business day, one display conversion

Timestamps are stored in UTC (existing convention). “Today” comes only from
`resolveBusinessRange()` (`src/shared/salesHistory.ts`) using the
`clock_timezone` setting (default `Asia/Karachi`). Display conversion happens
once, in the renderer's date/time formatter; a new `new Date(...).toISOString()`
slice for a user-facing date is forbidden.

## D11 — The IPC error id carries the time and a random suffix (0.2)

The prompt asks for a short id the owner can quote. A four-hex id alone repeats
across a busy day, so the id is `E-YYMMDDHHMMSS-XXXX` (time + 4 random hex).
The full stack (with the secret values scrubbed) goes to the main-process log
file; the renderer only ever gets the friendly bilingual message and the id.

## D12 — The credential vault covers exactly five keys (0.15)

The scope is the credentials that sit in `admin_settings` as plain text:
`email_smtp_pass`, `sms_api_key`, `sms_api_secret`, `whatsapp_api_token`,
`whatsapp_token`. The assistant's own API key and the licence key have their
own flows (provider settings / the licence file) and are **not** part of this
vault. The value is stored as `enc:v1:<base64>` — the OS key store does the
work, so a copied database file is useless without the shop's Windows user.

Two fallbacks are deliberate:

- **No key store** (a rare box without a keyring): the value is stored as it
  is and one warning is logged. Blocking the shop from saving its SMTP
  password would be worse than the risk; Windows always has DPAPI.
- **A value that cannot be decrypted** (another machine, another user, a
  corrupt blob): it reads as empty, never as the cipher text, so the shop is
  told to re-enter the password instead of sending garbage to the provider.

A legacy plain-text value still works and is migrated in place on its first
read, so no shop has to re-enter anything.

## D13 — The password policy is enforced in ONE place (0.15)

The policy was already stored and read, but only the LENGTH was enforced.
**Decision:** the rules live in the pure `src/shared/passwordPolicy.ts` and
every user write (create + update) goes through it. A PIN is **not** a
password: the cashier's 4-digit PIN stays 4 digits (the complexity rules and
the length rule are skipped for it; the separate 4-10 digit rule still
applies).

## D14 — A modal is above the assistant drawer (0.14)

The assistant drawer (`.assistant-panel`, z-index 60) used to sit above the
modal overlay (50): the drawer covered the dialog's right edge and the
**docked (minimized) card disappeared behind it**, so the cashier could not
bring the dialog back. **Decision:** the modal overlay moves to z-index 70 —
above the drawer, below the auto-lock overlay (100) and the mobile sidebar
(1000), so a dialog is still modal and the docked card is always reachable.

## D15 — The PO supplier dropdown asks before it re-labels an order (0.14)

Changing the supplier of an order that already has lines used to re-label the
whole order silently (the items added for supplier A were created against
supplier B). Nothing was lost, but the order was wrong. **Decision:** the
dropdown never throws the owner's work away — the order is held back and the
owner chooses one of three explicit outcomes: keep the items for the new
supplier, go back to the old supplier, or remove the items. The order cannot
be created (nor drafted) until that question is settled.

## D16 — The same product is merged, never shown twice (0.14)

Two paths could put one product on two rows: the cart's Undo (it re-inserted
the removed line blindly) and the PO modal's per-row product cell. **Decision:**
both MERGE the quantity into the row that keeps the product instead of adding a
twin — the same rule the PO modal already applied at save time (with a prompt).
The cart's normal "add the same product again" path is unchanged: it already
increases the quantity of the existing row.

---

# Phase 1 — the product / inventory data model

## D17 — "Expired" means BEFORE today, and there is ONE rule (1.5)

The expiry question was answered in four places with two different answers: the
sale, Billing and the held-bill list used `date < today` (a product expiring
today was sellable) while the inventory report used `days_until_expiry <= 0`
(a product expiring today was EXPIRED). **Decision:** the rule lives in
`src/shared/expiry.ts` and nowhere else.

**THE RULE:** a date is expired when it is **before** today. A date that falls
on today is still sellable — the shop sells through the expiry date and it
becomes expired at midnight. A missing or unreadable date is **never** expired
(we never block a sale on a value we do not understand); an unambiguous
`DD/MM/YYYY` date is understood, an ambiguous `03/05/2026` is not.

## D18 — An expired BATCH is not sellable, but a manager may still sell it (1.6)

The sale only ever looked at the product's own expiry date, so a batch that was
past its expiry could leave the shelf silently, and a product whose product
level date was past was blocked even when a fresh batch was sitting there.
**Decision:** the batch that would actually be consumed decides. FIFO **skips**
the expired batches; if the fresh stock cannot cover the line and expired stock
is all that is left, the line is blocked as expired. The existing manager
override (PIN + reason + an activity-log row) still applies — and an approved
expired line is sold from the expired batch, exactly as the manager asked.

## D19 — The FIFO deduction is all-or-nothing (1.1)

`deductStockFIFO()` wrote `batch.quantity -= take` for every batch it touched
and only then checked whether it had enough. The error was thrown with the
batches already short, and `adjustStock()` has no transaction of its own — so a
refused manual adjustment silently destroyed batch stock while the product
stock and the ledger stayed untouched. **Decision:** the deduction is atomic.
The batches are given back before the error is thrown, and the manual
adjustment runs inside a **SAVEPOINT** (not `BEGIN` — the caller may already
own a transaction, the udhaar write-off does).

## D20 — The stock ledger records WHO and WHERE (1.8)

`recordMovement()` could not write `user_id` or `branch_id` at all, so every
sale, purchase, return, void, audit correction and manual adjustment was an
anonymous line and the branch columns were dead. **Decision:** the ONE writer
of `stock_movements` takes the user and the branch, and every caller passes
them. The branch is read from the `current_branch_id` setting (the same one
the branches screen writes) — the stock ledger never depends on the branches
service, which would be an import cycle.

## D21 — One unit-conversion rule, and the stock is in BASE units (1.12)

The conversion lived in `purchaseCalc.ts` and rounded to FOUR decimals while
the stock itself rounds to THREE, so a batch quantity and `products.stock_qty`
could drift apart by 0.0001. **Decision:** `src/shared/units.ts` owns the rule
(`baseQty = qty × quantity_in_base_units`, `costPerBase = cost ÷ factor`, the
quantity rounded to the app's 3-decimal stock precision). A missing or zero
factor means **1**, never zero.

The purchase import is part of the same rule: the wizard resolves the file's
`unit` column against the product's own units and sends the factor, so
"2 box" of a 12-piece box puts **24 pieces** on the shelf (and the undo takes
all 24 off again — it used to take off 2). An unknown unit name is never
guessed: the line stays in base units.

## D22 — The purchase line snapshot is COMPLETE (1.10 / 1.11)

`purchase_items` carries both a modern pair (`batch_no`, `received_qty`) and a
legacy pair (`batch_number`, `quantity_received`), and the canonical purchase
wrote only the modern one — so the purchase-expiry alert (which reads the
legacy pair) never saw a normal purchase. The same insert also dropped
`unit_name` and `total_cost`. **Decision:** the canonical purchase writes
**both** pairs plus the unit and the line total, and the reports read the
columns that actually exist (`COALESCE(received_qty, quantity_received, 0)`).
The two broken report queries (they selected `pi.quantity_ordered`, a column
that has never existed) are fixed and now covered by a permanent test.

---

# Phase 2 — the receipt designer + the template library

## D23 — the template library ships with NO default set

The receipt design itself is behind a safety switch (`receipt_design_enabled`
= `'false'`, migration 055), so an install that never opens the designer
prints byte-identical receipts. The **library** had to make the same promise:
the eight built-in templates are starting points, not shop designs, and
picking one of them for the shop is the owner's decision.
**Decision:** `defaultLibrary()` carries the built-ins and **no defaults at
all** (`defaults` is empty; the branch defaults are empty too). A missing
library therefore means "built-ins, none chosen" — never "the first built-in
wins by accident". `normalizeLibrary()` keeps that promise even against a
hand-edited file: a default that points at a missing template is dropped, and
a spoofed built-in id is ignored (the built-ins are canonical).

The resolution order is fixed and tested: **branch default → global default →
the applied design**. `resolveLibraryDefault()` returns `undefined` when
nothing is set, and the print path then uses the applied design — so a
library that was never touched changes nothing.

---

# Phase 3 — the purchase-order screen

## D24 — the purchase permission is the MANAGER rank, enforced in the service

`manage_purchases` and `can_import_purchase` exist in `RolesPermissions.tsx`
but nothing read them: the rule lived only in the sidebar
(`minRole: 'manager'`), so the IPC handlers were open to any signed-in user.
**Decision:** the service enforces **`can('manager')`** — the SAME rank the
sidebar already used for the Purchases page — on every mutating action
(create, receive, cancel, pay). The import keeps its own
`requireImportPermission()`.

Why the rank and not the flag: `auth.can()` is a role-rank helper over
`src/shared/roles.ts`; a per-permission flag would need a second mechanism
that no other service uses, and the two would drift. The gap this leaves is
named honestly in the report (a shop cannot yet say "the cashier may receive
but not create").

## D25 — a receipt is addressed to a LINE, never to a product

The old receipt aggregated the requested quantities into a
`Map<product_id, …>` and read that map for **every** line of the product, so
an order with two lines of the same product (two batches, two prices)
received the requested amount **twice**. **Decision:** the receipt is
addressed to `purchase_items.id` (`item_id`). The old `product_id` shape is
still accepted for the existing callers, but it is applied to the **first
outstanding line only** — never to every line of that product. A line may
legitimately be split by batch, so the duplicate-product rule stays a SCREEN
rule (the screen merges the lines for the owner); the service accepts them.

## D26 — one money rule: the service calls the screen's own `validatePo`

The screen had always refused a negative freight, a discount above 100 %, a
negative tax and a paid-now amount above the order total; the service
accepted all of them, so a direct IPC call could write an order the screen
would never create. **Decision:** the service calls the **same**
`validatePo()` from `src/shared/purchaseCalc.ts`, and the validator now
computes the totals itself when the caller does not pass them. The one error
the service ignores is `duplicate_product` (see D25).

The order of the two refusals matters and is fixed by the code: the money is
validated **before** the shift rule, so an order that is wrong in both ways
reports the money first — the same order the screen shows.

## D27 — the received counter: the NEW column wins, the LEGACY one fills in

`received_qty` (migration 064) and `quantity_received` (migration 024) are
the same number in two columns. Rows written before migration 064 carry the
truth only in the LEGACY column — and the new column exists and holds **0**,
not NULL — so a plain `COALESCE(received_qty, quantity_received)` read **0**
for them: the shop was told nothing had been received while the goods were on
the shelf. **Decision:** one SQL fragment owns the rule —
`RECEIVED_QTY_SQL` in `src/main/services/purchases.ts`: the NEW counter wins
whenever it holds a number; the legacy one fills in only when the new one is
still empty. Every read uses it. Migration `091` backfills the old rows in
place (idempotent, additive — it only fills an empty new counter, so it can
never lower a counter that is already right).

## D28 — a batch number IS a batch

The same batch number could land on two different rows (the number was built
from the product id + a timestamp), and a second receipt of the same batch
created a **twin** row instead of adding to the existing one.
**Decision:** `inventory.addToBatch()` owns the rule — a batch number
identifies ONE batch; adding to it adds the quantity to that row and never
creates a duplicate. The purchase receipt and the import both use it. The
batch number of a purchase line is unique **per line**.

## D29 — the import's undo is refused once the order has been received

The undo removed the imported stock and the purchase rows, with nothing
stopping it after the shop had already received the order — the stock left
the shelf while the goods were physically there, and the purchase row was
gone, so nothing could ever be received again. **Decision:** an undo of a
**received** order is refused and the owner is told why. An order that was
never received can still be undone exactly as before (the base-unit reversal
from Phase 1 is unchanged).

## D30 — the Purchases surface is bilingual, and the reason travels as a CODE

The Purchases screen, the PO modal and the import wizard were hard-coded
English — the one surface an Urdu shop could not read.
**Decision:** a new `purchases.*` namespace in **both** `i18n/en.json` and
`i18n/ur.json` (the same keys in both files, and the parity is a permanent
check). The validation reasons travel as the **error CODE**
(`VALIDATION_MESSAGE_KEYS`: code → i18n key), never as a sentence: the
renderer asks i18next for the sentence in the shop's language, and the main
process uses `VALIDATION_MESSAGES` (English), because an IPC error is a
technical message, not a screen.

## D31 — a purchase order carries the branch, and `updated_at` moves

`purchase_orders.branch_id` (migration 038) and `purchase_items.branch_id`
were never written, and the header's `updated_at` never moved.
**Decision:** the branch is read from the `current_branch_id` setting (the
same one the branches screen writes — the purchase service never depends on
the branches service, which would be an import cycle) and is written on the
header **and** on every line; the header's `updated_at` moves on every
write. The branch is still only **recorded** — the stock itself is still one
number per product (Phase 1 risk 1).

---

# Phase 4 — the printer pipeline

## D32 — the printer-resolution policy is ONE pure, exported rule

The decision "which printer, silently or with a dialog?" used to live in a
private function that read the shop's settings from the database. The rule
itself was correct; the problem was that **no test could reach it**, and it
is the one function that decides whether the receipt lands on the right
device. **Decision:** the policy is now a **pure exported function**
(`resolvePrintTarget(input, printMode)` in `printService.ts`) and the
database-reading wrapper is only glue. The policy is unchanged:

- a printer named in Settings → silent, to that printer;
- the explicit `DEFAULT_PRINTER` sentinel → silent, to the **Windows
  default**;
- `AUTO_PRINTER` ("ask every time") and "nothing configured" → the **OS
  dialog**.

The app **never** silently prints to the Windows default unless the owner
explicitly picked the "System default printer" option. A Windows default
that is a file-output printer (XPS, Print to PDF, OneNote) turns a silent
print into a save-file prompt; a default on a `nul:`-port software printer
makes the job vanish — which is what surfaced as random applications
opening on the till.

## D33 — the after-print behaviour is ONE rule, and it lives in the engine

"What happens after a successful print" lived inside
`printing.printSale()`. The drawer pulse and the "last printed sale" write
were therefore attached to **one call site**, not to the print — so the
preview window's Print button (which calls the engine directly) silently
skipped both. **Decision:** the whole after-print behaviour moved into the
**print engine** (`printService.ts`):

- `afterPrintActions(job, drawerKickEnabled)` — the pure rule;
- `runAfterPrint(job)` — the rule plus the two effects;
- `openCashDrawer()` — moved here from `printing.ts` (the drawer is wired
  into the receipt printer, so it is a print-pipeline concern) and
  re-exported from `printing.ts` so no caller changed.

The rule: a job that carries **no sale id** is not a customer receipt (an
invoice, a label, the test print, the calibration sheet) — it never records
a sale and it **never** pops the drawer. A job that carries a sale id
records it; the drawer pops only for a **fresh** receipt, never for a
reprint, and the caller can force it either way.

## D34 — the preview window's Print button behaves exactly like the direct print

The preview is built from the **same job** as the paper, so the document was
always right — but the two **side effects** were not, because the preview
called the engine while the direct print called the service. **Decision:**
the job itself says what it is (`saleId`, `duplicate`, `kickDrawer`), the
engine runs the one after-print rule (D33) whenever a print **succeeded**,
and the preview's protocol handler builds its job with `previewPrintJob()`
so it carries the sale id and the "this is a reprint" flag.

Consequence: printing from the preview now pops the drawer (for a fresh
receipt) and "Reprint last receipt" reprints the sale the cashier actually
printed — the same as the direct print.

## D35 — the preview toolbar's strings are sent by the renderer

The preview window is a plain `BrowserWindow` with **no preload**, and its
toolbar is injected by the **main process**, which cannot read the
renderer's i18n files. Every label was therefore an English literal.
**Decision:** the toolbar's strings are **placeholders**, and the **renderer
sends the translated strings with the request** (`PrintSaleOptions.labels`,
built by `src/renderer/src/utils/previewLabels.ts`). The main process keeps
the English strings as the **fallback**, so a caller that sends nothing
still gets a working toolbar.

The **window title** stays English ("Receipt preview"): it is pinned by the
spec and by the rule that it must be re-asserted *after* the document loads
(the document's own `<title>Receipt</title>` otherwise overwrites it).

## D36 — the printer surface is bilingual under a new `printing.*` namespace

`Settings.tsx` had no `useTranslation` at all, so the Printers & Paper and
Receipt Template panels — the one screen where an Urdu shop sets up its
printer — were English only. **Decision:** a new `printing.*` namespace in
**both** `i18n/en.json` and `i18n/ur.json` (the same keys in both files, and
the parity is a permanent check), covering the two panels and the preview
toolbar. The two paragraphs that carry **bold / italic** use `Trans`, so the
emphasis survives the translation instead of being flattened into the text.

The rest of the Settings page and the whole Receipt Designer screen are
still English. They are named surfaces, not accidents: the designer screen
has no i18n at all, and it is the next surface on the list.




## D37 - one rule for "which printer slot does this paper belong to?"

The audit found three places that decided "receipt printer or invoice
printer?" by hand, and each was wrong in a different way: the calibration
sheet always used the receipt printer (so an **A4** test page went to the
thermal printer), and the purchase-order path used `paper === 'a4' ? ...`
(so an **A5** order went to the thermal printer too). **Decision:** one
exported rule, `printerKeyForPaper(paper)` in `printService.ts` - a **ROLL**
(58/80mm) belongs to the **receipt** printer, a **SHEET** (A4/A5) to the
**invoice** printer. The purchase-order service uses the same idea through
its own `purchaseOrderPrinterKey()` (it lives in a different module, so it
cannot import the engine's helper without a cycle).

## D38 - an unknown paper is a controlled failure, never a crash

`PAPER_SPECS` has four keys (`thermal58` / `thermal80` / `a4` / `a5`), and
`'receipt'` is **not** one of them - yet the Settings screen passed
`'receipt'` to the test-page button, and the value was dereferenced blind.
**Decision:** the paper a calibration sheet uses is resolved by one function
(`resolveCalibrationPaper()`), which maps `'receipt'` to the receipt paper
the **shop** uses and falls back to it for anything unknown, so a bad key can
never reach `PAPER_SPECS`. `printCalibration()` additionally fails with a
**message** (`Unknown paper: ...`) instead of throwing.

## D39 - the label stock the shop configured IS the page that prints

The engine knows eight label sizes; the resolver accepted three and quietly
fell back to `38x25` for the rest, so the printed page did not match the
physical stock. **Decision:** the resolver accepts **every size in
`LABEL_SPECS`** and falls back to `38x25` only for a value the engine does
not know. The rule is exported so the permanent suite can pin it per size.

## D40 - the notes of a successful print are structured, not glued onto the message

The engine reported "the chosen layout does not fit your paper" by
appending it to the success message; the till screen only ever read the
**failure** messages, so the owner never saw it. **Decision:**
`PrintResult.warnings?: string[]` - the notes travel as **data**, the
message stays clean, and the renderer decides to show them. A preview whose
toolbar failed to inject is also reported as a **failure** now (the
injection is awaited and rejects), because a preview with no Print / PDF /
Close button is not a preview.

## D41 - the forced "set a new owner password" screen may not race the app shell

The screen is correct and must be above every dialog. The **race** was not:
the flag was fetched *after* `setUser()`, so for a frame the app was up
without the forced screen - and every UI suite that signs in with the
default password could lose that race (on a loaded machine one did, and
`test:ui` went 28/30). **Decision:** the app fetches the flag **and** the
landing page **before** `setUser()`, so the shell and the forced screen are
rendered in the **same commit**; and a suite that must clear the screen
**asks the service** (`window.api.auth.defaultPasswordActive()`) and waits
for the screen to really be gone instead of guessing from the DOM.

## D42 - every preview toolbar speaks the shop's language

D35 made the preview toolbar bilingual, but only for the two preview paths
that happened to be wired. **Decision:** the labels are plumbed through
**every** preview path (the receipt, the invoice, the labels, the purchase
order, the udhaar statement) - service, IPC channel, preload, shared type
and renderer call site each carry them - and the permanent suite checks
every call site, so a new preview cannot silently be English-only.
## D43 - a suite asks for the SHOP's business day, never the UTC day

The app resolves "today" through `currentBusinessDate(startHour, now,
timezone)` in `src/shared/salesHistory.ts` - the Phase 0 resolver. One of the
run's own suites did NOT: it used `new Date().toISOString().slice(0, 10)`,
which is the **UTC** day. Between midnight and 05:00 in Karachi the UTC day
is **yesterday**, so the suite compared the history of one day with the
dashboard of another and failed (88/89). **Decision:** every suite that needs
"today" asks the app's own resolver - `currentBusinessDate(0, new Date(),
getShopTimezone())` - never the raw UTC date. The lesson is recorded here
because it is a property of the **clock**, not of the code: a green battery
is only evidence for the hour it ran in.

## D44 - a suite's verdict comes from the suite's OWN output

The battery runner judged each suite with PowerShell's `-match`, which is
**case-insensitive**, against a loose alternation
(`[FAIL]|RESULT: FAIL|FAILED:|FAILURES`). Two **green** suites were
therefore reported as RED: `test:ipcError` (whose PASS line reads
"[PASS] internal: Error: UNIQUE constraint failed: users.username") and
`test:recovery` ("[PASS] lockout engages at 5 failures even for the
right answer"). Both printed their own success markers. **Decision:** the
verdict rule is **strict** - a failure must be a line that *starts* with
`[FAIL]`, or a `RESULT: FAIL` / `FAILED:` / `FAILURES: n>0` /
`N passed, M failed` summary line, all **case sensitive**; and a suite is
GREEN only when its **own** output carries a pass marker. The exit code alone
never decides (Electron's stderr banner makes Windows report a non-zero exit
for a green suite). The saved outputs are re-judged from the evidence rather
than re-run, and every line in every output that mentions a failure is read by
hand - the final 104 outputs: 57 such lines, 0 in a strict failure shape.

## D45 - the Worker shim must export every value import the desktop takes from 'electron'

The Cloudflare Worker bundles the **real** desktop `src/main/ipc.ts`, so
'electron' is aliased to `cloud/src/shims/electron-server.ts`. A missing
export there breaks the **whole bundle** - Phase 0's credential vault
(`safeStorage`) killed the deploy, and no test suite could see it because
nothing built the Worker. **Decision:** the shim must cover the desktop's whole
electron surface (`safeStorage`: no key store on a Worker, so a credential
is stored as plain text and a value encrypted on the desktop reads as empty;
`powerMonitor`: no power events on a Worker), and
`npm run test:cloudShim` is the permanent guard - it compares every
**value** import (a `import type` is erased and needs nothing) with the
shim's exports and then runs the **real** cloud build and insists the bundle
is produced. A suite that does not build the thing you deploy cannot protect
it.

## D46 - reuse the existing product/supplier columns (Phase B)

The Phase B sketch named `products.min_stock` / `products.preferred_supplier_id`.
The live schema already has `products.min_stock_level`,
`products.reorder_qty` and `products.last_supplier_id`, and the purchase service
already reads them. **Decision:** reuse those three and add only
`products.lead_time_days` + `suppliers.lead_time_days`. Two columns for one
answer is how a shop ends up with a product that is "low" on one screen and
"fine" on the next.

## D47 - lead time resolution is product -> supplier -> shop default

Both new columns default to **NULL**, not 7. A hard default in the column would
freeze today's fallback and ignore the owner's `reorder_default_lead_days`
setting. **Decision:** `listReorderSuggestions()` resolves a product's own lead
time first, then its supplier's, then the setting. `0` is a real value ("same
day") and is not treated as missing.

## D48 - a reorder confirmation creates DRAFT purchase orders

The suggestions are a proposal, not a commitment. **Decision:** the page creates
one draft PO per supplier through the existing `createPurchaseOrder()`; the
owner reviews it on Purchases before sending. Drafts store `total_amount = 0`
until they are sent - that is the existing purchase rule, not a reorder bug.
Duplicate product lines in the selection are merged before the PO is written.
Products with no supplier are skipped with a `no_supplier` reason; they are not
silently attached to an arbitrary supplier.

## D49 - reorder suggestions are shop-wide in this phase

Sales and open purchase orders are **not** filtered by branch/warehouse. The
single-shop default is correct; a multi-branch shop would see another branch's
open orders reduce its suggestions. **Decision:** ship shop-wide now and record
the limitation in `docs/PHASE_B_REPORT.md`; per-branch scoping gets its own
change with a branch-aware test, not a silent guess.

## D50 - pack rounding uses the largest non-base purchase unit

The product's `product_units` rows are the shop's own packaging. **Decision:**
round UP to the largest non-base unit with `quantity_in_base_units > 1`; when a
product has no such unit, ceil to a whole base unit. The stock stays in base
units, so the suggestion and the stock can never disagree.

---

# Phase C — Keyboard-First Billing + Shortcut Overlay

## D51 - F7/F8/F9 kept as-is

Existing `billing_repeat` (F7), `billing_express` (F8), `billing_hold` (F9) are
tested and shipped. The roadmap proposed F7=quick-sale / F8=hold / F9=discount
but moving them would break existing user muscle memory and the 93/93 keyboard
suite. **Decision:** keep the shipped keys; add new actions on free combos.

## D52 - `billing_quick_sale` = F10, `billing_discount` = Alt+D

Both combos were free on Billing. They are admin-assignable (`dbBacked: true`)
and seeded via migration 097. Owner can remap in Admin → Shortcut Keys.

## D53 - `customer_search` gains F3 as second default

Added via `altKeys: ['F3']` in the registry (no DB row needed). The registry
now resolves `customer_search` to `['F6', 'F3']` when no admin binding exists.

## D54 - Disable = empty binding

An inactive admin row is carried to the renderer as `''`; `resolveCombos()`
returns `[]` for an empty primary key, which also suppresses the action's
`altKeys`. This is a true disable — the combo is dead, not just falling back
to the registry default.

## D55 - `resetShortcuts()` upserts

`INSERT OR IGNORE` + `UPDATE` so a newer version's default actions appear on
old installs without a full reset. An owner's custom binding is restored to the
default, and a missing action row is created with its registry default.

## D56 - Overlay scope fallback

`KeyboardHelp` merges page-declared scope shortcuts with
`actionsForScreen(screen)` registry rows (excluding `global`), deduplicated by
action ID. This gives Billing (which registers no scope) a complete F1 list.

## D57 - Urdu labels live on registry actions

`ShortcutActionDef.labelUr` is the single source of truth; English remains the
fallback. No parallel Urdu map needed.

## D58 - F1 search is client-side only

The overlay filters the already-rendered three sections in real time; no IPC,
no server round-trip.

## D59 - No branch/warehouse scoping for new Billing shortcuts

They are shop-wide like the existing Billing keys. Per-branch scoping would
need a branch-aware test and is a separate change.

## D60 - Automatic backup settings live in `settings`, legacy keys are fallbacks

`backup_enabled`, `backup_time`, `backup_retention_daily`, `backup_retention_weekly`,
`backup_encrypt`, `backup_usb_path` and `backup_cloud_enabled` are new `settings`
rows. `backup_enabled`/`backup_time` are deliberately **not seeded**, so an
existing install keeps honouring `admin_settings.auto_backup_enabled` /
`backup_time`. `backup_cloud_enabled` is not seeded either: an existing
`cloud_backup_folder` keeps the pre-Phase-D mirror-on behaviour until the owner
turns it off. No existing key is renamed or removed.

## D61 - Daily retention defaults to the legacy 30 days, not 7

Migration 098 seeds `backup_retention_daily` from the legacy
`admin_settings.backup_retention_days` when it exists, else 30. Seeding 7 would
have silently pruned 23 days of an upgrading shop's backups on the first run.
Weekly retention is a new concept and defaults to 4.

## D62 - Backup encryption is AES-256-GCM with the passphrase in the vault

The file layout is `iv(12) || ciphertext || tag(16)`, key =
`scryptSync(passphrase, 'rokar-backup-salt', 32)`. The passphrase is stored via
`secretVault` under `backup_passphrase` (never in `settings` plaintext). The
fixed salt is acceptable here because scrypt's cost is the protection and the
file is local; a random salt would have to be stored in the file, which the
in-place restore path does not need.

## D63 - Encryption without a passphrase fails the backup

If `backup_encrypt` is on and no passphrase is set, `runLocalBackup()` throws
**before** copying the database. The UI says encryption is on, so writing a
plaintext file and calling it encrypted would be a lie (and a data-loss trap).
The dashboard/Settings surface the error; the scheduler logs `backup_failed`.

## D64 - Encrypted backups are restorable from the same dialog

`restoreBackup()` detects a non-SQLite file, decrypts it with the vault
passphrase to a temp file, validates it with `PRAGMA integrity_check`, and only
then swaps the database. The Restore dialog now lists `.enc` files. Without
this, turning encryption on would make every backup a dead end.

## D65 - Retention keeps the union of the daily and weekly windows

Keep every file from the newest N distinct days **and** the newest file from
each of the newest M distinct weeks. Only `pos-YYYYMMDD-HHMMSS.db` and
`.db.enc` are candidates; any other file in the folder is never touched. The
old "prune weekly beyond M" loop could delete a backup the daily window still
wanted when `retentionWeekly < retentionDaily / 7`.

## D66 - Restore creates a pre-restore safety copy and is audited

Before closing the live DB, `restoreBackup()` copies it to
`<userData>/pre-restore-backups/pos-pre-restore-*.db` and verifies the copy
with `integrity_check`; if that fails, the restore is cancelled while the live
DB is still open. The IPC handler logs `backup_restored` /
`backup_restore_failed`. There is no app-version gate yet (a backup from a
newer schema is not explicitly refused; migrations only move forward) — this
is a documented gap, not a silent behaviour.

## D67 - One scheduler; every completed backup is audited in `runBackup()`

`startBackupScheduler()` in `backup.ts` owns the timer; the old `main.ts`
`scheduleDailyAt` backup block is gone. The startup catch-up now checks
`readSchedule().enabled`, so turning automatic backup off really turns it off.
`logActivity('backup_completed', …)` sits in `runBackup()` so the scheduled
run, the dashboard button, Settings → Backup Now and startup all log exactly
once. Callers log `backup_failed`; logging never masks a backup failure.

## D68 - Backup status is readable by any signed-in role

`backup:getStatus` (timestamps + `passphraseSet`) is read-only and feeds the
dashboard banner for cashiers too. The schedule, passphrase, run-now and
restore channels remain owner-only. No new role was introduced.

## D69 - The dashboard banner is shop-wide; Backup Now is owner-only

The banner links to Settings → Backup and shows green/red at the 48-hour
boundary. The **Backup Now** button is rendered only for the owner because
`backup:runNow` is owner-gated. Backup settings are not branch-scoped: the
database is one file, so per-branch schedules would be meaningless.

---

# Phase E — Dashboard upgrade (D70–D82)

## D70 - The dashboard gets ONE payload, not a dozen IPC round-trips

`dashboardMetrics.ts` (new, main process) composes the EXISTING services —
`reports.getDailyStats`, `profitability.getRangeProfitability`,
`cashDrawer.getCurrentDrawer`/`getBreakdown`, `udhaar.getUdhaarAging`,
`reports.listExpenses`, `reports.listExpiringSoon`, `inventory.listLowStock`,
`backup.getBackupStatus` — into a single `DashboardMetrics` object. The
renderer asks for it once (`dashboard:metrics`).

**Why:** the old dashboard fired ~12 IPC calls, several of which pulled whole
tables into memory. One payload is one round-trip, one consistent snapshot and
one place where the numbers come from.

**No new permission** was introduced: the payload is read-only and every role
that could open the old dashboard can open the new one. `dashboard:metrics` is
registered next to the other read-only report handlers.

## D71 - The date range is Today / 7d / 30d / Custom, and it replaces the old period buttons

`resolveDashboardRange()` (pure, `src/shared/dashboardMath.ts`) resolves the
selected range AND the previous period: `today` = the business day, `7d`/`30d`
end today, `custom` uses the owner's own dates. The previous period is always
the same number of days immediately BEFORE the range, so the % change compares
like with like.

The old "Today / This Week / This Month" buttons are **replaced**, not kept
alongside: two period controls on one screen would be confusing, and the old
"week" meant "since Monday" while the new "7d" means "the last 7 days". The
older KPI cards and the charts now use the same range, so the whole page
agrees. "This Month" has no equivalent button (the Custom range covers it).

The dashboard's charts switch between the hourly and the daily trend by
whether the range is a single day — the same rule as before, just driven by
the range instead of by a separate period value.

## D72 - The % change is `null` when the previous period was zero

`percentChange(current, previous)` returns `null` for a zero base. The UI
shows "N/A" (English) / "دستیاب نہیں" (Urdu) — never `Infinity%` and never a
fake 100%. A rise is green, a fall is red, and **expenses and udhaar given are
inverted** (more expenses is not good news).

## D73 - The branch filter scopes what the data model can scope

`sales.branch_id` exists (migration 038) but the sale path never wrote it, so
every new sale had `branch_id = NULL` and a branch filter would have shown an
empty set.

**Decision:** the sale path now records the current branch
(`sales.ts` + `returns.ts` write `branch_id`), and migration 099 attributes the
older rows to the default branch — before multi-branch existed there was only
ONE branch, so that is the truth for those rows.

`expenses` and `customer_transactions` have **no** `branch_id` column, so the
expense, udhaar and stock cards stay shop-wide. The UI says so explicitly
instead of pretending to filter them. The branch selector only appears when the
`multi_branch` feature flag is enabled.

## D74 - One business-day clock, in one place

The business range used to be resolved privately inside `reports.ts`. The
profitability service needed the SAME range (otherwise the dashboard's "Sales"
card and its "Gross profit" card could cover different hours), so the
resolution moved to `src/main/services/businessRange.ts`
(`resolveShopBusinessRange`) and both services call it. `reports.ts` keeps its
private `reportRange` as a thin delegate, so nothing else changed.

`profitability.getRangeProfitability()` is the ONE per-product profit query
(the daily/weekly/monthly views already used it). For the dashboard it runs
with the business-day bounds (`datetime(created_at) >= … AND < …`) instead of
the historic calendar-day form, so it lines up with the report service.

## D75 - The top-products card is read out of the profit query

`reports.getTopProducts` and the profitability query group the sale lines by
product in exactly the same way. The dashboard therefore runs the profit
query ONCE and reads both cards out of that one result: the gross profit is
the sum, and the top five are the five rows with the biggest `units_sold`
(sorted in the main process, so only five rows cross the IPC boundary).

**Why:** the two queries joined the same 100k rows; running them twice was
the single biggest cost in the dashboard. The numbers are identical — the same
GROUP BY, the same fields.

**Consequence:** the dashboard's top-products card does NOT call
`reports.getTopProducts`. The service is untouched and still serves every
other caller (and the test suite pins that the two agree).

## D76 - The dashboard's indexes are EXPRESSION indexes, and some of them cover

The reports filter on `datetime(created_at)`, not on `created_at`, because the
stored timestamps come in two formats (`YYYY-MM-DD HH:MM:SSZ` and
`YYYY-MM-DDTHH:MM:SS.sssZ`). A plain index on the raw text cannot serve that
comparison, and a raw string comparison would be WRONG.

Migration 099 adds:
- `idx_sales_cover` `(status, datetime(created_at), total_amount, returned_amount)`
  — the dashboard's sales aggregate, answered straight from the index;
- `idx_sales_branch_cover` `(branch_id, status, datetime(created_at), total_amount, returned_amount)`
  — the same, scoped to one branch;
- `idx_sale_items_cover` `(sale_id, product_id, qty, unit_price, line_total)`
  — the sale lines, covered (it MUST include `unit_price`: the profit query
  reads it, and without it the query still fetched every line from the table);
- `idx_sales_created_dt` / `idx_sales_date` — the plain expression indexes;
- `idx_sale_items_sale`, `idx_payments_sale`, `idx_cust_tx_created` — the
  supporting joins;
- `idx_sales_shift` `(shift_id)` — the cash-drawer breakdown asked "what did
  this shift take?" six times, and without it each question was a full scan
  of every sale.

Every index is guarded by the table AND the columns it needs, so an unusual
schema cannot break the upgrade.

## D77 - The performance target is measured on a realistic database

The roadmap target is "under 300 ms on 100k sales rows". The suite seeds
100,000 bills **in date order** — exactly how a shop's database grows (every
bill is appended when it happens) — spread over the 60 days the dashboard
actually reads (the selected 30-day range and the 30-day period it is compared
with, so the % change is a real number — see D86).

This matters: when the same 100k rows are written in a shuffled date order
(a pattern no till produces), the random row lookups push the load to ~2.1 s.
Both numbers are recorded in the Phase E report — the benchmark is the
realistic one, the pathological one is disclosed.

## D78 - The dashboard card links hand the range to the report

Each card opens the report that produced it with the same range already
filled in (`utils/reportFilters.ts`, a one-shot store; the Reports page reads
it once when it mounts). A filter meant for another page is left alone, so a
stale hand-over can never hijack an unrelated screen.

The links go to the existing pages — Reports (sales / products / expenses /
profitability), Inventory, Udhaar, Shifts and Settings. No page was renamed
and no new page was created.

## D79 - The stock cards count the SERVICE's list, not a second query

The low-stock count is `inventory.listLowStock().length` and the expiring
counts are `reports.listExpiringSoon(30|60).length` — the same lists the
Inventory page and the alerts use, so the dashboard can never disagree with
them.

Note: `listExpiringSoon` caps its result at 50 rows, so the card is "50 or
fewer" for a shop with a very large expiring list (documented as a gap).

## D80 - The cash-in-drawer card is the open drawer's expected cash

`cashDrawer.getCurrentDrawer(shiftId)` + `getBreakdown(shiftId)` for the
current shift: opening cash + cash sales − refunds. With no shift open the
card says "No drawer open" instead of showing a zero that looks like a real
balance. The card has no % change — a drawer is a "right now" reading, not a
period total.

## D81 - The new dashboard text is English + Urdu, and the Urdu is verified by code point

`test:utf8` proves the bytes are valid UTF-8; it does NOT prove the text is
Urdu (a Malayalam character slipped into `ur.json` once before). The new
`dashboardCards` section therefore has its own check
(`test:dashboardCardsI18n`): every Urdu string must contain Arabic-script
characters, must contain NO Malayalam characters, and must keep the English
placeholders. 118 checks.

The 36 new keys live in their own top-level section in `en.json` and `ur.json`
(the file already carries two `dashboard` blocks — the new section avoids
touching them).

## D82 - The old "This Week" range was not kept as a second button

The old dashboard's "week" meant "since Monday" and its "month" meant "since
the 1st". Keeping them next to "Last 7 days" / "Last 30 days" would have
produced two different answers to the same question. The new buttons are
rolling windows (the ones a shop owner actually asks for: "what did I sell in
the last 7 days?") and the Custom range covers the calendar cases. The old
KPI cards now read the same range as the new cards.

## D83 - The legacy KPI cards read the new payload instead of pulling every sale into the renderer

The dashboard used to call `sales.list(from, to)` **twice** (once for the
returns, once for the cash) and `reports.getSalesAnalysis(from, to)` — which
fetches every sale and every payment row — only to add them up in JavaScript.
On a database with 100k bills that is megabytes over IPC and seconds of
waiting, for three numbers.

**Decision:** the legacy cards now read the same payload as the new cards.
The three numbers they need that the payload did not carry yet were added to
it (as two aggregate queries in the sales service — the owner of that table):
`getPeriodCashAndReturns()`.

**Consequence (a behaviour change, on purpose):**
- The **"Sale Return" card was permanently 0** — the list it filtered
  (`sales.list`) excludes the returned bills by definition, so the filter
  `status === 'returned'` never matched. It now shows the real total of the
  returned bills in the period.
- The **"Cash In" card** now shows the cash actually collected (the cash
  payment rows, minus the voided and returned bills). It used to show the
  WHOLE bill value of every cash-paid bill, so a bill paid half in cash and
  half by card showed its full value under "Cash In". The card's name now
  matches its number.

The "Cash Out" card and the "Expense" card show the same expenses total —
that was already true before this phase and was left alone.

## D84 - The whole dashboard is now bilingual, including the older KPI grid

The 16 older KPI cards, the two chart titles and the empty-state line were
hard-coded English. Phase E touches that grid (the cards now read the new
payload), so leaving half the dashboard in English only would have been a
half-finished phase for a shop that runs in Urdu. Every one of those strings
moved into a new `dashboardLegacy` section in `en.json` + `ur.json`, with the
period label as a `{{period}}` placeholder so the Urdu word order is right.

The page titles (`<h1>Dashboard</h1>`) stay English: **every** page in the app
does the same, and changing only this one would be inconsistent. That is a
documented, app-wide gap — not a Phase E one.

## D85 - The date fields use the shared calendar, never the browser's widget

The custom-range picker uses the shared `<DateInput>` (the app's themed
calendar) instead of a native `<input type="date">`. The audit suite
(`test:audit`) forbids the native widget in the renderer — it ignores the
shop's date format and the Urdu calendar — and the new code would have
tripped it.

## D86 - The performance target is measured twice: the cold start and the steady state

The suite measures the payload twice: the FIRST call after the seed (the cold
start — the page cache is still full of the rows the seed just wrote) and the
steady state (what every refresh after that costs).

On a database with 100,000 bills: **~258 ms steady state, ~298 ms cold
start** (the numbers move with the machine's load; they were 281 ms / 299 ms
on an idle machine). The roadmap's target is under 300 ms, and the steady
state meets it — but only just, because the profit query (the join over
`sale_items` + `products`) is 190 ms of the total and is at the floor for
SQLite on that shape.

**The 100,000 bills are spread over the 60 days the dashboard READS** — the
selected 30-day range and the 30-day period it is compared with — so the %
change is a real number and the previous period's queries really run. The
dashboard's work is proportional to the rows in the TWO periods it compares, so
this is the same 100k rows of work either way. (An earlier version of the
suite put all 100k rows inside the current range and left the previous period
empty: the same work, but the % change was always "N/A".)

The same 100,000 rows written in a SHUFFLED date order (a pattern no till
produces) push the load to ~2.1 s, because the date-ordered index then makes
100,000 random row lookups. The benchmark seeds the bills in date order,
exactly how a shop's database grows; the pathological number is recorded here
rather than hidden.

## D87 - The udhaar card follows the shop's business day, not the UTC day

The udhaar card sums `customer_transactions` — a table with a **timestamp**,
not a date. A calendar-day filter (`date(created_at)`) buckets the entries by
**UTC**, so a ledger entry written at 23:30 UTC lands on the UTC day while the
shop is still working on the previous local day. Every other card in the
dashboard uses the shop's business-day bounds, and a dashboard whose cards
disagree about which day they cover is worse than no dashboard (D74).

**Decision:** the udhaar card uses `resolveShopBusinessRange` — the same clock
as the sales and the profit cards — and the query filters on
`datetime(created_at)`. Migration 099's `idx_cust_tx_created` was changed to
index that same expression (an index on `date(created_at)` would not match the
query, and the suite's `EXPLAIN QUERY PLAN` check proves the index is used).

The **expenses** card is a different case: `expenses.expense_date` is a plain
DATE column (no time of day), so the calendar-day comparison there is the only
sensible one and it was left alone.

The udhaar module's own **customer statement** (`getUdhaarStatement`) keeps its
calendar-day convention — that is a different feature (a customer's own
statement of a date range), it predates this phase, and it was not touched.

---

## Phase F (HR-Lite + Error Boundaries + Logging) — 2026-12-02

### D88 — Migration number is 100
The roadmap sketch called this 097, but 098/099 were taken by Phases D/E, so the
next free number is 100.

### D89 — Entire HR page is owner-only
Roles are only cashier/manager/owner (no "accountant" exists). Every HR IPC
channel is guarded by `can('owner')`. Attendance/employees could later open to
managers; salaries must never be.

### D90 — Payroll month = calendar month; absence rule
`YYYY-MM`; absence deduction = `basic / daysInMonth × (absent + 0.5×half)`; `leave`
= paid leave (no deduction). Holiday calendar is out of scope.

### D91 — Salary structure items are an array with `type`
Each allowance/deduction is `{label, amount, type}`; `type: 'percent'` = % of
basic; `type: 'fixed'` = monthly amount. The roadmap's object map is not used
(no data exists yet).

### D92 — Payroll lifecycle: draft → locked → posted
- **draft** = computed, can be recalculated or deleted
- **locked** = frozen; owner can unlock (audited)
- **posted** = expense created; **never unlockable** (would orphan the expense)

### D93 — Advance recovery is oldest-first, partial, clamped
`recovered_amount` column (new in migration 100) supports multi-month recovery.
Allocation never takes more than the line's pre-advance capacity and never
makes a line negative.

### D94 — Commission pull uses the Commissions screen rule
`salesman_commissions` where `salesman_id = employee.user_id`, status
pending/approved, `date(created_at)` in the month. Same calendar-day rule the
Commissions screen uses.

### D95 — Posting creates one "Salaries" expense
Seeded by migration 100; dated last day of month; amount = total net.
`payroll_runs.expense_id` links back.

### D96 — Auto attendance on shift open/close
Fills `in_time`/`out_time`, creates a 'present' row if none exists. **A manual
status (absent/leave/half) is never overwritten.** The hook is wrapped in
try/catch + logError — it can never fail a shift open/close.

### D97 — Payslip print is main-process HTML (A4 + 80mm)
Built via `printService` preview; paper text is English like every other print;
preview toolbar labels are bilingual (from the renderer).

### D98 — Per-page error boundary `<PageBoundary key={page}>`
Wraps the page area in `App.tsx`. A crash on one page never blanks the shell;
navigation resets the boundary (fresh state); "Try again" re-renders; error is
logged to DevTools console AND forwarded to main log.

### D99 — Renderer crash logging (Opt 20 already done)
`window.onerror` + `unhandledrejection` + page boundary all call
`window.api.log.rendererError(message, stack)` → `logError('renderer', …)`.
Logger.ts with daily rotation already exists and passes `test:logRotation`.

### D100 — Employees are never deleted
Status becomes `terminated` so payroll history and attendance keep a name.

### D101 — Salary structures cannot be deleted while referenced
Refuse delete if any employee has `salary_structure_id = id`.

---

## Phase G (Themes, Dark Mode, UI Polish) — 2026-12-02

### D102 — Design tokens in `tokens.css`
Single source of truth for all visual values (colors, spacing, radii, shadows, typography, sidebar, density, high-contrast, RTL, print). Components MUST use these variables.

### D103 — Theme via `[data-theme="light|dark"]` on `<html>`
Dark mode is a CSS override, not a React re-render. No flash, no re-mount.

### D104 — Density via `[density="compact|comfortable"]` on `<html>`
Multiplies the spacing scale (0.75 / 1). Global only; no per-component override yet.

### D105 — High-contrast via `[data-high-contrast="true"]`
Removes shadows, bumps borders to `currentColor`. Functional but palette could be refined.

### D106 — RTL via `[dir="rtl"]`
Logical properties used where needed; CSS handles direction.

### D107 — Print media forces light theme
Receipts/invoices never dark; `@media print` resets to light tokens.

### D108 — Admin `theme` = default; user `localStorage` wins
Owner sets shop default; each user can override. Persisted in `user_theme`.

### D109 — Font size from admin `font_size`
Applied to `document.documentElement.style.fontSize`.

### D110 — Compatibility aliases for legacy variable names
`--primary`, `--bg`, `--text`, `--muted`, `--border`, `--danger`, `--warn`, `--ok`, `--shadow-*`, `--gradient-*`, `--sidebar-w` map to new tokens so existing `styles.css` works without rewrite.

---

## Phase H (E-Receipt, QR, Customer Display) — 2026-12-02

### D111 — All Phase H IPC is owner-only
QR signing secret, e-receipt PDF, customer display settings are sensitive; cashier/manager never access.

### D112 — QR secret lives in secretVault
`qr_secret` key, generated on first use (32 random bytes); never in admin_settings.

### D113 — QR payload = `invoice_no|total|date`
HMAC-SHA256(secret, payload); date = YYYY-MM-DD from sale `created_at`.

### D114 — Verification URL = `base_url + invoice_no + ?sig=hmac`
Base URL configurable via `qr_verify_base_url` (default `https://verify.rokarpos.com/inv/`); no customer PII in QR.

### D115 — E-receipt PDF = printService pipeline + QR injection
Same layout as printed receipt; QR code from `api.qrserver.com` (external CDN, no local QR lib needed).

### D116 — WhatsApp fallback = `wa.me` link
If WhatsApp session down, renderer opens `wa.me` with text; PDF not sent automatically.

### D117 — Customer display = separate BrowserWindow on second monitor
Fullscreen, frameless; receives cart/thankyou via IPC; HTML is standalone (no React) for fast load.

### D118 — IPC handler idempotency
`handle()` removes existing handler before registering; allows test re-registration without "second handler" error.

---

## Phase I (Multi-Currency) — 2026-12-02

### D119 — Multi-currency is OFF by default
`enable_multi_currency=false`; existing shops see no change; all amounts treated as base currency (PKR).

### D120 — Base currency = PKR (book currency)
Only one currency has `is_base=1`; all reports always in base currency; document stores `base_total_amount` at document rate.

### D121 — Exchange rates are manual + date-based
`exchange_rates` table: `from_code`, `to_code`, `rate` (1 from = X to), `date`, `source`; unique on (from,to,date); lookup uses rate on or before document date.

### D122 — Cross-currency conversion via base
`from -> base -> to`; if direct rate missing, falls back to cross rate via base; returns null if any leg missing.

### D123 — Document stores currency snapshot
Each document (sale, purchase, invoice, etc.) gets `currency_code`, `exchange_rate`, `base_total_amount` at creation time; rate never changes retroactively.

### D124 — Existing documents implicitly PKR
NULL `currency_code` = base currency; `exchange_rate` defaults 1; `base_total_amount` = original amount.

### D125 — Owner-only management
All currency/exchange rate/settings IPC channels guarded by `can('owner')`; no manager/cashier access.

### D126 — Currency decimals configurable
`currency_decimals` setting (default 2) for display of non-base currencies; base currency always uses 2 decimals for money math.

---

## Phase J (Restaurant Module) — 2026-12-03

### D127 — The restaurant module is behind ONE feature toggle
The switch is the `feature_toggles` row `restaurant` (seeded `is_enabled = 0`), NOT a second admin setting. The reason: the app already has a feature-toggle mechanism (`multi_branch`) that the menu, the route guard and the Admin → Feature Toggles panel all read, so the restaurant module inherits one switch instead of inventing a parallel one. While it is off: the menu hides the page, the route guard refuses the page and every service call throws.

### D128 — The roadmap's migration number was stale
The roadmap said `099_restaurant.js`, but 099 is already the dashboard query indexes. The migration is numbered **103** — the next free number after 102 (Phase I). Migration numbers are never reused.

### D129 — Restaurant management is owner-only
Every `restaurant:*` IPC channel is gated by `can('owner')` (the same rule as Phase H's customer display and Phase I's currency). This build has only cashier / manager / owner; a manager or a cashier must not be able to change the floor plan, the service charge or a table's money. The read-only `restaurant:enabled` call is open so the renderer can ask "is the module on?" without a session.

### D130 — The money of a table order lands in the ONE payments table
A paid table order writes its payment rows into `payments` with `sale_id = NULL`, `ref_type = 'restaurant_order'` and `ref_id = <order id>` — the same pattern the payment-in / payment-out / purchase-return money uses (migration 093). A table order is not a sale, so it must not fake a `sale_id`; but it must still reach the cash drawer and the reports. The payment amount INCLUDES the tip (the amount the guest hands over); the tip itself is stored on the order.

### D131 — The tip belongs to the payment, not to the lines
`recalcOrderTotals()` never recomputes the tip — it keeps the recorded tip. The tip is entered at payment time (and the `tip_enabled` setting can switch it off entirely). The service charge IS recomputed, because it is the shop's rule (`service_charge_percent`) applied to the discounted subtotal.

### D132 — A table with orders cannot be deleted
`deleteTable()` refuses while ANY order points at the table (not only an open one): the order is the shop's history, and deleting the table would orphan it. The order list uses a LEFT JOIN, so a table that was renamed away never hides an order.

### D133 — A split is ONE transaction, and it is checked before it starts
`splitTableOrder()` validates first (the source order is open, the target table exists and is free, it is not the source's own table, every moved line belongs to the source, every line goes to the SAME table) and only then opens a transaction. A half-done split would leave lines on a table that has no order. `mergeTableOrders()` is transactional for the same reason and frees the source table.

### D134 — The kitchen ticket carries NO money
The KOT is built in the main process (the renderer cannot print) and shows the table, the guest, the time, the lines and the modifiers — never a price, never a total. It prints on its OWN printer slot (`kitchen_printer`, a new `PrinterKey`), so the kitchen roll never mixes with the till's receipt roll. The paper is the till's receipt paper (58mm / 80mm).

### D135 — The table order is the "hold", not the classic held bill
The roadmap asked to reuse the bill hold/recall logic. The classic held-bill table stores a serialized cart for the retail till; a table order is a different object (a table, covers, a guest, modifiers). Phase J therefore uses the order's own `held` status (the table turns `reserved`) instead of writing a retail held bill. This is listed as a gap in the Phase J report.

### D136 — The page is owner-only in the menu
The menu item carries `minRole: 'owner'` and `feature: 'restaurant'`, matching the IPC gate exactly (the menu hides what the guard refuses). The sidebar count assertions in the sidebar suites were updated from 26 to 27 pages — the only intentional change to existing tests.

### D137 — Money rounding is the shared `roundMoney()`
The order maths (line discount, tax, service charge, total) uses `roundMoney()` from `src/shared/salesHistory.ts` — the same 2-decimal rounding the rest of the app uses — so a table order can never show `0.30000000000000004`.

### D138 — Migration 103 does NOT touch the `sales` table
The first draft of migration 103 added four nullable columns to `sales` (`table_id`, `covers`, `service_charge_amount`, `tip_amount`) as preparation for a future sale link. They were removed for two reasons. First, a table order is not a sale: the restaurant money lives in `payments` (`ref_type='restaurant_order'`), so those columns would never be written. Second, they were not free — every existing sale row got wider, and on the dashboard's 100,000-sales performance suite the COLD read went from 472 ms to 1157 ms. A future sale link gets its own numbered migration, when there is a real writer for it.

### D139 — The sidebar guard's route check must switch the feature ON
`scripts/test_sidebarGuard.cjs` asserts "the guard knows every menu route" by asking `canOpenRoute('owner', route, { multi_branch: true })` for every route in the menu. The `restaurant` route is feature-gated, so with the feature OFF the guard (correctly) refuses it and the check failed. The check now passes `{ multi_branch: true, restaurant: true }` — the features map must offer the features the menu's pages need, or the guard is being asked to open a page it is supposed to hide.

### D140 — Two pre-existing test defects were fixed, the product was not
Running the full battery for Phase J surfaced two suites that were already broken on the Phase I commit (both proved by running them in a `git worktree` of Phase I). `scripts/test_dashboardMetrics.cjs` built its "yesterday" in UTC while the dashboard's day boundary is the shop's timezone, so between 00:00 and 17:00 in Karachi the helper landed on the day before yesterday and 7 assertions failed; the helper is now anchored to the shop's calendar day, and the `Intl.DateTimeFormat` it uses is cached (building a fresh one per seeded row made the seeding 3.5x slower). `scripts/test_dateCalendarUi.cjs` typed a hard-coded November date and then picked a day from the current month — but the calendar opens on the month of the FIELD's value (a behaviour the same suite asserts), so from December 2026 the pick was not on the grid and the suite crashed; it now pages the calendar to the day it wants. In both cases the PRODUCT behaviour was left exactly as it was — only the test was corrected.

### D141 — A feature toggle must reach the menu at once
The app reads the feature flags once per sign-in, so a module the owner had just switched on would only appear in the menu after the next sign-in — while the Admin panel promises "changes take effect immediately". The Admin feature-toggle panel now announces a switch with one shared event name (`FEATURE_TOGGLED_EVENT` in `src/shared/featureEvents.ts`) and the app shell re-reads that flag. The same event closes a module page that is switched off while it is open: the shell's "this page is no longer permitted" safety net now lists the flag in its dependencies, so it returns to Billing at once.

### D142 — A table order follows the retail tax rule
The restaurant line maths originally added every tax on top of the price. A shop whose tax group is marked **inclusive** would then have been charged the tax twice on every table order. The service now reads the product's EFFECTIVE tax through the same `effectiveTaxFor()` the till uses (the product's own rate, or its tax group's) and follows the retail rule from `shared/cartMath.ts`: an EXCLUSIVE tax is added on top of the price, an INCLUSIVE one is already inside it and is only extracted for the display. Each line stores its own `tax_inclusive` flag (a new column in migration 103), and the page shows the line total the same way. The rule now lives in two places (the retail cart maths and the restaurant service) — a shared per-line helper would be the cleanup, but touching the retail money path in a feature phase is not.

### D143 — The table's cash joins the till's drawer
The cash drawer's breakdown joins `payments` to `sales`, so a table's payment (which has no sale — its `sale_id` is NULL) was invisible to it: the drawer would have been "short" every time a guest paid cash at a table. The drawer's "money that came into the shop during this shift" bucket — the same one the bulk collection (`payment_in`) and the supplier refunds (`purchase_return`) use — now also takes `ref_type = 'restaurant_order'`. The module is off by default, so a retail shop has no such rows at all and nothing changes for it.

### D144 — The sync is behind the `sync_enabled` setting, not a feature toggle
The roadmap asks for "Setting `sync_enabled` = false", and that is what migration 104 seeds. The `feature_toggles` table hides whole modules from the menu and the route guard; the sync has no screen in this phase, so a feature toggle would have nothing to hide. The setting is the switch that every part of the sync reads — `recordOutbound()` queues nothing and `applySync()` refuses the whole batch while it is off.

### D145 — One append-only `sync_log` table, with the op_id as the idempotency key
The queue and the "what did I already apply" ledger are the SAME table, distinguished by `direction` (`out` = waiting to be sent, `in` = applied from the server). A second table would mean two writes and two places to look. The `op_id` is UNIQUE — that single constraint is what makes `applySync()` safe to run twice: an operation whose id is already in the table is skipped. The queue's order is the autoincrement `id`, so the operations leave the shop oldest-first, exactly as they were written.

### D146 — UUIDv7 for the operation ids AND for the entities
The ID strategy is UUIDv7 (RFC 9562): 48 bits of millisecond timestamp + random. The timestamp is IN the id, so an id sorts in creation order and the server can tell which side is older without trusting any clock. It is used in two places: the `op_id` of every operation (the idempotency key) and a new `sync_uuid` column on the rows that sync (`products`, `customers`, `purchase_orders`). **Every new row gets its uuid even while the sync is off**, so the data is ready the day the owner switches it on — the uuid is only an id, it changes nothing about how the shop bills. The generator lives in ONE place (`src/shared/uuidv7.ts`): a pure form (`uuidv7(now, random)`, injectable, so a test can pin it) and a monotonic one (`newUuid()`, which increments the random tail inside the same millisecond so the ids keep the creation order).

### D147 — The server's clock is the authority; the client stores the offset
A shop's clock can be wrong (and a wrong clock silently picks the wrong winner in a conflict). The server's time is the authority: the client asks for the time once, stores the difference in `sync_clock_offset_ms`, and every comparison is made in the server's clock. The offset is applied in ONE place — `src/shared/syncConflict.ts` — so the rule cannot drift.

### D148 — Last-writer-wins per entity, but never for money or stock
The conflict rule is per entity: a product changed here and a product changed there never fight over one row — the newer change wins, and an exact tie keeps the local copy (re-writing the same row would only churn the queue). SALES and STOCK MOVEMENTS are the exception: they carry lines, money and the stock, so overwriting one silently would lose money or stock. They are listed in `MANUAL_MERGE_ENTITIES` and the applier **skips** them, reporting that a human has to look. (The manual merge UI itself is not built — see the gaps.)

### D149 — A synced payload may only write an allow-list of columns
A payload that arrives from another shop is DATA, not a command. Each entity declares the columns it may write, and everything else is refused. The stock (`stock_qty`) and the customer ledger balance (`balance`) are **derived** — they come from the stock movements and the ledger, never from a peer's copy of the row. The allow-list lives in ONE place (`ENTITY_SPECS` in `src/main/services/sync.ts`), so the queue, the payload builder and the applier can never disagree about what may travel.

### D150 — The applier is atomic, but a soft refusal does not stop the batch
`applySync()` runs the whole batch in ONE transaction: a database error (a constraint, a broken row) rolls the whole batch back, so the shop never sees half a batch. A SOFT refusal — an unknown entity, an operation that carries nothing writable, a row with history that must not be deleted — is reported in `errors` and the rest of the batch still goes through. A peer with one bad row must not be able to block a shop's whole sync.

### D151 — The sync has no IPC channel in this phase
The service is internal: nothing in the renderer calls it, so there is no permission surface to get wrong. When the manual merge UI arrives, the channels come with it and are owner-gated (the rule of every other write path in the app).

### D152 — package.json is the ONLY version; a script keeps the mirrors in step
The version lived in two places that could drift apart, and they HAD: package.json said 2.34.2 while AGENTS.md still said v2.33.0 — so an agent reading the guide was reading a stale number. Now `package.json` is the single source (the runtime already reads it through `app.getVersion()`, and the release script reads it directly), and `scripts/set_version.cjs` propagates it to the mirrors. The script **never writes `package-lock.json`** — npm owns that file's format — it only reports a drift and tells the owner to run `npm install`. The release chain now runs the script, so a release can never leave a stale guide behind. `npm run check:version` is the CI mode (exit 1 on a drift) and `npm run test:versionSource` is the permanent guard (10 checks, including "the script fixes a drift and touches nothing else" and "no version is hard-coded in src/").

### D153 — The feature folders keep the channel names EXACTLY as they were
`src/main/ipc.ts` is being split into feature folders (`src/main/ipc/<feature>.ts`), and the restaurant feature is the first one to move. The channel names are a CONTRACT — the preload bridge, the renderer and the web build all call them by these exact names — so the names did not change by one character. What moved is only the code. The shared registration helper (`handle`) moved to `src/main/ipc/handle.ts` so every feature module wraps its channels exactly like the ones still in `ipc.ts`; and `src/main/services/licensing.ts` — which had its own copy of that helper — now uses the shared one, so there is exactly ONE helper in the main process. `scripts/test_ipcFeatureFolders.cjs` pins the contract (10 checks): the restaurant channel names exactly, no channel registered twice, one `handle` helper, and "the preload calls no channel the main process does not register".

### D154 — The first Billing.tsx extraction is the pure history-filter model
`Billing.tsx` is 5,397 lines. The first piece taken out is the **pure** sales-history filter model (the form state and the two converters to and from the service's filters) — not a component. The reason is testability: a pure module can be unit-tested on its own (the new suite bundles it with esbuild and exercises it in plain Node), whereas a component extraction can only be covered by the renderer suites. The model moved to `src/renderer/src/pages/Billing/historyFilters.ts` — the folder the roadmap names — and the converters are byte-for-byte the same logic, so the till screen and the history query still cannot disagree. The rest of `Billing.tsx` (the hooks and the components the roadmap lists) is still there: this phase took the first, safest slice, not the whole split.

### D155 — Two pre-existing defects the new IPC guard found (and fixed)
The new contract test found two real bugs that no suite had caught:
1. **`auth:verifyForUser` had NO handler.** The preload has always exposed it and the auto-lock screen always called it — so the promise rejected and **the lock screen could not be unlocked at all**. One line registers it now (the service function was already imported).
2. **Four `customer-display:*` channels were registered TWICE** — once at module load in `services/customerDisplay.ts` (unguarded) and once in `ipc.ts` (owner-gated). The module-level registration ran first and was silently overridden, so it only hid a latent "a second handler for this channel" crash. The module-level copies are gone; the owner-gated ones in `ipc.ts` are the only registration.
   The registered-channel count therefore moved from 538 to **535** (four duplicates removed, one missing handler added). The new suite pins 535 — and every other channel is untouched.

### D156 — The reorder scope is an OPT-IN setting, and the default stays shop-wide
Phase B shipped with one honest gap: the suggestions aggregated the whole shop,
which is wrong for a multi-branch shop. The obvious fix — always scope the
demand to the current branch — would **change the numbers for every existing
multi-branch shop the day it updated**, and the purchase-order list (the screen
these suggestions feed) is shop-wide too. Silently re-scoping a number the
owner has been reading is exactly the kind of surprise an additive default must
avoid. **Decision:** two owner settings, both **OFF by default**:
`reorder_scope_branch` (the demand + the on-order figure come from the current
branch) and `reorder_scope_warehouse` (the owner picks a warehouse and the stock
is that warehouse's own row). A single-branch shop sees no change at all, and a
multi-branch shop opts in when it is ready. Migration 106 seeds both with
`INSERT OR IGNORE`.

### D157 — The warehouse scope changes the STOCK only, and a product that is not warehouse-managed keeps its rollup stock
Sales carry a **branch**, not a warehouse — there is no `warehouse_id` on a sale
in this schema. So the warehouse scope can only change the stock figure; the
demand stays the branch / shop figure. Splitting the demand per warehouse would
mean tagging every sale, i.e. changing the billing path — out of scope for
Phase B and recorded as an open limit. The stock fallback is the sharp edge:
`product_warehouse_stock` has a row only for products that were moved through
the warehouse screen, so reading "no row = 0 units" would tell the owner to
order a product that is plainly on the shelf. **Decision:** a product with **no**
`product_warehouse_stock` row for **any** warehouse keeps its normal
`products.stock_qty`; a product that **is** warehouse-managed but sits in another
warehouse really has 0 there. The rule is one `COALESCE`/`CASE` expression in
the service, and the suite pins both halves.

### D158 — The select-all checkbox speaks about the SELECTION, not about the orderable rows
The renderer suite found a real bug: the header checkbox was wired to
`selectedRows` — the rows that are selected **and** have a quantity above zero.
A flagged product with no sales history suggests 0, so it could be ticked but
never ordered; the header then showed **unticked** while every row was ticked,
and a second click **re-selected** instead of clearing. **Decision:** the
checkbox reflects the selection set (`allSelected`), while the Create-Orders
button keeps the old rule (a row with quantity 0 cannot be ordered) — that rule
was right. Two separate questions, two separate answers.

### D159 — Ctrl+N on the Reorder page creates the purchase orders
The app-wide "primary action" key is `new_record` (Ctrl+N, the built-in default
the keyboard provider falls back to). On most pages it opens the page's primary
modal; the Reorder page has no modal — its primary action is turning the ticked
suggestions into draft purchase orders. **Decision:** `new_record` on this page
= **create the purchase orders**, and the F1 overlay says exactly that. Ctrl+F
focuses the search box, ↑/↓ move the row highlight and Enter picks the
highlighted row. Nothing here is a new chord: it is the house pattern applied to
a page that had none.

### D160 — The Durable Object exposes its SCHEMA (shape only) so the two engines can be compared
The rules ask for a both-engine schema comparison for every new migration: the
desktop runs the migrations in `node:sqlite`, the web runs the **same files**
inside the Durable Object's SQLite, and a migration that only works in one
engine would otherwise stay invisible until a shop lost a feature. There was no
way to read the Durable Object's schema from a test. **Decision:** a
cloud-only channel `cloud:schema` returns `{ table: [columns] }` — **names
only, never data**. The test builds the same schema locally with the real
migration files and compares the two table for table and column for column, and
also asserts that the newest migrations and the Phase B settings are present in
the Durable Object. The channel sits behind the same authenticated RPC path as
every other call, and a shape with no rows in it cannot leak a shop's data.

### D161 — The cloud failure "login still allowed after trial end" was a TEST-ORDERING bug
This failure had been carried for several runs and looked like a product defect:
after a trial ended, the login was refused. It was not. The admin-panel test
earlier in the same suite **reset the shop owner's password**, and the
trial-expiry test below it then logged in with the **old** password and got a
401. The product behaviour was always correct — the login has **no** trial gate
on purpose (the owner must be able to log in and activate manually); the 402
belongs to the RPC path. **Decision:** the suite now restores the password after
the admin test and asserts that the owner can log in again, instead of leaving
a stale credential to fail on later. The rule this follows: a red test is
evidence, not a verdict - read what it actually says before changing the
product.

### D162 - A `test:*` script pointing at a missing file is a SILENT HOLE, not a failure
`package.json` had carried `"test:stockAdjustmentUi": "... scripts/test_stock_adjustment_ui.cjs"`
since the custom-features commit, but that file was **never written**. The battery
discovered it the worst possible way: the suite ran for the full 300-second kill
and was reported as a timeout, because Electron was handed a path that does not
exist. **Decision:** the suite was **written**, not removed. A declared test that
does not exist is a promise the repo does not keep, and deleting the script would
have hidden the gap for good. The new suite (`scripts/test_stock_adjustment_ui.cjs`,
53/53) proves the click path in the real renderer: the page mounts, the manual
adjustment really moves the stock, the audit trail lists it with the signed
change, the search filter narrows it, the import preview flags the broken rows
**inline**, the import is applied and logged, the CSV export produces the real
file, and Ctrl+F / Ctrl+N / Escape behave.

### D163 - A pinned count is a CONTRACT, so it moves when a feature moves
Four sidebar suites and the IPC feature-folder suite pin hard numbers: how many
menu pages there are, how many routes a role sees, how many IPC channels are
registered. The custom-features commit added a sidebar entry and seven IPC
channels and left the pins behind, so the full battery went red on numbers that
were **correct at the time they were written**. **Decision:** update the pins
(27 -> 28 menu pages, 535 -> 542 channels) and write the reason next to them, so
the next person who adds a page knows the pin moved on purpose. The pins stay
pins - a guard that derives its own expectation from the code it guards checks
nothing. The role lists were updated the same way: `stockAdjustment` now sits in
its real place (the Stock group, after `stockLedger`), which is a stronger
assertion than the count alone.

### D164 - The Stock Adjustment export test takes the WEB path on purpose
`exportStockAdjustmentsCsv` writes the file through the desktop's native
`dialog.showSaveDialog`, which a headless suite cannot answer - it would hang
until the battery killed it. **Decision:** the suite stubs
`BrowserWindow.getFocusedWindow()` to `null`, which is the service's own
documented **web path**: the CSV bytes come back as a payload and the renderer
downloads them. The bytes are then captured through `URL.createObjectURL` - the
exact path the browser build uses. So the test exercises the parity path (the
one the web app really runs), never touches the disk, and cannot hang.

### D165 - The FirstRun wizard was the ONLY screen without an Urdu translation
The phase gate says to re-read the diff for "missing Urdu text", and this run
went one step further: it compared the **whole** `en.json` against the **whole**
`ur.json`, key for key. The result was **1213 English keys against 1163 Urdu
keys** - **50 keys with no Urdu at all**: the entire `firstRun.*` section (the
shop-setup wizard: the shop profile, the receipt-style picker, the currency and
date settings, the receipt footer / terms / return policy, the branch address
overrides and the live preview) plus `errors.login_failed`. All of it came from
an **older** commit (`aa63876`), not from this roadmap run, and none of it was
ever recorded as a gap. **Decision:** close it now - the Urdu file gains the 50
strings and the parity is **1213 / 1213, zero missing in either direction**. The
wizard is the **first screen a new shop ever sees**, so leaving it English-only
while the whole app can speak Urdu was the worst possible place for the gap.
The rule this follows: a parity check is worth more than a spot check, and the
cheapest permanent guard for it is a key-for-key comparison of the two files.

### D166 - A test that waits and then looks is a test with a race in it
The Phase B battery run failed `test:billAmendItemsUi` once, with *"the invoice
INV-20261205-0002 is not in the history list"* - even though the bill was in
the list, because the bill had just been created and the list was still
loading. The suite opened a bill in two steps:

```js
await waitUntil('count("[data-testid=history-open-bill]") > 0');   // any row
const opened = await js('...find the row with this invoice, click it');  // this row
```

`openHistory()` reloads the list asynchronously, and it **clears the rows first**:
between the clear and the new rows there is one render in which the list is
empty, and just before it, one render in which the **previous** rows are still
in the DOM. The wait accepted "any row" and the search then ran in a
*different* render - so if the clear landed in between, the search found
nothing and the suite died on a bill that was really there. It only reproduced
under load (the battery runs suites back to back), which is why it passed the
first time and failed the second.

**Decision:** the find and the click are now **one atomic step** inside a
single `executeJavaScript` (`window.__a.openHistoryInvoice(invoiceNo)`), and the
wait polls that atomic step until it returns true. There is no gap to land in.
The helper also reads `textContent` instead of `innerText`, because `innerText`
is the **empty string** for a row that is not currently rendered - a hidden row
is still a real row, and using `innerText` made a real bill invisible.

**The rule this follows:** a flaky test is not "a test that sometimes fails" -
it is a test that is lying about what it checked. When a suite fails, read
*what it actually says*: *"not in the history list"* means the search ran at
the wrong moment, not that the bill was missing. Fix the test, do not add a
retry and call it green.

### D167 - The web-safe shortcut table is keyed by ACTION, not by combo
A browser claims some chords before any page script runs (F5 reloads, F12 opens
DevTools, Ctrl+Shift+S is "Web capture" in Edge and "Take screenshot" in
Firefox, Ctrl+R reloads, ...). The registry must stay correct for the desktop,
where those chords are fine, so the fix is a **web-only translation layer** in
`src/shared/shortcuts.ts`.

The obvious design - one `combo -> combo` map - cannot work: **F5 is the default
of both `billing_new` and `new_product`**, and they need different web chords
(Ctrl+Alt+N vs Ctrl+Alt+P; one map entry would lose one of them). The table is
therefore `action -> browser-safe combo` (`BROWSER_SAFE_KEYS`), and
`browserSafeBinding()` rewrites a binding **only while it still equals that
action's seeded registry default**. An owner's own binding is never overruled,
and an explicit empty binding (a disabled row) stays empty. A permanent check in
`test:shortcuts` proves every reserved default has a safe key and that no two
DB-backed actions collide **after** the rewrite.

### D168 - The platform reaches the renderer synchronously from the preload, not over a new IPC channel
Billing's fixed keys (F2/F5/F7/F8/F9/F12) are not admin rows; they are resolved
at render time. If the platform arrived over an IPC call, the first render would
build the desktop keys and the web tab would briefly listen on browser-stolen
chords - and any test that drove the first frame would race the RPC. The cloud
shim (`cloud/web/electron-browser.ts`) therefore tags its `ipcRenderer` object
with `__platform: 'web'`; the unmodified preload reads it while building
`window.api` and exposes it as `window.api.app.platform`. The real Electron
object has no such property, so the desktop reads `'desktop'`.

This also keeps the **pinned IPC channel count** (`test:ipcFeatureFolders`,
currently 542) intact: no new channel, no new registration. The preload is the
one boundary both builds already share.

### D169 - The web save+print chord is Ctrl+Alt+Shift+S, and the payment modal must ignore Shift
The old web shim served `save_print = Ctrl+Alt+S`. That collides with Billing's
hard-coded **Ctrl+Alt+S = open the payment modal**: the modal branch ran first
and swallowed the chord, so save+print was dead in the web app on the one screen
where it matters. Even after moving save+print to Ctrl+Alt+Shift+S, the payment
branch (`e.ctrlKey && e.altKey && key s`) would still have matched the shifted
variant because it never checked `shiftKey`.

**Decision:** the browser-safe save+print is **Ctrl+Alt+Shift+S** (free, and
memorable next to Ctrl+Alt+S), and the payment branch gained an explicit
`!e.shiftKey` guard so the shifted variant falls through to the registry. The
web smoke presses the real chord and asserts it is consumed, presses plain F5
and asserts it is **not** consumed (the browser keeps its reload), and reads the
Billing footer to prove it displays the same effective combos.

### D170 - Browser-reserved combos are refused in the web admin UI, and Ctrl+Shift+C is on the list
The web admin's Shortcut Keys page writes the same `shortcuts` table as the
desktop. If it accepted `F5` on the web, the row would save successfully and
then silently never fire - a dead setting with no feedback. On the web the page
now refuses a browser-reserved combo with a bilingual (EN + UR) message and
points at `Ctrl+Alt+…`; the desktop is unrestricted.

`Ctrl+Shift+C` was added to `BROWSER_RESERVED_COMBOS` because Chrome/Edge use it
to open DevTools in inspect mode. `close_shift` therefore gets the web-safe
**Ctrl+Alt+Shift+C**. The list also carries Ctrl+Shift+T/W/N (tab/window
commands) and Ctrl+Shift+J (console) so the admin guard is honest about the
browser's keyboard, even though no current registry default uses them.

### D171 - Billing must defer the global assistant action to KeyboardProvider
The web smoke originally proved Ctrl+Alt+J was consumed (`preventDefault`) but
never looked at the screen. It was consumed by **Billing's own** handler: it
builds `candidateActions` from the whole admin map, `assistant_open` is a
**global** action (`isActionAllowedOn` true), and `dispatchAction()` has no case
for it, so it fell to the default branch and only showed
`Shortcut "Ctrl+Alt+J" is not available on the billing screen`. The
KeyboardProvider's global assistant branch - the one that toggles the panel -
never ran. The same bug existed on the desktop (Ctrl+J).

**Decision:** Billing excludes `assistant_open` from its candidate list; it has
no Billing action to dispatch, so the provider owns the assistant on every
screen. The permanent guards now assert the RESULT, not the key event:
`test:keyboard` presses Ctrl+J on Billing and requires `.assistant-panel` to
open and close again; the web smoke does the same with Ctrl+Alt+J. "The event
was consumed" is not evidence that the advertised action happened.

### D172 - The sync foundation gets an IPC surface (EIGHT additive channels)
Phase K shipped the cloud sync as a **service with no channel at all** (D151):
no IPC, no screen, no user-facing text, "so there is no permission surface to
get wrong". That was the right call for a foundation that no user could reach -
but it made the **web parity** impossible to prove: the Worker bundles the
real desktop code, so the foundation was already running on the Durable
Object's SQLite, yet there was no surface through which the web app could
drive it or a test could observe the queue. "It bundles" is not "it works".

**Decision:** the foundation gets a small, explicit surface -
`sync:enabled`, `sync:status`, `sync:pending`, `sync:record`, `sync:apply`,
`sync:markSent`, `sync:setEnabled`, `sync:setClockOffset` - in its own feature
folder (`src/main/ipc/sync.ts`, the Phase L pattern), bridged by the preload
and typed once in `src/shared/types.ts`. The handlers call the **existing**
service functions; no sync logic was written a second time, and the service
contract (`syncStatus()`, `applySync()`, ...) is untouched.

**The channels are ADDITIVE.** No existing channel was renamed or dropped, so
the pinned count in `scripts/test_ipcFeatureFolders.cjs` moves **542 -> 550**
and the guard's comment records why. The guard's other rules still hold: one
`handle` helper, no channel registered twice, and the preload calls nothing
the main process does not register.

**No screen.** The surface is for the sync CLIENT (the thing that will push
the queue and pull the peer's batch) and for the tests; the owner still has no
sync page, so this phase adds **no user-facing text** and therefore no
Urdu. The switch (`sync_enabled`) was already in `admin_settings` since
migration 104 and is now written through the app's ONE settings bridge
(`setAdminSetting`), never through a second path.

### D173 - The sync's management calls are OWNER-gated; only the flag is public
`roles.ts` is a ladder (cashier < manager < owner) and the owner IS the admin
of this app. The sync decides what leaves the shop and what is written INTO
it, so its management calls are **owner-only** - the same line the restaurant,
the HR and the backup writes draw. A cashier is refused, and so is a manager:
the queue is shop-wide infrastructure, not a till-level setting.

`sync:enabled` is the one exception: a read-only flag every signed-in user may
see (exactly like `restaurant:enabled`), so the renderer can grey the feature
out without asking the owner for anything.

### D174 - The Worker READS the version; the electron shim carries no number of its own
Phase L's L1 slice made `package.json` the ONE version source and added a guard
(`test:versionSource`) that proves **no version is hard-coded in `src/`**. The
guard scanned the desktop only - and the **Worker** kept its own number in
`cloud/src/shims/electron-server.ts`: `getVersion: () => '2.15.1'`.

**How big was that?** It was **LATENT, not live**: the Worker answers
`app:get-version` from `cloud/src/dispatch.ts` (`WEB_VERSION = __APP_VERSION__`),
not from the shim, and the web's backup path is intercepted by
`shop-object.ts` before the desktop's backup service runs - so the one desktop
reader of `app.getVersion()` (`db.ts`'s `appVersion()`, which names the
`pre-migration-*.db` safety copies) was never reached. Had it been reached, it
would have stamped `2.15.1` into a file name.

**Decision:** the shim answers the injected constant, and the guard's 11th check
scans the **shim's code** (comments stripped) for a version literal and
requires `__APP_VERSION__`. Stripping the comments matters: the comment that
explains this very fix has to be able to name the old number, otherwise the
guard would fail on its own explanation. The cloud pack also asserts that the
**shipped bundle carries no stale version literal** - that assertion is what
proves the fix, because before it the shim's literal was in the bundle.

The constant is read through `typeof` first (`typeof __APP_VERSION__ === 'string'
&& __APP_VERSION__ ? __APP_VERSION__ : 'dev'`) so the shim still loads in a
context where nothing is injected (a plain Node import) instead of throwing a
`ReferenceError` - the same defensive shape the rest of the shim uses.

The general rule this sets: **a stand-in for a platform module must never carry
a value of its own.** It either reads the ONE source or it has no value.

### D175 - The cloud typecheck joins the phase gate, and a smoke must be REPEATABLE
Two gate gaps surfaced while closing Phase L's web parity, and both are
recorded here because they are **process** decisions, not code decisions:

1. **The cloud typecheck was never in the gate.** Phases A to K ran
   `cloud/npm test` and `cloud/npm run smoke:web`, but not
   `cloud/npm run typecheck` - so `cloud/src/shop-object.ts:311` (Phase D's
   `backup:restore`, indexing an `unknown`) sat **red** in the committed code
   since the web backup shipped. **Decision:** `cloud/npm run typecheck` is part
   of the gate from Phase L on. A red typecheck means the next edit's build can
   break without a single test noticing.

2. **A smoke that only passes on a clean profile is not a smoke.** The
   high-contrast control is a **TOGGLE** and the choice is persisted in
   `localStorage`, so the **second** consecutive run of the web smoke started
   with it ON and the click turned it OFF - the smoke failed for a reason that
   had nothing to do with the app. **Decision:** a smoke assertion must be
   idempotent: it must bring the page to the state it is about to assert, not
   assume the page is already in it. The smoke now switches the toggle OFF
   first when it is already ON, and it passes twice in a row.

Both gaps were found by running the gate **twice** and reading the diff - which
is the cheapest possible way to catch a non-idempotent guard.

### D176 - v2.35.0 is a minor bump; the WhatsApp browser is documented, not shipped

**Context.** v2.34.2 (2026-11-30) is the last published release; every phase in
this run (A-L) is newer. The release has to be a number that every installed
2.34.x copy can receive through the updater.

**Decision 1 - the number is `2.35.0`, not `2.34.3`.** Phases A-L added pages
and feature surfaces (Reorder, Stock Adjustment, Restaurant, HR, the cloud sync
foundation, the keyboard/web parity work), so a patch number would understate
the release. The bump is mechanical (`npm version ... --no-git-tag-version` +
`set_version.cjs`) and guarded by `test:versionSource` (11 checks: package.json,
package-lock.json, AGENTS.md and the code all agree, and the cloud shim carries
no literal of its own).

**Decision 2 - WhatsApp's bundled browser stays OUT of this installer.**
`build/puppeteer-cache` is **267.5 MB** on disk, but it is not in
`build.extraResources`, and `npm run release` does not run
`prepare:puppeteer` (only `npm run package` does), so a fresh install has no
bundled Chrome and WhatsApp receipts need a browser on the PC. This is
**pre-existing** - v2.34.2 shipped the same way - and the gateway **degrades
gracefully** (`bundledCacheDir()` returns null; the status shows the reason
instead of crashing). The two defaults were (a) keep the 116.6 MB installer and
record the gap, or (b) grow it by roughly another 116 MB compressed, in a
release whose scope is the roadmap. (a) is the safer release and the honest one
as long as it is written down. The exact fix for a later release that chooses
to pay the size: run `prepare:puppeteer` inside `npm run release` and add
`{ "from": "build/puppeteer-cache", "to": "puppeteer-cache" }` to
`build.extraResources`.

**Decision 3 - the live-verification script may be fixed, the Worker may not.**
The first live run "failed" `restaurant:kot:list` because a fresh shop has the
module OFF (a default, not a defect). The script now proves the refusal, toggles
the module ON and asserts the data; nothing on the deployed Worker was changed
to make a test pass.

### D177 - the bundled WhatsApp browser ships from v2.35.1

**Context.** D176 chose to keep v2.35.0 at 116.6 MB and record the gap. The
owner then asked for the fix ("kardo"), which changes the trade-off: shipping
the browser is now the chosen default.

**Decision.** From v2.35.1 the installer ships `build/puppeteer-cache`
(268.9 MB of files) in `build.extraResources` as `resources/puppeteer-cache`,
and `npm run release` runs `prepare:puppeteer` permanently. Measured cost:
installer **116.6 MB -> 195.5 MB** (+78.8 MB compressed); portable 195.1 MB.
The cache matches the installed puppeteer 24.38.0 (`chrome-headless-shell`
146.0.7680.31), and the new guard `test:packagedPuppeteer` (6 checks) fails if
the folder, the revision or the packaged copy goes missing. `prepare-puppeteer`
now reuses an existing `build/puppeteer-cache` when the source cache is absent,
instead of printing a warning that contradicts what ships.

**Why v2.35.1 and not a rebuilt v2.35.0.** The auto-updater only downloads a
strictly newer version, and replacing the bytes of an already-published
`latest.yml` would break its checksum for anyone who had not yet downloaded
it. A patch release is the only clean path.

**Tag hygiene.** electron-builder tags HEAD at build time. The v2.35.1 tag
initially pointed at the docs commit `2305ceb` because the fix was still
uncommitted during the build; it was force-moved to `54a5961` (the commit that
contains the fix) after the fact. Future rule: commit the release changes
**before** running `npm run release`, or move the tag immediately and record
it in the release report.

