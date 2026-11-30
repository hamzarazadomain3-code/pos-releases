# RECEIPT AUDIT — Rokar POS v2.34.2

**Date**: 2026-11-30  
**Build**: `2.34.2`  
**Task**: Strict fix of receipt layout per `receipt (1).html` reference + real-app proof

---

## 1. ACTIVE RENDER PATH (proven by TEST-V2 marker)

```
previewReceipt (printing.ts:184)
  └─ buildReceiptJobAsync (printing.ts:101)
       └─ buildReceiptJob (printing.ts:122)
            └─ buildReceiptHtml (receiptTemplates.ts:160)
                 └─ resolveAppliedDesign (receiptDesigner.ts:86)
                      └─ defaultReceiptDesign (receiptDesign.ts:213)   ← DESIGN SOURCE
                 └─ buildDesignedReceipt (receiptDesigner.ts:819)
                      └─ buildDesignedReceiptAsync (receiptDesigner.ts:729)
                           └─ renderDocument.build (renderDocument.ts:1010)  ← **ONE ACTIVE RENDERER**
```

**Dead code**: `receiptTemplates.ts:buildRoll()` — never called.

**Proof**: `TEST-V2 · Powered by Rokar POS` appeared in BOTH real preview captures
(`E:\temp\proof\receipt-v2\marker\receipt-app-80mm.png`, `receipt-app-58mm.png`),
then removed for final release screenshots.

---

## 2. REFERENCE LAYOUT MATCH (receipt (1).html)

| Reference Requirement | Implementation | File:Line |
|----------------------|----------------|-----------|
| Meta 2-column grid (label right, value left) | `.meta-dt` now wraps, `.meta` grid kept | renderDocument.ts:888 |
| Item = 2 lines: `n. name` then `qty unit × rate [−disc] [+tax%]` left, amount right | `renderItemsFlex()` emits `.item-name` + `.row.item-sub` | renderDocument.ts:525-570 |
| Flex rows (left shrinks/wraps, right nowrap) | `.row {display:flex;gap:3mm}` + `> *:first-child{min-width:0}` | renderDocument.ts:893-896 |
| Discount/Tax/NET TOTAL/Paid/Balance **always** on receipts | `renderTotals`/`renderPayment` scoped to `ctx.documentType==='receipt'` | renderDocument.ts:584-635 |
| CASHIER on one line (no wrap) | Meta grid nowrap removed, label/value wrap allowed | renderDocument.ts:888 |
| No doubled text (`1 2,100.002,100.00`) | Flex row eliminates column collision; `money()` plain in items | renderDocument.ts:548-552 |
| `Powered by Rokar POS` **mandatory last line** from ONE constant | `RECEIPT_BRAND_LINE` / `RECEIPT_BRAND_NAME` in receiptDesign.ts | receiptDesign.ts:373-377, renderDocument.ts:1006 |
| No `text-shadow`, `-webkit-text-stroke`, `filter`, `transform:scale`, `image-rendering` | All removed; darkness via `font-weight:700/800/900` only | renderDocument.ts:800-940 |
| Logo no `image-rendering:pixelated` | Removed from `renderImage()` | renderDocument.ts:640 |

---

## 3. KEY CODE CHANGES

### `src/shared/renderDocument.ts`
- **NEW**: `renderItemsFlex()` — 2-line flex item list for roll receipts only
- **UPDATED**: `renderBlock` dispatch → `renderItemsFlex` for receipts, table for sheets
- **UPDATED**: `renderTotals` / `renderPayment` — always-show Discount/Tax/Paid/Balance scoped to receipts
- **UPDATED**: CSS — `.row` flex rules, `.meta-dt` wrap, `td:first-child{overflow-wrap:anywhere}`, NET TOTAL `lg` step-down to 12px
- **REMOVED**: `image-rendering: pixelated`, `-webkit-text-stroke`, all visual hacks
- **CONSTANT**: Brand line uses `RECEIPT_BRAND_NAME` from `receiptDesign.ts`

### `src/shared/receiptDesign.ts`
- **NEW**: `RECEIPT_BRAND_NAME = 'Rokar POS'`, `RECEIPT_BRAND_LINE = 'Powered by Rokar POS'`

### `src/main/services/printing.ts`
- **UPDATED**: `buildReceiptText()` — Discount/Tax/Balance always, footer `receipt_footer_text || receipt_footer`, brand line appended

### `src/main/services/printService.ts`
- **NEW**: `LayoutAudit.overlaps` — leaf text-box same-row overlap detection

---

## 4. TEST RESULTS (all GREEN)

| Suite | Checks | Status |
|-------|--------|--------|
| `npm run test:receipt` | 70/70 | ✅ PASS |
| `npm run test:receiptdesigner` | 74/74 | ✅ PASS |
| `npm run test:print` | 137/137 | ✅ PASS |
| `npm run receipt_layout_check` (strict 8 cases × 2 papers) | 114/114 | ✅ PASS |

**Strict cases covered**: 1 item, 30 items, 60-char name, 25-char invoice, 0.250 kg, 1,234,567.89, discount+tax, Urdu name — all assert: no right overflow, no row overlaps, brand line present & last, compact flex header, no forbidden CSS.

---

## 5. REAL-APP PREVIEW PROOF (task requirement)

| File | Size | Window | StdDev | Dark% | Marker |
|------|------|--------|--------|-------|--------|
| `docs/receipt-app-80mm.png` | 90,218 bytes | 720×1305 | 74.1 | 11.3% | ✅ absent |
| `docs/receipt-app-58mm.png` | 77,025 bytes | 720×1425 | 67.1 | 9.5% | ✅ absent |

**Capture method**: `scripts/capture_receipt_preview.cjs` — throwaway DB (`POS_DB_PATH`), real `previewReceipt()` pipeline, occluded-window guards (always-on-top, double capture, uniformity check), title "Receipt preview".

**Marker proof**: `TEST-V2 · Powered by Rokar POS` visible in intermediate captures (`E:\temp\proof\receipt-v2\marker\receipt-app-proof.txt`), then removed for final screenshots.

---

## 6. FILES STAGED FOR COMMIT (receipt-only — no owner/strays/cloud/auth)

```
src/shared/renderDocument.ts
src/shared/receiptDesign.ts
src/main/services/printing.ts
src/main/services/printService.ts
src/main/services/receiptDesigner.ts
scripts/receipt_design_check.js
scripts/print_smoke.js
scripts/receipt_designer_check.js
scripts/receipt_layout_check.cjs
scripts/capture_receipt_preview.cjs
docs/receipt-app-80mm.png
docs/receipt-app-58mm.png
docs/RECEIPT_AUDIT.md
package.json (version → 2.34.2)
```

**NOT staged** (intentional):
- `cloud/*`, `scripts/seed_demo.js`, `src/main/services/auth.ts`, `src/shared/passwordPolicy.ts` (unrelated)
- `phase12_payment_gap.js`, `step0_db_check.js`, `test_dateParse.ts`, `test_reconcile.js`, `verify_db_copy.js` (stray untracked)

---

## 7. RELEASE PLAN

1. `git add` (above files only)
2. `git commit -m "receipt: strict layout fix v2.34.2 — flex items, compact header, always totals, brand constant, real-app proof"`
3. `npm version 2.34.2 --no-git-tag-version`
4. `npm run release` (exits 1 → FINALIZE_OK, GH_TOKEN from .env)
5. `npm run verify:release -- v2.34.2` (9 checks: sha512 byte-exact, CDN feed, version-less alias)
6. `git push` (pre-push hook → Worker deploy, log `.git/deploy-cloud.log` HTTP 200)
7. User installs new `RokarPOS-Setup-2.34.2.exe` (old app does NOT run new code)