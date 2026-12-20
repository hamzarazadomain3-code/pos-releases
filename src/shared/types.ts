import type { ReceiptDesign, ReceiptLibrary } from './receiptDesign';
import type { ClientGuideLanguage, ClientGuideOpenResult } from './clientGuide';
import type { PayrollStructureItem } from './payrollMath';
import type { ReorderReason } from './reorderMath';
import type { SidebarBadge } from './sidebarBadges';
import type { WebPrintSettings } from './webPrintDocument';
import type {
  BillAmendItemLine,
  BillAmendPaymentRow,
  BillAmendRecord,
  BillAmendSplit,
  BillAmendState,
} from './billAmend';
import type {
  AssistantActivityRow,
  AssistantDataLevel,
  AssistantLanguage,
  AssistantPendingRow,
  AssistantRole,
  AssistantSettingsPatch,
  AssistantSettingsView,
  AssistantTranscriptionResult,
  AssistantTurnRequest,
  AssistantTurnResponse,
  AssistantVoiceSupport,
} from './assistant/types';
import type { ProactiveSuggestion } from './assistant/proactive';
import type {
  HistoryDetail,
  HistoryFilters,
  HistoryListResult,
  HistorySummary,
  HistoryTypeCount,
} from './salesHistory';

export interface Category {
  id: number;
  name: string;
  created_at?: string;
}

export interface Unit {
  id: number;
  name: string;
  symbol: string;
}

export interface ProductUnit {
  id: number;
  product_id: number;
  level: 0 | 1 | 2;
  name: string;
  quantity_in_base_units: number;
  barcode: string | null;
  price: number | null;
  is_base: boolean;
  created_at?: string;
}

export interface Product {
  id: number;
  sku: string | null;
  barcode: string | null;
  name: string;
  category_id: number | null;
  unit_id: number | null;
  cost_price: number;
  sale_price: number;
  wholesale_price: number | null;
  shelf_location: string | null;
  stock_qty: number;
  low_stock_threshold: number;
  tax_rate: number;
  expiry_date: string | null;
  active: number;
  is_test: number;
  created_at?: string;
  updated_at?: string;
  category_name?: string | null;
  unit_name?: string | null;
  unit_symbol?: string | null;
  units_per_box: number | null;
  box_barcode: string | null;
  box_price: number | null;
  image?: string | null;
  /** Printed pack size for labels, e.g. "100g" / "500 ml" (migration 053). */
  net_weight?: string | null;
  /** Loose / variable-weight item — a label prints the "±" prefix. */
  is_loose?: number | null;
  /** Manufacturing / batch date (ISO yyyy-mm-dd) shown as {mfg}. */
  mfg_date?: string | null;
  /** Human batch / lot code shown as {batch}. */
  batch_no?: string | null;
  /** The reorder level (migration 024) — the stock at (or under) which the shop reorders. */
  min_stock_level?: number | null;
  /** How much to order when the product is low (migration 024). */
  reorder_qty?: number | null;
  /** The supplier the shop buys this product from (migration 024). */
  last_supplier_id?: number | null;
  /** Phase 6, M6.D — the company (the brand) the product belongs to. */
  company_id?: number | null;
  company_name?: string | null;
  /** Phase 6, M6.D — the shelf inside the category. */
  sub_category_id?: number | null;
  sub_category_name?: string | null;
  /** Phase 6, M6.D — the tax group (it overrides the product's own tax rate). */
  tax_group_id?: number | null;
  /** Phase 6, M6.D — the tax is INCLUSIVE (already inside the price). */
  tax_inclusive?: boolean;
  units?: ProductUnit[];
}

export interface ProductInput {
  sku?: string | null;
  barcode?: string | null;
  name: string;
  category_id?: number | null;
  unit_id?: number | null;
  cost_price?: number;
  sale_price?: number;
  wholesale_price?: number | null;
  shelf_location?: string | null;
  stock_qty?: number;
  low_stock_threshold?: number;
  tax_rate?: number;
  expiry_date?: string | null;
  image?: string | null;
  net_weight?: string | null;
  is_loose?: number | boolean | null;
  is_test?: number | boolean | null;
  mfg_date?: string | null;
  batch_no?: string | null;
  /** The reorder level — the stock at (or under) which the shop reorders. */
  min_stock_level?: number;
  /** How much to order when the product is low. */
  reorder_qty?: number | null;
  /** Phase 6, M6.D — the company (the brand) the product belongs to. */
  company_id?: number | null;
  /** Phase 6, M6.D — the shelf inside the category. */
  sub_category_id?: number | null;
  /** Phase 6, M6.D — the tax group (it overrides the product's own tax rate). */
  tax_group_id?: number | null;
  units?: {
    level: 0 | 1 | 2;
    name: string;
    quantity_in_base_units: number;
    barcode?: string | null;
    price?: number | null;
    is_base: boolean;
  }[];
}

export interface ProductImportError {
  row: number;
  message: string;
}

export interface ProductImportResult {
  inserted: number;
  errors: ProductImportError[];
}

export interface ScaleBarcodeResult {
  plu: string;
  price: number;
  isValid: boolean;
  error?: string;
}

export interface ScalePluMapping {
  plu: string;
  product_id: number;
  product_name: string;
}

export interface StockMovement {
  id: number;
  product_id: number;
  change_qty: number;
  reason: string | null;
  ref_type: string | null;
  ref_id: number | null;
  created_at?: string;
  product_name?: string | null;
}

/** The Stock Transaction ledger (Phase 6, M6.B). */
export type StockLedgerType =
  | 'opening'
  | 'purchase'
  | 'purchase_return'
  | 'sale'
  | 'sale_return'
  | 'adjustment_plus'
  | 'adjustment_minus'
  | 'current';

export interface StockLedgerRow {
  id: number;
  date: string;
  reason: string | null;
  ref_type: string | null;
  ref_id: number | null;
  change_qty: number;
  balance: number;
  user_id: number | null;
  branch_id: number | null;
  user_name?: string | null;
  branch_name?: string | null;
}

export interface StockLedgerKpis {
  opening: number;
  purchase: number;
  purchase_return: number;
  sale: number;
  sale_return: number;
  adjustment_plus: number;
  adjustment_minus: number;
  current: number;
}

export interface StockLedgerQuery {
  productId: number;
  from?: string | null;
  to?: string | null;
  types?: StockLedgerType[] | null;
  page?: number;
  pageSize?: number;
}

export interface StockLedgerResult {
  rows: StockLedgerRow[];
  kpis: StockLedgerKpis;
  total: number;
  page: number;
  pageSize: number;
}

/* ── Purchase Return + Payment Out + bulk Payment In (Phase 6, M6.C) ─────── */

export interface PurchaseReturnLineInput {
  /** the purchase line the goods came from (the item id) */
  purchase_item_id?: number;
  product_id?: number;
  /** the quantity in the LINE's unit (the purchase unit) */
  qty: number;
}

export interface CreatePurchaseReturnInput {
  purchase_order_id?: number | null;
  supplier_id: number;
  lines: PurchaseReturnLineInput[];
  reason?: string;
  refund_mode?: string | null;
  refund_amount?: number;
  invoice_no?: string | null;
}

export interface PurchaseReturnItemRow {
  id: number;
  purchase_return_id: number;
  purchase_item_id: number | null;
  product_id: number;
  qty: number;
  unit_price: number;
  cost_price: number;
  line_total: number;
  product_name?: string | null;
}

export interface PurchaseReturnRow {
  id: number;
  purchase_order_id: number | null;
  supplier_id: number;
  invoice_no: string | null;
  total: number;
  reason: string | null;
  refund_mode: string | null;
  refund_amount: number;
  returned_at: string;
  user_id: number | null;
  branch_id: number | null;
  created_at: string;
}

export interface PurchaseReturnDetail extends PurchaseReturnRow {
  items: PurchaseReturnItemRow[];
  supplier_name?: string | null;
}

/** A purchase line that still has stock behind it to return. */
export interface ReturnablePurchaseLine {
  purchase_item_id: number;
  product_id: number;
  ordered_qty: number;
  unit_cost: number;
  unit_multiplier: number | null;
  unit_name: string | null;
  received_qty: number;
  product_name: string | null;
  stock_qty: number;
  purchase_order_id: number;
  po_reference_no: string | null;
  supplier_id: number;
  supplier_name: string;
  returned_qty: number;
  returnable_qty: number;
}

export interface PaymentOutInput {
  supplier_id: number;
  amount: number;
  mode: string;
  note?: string | null;
  purchase_order_id?: number | null;
  reference?: string | null;
}

export interface PaymentOutRow {
  id: number;
  supplier_id: number;
  supplier_name?: string | null;
  amount: number;
  mode: string;
  reference: string | null;
  purchase_order_id: number | null;
  shift_id: number | null;
  created_at: string;
}

/** The AREA master a bulk collection groups by. */
export interface AreaRow {
  id: number;
  name: string;
  customer_count: number;
  total_outstanding: number;
}

export interface AreaCustomerRow {
  customer_id: number;
  name: string;
  phone: string | null;
  balance: number;
  area_id: number | null;
  area_name: string | null;
}

export interface BulkCollectItem {
  customer_id: number;
  customer_name: string;
  amount: number;
  balance_before: number;
  balance_after: number;
}

export interface BulkCollectInput {
  area_id?: number | null;
  customer_ids?: number[] | null;
  mode: string;
  amount: number | 'full';
  name?: string | null;
  note?: string | null;
}

export interface BulkCollectResult {
  batch_id: number;
  name: string;
  area_id: number | null;
  area_name: string | null;
  mode: string;
  total_amount: number;
  customer_count: number;
  shift_id: number | null;
  items: BulkCollectItem[];
}

export interface PaymentBatchRow {
  id: number;
  name: string;
  kind: string;
  mode: string;
  area_id: number | null;
  area_name: string | null;
  total_amount: number;
  customer_count: number;
  shift_id: number | null;
  created_at: string;
}

export interface PaymentBatchItemRow {
  id: number;
  batch_id: number;
  customer_id: number;
  customer_name: string | null;
  phone: string | null;
  amount: number;
  mode: string | null;
  note: string | null;
  customer_transaction_id: number | null;
  payment_id: number | null;
  created_at: string;
}

export type NavPage = 'dashboard' | 'billing' | 'inventory' | 'audits' | 'promotions' | 'purchases' | 'reorder' | 'udhaar' | 'returns' | 'shifts' | 'reports' | 'settings' | 'users' | 'barcode' | 'admin' | 'quotations' | 'invoiceAdmin' | 'branches' | 'quickSale' | 'transfers' | 'expenses' | 'commissions' | 'customReports' | 'fifoStock' | 'stockLedger' | 'stockAdjustment' | 'labelStudio' | 'hr' | 'restaurant';

/** ──────────────────────────────────────────────────────────────────────────
 * Phase I — Multi-Currency types
 * ────────────────────────────────────────────────────────────────────────── */

export interface Currency {
  code: string;           // ISO 4217, e.g. "PKR", "USD"
  name: string;           // "Pakistani Rupee"
  symbol: string;         // "Rs", "$"
  decimals: number;       // display decimals (usually 2)
  is_base: 0 | 1;         // only ONE currency has is_base = 1
  display_order: number;  // for UI ordering
  is_active: 0 | 1;
}

export interface CurrencyInput {
  code: string;
  name: string;
  symbol: string;
  decimals?: number;
  is_active?: 0 | 1;
  display_order?: number;
}

export interface ExchangeRate {
  id: number;
  from_code: string;
  to_code: string;
  rate: number;           // 1 from_code = rate to_code
  date: string;           // YYYY-MM-DD
  source: string;         // 'manual' | 'sbi' | 'nbp' | etc.
  created_at: string;
}

export interface ExchangeRateInput {
  from_code: string;
  to_code: string;
  rate: number;
  date: string;
  source?: string;
}

/** ──────────────────────────────────────────────────────────────────────────
 * Phase J — Restaurant Module types
 * ────────────────────────────────────────────────────────────────────────── */

export interface TableRow {
  id: number;
  name: string;
  zone: string | null;
  capacity: number;
  status: 'free' | 'occupied' | 'reserved' | 'dirty';
  x: number;
  y: number;
  created_at: string;
  updated_at: string;
}

export interface TableOrderRow {
  id: number;
  table_id: number;
  table_name: string | null;
  status: 'open' | 'held' | 'paid' | 'cancelled';
  customer_name: string | null;
  customer_phone: string | null;
  covers: number;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  service_charge_amount: number;
  tip_amount: number;
  total_amount: number;
  created_by: number | null;
  created_at: string;
  updated_at: string;
  paid_at: string | null;
  paid_by: number | null;
}

export interface TableOrderItemRow {
  id: number;
  table_order_id: number;
  product_id: number;
  product_name: string;
  unit: string | null;
  qty: number;
  price: number;
  discount_percent: number;
  discount_amount: number;
  tax_percent: number;
  tax_amount: number;
  /** The tax is already inside the price (a tax group marked inclusive). */
  tax_inclusive: number;
  modifier_notes: string | null;
  sort_order: number;
}

export interface KotTemplateRow {
  id: number;
  name: string;
  printer_key: string | null;
  copies: number;
  header_text: string | null;
  footer_text: string | null;
  show_modifiers: 0 | 1;
  show_qty: 0 | 1;
  show_table: 0 | 1;
  show_time: 0 | 1;
  created_at: string;
  updated_at: string;
}

export interface CurrencySettings {
  enable_multi_currency: 0 | 1;
  base_currency: string;      // ISO code, e.g. "PKR"
  currency_decimals: number;  // display decimals for non-base currencies
}

export type UserRole = 'owner' | 'manager' | 'cashier';

export interface UserRow {
  id: number;
  username: string;
  role: UserRole;
  active: number;
  created_at?: string;
}

export interface LoginResult {
  ok: boolean;
  user?: UserRow | null;
  message?: string;
}

/** Recovery setup state for one account, shown in Users → Recovery & Security. */
export interface RecoveryStatus {
  hasSecurityQuestion: boolean;
  question: string | null;
  deviceId: string;
}

/** Outcome of a recovery verification step (security answer or support code). */
export interface RecoveryResult {
  ok: boolean;
  message?: string;
  /** True when the input matched the owner recovery code rather than the answer. */
  viaCode?: boolean;
}

export interface UserInput {
  username: string;
  password?: string;
  pin?: string;
  role: UserRole;
}

export interface Customer {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  balance: number;
  credit_limit?: number;
  /** Grace period (days) before an unpaid credit entry counts as overdue. 0 = never overdue. */
  credit_days?: number;
  /** 1 = block a sale that would exceed the credit limit instead of only warning. */
  block_on_exceed?: number;
  created_at?: string;

  // ── Phase 3 profile fields (migration 060; all optional) ──
  urdu_name?: string | null;
  /** retail | wholesale | medical | other */
  customer_type?: string | null;
  business_name?: string | null;
  contact_person?: string | null;
  /** data URL or path */
  photo?: string | null;
  /** active | inactive */
  status?: string | null;
  customer_code?: string | null;
  group_name?: string | null;
  tags?: string | null;
  phone_alt?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  city?: string | null;
  area?: string | null;
  maps_link?: string | null;
  /** en | ur */
  message_language?: string | null;
  cnic?: string | null;
  ntn?: string | null;
  drug_licence?: string | null;
  guarantor?: string | null;
  guarantor_phone?: string | null;
  /** retail | wholesale */
  price_level?: string | null;
  default_discount_pct?: number;
  discount_type?: 'percent' | 'fixed';
  discount_min_bill?: number;
  /** 0 = no cap */
  max_single_bill?: number;
  /** allow | warn | block — how the credit limit is enforced. */
  credit_action?: string | null;
  opening_balance_as_of?: string | null;
  notes?: string | null;
  birthday?: string | null;
  anniversary?: string | null;
  /** none | weekly | monthly */
  reminder_freq?: string | null;
}

/**
 * Everything the tabbed Add/Edit customer form collects. Numbers may arrive as
 * strings from the renderer; the service sanitises them (never NaN).
 */
export interface CustomerInput {
  name: string;
  phone?: string | null;
  address?: string | null;
  urdu_name?: string | null;
  customer_type?: string | null;
  business_name?: string | null;
  contact_person?: string | null;
  photo?: string | null;
  status?: string | null;
  customer_code?: string | null;
  group_name?: string | null;
  tags?: string | null;
  phone_alt?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  city?: string | null;
  area?: string | null;
  maps_link?: string | null;
  message_language?: string | null;
  cnic?: string | null;
  ntn?: string | null;
  drug_licence?: string | null;
  guarantor?: string | null;
  guarantor_phone?: string | null;
  credit_limit?: number | string | null;
  credit_days?: number | string | null;
  price_level?: string | null;
  default_discount_pct?: number | string | null;
  discount_type?: 'percent' | 'fixed' | null;
  discount_min_bill?: number | string | null;
  credit_action?: string | null;
  max_single_bill?: number | string | null;
  /** Negative = shop owes the customer (Cr); positive = customer owes the shop (Dr). */
  opening_balance?: number | string | null;
  opening_balance_as_of?: string | null;
  notes?: string | null;
  birthday?: string | null;
  anniversary?: string | null;
  reminder_freq?: string | null;
}

/** Returned by `customers:findDuplicates` so the form can warn + "open existing". */
export interface CustomerDuplicates {
  phone: Customer[];
  name: Customer[];
}

export interface Sale {
  cashier_name?: string | null;
  id: number;
  invoice_no: string;
  customer_id: number | null;
  user_id: number | null;
  shift_id: number | null;
  subtotal: number;
  tax_amount: number;
  discount_amount: number;
  total_amount: number;
  status: string;
  notes: string | null;
  returned_amount?: number;
  created_at?: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  service_charge?: number;
  service_charge_type?: string;
  freight?: number;
  /** The bill discount that was applied (0 = none). */
  bill_discount?: number;
  /** 'percent' | 'amount' — how `bill_discount` was read. */
  discount_type?: string;
  /** Where the bill discount came from (customer percent/fixed, manual, promotion). */
  discount_source?: string | null;
  /** Money value of the customer discount on this sale (0 when not a customer discount). */
  customer_discount_amount?: number;
  /** Money value of the WHOLE bill-level discount on this sale. */
  bill_discount_amount?: number;
}

export interface SaleItem {
  id: number;
  sale_id: number;
  product_id: number;
  qty: number;
  unit_price: number;
  discount: number;
  tax_rate: number;
  line_total: number;
  returned_qty?: number;
  promo_id?: number | null;
  promo_name?: string | null;
  product_name?: string | null;
  unit_name?: string | null;
  display_qty?: number | null;
}

export interface Payment {
  id: number;
  sale_id: number;
  mode: string;
  amount: number;
  reference: string | null;
  created_at?: string;
}

export interface SaleDetail extends Sale {
  items: SaleItem[];
  payments: Payment[];
  paymentBreakdown: Record<string, number>;
  subtotal: number;
}

export interface BillLineInput {
  product_id: number;
  qty: number;
  price: number;
  line_discount: number;
  tax_rate: number;
  /** Phase 6, M6.D — the tax is INCLUSIVE (already inside the price). */
  tax_inclusive?: boolean;
  /** Phase 6, M6.D — the bundle this line is (the service expands it). */
  bundle_group_id?: number | null;
  /** Phase 6, M6.D — how many bundles the line is worth. */
  bundle_qty?: number | null;
  box_qty?: number;
  unit_name?: string | null;
  display_qty?: number | null;
}

export interface PaymentInput {
  mode: string;
  amount: number;
  reference?: string | null;
}

export interface SaleInput {
  items: BillLineInput[];
  customer_id?: number | null;
  bill_discount?: number;
  discount_type?: 'amount' | 'percent';
  discount_source?: 'customer_percent' | 'customer_fixed' | 'manual' | 'promotion';
  price_floor_override?: boolean;
  /** Expired stock is blocked. A manager (PIN verified by the UI) may override;
   *  the approving user id and an optional reason are written to the activity log. */
  expired_override?: boolean;
  expired_approved_by?: number | null;
  expired_reason?: string;
  price_overridden?: boolean;
  price_mode?: 'retail' | 'wholesale';
  service_charge?: number;
  service_charge_type?: 'amount' | 'percent';
  freight?: number;
  payments: PaymentInput[];
  notes?: string | null;
}

export interface SaleCreateResult {
  sale: Sale;
  items: SaleItem[];
  payments: Payment[];
  change: number;
  balance: number;
}

export interface HeldBill {
  id: number;
  kind: string;
  label: string | null;
  data: string;
  created_at?: string;
  /** Soft-delete stamp (PHASE 3d). Deleted bills stay visible in Sales History. */
  deleted_at?: string | null;
}

export interface SettingsMap {
  [key: string]: string;
}

export interface CustomerTransaction {
  id: number;
  customer_id: number;
  sale_id: number | null;
  payment_id: number | null;
  amount: number;
  type: string;
  created_at?: string;
  running: number;
}

/** One line item on a credit (udhaar) entry — from a sale bill or a manual entry. */
export interface UdhaarItemLine {
  /** Stable key for React (`sale:<id>` / `manual:<id>`). */
  key: string;
  source: 'sale' | 'manual';
  transaction_id: number | null;
  sale_id: number | null;
  invoice_no: string | null;
  product_id: number | null;
  barcode: string | null;
  name: string;
  unit: string | null;
  qty: number;
  rate: number;
  discount: number;
  line_total: number;
  direction: 'debit' | 'credit';
  batch?: string | null;
  expiry?: string | null;
  created_at?: string | null;
}

/** A ledger row with the item lines it carries and its FIFO settlement state. */
export interface UdhaarLedgerRow extends CustomerTransaction {
  invoice_no: string | null;
  note: string | null;
  reference: string | null;
  cashier_name: string | null;
  direction: 'debit' | 'credit';
  /** Money still owed on this entry after older payments are allocated first. */
  remaining: number;
  paid: boolean;
  due_date: string | null;
  overdue: boolean;
  items: UdhaarItemLine[];
}

export interface UdhaarAccountSummary {
  outstanding: number;
  credit_limit: number;
  available: number;
  last_payment_at: string | null;
  last_sale_at: string | null;
  overdue_amount: number;
  credit_days: number;
  blocked: boolean;
  over_limit: boolean;
  /** Value of all item lines carried on credit (debits only). */
  items_value: number;
}

export interface UdhaarLedger {
  customer: Customer;
  rows: UdhaarLedgerRow[];
  summary: UdhaarAccountSummary;
}

/** Amount owed in one aging bucket. */
export interface UdhaarAgingBucket {
  /** Not yet due (or no credit period configured). */
  current: number;
  /** 1–30 days past due. */
  d1_30: number;
  /** 31–60 days past due. */
  d31_60: number;
  /** 61–90 days past due. */
  d61_90: number;
  /** More than 90 days past due. */
  d90_plus: number;
  /** Sum of the five buckets (reconciled to the customer balance). */
  total: number;
}

/** One customer's row in the aging report. */
export interface UdhaarAgingRow {
  customer_id: number;
  name: string;
  phone: string | null;
  /** The customer's running balance (authoritative outstanding). */
  outstanding: number;
  /** Earliest due date among unpaid debits, or null when nothing is scheduled. */
  oldest_due_date: string | null;
  /** Days past the earliest due date (0 when not overdue / no due date). */
  days_overdue: number;
  buckets: UdhaarAgingBucket;
}

export interface UdhaarAging {
  /** Date the report was computed (YYYY-MM-DD). */
  as_of: string;
  rows: UdhaarAgingRow[];
  totals: UdhaarAgingBucket;
}

/** Generic success/failure result for ledger-mutating operations. */
export interface OpResult {
  ok: boolean;
  message?: string;
}

/** Result of scanning/typing a barcode in the Add Udhaar dialog. */
export interface UdhaarItemLookup {
  found: boolean;
  source: 'inventory' | 'catalog' | 'none';
  /** Inventory products only. */
  product_id: number | null;
  barcode: string | null;
  name: string;
  unit: string | null;
  /** Inventory retail price. */
  retail: number;
  /** Inventory wholesale price (falls back to retail). */
  wholesale: number;
  /** Catalog price. */
  price: number;
  /** Inventory stock on hand (0 for catalog-only items). */
  stock: number;
  batch: string | null;
  expiry: string | null;
}

/** A row in the Add/Return Udhaar grid. */
export interface UdhaarEntryLineInput {
  /** Inventory product id when the line came from stock. */
  product_id?: number | null;
  barcode?: string | null;
  name: string;
  unit?: string | null;
  qty: number;
  rate: number;
  discount?: number;
  batch?: string | null;
  expiry?: string | null;
  /** Persist this barcode → item mapping into the catalog. */
  remember?: boolean;
  /** Create a new inventory product for this line. */
  add_to_inventory?: boolean;
}

export interface UdhaarEntryInput {
  customer_id: number;
  /** ISO date (YYYY-MM-DD); defaults to today. */
  date?: string | null;
  note?: string | null;
  reference?: string | null;
  /** Deduct stock for inventory-backed debit lines (ignored for credit lines). */
  deduct_stock: boolean;
  /**
   * 'debit' = the customer owes the shop (items taken).
   * 'credit' = the shop owes the customer (items returned).
   */
  direction: 'debit' | 'credit';
  lines: UdhaarEntryLineInput[];
  /** Set when a manager PIN authorised a credit-limit override. */
  override_user_id?: number | null;
}

export interface UdhaarEntryResult {
  ok: boolean;
  message: string;
  transaction_id?: number;
  total?: number;
  /** Populated when the credit limit blocked the entry (no PIN supplied). */
  blocked?: boolean;
  credit_limit?: number;
  current_balance?: number;
}

export interface UdhaarCatalogItem {
  id: number;
  barcode: string | null;
  name: string;
  price: number;
  unit: string | null;
  created_at?: string;
}

/** One manual 'Udhaar (items)' entry, with its lines — the credit slip data. */
export interface UdhaarEntryDetail {
  transaction_id: number;
  customer: Customer;
  /** Signed amount on the ledger row (debit positive, credit negative). */
  amount: number;
  direction: 'debit' | 'credit';
  note: string | null;
  reference: string | null;
  deduct_stock: boolean;
  created_at: string | null;
  /** Unsigned total of the lines. */
  total: number;
  items: UdhaarItemLine[];
}

export interface Expense {
  id: number;
  title: string;
  category: string;
  amount: number;
  expense_date: string;
  notes: string | null;
  created_at?: string;
}

export interface ExpiringRow {
  id: number;
  name: string;
  stock_qty: number;
  expiry_date: string;
  days_left: number;
  category_name?: string | null;
}

export interface ProductBatch {
  id: number;
  product_id: number;
  batch_number: string;
  quantity: number;
  cost_price: number;
  expiry_date: string | null;
  received_date: string;
  created_at: string;
}

export interface DashboardData {
  today_sales: number;
  today_bills: number;
  udhaar_due: number;
  low_stock: number;
  /** Phase 1: count of products with stock below zero (oversold) */
  negative_stock: number;
  today_expenses: number;
  top_products: { name: string; qty: number; revenue: number }[];
  recent_sales: { id: number; invoice_no: string; customer_name: string | null; total_amount: number; created_at?: string }[];
  low_stock_items: { id: number; name: string; stock_qty: number; low_stock_threshold: number }[];
  expiring_soon: ExpiringRow[];
  expiry_warning_days: number;
}

export interface SalesDayRow {
  day: string;
  bills: number;
  subtotal: number;
  tax: number;
  discount: number;
  total: number;
}

export interface ProfitLoss {
  revenue: number;
  cogs: number;
  gross: number;
  expenses: number;
  net: number;
  udhaar_collected: number;
}

export interface BestSellerRow {
  name: string;
  qty: number;
  revenue: number;
}

export interface HourlyTrendRow {
  hour: string;
  amount: number;
}

export interface TopProductRow {
  id: number;
  name: string;
  qty_sold: number;
  revenue: number;
}

export interface DailyStats {
  total_sales: number;
  bill_count: number;
  avg_bill: number;
}

/**
 * Phase E — one dashboard metric with its previous-period comparison.
 * `change` is null when the previous period was zero ("N/A", never Infinity).
 */
export interface DashboardMetric {
  value: number;
  previous: number | null;
  change: number | null;
}

export interface DashboardCashDrawer {
  shiftId: number | null;
  opening: number;
  cashSales: number;
  refunds: number;
  cashExpenses: number;
  expected: number;
  variance: number | null;
  isOpen: boolean;
}

export interface DashboardMetrics {
  range: { from: string; to: string; prevFrom: string; prevTo: string; days: number };
  branchId: number | null;
  sales: DashboardMetric;
  bills: DashboardMetric;
  avgBill: DashboardMetric;
  grossProfit: DashboardMetric;
  expenses: DashboardMetric;
  udhaarGiven: DashboardMetric;
  udhaarReceived: DashboardMetric;
  /** The total of the returned bills in the period (a negative number). */
  saleReturns: number;
  /** The cash collected in the period (the cash payment rows). */
  cashCollected: number;
  topProducts: TopProductRow[];
  drawer: DashboardCashDrawer;
  udhaarDue: number;
  udhaarOverdue: number;
  lowStock: number;
  expiring30: number;
  expiring60: number;
  backup: { enabled: boolean; lastBackup: string | null; nextRun: string | null; passphraseSet: boolean };
  tookMs: number;
}

export type ReceiptSettings = Record<string, string>;

export interface WhatsAppStatus {
  connected: boolean;
  phone: string | null;
  qr: string | null;
  error: string | null;
  /**
   * False only where WhatsApp CANNOT work at all (the browser/web build:
   * linking WhatsApp needs a headless WhatsApp Web session, which neither a
   * browser nor a Worker can run). The desktop always reports true — even
   * before the owner has linked their number — so the send button is still
   * offered and the QR flow in Settings still makes sense.
   */
  available?: boolean;
}

export interface WhatsAppSendResult {
  ok: boolean;
  message: string;
}

export interface StockValuation {
  cost_value: number;
  retail_value: number;
  products: number;
  by_category: { name: string | null; cost: number; retail: number; products: number }[];
  /** Phase 1: oversold (negative stock) summary — flagged in the report UI */
  negative_items: number;
  negative_qty: number;
  negative_cost_value: number;
}

/** Phase 1: "Oversold items" report - products currently below zero stock. */
export interface OversoldItemRow {
  product_id: number;
  name: string;
  sku: string | null;
  barcode: string | null;
  category_name: string | null;
  stock_qty: number;
  cost_price: number;
  sale_price: number;
  last_sale_date: string | null;
  last_sale_invoice: string | null;
}

/** Products selling at or below recorded cost (loss-makers). */
export interface BelowCostItemRow {
  product_id: number;
  name: string;
  sku: string | null;
  barcode: string | null;
  category_name: string | null;
  stock_qty: number;
  cost_price: number;
  sale_price: number;
  wholesale_price: number;
  margin_retail: number;
  margin_wholesale: number;
  margin_pct_retail: number | null;
  margin_pct_wholesale: number | null;
}

// ============ v1.6.0 Reports ============

export interface SalesAnalysisSummary {
  total_sales: number;
  bill_count: number;
  avg_bill: number;
  total_discount: number;
  total_tax: number;
}
export interface PaymentBreakdownRow {
  mode: string;
  bill_count: number;
  total: number;
  percentage: number;
}
export interface DailyTrendRow {
  date: string;
  bills: number;
  total: number;
}

export interface DailyTrendRowSimple {
  date: string;
  amount: number;
}
export interface SalesAnalysisResult {
  summary: SalesAnalysisSummary;
  paymentBreakdown: PaymentBreakdownRow[];
  dailyTrend: DailyTrendRow[];
  generatedAt: string;
}

export interface ProductPerformanceRow {
  id: number;
  name: string;
  category: string | null;
  qty_sold: number;
  times_sold: number;
  revenue: number;
  cost: number;
  profit: number;
  profit_margin_pct: number;
  revenue_pct: number;
}
export interface SlowMoverRow {
  id: number;
  name: string;
  category: string | null;
  stock_qty: number;
  cost_price: number;
  sale_price: number;
  last_sale_date: string | null;
  days_no_sale: number | null;
}
export interface CategorySalesRow {
  category: string | null;
  product_count: number;
  qty_sold: number;
  revenue: number;
  avg_price: number;
}
export interface ProductPerformanceResult {
  topProducts: ProductPerformanceRow[];
  slowMovers: SlowMoverRow[];
  categoryAnalysis: CategorySalesRow[];
  generatedAt: string;
}

export interface TopCustomerRow {
  id: number;
  name: string;
  phone: string | null;
  udhaar_balance: number;
  purchase_count: number;
  total_spent: number;
  avg_purchase: number;
  last_purchase: string | null;
  segment: 'VIP' | 'Regular' | 'Udhaar';
}
export interface UdhaarSummary {
  total_customers: number;
  with_balance: number;
  cleared: number;
  total_outstanding: number;
  avg_balance: number | null;
  max_balance: number;
}
export interface UdhaarOverdueRow {
  id: number;
  name: string;
  phone: string | null;
  balance: number;
  last_purchase: string | null;
  days_since_purchase: number | null;
}
export interface CustomerAnalysisResult {
  topCustomers: TopCustomerRow[];
  udhaarSummary: UdhaarSummary;
  udhaarOverdue: UdhaarOverdueRow[];
  generatedAt: string;
}

export interface StockSummary {
  total_skus: number;
  total_value: number;
  out_of_stock: number;
  below_minimum: number;
}
export interface ExpiryAlertRow {
  id: number;
  name: string;
  category: string | null;
  stock_qty: number;
  expiry_date: string;
  days_until_expiry: number;
  status: 'EXPIRED' | 'URGENT' | 'WARNING' | 'OK';
}
export interface TurnoverRow {
  id: number;
  name: string;
  stock_qty: number;
  velocity: 'Fast Mover' | 'Medium' | 'Slow' | 'Dead Stock';
  days_no_sale: number | null;
  last_sale_date: string | null;
}
export interface InventoryAnalysisResult {
  stockSummary: StockSummary;
  expiryAlert: ExpiryAlertRow[];
  turnoverAnalysis: TurnoverRow[];
  generatedAt: string;
}

export interface FinancialPnL {
  gross_sales: number;
  discounts: number;
  net_sales: number;
  cogs: number;
  gross_profit: number;
  tax_paid: number;
  net_profit: number;
  expenses: number;
}
export interface FinancialMargins {
  gross_margin_pct: number;
  net_margin_pct: number;
}
export interface FinancialReportResult {
  pnl: FinancialPnL;
  margins: FinancialMargins;
  generatedAt: string;
}

export interface TaxSummary {
  taxable_sales: number;
  tax_collected: number;
  transaction_count: number;
}
export interface TaxByCategoryRow {
  category: string | null;
  sales: number;
  estimated_gst_17pct: number;
}
export interface TaxReportResult {
  taxSummary: TaxSummary;
  taxByCategory: TaxByCategoryRow[];
  period: { startDate: string; endDate: string };
  generatedAt: string;
}

export interface DailyClosingRow {
  mode: string;
  total: number;
}
export interface DailyClosingResult {
  date: string;
  bill_count: number;
  total_sales: number;
  by_mode: DailyClosingRow[];
  expenses: number;
  expected_cash: number;
  generatedAt: string;
}

export interface ActivityRow {
  id: number;
  user_id: number | null;
  action: string;
  entity: string | null;
  entity_id: number | null;
  details: string | null;
  created_at?: string;
  username?: string | null;
}

export interface Supplier {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  balance: number;
  created_at?: string;
}

export interface SupplierTransaction {
  id: number;
  supplier_id: number;
  purchase_order_id: number | null;
  amount: number;
  type: string;
  created_at?: string;
  running: number;
}

export interface PurchaseOrder {
  id: number;
  supplier_id: number;
  status: string;
  total_amount: number;
  created_at?: string;
  supplier_name?: string | null;
  /** Phase 3 */
  reference_no?: string | null;
  document_type?: 'purchase_order' | 'purchase_invoice' | string;
  import_id?: number | null;
  invoice_date?: string | null;
  /** The expected delivery date (the `delivery_date` column). */
  delivery_date?: string | null;
  notes?: string | null;
  /** The header money of the order. */
  subtotal?: number | null;
  tax_total?: number | null;
  discount_type?: 'amount' | 'percent' | string | null;
  discount_value?: number | null;
  discount_amount?: number | null;
  freight?: number | null;
  /** What was paid right now. */
  paid_amount?: number | null;
  payment_method?: 'cash' | 'bank' | string | null;
  cancel_reason?: string | null;
  updated_at?: string | null;
}

export interface PurchaseItem {
  id: number;
  purchase_order_id: number;
  product_id: number;
  qty: number;
  unit_cost: number;
  product_name?: string | null;
  /** Phase 3 */
  batch_no?: string | null;
  expiry_date?: string | null;
  discount_pct?: number | null;
  tax_pct?: number | null;
  received_qty?: number | null;
  sale_price?: number | null;
  wholesale_price?: number | null;
  /** How many base units ONE purchase unit holds (1 = the piece / kg). */
  unit_multiplier?: number | null;
  /** The ordered quantity in BASE units (the unit the stock is kept in). */
  base_qty?: number | null;
  /** The cost of ONE base unit. */
  cost_per_base?: number | null;
  unit_name?: string | null;
}

export interface PurchaseLineInput {
  product_id: number;
  qty: number;
  unit_cost: number;
  batch_no?: string | null;
  expiry_date?: string | null;
  discount_pct?: number;
  tax_pct?: number;
  sale_price?: number | null;
  wholesale_price?: number | null;
  /** How many base units ONE purchase unit holds (1 = the piece / kg). */
  units_in_base?: number | null;
  unit_name?: string | null;
}

/** The header fields of a new / edited purchase order. */
export interface PurchaseOrderOptions {
  document_type?: 'purchase_order' | 'purchase_invoice';
  reference_no?: string | null;
  invoice_date?: string | null;
  import_id?: number | null;
  status?: 'draft' | 'ordered' | 'pending';
  expected_date?: string | null;
  notes?: string | null;
  discount_type?: 'amount' | 'percent';
  discount_value?: number;
  freight?: number;
  paid_amount?: number;
  payment_method?: 'cash' | 'bank' | null;
}

/** A purchase unit (piece / box / carton) of a product. */
export interface PurchaseProductUnit {
  id: number;
  product_id: number;
  level: 0 | 1 | 2;
  name: string;
  quantity_in_base_units: number;
  barcode: string | null;
  price: number | null;
  is_base: boolean;
}

/** The LIVE inventory data of a product, for one Purchase Order row. */
export interface PurchaseProductRow {
  product_id: number;
  name: string;
  sku: string | null;
  barcode: string | null;
  stock_qty: number;
  min_stock_level: number;
  low_stock_threshold: number;
  reorder_qty: number | null;
  cost_price: number;
  sale_price: number;
  wholesale_price: number | null;
  tax_rate: number;
  is_loose: number | null;
  batch_no: string | null;
  expiry_date: string | null;
  last_supplier_id: number | null;
  last_supplier_name: string | null;
  last_purchase_cost: number | null;
  last_purchase_at: string | null;
  units: PurchaseProductUnit[];
}

/** The last purchase of a product (the read-only block of the product form). */
export interface LastPurchaseInfo {
  last_cost: number | null;
  last_supplier_id: number | null;
  last_supplier_name: string | null;
  last_received_at: string | null;
}

// ============ Phase B: Smart Reorder (purchase suggestions) ============

export interface ReorderSettings {
  /** How many days of sales history the average is taken over. */
  window_days: number;
  /** Extra days of demand kept on top of the lead time. */
  safety_days: number;
  /** How many days the new order should cover once it arrives. */
  cover_days: number;
  /** Fallback lead time for products/suppliers that do not define one. */
  default_lead_days: number;
  /**
   * Scope the demand + on-order figures to the CURRENT branch.
   * Off by default: the suggestions are shop-wide, like the purchase list.
   */
  scope_branch: boolean;
  /**
   * Let the owner pick a WAREHOUSE and read that warehouse's own stock
   * instead of the shop-wide rollup. Off by default.
   */
  scope_warehouse: boolean;
}

export interface ReorderSuggestion {
  product_id: number;
  name: string;
  sku: string | null;
  barcode: string | null;
  category_id: number | null;
  category_name: string | null;
  supplier_id: number | null;
  supplier_name: string | null;
  stock_qty: number;
  on_order_qty: number;
  avg_daily_sales: number;
  days_left: number | null;
  reorder_point: number;
  target_stock: number;
  suggested_qty: number;
  min_stock_level: number;
  reorder_qty: number | null;
  last_cost: number;
  sale_price: number;
  lead_time_days: number;
  expiring_qty: number;
  reason: ReorderReason;
  needs_reorder: boolean;
  below_min_stock: boolean;
}

export interface ReorderListOptions {
  /** Test/advanced override; the screen reads the settings. */
  windowDays?: number;
  supplierId?: number;
  search?: string;
  onlyBelow?: boolean;
  limit?: number;
  /**
   * Read the stock of ONE warehouse instead of the shop-wide rollup
   * (`products.stock_qty`). 0 / undefined = the rollup (the default).
   */
  warehouseId?: number;
}

export interface ReorderCreateResult {
  created: {
    supplier_id: number;
    supplier_name: string;
    po_id: number;
    /** The stored PO total. A draft stores 0 by the existing purchase rule. */
    total: number;
    item_count: number;
  }[];
  skipped: {
    product_id: number;
    name: string;
    reason: 'not_found' | 'inactive' | 'no_supplier' | 'invalid_qty';
  }[];
  failed: { supplier_id: number; supplier_name: string; message: string }[];
}

// ============ Phase 3: Purchase import (Excel / CSV) ============

export interface PurchaseImportRow {
  /** 1-based file line number (header included), for the preview + error report. */
  row: number;
  /** header -> cell text, exactly as parsed. */
  values: Record<string, string>;
}

export interface PurchaseImportParseResult {
  file_name: string;
  sheet: string;
  header_row: number;
  headers: string[];
  rows: PurchaseImportRow[];
}

export interface PurchaseImportOptions {
  /** Write the file's cost rate onto the product's cost price (default true). */
  updateCostPrice?: boolean;
  /** Write sale / wholesale price columns onto the product (default false). */
  updateSalePrice?: boolean;
  /** Skip writes when the value already matches (default false). */
  updateOnlyIfChanged?: boolean;
  /** Merge rows that resolve to the same product (default true). */
  mergeDuplicates?: boolean;
}

export interface PurchaseImportConfirmRow {
  row: number;
  product_id?: number | null;
  /** Create this product when product_id is absent. */
  create_new?: { name: string; barcode?: string; sku?: string } | null;
  qty: string | number;
  unit_cost: string | number;
  sale_price?: string | number | null;
  wholesale_price?: string | number | null;
  discount_pct?: string | number | null;
  tax_pct?: string | number | null;
  batch_no?: string | null;
  expiry_date?: string | null;
  notes?: string | null;
  /**
   * Phase 1, item 1.12 — how many base units ONE purchase unit of this line
   * holds (a box of 12 = 12). The import wizard resolves the file's `unit`
   * column against the product's own units and sends the factor here; 1 (the
   * default) means the file's quantity is already in base units.
   */
  units_in_base?: number | null;
  /** The name of the purchase unit, e.g. "box". */
  unit_name?: string | null;
}

export interface PurchaseImportPayload {
  supplier_id: number;
  document_type: 'purchase_order' | 'purchase_invoice';
  reference_no?: string | null;
  invoice_date?: string | null;
  file_name?: string | null;
  options?: PurchaseImportOptions;
  rows: PurchaseImportConfirmRow[];
}

export interface PurchaseImportSummary {
  import_id: number | null;
  purchase_order_id: number | null;
  imported: number;
  created: number;
  skipped: number;
  failed: number;
  errors: { row: number; message: string }[];
  created_product_ids: number[];
}

export interface PurchaseImportLogRow {
  id: number;
  supplier_id: number | null;
  supplier_name?: string | null;
  document_type: string;
  reference_no: string | null;
  file_name: string | null;
  row_count: number;
  imported_count: number;
  created_count: number;
  skipped_count: number;
  failed_count: number;
  created_at: string;
}

/* ── Stock Adjustment (manual correction + file import) ──────────────────── */

/** One applied adjustment — the audit trail row. */
export interface StockAdjustmentRow {
  id: number;
  product_id: number;
  product_name?: string | null;
  sku?: string | null;
  barcode?: string | null;
  /** The signed change: positive added stock, negative removed it. */
  qty_change: number;
  stock_before: number;
  stock_after: number;
  reason: string;
  note?: string | null;
  batch_no?: string | null;
  expiry_date?: string | null;
  mfg_date?: string | null;
  /** 'manual' = the screen, 'import' = a file. */
  source: 'manual' | 'import';
  import_id?: number | null;
  user_id?: number | null;
  username?: string | null;
  branch_id?: number | null;
  created_at: string;
}

/** What the screen sends for ONE manual adjustment. */
export interface StockAdjustmentInput {
  product_id: number;
  qty_change: number;
  reason: string;
  note?: string | null;
  batch_no?: string | null;
  expiry_date?: string | null;
  mfg_date?: string | null;
}

/** The raw cells of one file row, keyed by the canonical column. */
export interface StockAdjustmentRowValues {
  sku?: string | null;
  barcode?: string | null;
  product_id?: string | null;
  qty_change?: unknown;
  reason?: string | null;
  batch_no?: string | null;
  expiry?: unknown;
  mfg_date?: unknown;
}

/** One row of the import PREVIEW (never applied yet). */
export interface StockAdjustmentPreviewRow {
  /** The file's line number (1-based). */
  row: number;
  product_id: number | null;
  product_name: string | null;
  sku?: string | null;
  barcode?: string | null;
  qty_change: number | null;
  reason: string;
  batch_no?: string | null;
  expiry_date?: string | null;
  mfg_date?: string | null;
  /** How the product was found (so the owner can see the match). */
  matched_by: 'product_id' | 'sku' | 'barcode' | 'none';
  /** True when the row may be applied. */
  ok: boolean;
  /** Every problem with the row (empty when `ok`). */
  errors: string[];
  /** The raw cells — sent back to the service, which re-checks them. */
  values: StockAdjustmentRowValues;
}

/** The whole import preview. */
export interface StockAdjustmentPreview {
  file_name: string;
  total: number;
  valid: number;
  invalid: number;
  rows: StockAdjustmentPreviewRow[];
}

/** What one imported file did. */
export interface StockAdjustmentImportResult {
  import_id: number | null;
  applied: number;
  failed: number;
  skipped: number;
  errors: { row: number; message: string }[];
}

/** One imported file (the import log). */
export interface StockAdjustmentImportBatchRow {
  id: number;
  file_name?: string | null;
  row_count: number;
  applied_count: number;
  failed_count: number;
  created_at: string;
  username?: string | null;
}

export interface PurchasePriceRow {
  id: number;
  unit_cost: number;
  created_at?: string;
  product_name?: string | null;
}

export interface ReturnRow {
  id: number;
  sale_id: number;
  reason: string | null;
  refund_amount: number;
  refund_mode: string;
  restock: number;
  created_at?: string;
  invoice_no?: string | null;
  customer_name?: string | null;
}

export interface ReturnItemRow {
  id: number;
  return_id: number;
  sale_item_id: number;
  product_id: number;
  qty: number;
  unit_price: number;
  product_name?: string | null;
}

export interface ReturnInputItem {
  sale_item_id: number;
  qty: number;
  unit_price: number;
}

/** One cart line the Billing "Return / Refund" flow refunds (no invoice needed). */
export interface ReturnBillItemInput {
  product_id: number;
  qty: number;
  unit_price: number;
}

export interface ReturnBillInput {
  items: ReturnBillItemInput[];
  customer_id?: number | null;
  reason?: string;
  note?: string;
  /** 'cash' | 'credit' | any configured payment mode. Defaults to 'cash'. */
  refund_mode: string;
  restock: boolean;
  /** Optional original invoice the return is being filed against. */
  linked_sale_id?: number | null;
}

export interface CashRefundRow {
  id: number;
  amount: number;
  reason: string | null;
  mode: string;
  user_id: number | null;
  shift_id: number | null;
  created_at?: string;
  username?: string | null;
}

/** One amendment row as the UI and the test see it. */
export interface BillAmendRow {
  id: number;
  saleId: number;
  userId: number | null;
  username: string | null;
  reason: string;
  kind: string;
  before: unknown;
  after: unknown;
  cashEffect: number;
  creditEffect: number;
  shiftId: number | null;
  createdAt: string;
}

/** The whole amend screen's state. */
export interface BillAmendView {
  saleId: number;
  invoiceNo: string;
  total: number;
  createdAt: string;
  status: string;
  customerId: number | null;
  customerName: string | null;
  notes: string | null;
  payments: BillAmendPaymentRow[];
  credit: number;
  split: BillAmendSplit;
  /** The lines of the bill — the Items tab edits these. */
  items: BillAmendItemLine[];
  /**
   * The bill-level numbers the total is made of, so the Items tab can show
   * the NEW total before the amendment is saved (and not guess at it).
   */
  billDiscount: number;
  discountType: 'amount' | 'percent';
  serviceCharge: number;
  serviceChargeType: 'amount' | 'percent';
  freight: number;
  /** Whether this bill may have its items changed at all. */
  itemsAllowed: boolean;
  /** Why the items cannot be changed (the message the owner reads). */
  itemsBlockedReason: string | null;
  amendedCount: number;
  lastAmendedAt: string | null;
  amendments: BillAmendRow[];
  allowed: boolean;
  blockedReason: string | null;
  maxDaysBack: number;
  daysBack: number;
  allowManager: boolean;
}

/** The result of one amendment. */
export interface BillAmendResult {
  ok: true;
  amendment: BillAmendRecord;
  state: BillAmendState;
  cashEffect: number;
  creditEffect: number;
}

export interface AuditRow {
  id: number;
  user_id: number;
  status: 'in_progress' | 'completed' | 'cancelled';
  total_items: number;
  total_variance: number;
  notes: string | null;
  completed_at?: string;
  created_at?: string;
  username?: string | null;
  overage?: number;
  shortage?: number;
}

export interface AuditItemRow {
  id: number;
  audit_id: number;
  product_id: number;
  system_qty: number;
  counted_qty: number | null;
  variance: number;
  product_name?: string | null;
  barcode?: string | null;
  category_name?: string | null;
  unit_symbol?: string | null;
}

export interface AuditCountInput {
  product_id: number;
  counted_qty: number;
}

export type PromotionType = 'percent' | 'fixed' | 'bogo';
export type PromotionScope = 'product' | 'category';

export interface PromotionRow {
  id: number;
  name: string;
  type: PromotionType;
  scope: PromotionScope;
  product_id: number | null;
  category_id: number | null;
  discount_value: number;
  buy_qty: number;
  free_qty: number;
  start_date: string | null;
  end_date: string | null;
  active: number;
  created_at?: string;
  product_name?: string | null;
  category_name?: string | null;
}

export interface PromotionInput {
  name: string;
  type: PromotionType;
  scope: PromotionScope;
  product_id?: number | null;
  category_id?: number | null;
  discount_value: number;
  buy_qty?: number;
  free_qty?: number;
  start_date?: string | null;
  end_date?: string | null;
  active?: boolean;
}

export interface ResolvedPromotion {
  product_id: number;
  base_price: number;
  effective_price: number;
  saved: number;
  promo_id: number | null;
  promo_name: string | null;
  promo_type: PromotionType | null;
}

export interface ShiftRow {
  id: number;
  user_id: number;
  username?: string;
  start_cash: number;
  end_cash: number | null;
  expected_cash: number | null;
  variance: number | null;
  forced: number;
  opened_at: string;
  closed_at: string | null;
  notes: string | null;
}

export interface ShiftDetail extends ShiftRow {
  sales: { id: number; invoice_no: string; total_amount: number; status: string; created_at: string }[];
  cash_sales: number;
  cash_refunds: number;
  cash_expenses: number;
  expenses: ExpenseRow[];
  expected_preview: number;
  breakdown: CashDrawerBreakdown;
}

// ── Phase F — HR-Lite (staff, attendance, salary) ──────────────────────────
// The shapes cross IPC, so they live in the shared file. The payroll maths
// itself is pure and lives in `src/shared/payrollMath.ts`.

export type HrEmployeeStatus = 'active' | 'terminated' | 'on_leave';

export interface HrEmployee {
  id: number;
  user_id: number | null;
  /** The linked login's username, when there is one. */
  username: string | null;
  code: string;
  name: string;
  role: string;
  phone: string | null;
  cnic: string | null;
  hire_date: string | null;
  status: HrEmployeeStatus;
  salary_structure_id: number | null;
  /** The linked structure's name, when there is one. */
  structure_name: string | null;
  /** The linked structure's basic pay (0 when there is no structure). */
  basic: number;
  created_at: string;
}

export interface HrEmployeeInput {
  name: string;
  role?: string;
  phone?: string;
  cnic?: string;
  hire_date?: string | null;
  status?: HrEmployeeStatus;
  salary_structure_id?: number | null;
  user_id?: number | null;
  /** Optional — generated (`EMP001`) when omitted. */
  code?: string;
}

export interface HrSalaryStructure {
  id: number;
  name: string;
  basic: number;
  allowances: PayrollStructureItem[];
  deductions: PayrollStructureItem[];
  created_at: string;
}

export interface HrStructureInput {
  name: string;
  basic: number;
  allowances?: PayrollStructureItem[];
  deductions?: PayrollStructureItem[];
}

export type HrAttendanceStatus = 'present' | 'absent' | 'leave' | 'half';

export interface HrAttendanceRow {
  id: number;
  employee_id: number;
  employee_code: string;
  employee_name: string;
  date: string;
  status: HrAttendanceStatus;
  in_time: string | null;
  out_time: string | null;
  shift_id: number | null;
  note: string | null;
}

export interface HrAttendanceInput {
  employee_id: number;
  date: string;
  status: HrAttendanceStatus;
  in_time?: string | null;
  out_time?: string | null;
  note?: string | null;
}

export interface HrAdvanceRow {
  id: number;
  employee_id: number;
  employee_code: string;
  employee_name: string;
  amount: number;
  recovered_amount: number;
  /** `amount - recovered_amount`, never negative. */
  outstanding: number;
  date: string;
  reason: string | null;
  recovered: number;
}

export interface HrAdvanceInput {
  employee_id: number;
  amount: number;
  date: string;
  reason?: string;
}

export interface HrPayrollLine {
  id: number;
  payroll_run_id: number;
  employee_id: number;
  employee_code: string;
  employee_name: string;
  basic: number;
  allowances: number;
  deductions: number;
  commission: number;
  advance_recovery: number;
  absence_deduction: number;
  absent_days: number;
  net: number;
}

export type HrPayrollStatus = 'draft' | 'locked' | 'posted';

export interface HrPayrollRun {
  id: number;
  month: string;
  status: HrPayrollStatus;
  total_gross: number;
  total_net: number;
  total_advances: number;
  total_commission: number;
  employee_count: number;
  created_by: number | null;
  created_at: string;
  locked_at: string | null;
  locked_by: number | null;
  posted_at: string | null;
  posted_by: number | null;
  expense_id: number | null;
  note: string | null;
}

export interface HrPayrollDetail extends HrPayrollRun {
  lines: HrPayrollLine[];
}

/**
 * Phase D — the automatic-backup schedule.
 *
 * Mirrors `BackupSchedule` in `src/main/services/backup.ts` so the renderer
 * can talk about the schedule without importing a main-process module.
 */
export interface BackupSchedule {
  enabled: boolean;
  /** "02:00" — the local time the daily backup runs at. */
  time: string;
  /** How many days of backups are kept. */
  retentionDaily: number;
  /** How many weeks of backups are kept. */
  retentionWeekly: number;
  /** Encrypt the backup file with the passphrase from the vault. */
  encrypt: boolean;
  /** A second drive (USB / network share) that receives a mirror copy. */
  usbPath?: string;
  /** Mirror the backup to the configured cloud folder. */
  cloudEnabled: boolean;
}

export interface BackupResult {
  localPath: string;
  cloudPath: string | null;
  cloudOk: boolean;
  cloudError: string | null;
}

export interface PrinterInfo {
  name: string;
  displayName: string;
  description: string;
  isDefault: boolean;
  /** File-output / OneNote / fax-style software printers — they never print to paper. */
  isVirtual: boolean;
}

export interface PaperSpecInfo {
  kind: string;
  label: string;
  widthMm: number;
  contentMm: number;
  padMm: number;
  fixedHeightMm: number | null;
}

export interface LabelSpecInfo {
  kind: string;
  label: string;
  w: number;
  h: number;
  sheetCols: number;
  gap: number;
  barH: number;
  fontPt: number;
}

export interface PrinterSettingsSnapshot {
  receiptPrinter: string;
  invoicePrinter: string;
  labelPrinter: string;
  /** Phase J — the kitchen printer slot (the Kitchen Order Ticket goes here). */
  kitchenPrinter: string;
  receiptPaper: string;
  invoicePaper: string;
  labelPaper: string;
  labelLayout: 'roll' | 'sheet';
  printMode: 'silent' | 'dialog';
  /** Printer head resolution used to rasterise barcode bars. */
  barcodeDpi: number;
  papers: Record<string, PaperSpecInfo>;
  labelSizes: Record<string, LabelSpecInfo>;
  /** Web-only receipt printing settings (Settings → Printing → Receipt printing on web). */
  webPrint?: WebPrintSettings;
}

export interface PrintResult {
  ok: boolean;
  message: string;
  /**
   * Phase 4, item 4.14 — the notes a successful print carries (e.g. "the
   * template did not fit the paper, so another layout was used"). They used
   * to be glued onto `message`, and the renderer threw every successful
   * message away, so the owner never saw them.
   */
  warnings?: string[];
}

/**
 * The preview window's toolbar labels (Phase 4, item 5).
 *
 * The toolbar is built in the MAIN process (it is injected into a plain
 * `BrowserWindow` with no preload), so it cannot read the renderer's i18n
 * files. The renderer therefore sends the TRANSLATED strings with the
 * request, and the main process falls back to English when they are absent.
 */
export interface PrintPreviewLabels {
  /** The main button — "Print receipt". */
  print?: string;
  /** "Download PDF". */
  pdf?: string;
  /** "WhatsApp". */
  whatsapp?: string;
  /** "Close". */
  close?: string;
  /** The copies box's tooltip — "Number of copies". */
  copies?: string;
  /** The label shown while the button is busy — "Printing…". */
  printing?: string;
  /** "Saving…" (the PDF button). */
  saving?: string;
  /** "Sending…" (the WhatsApp button). */
  sending?: string;
  /** The prefix of a failure message — "Error: ". */
  error?: string;
}

/**
 * Per-call options for printing / previewing a receipt (Phase 4).
 *  - `copies`   overrides the shop's `receipt_copies` setting for one job.
 *  - `duplicate` marks a reprint of an ALREADY-ISSUED sale → "DUPLICATE COPY".
 *  - `amendedVersion` prints the CURRENT (amended) state and carries the
 *    "AMENDED" marker with the amendment count.
 *  - `kickDrawer` pulses the cash drawer after a successful print.
 *  - `labels`   the preview toolbar's own strings, in the shop's language.
 */
export interface PrintSaleOptions {
  copies?: number;
  duplicate?: boolean;
  amendedVersion?: boolean;
  kickDrawer?: boolean;
  labels?: PrintPreviewLabels;
}

/**
 * Where a free trial currently stands.
 *
 * `serverAnchored` is the field worth understanding: while it is false the countdown
 * is only a local guess, written on first run so an offline shop is not locked out.
 * The server confirms (and can only shorten) it on the first successful check, which
 * is what stops an uninstall-and-reinstall from buying another trial.
 */
export interface TrialStatus {
  isTrial: boolean;
  active: boolean;
  daysLeft: number;
  totalDays: number;
  startedAt: string;
  expiresAt: string;
  serverAnchored: boolean;
}

export interface PosBridge {
  app: {
    /** Which build is running: the Electron app or the browser app at /app. */
    platform: 'desktop' | 'web';
    getVersion: () => Promise<string>;
    quit: () => Promise<void>;
    onOpenSupportRecovery: (callback: () => void) => () => void;
    /**
     * Open the client guide. On the desktop the bundled PDF is opened with
     * the OS PDF reader; in the browser the website copy is opened. It NEVER
     * throws — the result says what happened.
     */
    openClientGuide: (language?: 'auto' | ClientGuideLanguage) => Promise<ClientGuideOpenResult>;
  };
  scaleBarcode: {
    parse: (barcode: string) => Promise<ScaleBarcodeResult>;
    isScaleItem: (barcode: string) => Promise<boolean>;
    listPluMappings: () => Promise<ScalePluMapping[]>;
  };
  updater: {
    check: () => Promise<string>;
    install: () => Promise<string>;
    getState: () => Promise<string>;
    onStatus: (callback: (status: { state: string; detail?: string }) => void) => () => void;
  };
  inventory: {
    list: (search?: string, includeInactive?: boolean, categoryId?: number, stockStatus?: 'in_stock' | 'low_stock' | 'out_of_stock' | 'negative_stock' | 'below_cost', supplierId?: number, expiryFrom?: string, expiryTo?: string) => Promise<Product[]>;
    get: (id: number) => Promise<Product | null>;
    getByBarcode: (barcode: string) => Promise<Product | null>;
    create: (input: ProductInput) => Promise<Product>;
    update: (id: number, input: ProductInput) => Promise<Product>;
    remove: (id: number) => Promise<boolean>;
    adjustStock: (
      productId: number,
      changeQty: number,
      reason: string,
      refType?: string | null,
      refId?: number | null
    ) => Promise<Product>;
    movements: (productId?: number) => Promise<StockMovement[]>;
    getBatches: (productId: number) => Promise<ProductBatch[]>;
    getUnits: (productId: number) => Promise<ProductUnit[]>;
    lowStock: () => Promise<Product[]>;
    categories: () => Promise<Category[]>;
    createCategory: (name: string) => Promise<Category>;
    units: () => Promise<Unit[]>;
    generateBarcode: () => Promise<string>;
  };
  stockLedger: {
    get: (query: StockLedgerQuery) => Promise<StockLedgerResult>;
  };
  stockAdjustment: {
    list: (opts?: { productId?: number; limit?: number }) => Promise<StockAdjustmentRow[]>;
    listImports: (limit?: number) => Promise<StockAdjustmentImportBatchRow[]>;
    adjust: (input: StockAdjustmentInput) => Promise<StockAdjustmentRow>;
    previewImport: (fileName: string, payload: unknown) => Promise<StockAdjustmentPreview>;
    import: (payload: {
      file_name?: string | null;
      rows?: { row?: number; values?: StockAdjustmentRowValues }[];
    }) => Promise<StockAdjustmentImportResult>;
    saveTemplate: () => Promise<boolean | string>;
    exportCsv: (opts?: { productId?: number; limit?: number }) => Promise<boolean | string>;
  };
  productDimensions: {
    masters: () => Promise<ProductMasters>;
    companies: () => Promise<CompanyRow[]>;
    createCompany: (name: string) => Promise<CompanyRow>;
    renameCompany: (id: number, name: string) => Promise<CompanyRow>;
    deleteCompany: (id: number) => Promise<boolean>;
    subCategories: (categoryId?: number | null) => Promise<SubCategoryRow[]>;
    createSubCategory: (categoryId: number | null, name: string) => Promise<SubCategoryRow>;
    renameSubCategory: (id: number, name: string) => Promise<SubCategoryRow>;
    deleteSubCategory: (id: number) => Promise<boolean>;
    taxGroups: () => Promise<TaxGroupRow[]>;
    createTaxGroup: (name: string, rates: TaxRate[]) => Promise<TaxGroupRow>;
    updateTaxGroup: (id: number, name: string, rates: TaxRate[]) => Promise<TaxGroupRow>;
    deleteTaxGroup: (id: number) => Promise<boolean>;
    groups: () => Promise<ProductGroupRow[]>;
    groupByBarcode: (barcode: string) => Promise<ProductGroupRow | null>;
    createGroup: (input: {
      name: string;
      barcode?: string | null;
      sale_price?: number | null;
    }) => Promise<ProductGroupRow>;
    updateGroup: (
      id: number,
      input: { name: string; barcode?: string | null; sale_price?: number | null }
    ) => Promise<ProductGroupRow>;
    deleteGroup: (id: number) => Promise<boolean>;
    groupItems: (groupId: number) => Promise<ProductGroupItemRow[]>;
    addGroupItem: (groupId: number, productId: number, qty: number) => Promise<ProductGroupItemRow>;
    updateGroupItem: (id: number, qty: number) => Promise<ProductGroupItemRow>;
    removeGroupItem: (id: number) => Promise<boolean>;
    groupTaxRate: (groupId: number) => Promise<number>;
    groupsForProduct: (productId: number) => Promise<(ProductGroupRow & { qty: number })[]>;
    expandBundle: (
      groupId: number,
      qty: number,
      price: number,
      discount?: number,
      tax?: number
    ) => Promise<BundleExpansion>;
  };
  warehouses: {
    list: () => Promise<WarehouseRow[]>;
    create: (name: string) => Promise<WarehouseRow>;
    update: (id: number, name: string) => Promise<WarehouseRow>;
    delete: (id: number) => Promise<boolean>;
    setDefault: (id: number) => Promise<boolean>;
    stock: (productId: number) => Promise<WarehouseStockRow[]>;
    adjustStock: (productId: number, warehouseId: number, changeQty: number, reason: string) => Promise<WarehouseStockRow>;
    transfers: (from?: number, to?: number, status?: string) => Promise<WarehouseTransferRow[]>;
    createTransfer: (input: { from_warehouse_id: number; to_warehouse_id: number; note?: string | null; items: { product_id: number; qty: number }[] }) => Promise<WarehouseTransferRow>;
    receiveTransfer: (id: number) => Promise<WarehouseTransferRow>;
    cancelTransfer: (id: number) => Promise<boolean>;
  };
  serials: {
    list: (productId?: number, warehouseId?: number, status?: string) => Promise<SerialNumberRow[]>;
    add: (serial: string, productId: number, warehouseId: number) => Promise<SerialNumberRow>;
    addBatch: (serials: string[], productId: number, warehouseId: number) => Promise<number>;
    remove: (serial: string, productId: number) => Promise<boolean>;
    assignToSale: (serials: string[], productId: number, saleItemId: number) => Promise<number>;
    releaseFromSale: (saleItemId: number) => Promise<number>;
    availableCount: (productId: number, warehouseId?: number) => Promise<number>;
  };
  purchaseReturns: {
    create: (input: CreatePurchaseReturnInput) => Promise<PurchaseReturnDetail>;
    list: (supplierId?: number) => Promise<PurchaseReturnDetail[]>;
    get: (id: number) => Promise<PurchaseReturnDetail | null>;
    lines: (purchaseOrderId?: number | null, supplierId?: number | null) => Promise<ReturnablePurchaseLine[]>;
    returnableQty: (purchaseItemId: number) => Promise<number>;
  };
  payments: {
    out: (input: PaymentOutInput) => Promise<PaymentOutRow>;
    outList: (supplierId?: number) => Promise<PaymentOutRow[]>;
    outModes: () => Promise<string[]>;
    areas: () => Promise<AreaRow[]>;
    areaCreate: (name: string) => Promise<AreaRow>;
    areaRename: (id: number, name: string) => Promise<AreaRow>;
    areaDelete: (id: number) => Promise<boolean>;
    customerArea: (customerId: number, areaId: number | null) => Promise<boolean>;
    areaCustomers: (areaId?: number | null) => Promise<AreaCustomerRow[]>;
    bulkIn: (input: BulkCollectInput) => Promise<BulkCollectResult>;
    batches: (limit?: number) => Promise<PaymentBatchRow[]>;
    batchItems: (batchId: number) => Promise<PaymentBatchItemRow[]>;
  };
  sales: {
    create: (input: SaleInput) => Promise<SaleCreateResult>;
    get: (id: number) => Promise<(Sale & { items: SaleItem[]; payments: Payment[] }) | null>;
    list: (from?: string, to?: string, includeVoided?: boolean, customerId?: number, userId?: number, paymentMode?: string, productId?: number, minAmount?: number, maxAmount?: number, saleNo?: string, sortBy?: 'date' | 'amount' | 'saleNo', sortOrder?: 'asc' | 'desc', onlyMySales?: boolean, status?: 'completed' | 'voided' | 'held' | 'returned' | 'all') => Promise<Sale[]>;
    void: (id: number, reason: string) => Promise<boolean>;
    nextInvoiceNo: () => Promise<string>;
    hold: (kind: 'held' | 'quotation', label: string, data: unknown) => Promise<HeldBill>;
    heldBills: (kind?: 'held' | 'quotation') => Promise<HeldBill[]>;
    getHeld: (id: number) => Promise<HeldBill | null>;
    resumeHeld: (id: number) => Promise<HeldBill | null>;
    deleteHeld: (id: number, reason?: string) => Promise<boolean>;
  };
  /** PHASE 3d — the Sales History timeline (one call returns every event type). */
  history: {
    defaults: () => Promise<HistoryFilters>;
    list: (filters: HistoryFilters, page?: number, pageSize?: number) => Promise<HistoryListResult>;
    counts: (filters: HistoryFilters) => Promise<HistoryTypeCount[]>;
    summary: (filters: HistoryFilters) => Promise<HistorySummary>;
    openHeldCount: () => Promise<number>;
    detail: (eventId: number) => Promise<HistoryDetail | null>;
    print: (filters: HistoryFilters) => Promise<{ ok: boolean; message: string }>;
    presetRange: (preset: string) => Promise<{ from: string; to: string }>;
  };
  customers: {
    list: () => Promise<Customer[]>;
    create: (name: string, phone?: string, openingBalance?: number) => Promise<Customer>;
    ledger: (customerId: number) => Promise<CustomerTransaction[]>;
    receivePayment: (customerId: number, amount: number, mode: string, note?: string) => Promise<Customer>;
    setCreditLimit: (customerId: number, limit: number) => Promise<Customer>;
    /** Full profile read used by the Edit / Profile dialogs. */
    get: (id: number) => Promise<Customer | null>;
    /** Create (no id) or update (with id) from the tabbed form. */
    save: (input: CustomerInput, id?: number | null) => Promise<{ ok: boolean; message?: string; customer?: Customer }>;
    deactivate: (id: number) => Promise<Customer>;
    reactivate: (id: number) => Promise<Customer>;
    /** Hard delete — refused when the customer has any transactions or sales. */
    remove: (id: number) => Promise<{ ok: boolean; message?: string }>;
    findDuplicates: (opts: { phone?: string | null; name?: string; excludeId?: number | null }) => Promise<CustomerDuplicates>;
    /** Owner-only: move all history from one customer onto another and delete the source. */
    merge: (sourceId: number, targetId: number) => Promise<{ ok: boolean; message?: string; merged?: number }>;
  };
  udhaar: {
    /** Ledger with item lines, FIFO settlement + header summary in one call. */
    ledger: (customerId: number) => Promise<UdhaarLedger>;
    /** Barcode/SKU lookup: inventory first, then the Udhaar item catalog. */
    lookupItem: (code: string) => Promise<UdhaarItemLookup>;
    /** Name autocomplete across inventory + catalog. */
    searchItems: (term: string) => Promise<UdhaarItemLookup[]>;
    /** Create a manual 'Udhaar (items)' entry (debit) or a return (credit). */
    createEntry: (input: UdhaarEntryInput) => Promise<UdhaarEntryResult>;
    catalogList: () => Promise<UdhaarCatalogItem[]>;
    catalogUpsert: (item: { id?: number; barcode?: string | null; name: string; price: number; unit?: string | null }) => Promise<UdhaarCatalogItem>;
    catalogDelete: (id: number) => Promise<boolean>;
    catalogExport: () => Promise<boolean | string>;
    catalogImport: () => Promise<{ ok: boolean; message: string; imported?: number }>;
    catalogExportData: () => Promise<boolean | string>;
    catalogImportFromData: (text: string) => Promise<{ ok: boolean; message: string; imported?: number }>;
    /** Print a slip for one manual entry (thermal roll only). */
    printEntrySlip: (transactionId: number, paper?: 'thermal80' | 'thermal58') => Promise<PrintResult>;
    /** WhatsApp a slip for one manual entry. */
    shareEntrySlip: (transactionId: number, phone?: string) => Promise<WhatsAppSendResult>;
    printStatement: (customerId: number, from?: string, to?: string, paper?: 'a4' | 'thermal80' | 'thermal58') => Promise<PrintResult>;
    previewStatement: (customerId: number, from?: string, to?: string, paper?: 'a4' | 'thermal80' | 'thermal58', labels?: PrintPreviewLabels) => Promise<PrintResult>;
    exportStatementPdf: (customerId: number, from?: string, to?: string, paper?: 'a4' | 'thermal80' | 'thermal58') => Promise<{ ok: boolean; message: string; data?: Blob | Uint8Array }>;
    /** WhatsApp a text statement (item list included). */
    shareStatement: (customerId: number, from?: string, to?: string, phone?: string) => Promise<WhatsAppSendResult>;
    /** Receivables aging across every customer with a balance. */
    aging: () => Promise<UdhaarAging>;
    /** Owner-only: forgive part of a customer's debt (writes a negative ledger row). */
    writeOff: (customerId: number, amount: number, note?: string) => Promise<{ ok: boolean; message?: string; customer?: Customer }>;
    /** WhatsApp a short payment reminder to the customer's phone. */
    remind: (customerId: number, phone?: string) => Promise<WhatsAppSendResult>;
  };
  settings: {
    getAll: () => Promise<SettingsMap>;
    set: (key: string, value: string) => Promise<void>;
    chooseCloudFolder: () => Promise<string | null>;
  };
  printing: {
    printSale: (saleId: number, template?: string, opts?: PrintSaleOptions) => Promise<PrintResult>;
    printLabel: (productId: number, copies?: number) => Promise<PrintResult>;
    printBarcodeLabel: (productId: number, copies?: number) => Promise<PrintResult>;
    printBarcodeBatch: (productIds: number[], size?: string, copies?: number) => Promise<PrintResult>;
    previewBarcodeBatch: (productIds: number[], size?: string, copies?: number, labels?: PrintPreviewLabels) => Promise<PrintResult>;
    printBarcodeBatchWithOptions: (productIds: number[], size?: string, copies?: number, options?: { printer?: string; xOffset?: number; yOffset?: number; mirror?: boolean; rotation?: number; template?: unknown; run?: unknown }) => Promise<PrintResult>;
    exportLabelBatchToPDF: (productIds: number[], template: any, size?: string, copies?: number, run?: unknown) => Promise<{ ok: boolean; message: string; data?: Blob | Uint8Array }>;
    exportLabelBatchToPNG: (productIds: number[], template: any, size?: string, copies?: number, run?: unknown) => Promise<{ ok: boolean; message: string; data?: Blob | Uint8Array }>;
    printCalibrationLabel: (size: string) => Promise<PrintResult>;
    openCashDrawer: () => Promise<{ ok: boolean; message: string }>;
    previewReceipt: (saleId: number, template?: string, opts?: PrintSaleOptions) => Promise<PrintResult>;
    reprintLastReceipt: () => Promise<PrintResult>;
    previewInvoice: (saleId: number, opts?: PrintSaleOptions) => Promise<PrintResult>;
    printInvoice: (saleId: number) => Promise<PrintResult>;
    // Phase 5: X/Z reports
    printXReport: (shiftId?: number) => Promise<PrintResult>;
    printZReport: () => Promise<PrintResult>;
    previewXReport: (shiftId?: number) => Promise<string | null>;
    previewZReport: () => Promise<string | null>;
    printDrawerSummary: (data: { opening_cash: number; closing_cash: number; cash_sales: number; card_sales: number; udhaar_sales: number; other_payments: number; cash_refunds: number; cash_in: number; cash_out: number; cash_expenses: number; expected_cash: number; actual_cash: number; variance: number; opened_at: string; closed_at: string; cashier: string; notes?: string }) => Promise<PrintResult>;
    getPrinters: () => Promise<PrinterInfo[]>;
    getPrinterSettings: () => Promise<PrinterSettingsSnapshot>;
    setPrinter: (slot: string, printer: string) => Promise<{ ok: boolean; message: string }>;
    setPaper: (slot: string, paper: string) => Promise<{ ok: boolean; message: string }>;
    setLabelLayout: (layout: string) => Promise<{ ok: boolean; message: string }>;
    printTestSheet: (paper?: string) => Promise<PrintResult>;
    /** Web only: prints a sample receipt with a 10 cm ruler line through the web print document. */
    printWebTest: () => Promise<PrintResult>;
  };
  licensing: {
    activate: (key: string) => Promise<string>;
    check: () => Promise<string>;
    trialStatus: () => Promise<TrialStatus>;
  };
  reports: {
    dashboard: () => Promise<DashboardData>;
    metrics: (options: { from: string; to: string; prevFrom: string; prevTo: string; branchId?: number | null }) => Promise<DashboardMetrics>;
    expiringSoon: (days?: number) => Promise<ExpiringRow[]>;
    salesReport: (from?: string, to?: string) => Promise<SalesDayRow[]>;
    profitLoss: (from?: string, to?: string) => Promise<ProfitLoss>;
    bestSellers: (from?: string, to?: string, limit?: number) => Promise<BestSellerRow[]>;
    stockValuation: () => Promise<StockValuation>;
    oversoldItems: () => Promise<OversoldItemRow[]>;
    belowCostItems: () => Promise<BelowCostItemRow[]>;
    expenses: (from?: string, to?: string) => Promise<Expense[]>;
    addExpense: (input: { title: string; category: string; amount: number; expense_date?: string; notes?: string }) => Promise<Expense>;
    deleteExpense: (id: number) => Promise<boolean>;
    getDailySalesTrend: (from?: string, to?: string) => Promise<HourlyTrendRow[]>;
    getDailySalesTrendDaily: (from?: string, to?: string) => Promise<DailyTrendRow[]>;
    getTopProducts: (limit?: number, from?: string, to?: string) => Promise<TopProductRow[]>;
    getDailyStats: (from?: string, to?: string) => Promise<DailyStats>;
    getReceiptSettings: () => Promise<ReceiptSettings>;
    updateReceiptSetting: (key: string, value: string) => Promise<boolean>;
    getSalesAnalysis: (from?: string, to?: string) => Promise<SalesAnalysisResult>;
    getProductPerformance: (from?: string, to?: string) => Promise<ProductPerformanceResult>;
    getCustomerAnalysis: () => Promise<CustomerAnalysisResult>;
    getInventoryAnalysis: () => Promise<InventoryAnalysisResult>;
    getFinancialReport: (from?: string, to?: string) => Promise<FinancialReportResult>;
    getTaxReport: (from?: string, to?: string) => Promise<TaxReportResult>;
    getDailyClosing: (date: string) => Promise<DailyClosingResult>;
    exportReportPDF: (reportType: string, data: unknown) => Promise<string | null>;
    exportReportExcel: (reportType: string, data: unknown) => Promise<string | null>;
  };
  whatsapp: {
    getStatus: () => Promise<WhatsAppStatus>;
    start: () => Promise<WhatsAppStatus>;
    send: (phone: string, text: string) => Promise<WhatsAppSendResult>;
    sendSaleReceipt: (saleId: number, phone?: string) => Promise<WhatsAppSendResult>;
    onQr: (callback: (qr: string | null) => void) => () => void;
    onStatus: (callback: (status: { connected: boolean; phone?: string | null; error?: string | null }) => void) => () => void;
  };
  activity: {
    list: (limit?: number) => Promise<ActivityRow[]>;
  };
  auth: {
    verify: (username: string, password: string) => Promise<boolean>;
    login: (username: string, password: string) => Promise<LoginResult>;
    loginWithPin: (pin: string) => Promise<LoginResult>;
    logout: () => Promise<boolean>;
    currentUser: () => Promise<UserRow | null>;
    refreshSession: () => Promise<UserRow | null>;
    verifyForUser: (userId: number, secret: string) => Promise<boolean>;
    getSecurityPolicy: () => Promise<{
      min_password_length: number;
      require_uppercase: boolean;
      require_lowercase: boolean;
      require_numbers: boolean;
      require_special_chars: boolean;
      password_expiry_days: number;
      session_timeout_minutes: number;
      allow_remember_me: boolean;
      two_factor_enabled: boolean;
    }>;
    defaultPasswordActive: () => Promise<boolean>;
  };
  recovery: {
    getStatus: (userId: number) => Promise<RecoveryStatus>;
    setSecurity: (userId: number, question: string, answer: string) => Promise<RecoveryStatus>;
    clearSecurity: (userId: number) => Promise<RecoveryStatus>;
    ownerCode: () => Promise<string>;
    rotateCode: () => Promise<string>;
    getQuestion: (username: string) => Promise<{ hasRecovery: boolean; question: string | null }>;
    verifyAnswer: (username: string, answer: string) => Promise<RecoveryResult>;
    supportInfo: () => Promise<{
      deviceId: string;
      ownerUsername: string | null;
      epoch: number;
      /** False in a build made without ROKAR_SUPPORT_KEY — Support Recovery is off. */
      enabled: boolean;
    }>;
    verifySupportCode: (code: string) => Promise<RecoveryResult>;
    setNewPassword: (username: string, newPassword: string) => Promise<{ ok: boolean; message?: string }>;
  };
  users: {
    list: () => Promise<UserRow[]>;
    create: (input: UserInput) => Promise<UserRow>;
    update: (id: number, input: { password?: string; pin?: string; role?: UserRole; active?: boolean }) => Promise<UserRow>;
    remove: (id: number) => Promise<boolean>;
  };
  shifts: {
    open: (openingCash: number) => Promise<ShiftRow>;
    close: (id: number, countedCash: number, notes?: string) => Promise<ShiftRow>;
    forceClose: (id: number, countedCash?: number, notes?: string) => Promise<ShiftRow>;
    current: () => Promise<ShiftRow | null>;
    list: () => Promise<ShiftRow[]>;
    get: (id: number) => Promise<ShiftDetail>;
  };

  // ── Phase F — HR-Lite. Owner-only in the main process (D89). ──
  hr: {
    employees: () => Promise<HrEmployee[]>;
    createEmployee: (input: HrEmployeeInput) => Promise<{ ok: boolean; id?: number; message?: string }>;
    updateEmployee: (id: number, input: HrEmployeeInput) => Promise<{ ok: boolean; message?: string }>;
    setEmployeeStatus: (id: number, status: HrEmployeeStatus) => Promise<{ ok: boolean; message?: string }>;
    structures: () => Promise<HrSalaryStructure[]>;
    createStructure: (input: HrStructureInput) => Promise<{ ok: boolean; id?: number; message?: string }>;
    updateStructure: (id: number, input: HrStructureInput) => Promise<{ ok: boolean; message?: string }>;
    deleteStructure: (id: number) => Promise<{ ok: boolean; message?: string }>;
    attendance: (from: string, to: string) => Promise<HrAttendanceRow[]>;
    setAttendance: (input: HrAttendanceInput) => Promise<{ ok: boolean; message?: string }>;
    advances: (employeeId?: number) => Promise<HrAdvanceRow[]>;
    createAdvance: (input: HrAdvanceInput) => Promise<{ ok: boolean; id?: number; message?: string }>;
    deleteAdvance: (id: number) => Promise<{ ok: boolean; message?: string }>;
    payrollRuns: () => Promise<HrPayrollRun[]>;
    payrollRun: (id: number) => Promise<HrPayrollDetail | null>;
    createPayrollRun: (month: string) => Promise<{ ok: boolean; id?: number; message?: string }>;
    recalculatePayrollRun: (id: number) => Promise<{ ok: boolean; message?: string }>;
    lockPayrollRun: (id: number) => Promise<{ ok: boolean; message?: string }>;
    unlockPayrollRun: (id: number) => Promise<{ ok: boolean; message?: string }>;
    postPayrollRun: (id: number) => Promise<{ ok: boolean; message?: string }>;
    deletePayrollRun: (id: number) => Promise<{ ok: boolean; message?: string }>;
    previewPayslip: (lineId: number, paper?: 'a4' | 'thermal80', labels?: PrintPreviewLabels) => Promise<PrintResult>;
    printPayslip: (lineId: number, paper?: 'a4' | 'thermal80') => Promise<PrintResult>;
  };

  // ── Phase H — E-Receipt, QR, Customer Display. Owner-only in the main process. ──
  qr: {
    buildVerificationUrl: (invoiceNo: string, total: number, date: string) => Promise<string>;
    verifySignature: (invoiceNo: string, total: number, date: string, sig: string) => Promise<boolean>;
    getSecret: () => Promise<string>;
  };
  eReceipt: {
    generatePdf: (saleId: number) => Promise<Uint8Array | null>;
    generatePdfWithQr: (saleId: number) => Promise<Uint8Array | null>;
  };
  customerDisplay: {
    ensure: () => Promise<void>;
    updateCart: (cart: { items: any[]; total: number; customer?: string }) => Promise<boolean>;
    showThankYou: (sale: { invoice_no: string; total: number; payment_mode: string }) => Promise<boolean>;
    clear: () => Promise<boolean>;
    isEnabled: () => Promise<boolean>;
    dispose: () => Promise<void>;
  };

  // ── Phase I — Multi-Currency (behind setting, OFF by default) ──
  currency: {
    list: () => Promise<Currency[]>;
    create: (input: CurrencyInput) => Promise<{ ok: boolean; id?: string; message?: string }>;
    update: (code: string, input: Partial<CurrencyInput>) => Promise<{ ok: boolean; message?: string }>;
    delete: (code: string) => Promise<{ ok: boolean; message?: string }>;
    setBase: (code: string) => Promise<{ ok: boolean; message?: string }>;
    rates: (from?: string, to?: string, date?: string) => Promise<ExchangeRate[]>;
    setRate: (input: ExchangeRateInput) => Promise<{ ok: boolean; message?: string }>;
    convert: (amount: number, from: string, to: string, date?: string) => Promise<{ amount: number; rate: number }>;
    settings: () => Promise<CurrencySettings>;
    updateSettings: (input: Partial<CurrencySettings>) => Promise<{ ok: boolean; message?: string }>;
    base: () => Promise<{ code: string }>;
    symbol: (code: string) => Promise<{ symbol: string }>;
    enabled: () => Promise<{ enabled: boolean }>;
  };

  // ── Phase J — Restaurant Module (behind the `restaurant` feature toggle) ──
  restaurant: {
    enabled: () => Promise<{ enabled: boolean }>;
    tables: () => Promise<TableRow[]>;
    createTable: (input: { name: string; zone?: string; capacity?: number; x?: number; y?: number }) => Promise<{ ok: boolean; id?: number; message?: string }>;
    updateTable: (id: number, input: { name?: string; zone?: string; capacity?: number; status?: string; x?: number; y?: number }) => Promise<{ ok: boolean; message?: string }>;
    deleteTable: (id: number) => Promise<{ ok: boolean; message?: string }>;
    orders: (status?: string, tableId?: number) => Promise<TableOrderRow[]>;
    getOrder: (id: number) => Promise<TableOrderRow | null>;
    getOrderItems: (orderId: number) => Promise<TableOrderItemRow[]>;
    createOrder: (input: { table_id: number; customer_name?: string; customer_phone?: string; covers?: number }) => Promise<{ ok: boolean; id?: number; message?: string }>;
    addOrderItem: (orderId: number, input: { product_id: number; qty: number; price: number; unit?: string; discount_percent?: number; tax_percent?: number; modifier_notes?: string }) => Promise<{ ok: boolean; id?: number; message?: string }>;
    updateOrderStatus: (orderId: number, status: 'open' | 'held' | 'paid' | 'cancelled') => Promise<{ ok: boolean; message?: string }>;
    payOrder: (orderId: number, payments: Array<{ mode: string; amount: number; reference?: string; tip_amount?: number }>) => Promise<{ ok: boolean; message?: string }>;
    splitOrder: (fromOrderId: number, itemsToMove: Array<{ item_id: number; new_table_id: number }>) => Promise<{ ok: boolean; newOrderId?: number; message?: string }>;
    mergeOrders: (fromOrderId: number, toOrderId: number) => Promise<{ ok: boolean; message?: string }>;
    kotTemplates: () => Promise<KotTemplateRow[]>;
    createKotTemplate: (input: { name: string; printer_key?: string; copies?: number; header_text?: string; footer_text?: string }) => Promise<{ ok: boolean; id?: number; message?: string }>;
    updateKotTemplate: (id: number, input: { name?: string; printer_key?: string; copies?: number; header_text?: string; footer_text?: string; show_modifiers?: 0 | 1; show_qty?: 0 | 1; show_table?: 0 | 1; show_time?: 0 | 1 }) => Promise<{ ok: boolean; message?: string }>;
    deleteKotTemplate: (id: number) => Promise<{ ok: boolean; message?: string }>;
    printKot: (orderId: number, templateId?: number) => Promise<{ ok: boolean; message?: string; html?: string }>;
  };

  // ── Phase K — Cloud Sync Foundation (the queue + the applier, OFF by default) ──
  // The switch (`sync_enabled`) is false until the owner turns it on; while it is
  // off nothing is queued and `sync:apply` refuses the whole batch.
  sync: {
    enabled: () => Promise<{ enabled: boolean }>;
    status: () => Promise<{ enabled: boolean; pending: number; applied: number; queued_total: number; clock_offset_ms: number }>;
    pending: (limit?: number) => Promise<SyncOperation[]>;
    record: (entity: string, id: number, op?: 'upsert' | 'delete') => Promise<{ queued: boolean; op_id?: string; reason?: string }>;
    apply: (operations: SyncOperation[]) => Promise<SyncApplyResult>;
    markSent: (opIds: string[], serverTime?: string | null) => Promise<number>;
    setEnabled: (enabled: boolean) => Promise<{ ok: boolean; enabled: boolean }>;
    setClockOffset: (offsetMs: number) => Promise<{ ok: boolean; offset_ms: number }>;
  };

  /** Renderer crashes reach the rotating file log (Phase F, D99). */
  log: {
    rendererError: (message: string, stack?: string) => Promise<boolean>;
  };

  backup: {
    run: () => Promise<BackupResult>;
    restore: () => Promise<{ ok: boolean; message: string }>;
    getSchedule: () => Promise<BackupSchedule>;
    setSchedule: (schedule: Partial<BackupSchedule>) => Promise<BackupSchedule>;
    setPassphrase: (passphrase: string) => Promise<{ ok: boolean }>;
    clearPassphrase: () => Promise<{ ok: boolean }>;
    getStatus: () => Promise<{ enabled: boolean; lastBackup: string | null; nextRun: string | null; passphraseSet: boolean }>;
    runNow: () => Promise<BackupResult>;
  };
  exportData: {
    saveCsv: (defaultName: string, headers: string[], rows: (string | number)[][]) => Promise<boolean>;
    saveXlsx: (
      defaultName: string,
      sheets: { name: string; headers: string[]; rows: (string | number | null)[][] }[]
    ) => Promise<boolean>;
  };
  excel: {
    exportProducts: (filters?: { search?: string; includeInactive?: boolean; categoryId?: number; stockStatus?: 'in_stock' | 'low_stock' | 'out_of_stock' | 'negative_stock'; supplierId?: number; expiryFrom?: string; expiryTo?: string }) => Promise<boolean | string>;
    exportSales: (from?: string, to?: string) => Promise<boolean | string>;
    exportCustomers: (filters?: { status?: 'paid' | 'pending' | 'all'; from?: string; to?: string }) => Promise<boolean | string>;
    exportUdhaarStatement: (customerId: number, from?: string, to?: string) => Promise<boolean | string>;
    exportPurchaseOrders: (filters?: { status?: string; from?: string; to?: string; supplierId?: number }) => Promise<boolean | string>;
    exportExpenses: (from?: string, to?: string) => Promise<boolean | string>;
    downloadTemplate: () => Promise<boolean | string>;
    importProducts: () => Promise<ProductImportResult | null>;
    importProductsFromData: (data: string) => Promise<ProductImportResult>;
  };
  purchases: {
    suppliers: () => Promise<Supplier[]>;
    createSupplier: (name: string, phone?: string, address?: string) => Promise<Supplier>;
    listOrders: (status?: string, from?: string, to?: string, supplierId?: number) => Promise<PurchaseOrder[]>;
    getOrder: (id: number) => Promise<(PurchaseOrder & { items: PurchaseItem[] }) | null>;
    createOrder: (
      supplierId: number,
      items: PurchaseLineInput[],
      options?: PurchaseOrderOptions
    ) => Promise<PurchaseOrder>;
    /**
     * Receive a purchase order.
     *
     * Phase 3, item 3 — a partial receipt is addressed to the LINE
     * (`item_id` = `purchase_items.id`), never to the product: an order with
     * two lines of the same product must be able to receive one of them.
     * `product_id` is still accepted for the old callers (it then applies to
     * the FIRST outstanding line of that product).
     */
    receiveOrder: (
      id: number,
      lines?: { item_id?: number; product_id?: number; qty: number }[]
    ) => Promise<PurchaseOrder>;
    cancelOrder: (id: number, reason?: string) => Promise<boolean>;
    ledger: (supplierId: number) => Promise<SupplierTransaction[]>;
    paySupplier: (supplierId: number, amount: number, mode: string, note?: string) => Promise<Supplier>;
    priceHistory: (productId: number) => Promise<PurchasePriceRow[]>;
    /* ── the Purchase Order screen: the LIVE inventory master data ── */
    productRow: (productId: number) => Promise<PurchaseProductRow | null>;
    lowStockProducts: (limit?: number) => Promise<PurchaseProductRow[]>;
    supplierProducts: (supplierId: number, limit?: number) => Promise<PurchaseProductRow[]>;
    lastPurchase: (productId: number) => Promise<LastPurchaseInfo>;
    poSettings: () => Promise<{
      cost_change_warn_pct: number;
      min_margin_pct: number;
      auto_suggest_low_stock: boolean;
      default_payment_method: 'cash' | 'bank';
      update_cost_price: boolean;
    }>;
    // Phase 3 — import (Excel / CSV)
    importPickFile: () => Promise<string | null>;
    importParse: (filePath: string) => Promise<PurchaseImportParseResult>;
    /** The web build: the picked file's bytes (base64) instead of a path. */
    importParseData: (fileName: string, payload: string) => Promise<PurchaseImportParseResult>;
    importTemplate: () => Promise<boolean | string>;
    importConfirm: (payload: PurchaseImportPayload) => Promise<PurchaseImportSummary>;
    importUndo: (importId?: number) => Promise<{ ok: boolean; message: string }>;
    importLast: () => Promise<{ id: number; created_at: string; supplier_id: number | null; imported_count: number } | null>;
    importLog: (limit?: number) => Promise<PurchaseImportLogRow[]>;
    printOrder: (id: number, paper?: 'a4' | 'a5' | 'thermal80' | 'thermal58') => Promise<{ ok: boolean; message: string }>;
    previewOrder: (id: number, paper?: 'a4' | 'a5' | 'thermal80' | 'thermal58', labels?: PrintPreviewLabels) => Promise<{ ok: boolean; message: string }>;
    shareOrder: (id: number) => Promise<string>;
    saveOrderText: (id: number) => Promise<boolean>;
  };
  /** Phase B — Smart Reorder (purchase suggestions). */
  reorder: {
    list: (opts?: ReorderListOptions) => Promise<ReorderSuggestion[]>;
    count: () => Promise<number>;
    settings: () => Promise<ReorderSettings>;
    setSettings: (patch: Partial<ReorderSettings>) => Promise<ReorderSettings>;
    createOrders: (
      items: { product_id: number; qty: number }[],
      opts?: { status?: 'draft' | 'ordered' }
    ) => Promise<ReorderCreateResult>;
  };
  returns: {
    create: (
      input: { sale_id: number; items: ReturnInputItem[]; reason?: string; refund_mode: 'cash' | 'credit'; restock: boolean }
    ) => Promise<ReturnRow & { items: ReturnItemRow[] }>;
    createBill: (
      input: {
        items: ReturnBillItemInput[];
        customer_id?: number | null;
        reason?: string;
        note?: string;
        refund_mode: string;
        restock: boolean;
        linked_sale_id?: number | null;
      }
    ) => Promise<ReturnRow & { items: ReturnItemRow[] }>;
    list: (from?: string, to?: string, customerId?: number, productId?: number) => Promise<ReturnRow[]>;
    get: (id: number) => Promise<(ReturnRow & { items: ReturnItemRow[] }) | null>;
    createCashRefund: (amount: number, reason?: string, mode?: string) => Promise<CashRefundRow>;
    listCashRefunds: (from?: string, to?: string) => Promise<CashRefundRow[]>;
  };
  billAmend: {
    /** The whole amend screen's state (the bill, its amendments, the permission). */
    getView: (saleId: number) => Promise<BillAmendView | null>;
    /** The amendment history of one bill. */
    list: (saleId: number) => Promise<BillAmendRow[]>;
    /** A) Move the bill to another customer (the udhaar follows). */
    customer: (input: {
      saleId: number;
      customerId: number | null;
      reason: string;
      managerPin?: string;
      overrideCreditLimit?: boolean;
    }) => Promise<BillAmendResult>;
    /** B) Change the payment split / the udhaar amount. */
    payments: (input: {
      saleId: number;
      split: { cash?: number; card?: number; bank?: number; credit?: number };
      reason: string;
      managerPin?: string;
    }) => Promise<BillAmendResult>;
    /** C) Edit the notes / the invoice-level text. */
    notes: (input: { saleId: number; notes: string | null; reason: string; managerPin?: string }) => Promise<BillAmendResult>;
    /** F) Change the items / the quantities / the prices (the stock and the FIFO follow). */
    items: (input: {
      saleId: number;
      lines: { productId: number; qty: number; unitPrice: number }[];
      reason: string;
      managerPin?: string;
      overrideCreditLimit?: boolean;
      priceFloorOverride?: boolean;
    }) => Promise<BillAmendResult>;
  };
  audits: {
    create: () => Promise<AuditRow & { items: AuditItemRow[] }>;
    list: () => Promise<AuditRow[]>;
    listPaginated: (page?: number, pageSize?: number, from?: string, to?: string, userId?: number, status?: 'in_progress' | 'completed' | 'cancelled') => Promise<{ rows: AuditRow[]; total: number }>;
    get: (id: number) => Promise<(AuditRow & { items: AuditItemRow[] }) | null>;
    saveCounts: (auditId: number, counts: AuditCountInput[]) => Promise<boolean>;
    cancel: (auditId: number) => Promise<boolean>;
    complete: (auditId: number) => Promise<AuditRow & { items: AuditItemRow[] }>;
    discard: (auditId: number) => Promise<boolean>;
  };
  promotions: {
    list: () => Promise<PromotionRow[]>;
    create: (input: PromotionInput) => Promise<PromotionRow>;
    update: (id: number, input: PromotionInput) => Promise<PromotionRow>;
    remove: (id: number) => Promise<boolean>;
    resolve: (items: { product_id: number; qty: number; price: number }[]) => Promise<ResolvedPromotion[]>;
  };
  inventoryReports: {
    purchaseHistory: (
      productId?: number,
      dateRange?: { start: string; end: string }
    ) => Promise<InventoryReportRow[]>;
    dailyInventory: (date: string) => Promise<DailyInventoryRow[]>;
    weeklyInventory: (weekStart: string, weekEnd: string) => Promise<WeeklyInventoryRow[]>;
    monthlyInventory: (year: number, month: number) => Promise<MonthlyInventoryRow[]>;
    supplierMetrics: (supplierId?: number) => Promise<SupplierMetricRow[]>;
    productPurchaseSummary: (productId: number, months?: number) => Promise<ProductPurchaseSummaryRow[]>;
    createDailySnapshot: (date: string) => Promise<{ created: number; date: string }>;
    addPurchaseOrder: (
      supplierId: number,
      items: Array<{ product_id: number; qty: number; unit_cost: number; unit_name?: string; quantity_received?: number; expiry_date?: string | null; batch_number?: string | null }>,
      notes?: string
    ) => Promise<{ success: boolean; po_id: number; total: number }>;
  };
  profitability: {
    daily: (date: string) => Promise<ProductProfitRow[]>;
    weekly: (start: string, end: string) => Promise<ProductProfitRow[]>;
    monthly: (year: number, month: number) => Promise<ProductProfitRow[]>;
    category: (start: string, end: string) => Promise<CategoryProfitRow[]>;
    lowProfit: (threshold?: number) => Promise<LowProfitRow[]>;
    topProfit: (limit?: number, days?: number) => Promise<ProductProfitRow[]>;
    worstPerforming: (limit?: number, days?: number) => Promise<WorstProductRow[]>;
    breakEven: () => Promise<BreakEvenRow[]>;
    computePeriod: (date: string) => Promise<void>;
  };
  sidebar: {
    badges: () => Promise<SidebarBadge[]>;
  };
  alerts: {
    getAll: () => Promise<AlertRow[]>;
    getUnread: () => Promise<AlertRow[]>;
    markAsRead: (id: number) => Promise<boolean>;
    resolve: (id: number, action: string) => Promise<boolean>;
    checkNow: () => Promise<number>;
    sendWhatsApp: () => Promise<{ sent: number; errors: number }>;
    sendDailySummary: () => Promise<{ ok: boolean; message: string }>;
  };
  cashDrawer: {
    open: (shiftId: number, openingCash: number) => Promise<CashDrawerSession>;
    close: (shiftId: number, closingCash: number, notes?: string) => Promise<CashDrawerSession>;
    getCurrent: (shiftId: number) => Promise<CashDrawerSession | null>;
    getBreakdown: (shiftId: number) => Promise<CashDrawerBreakdown>;
    history: (shiftId?: number) => Promise<CashDrawerSession[]>;
  };
  admin: {
    shortcuts: {
      getAll: () => Promise<ShortcutRow[]>;
      update: (action: string, key: string) => Promise<ShortcutRow>;
      setActive: (action: string, isActive: boolean) => Promise<ShortcutRow>;
      add: (action: string, key: string) => Promise<ShortcutRow>;
      reset: () => Promise<boolean>;
    };
    features: {
      getAll: () => Promise<FeatureToggleRow[]>;
      toggle: (name: string) => Promise<FeatureToggleRow>;
      isEnabled: (name: string) => Promise<boolean>;
    };
    roles: {
      getAll: () => Promise<AdminRole[]>;
      create: (name: string, description?: string) => Promise<AdminRole>;
      update: (id: number, data: { name?: string; description?: string }) => Promise<AdminRole>;
      delete: (id: number) => Promise<boolean>;
      getPermissions: (roleId: number) => Promise<RolePermission[]>;
      setPermissions: (roleId: number, permissions: { permission_name: string; is_allowed: boolean }[]) => Promise<boolean>;
    };
    settings: {
      getAll: () => Promise<AdminSettingsMap>;
      get: (key: string) => Promise<string | null>;
      set: (key: string, value: string) => Promise<boolean>;
      setBatch: (settings: Record<string, string>) => Promise<boolean>;
      resetDefaults: () => Promise<boolean>;
      onChange: (cb: () => void) => () => void;
    };
    activity: {
      getAll: (filters?: ActivityFilters) => Promise<{ rows: ActivityLogEntry[]; total: number }>;
      clear: (retentionDays: number) => Promise<number>;
    };
    users: {
      getAll: () => Promise<AdminUserRow[]>;
      resetPassword: (userId: number, newPassword: string) => Promise<boolean>;
    };
    systemHealth: () => Promise<SystemHealth>;
    testData: {
      preview: () => Promise<TestDataPreview>;
      remove: (confirmText: string) => Promise<RemoveTestDataResult>;
    };
  };
  twoFactor: {
    isEnabled: () => Promise<boolean>;
    method: () => Promise<string>;
    generateOtp: (userId: number) => Promise<{ ok: boolean; method: string; message: string }>;
    verifyOtp: (userId: number, code: string) => Promise<{ ok: boolean; message: string }>;
  };
  /**
   * The assistant. The API key NEVER crosses this boundary: the renderer only
   * learns whether a key is set and its last four characters.
   */
  assistant: {
    getSettings: () => Promise<AssistantSettingsView>;
    saveSettings: (patch: AssistantSettingsPatch) => Promise<AssistantSettingsView>;
    setKey: (key: string) => Promise<{ keySet: boolean; keyHint: string; message?: string }>;
    testConnection: () => Promise<{ ok: boolean; message: string }>;
    activity: () => Promise<AssistantActivityRow[]>;
    send: (request: AssistantTurnRequest) => Promise<AssistantTurnResponse>;
    cancel: () => Promise<boolean>;
    /** The actions that wait for the owner to confirm them. */
    pendingList: () => Promise<AssistantPendingRow[]>;
    /** Confirm a waiting action — the real service runs then. */
    pendingConfirm: (
      id: number
    ) => Promise<{ ok: boolean; message?: string; tool?: string; result?: unknown }>;
    /** Cancel a waiting action — nothing happens. */
    pendingCancel: (id: number) => Promise<{ ok: boolean; message?: string }>;
    /**
     * The proactive insights (opt-in). Empty while the switch is off — the
     * suggestions are COUNTS, never rows.
     */
    proactive: () => Promise<ProactiveSuggestion[]>;
    /**
     * The user's OWN opt-out: true when the assistant is switched off for
     * this account. A user may only decide for themselves.
     */
    optOut: (optedOut?: boolean) => Promise<{ optedOut: boolean; userId: number | null }>;
    /**
     * What the user SAID — the recorded WAV (base64) goes to the app's own
     * offline recogniser and the words come back. The audio never leaves the
     * computer.
     */
    transcribe: (wavBase64: string) => Promise<AssistantTranscriptionResult>;
    /** What this computer can do with the voice. */
    voiceSupport: () => Promise<AssistantVoiceSupport>;
  };
  email: {
    send: (options: { to: string | string[]; subject: string; text?: string; html?: string }) => Promise<{ ok: boolean; message: string }>;
    sendDailyReport: () => Promise<{ ok: boolean; message: string }>;
  };
  receipt: {
    sendSms: (saleId: number, phone: string) => Promise<{ ok: boolean; message: string }>;
    sendEmail: (saleId: number, email: string) => Promise<{ ok: boolean; message: string }>;
    /**
     * The receipt layouts the engine ships (Phase 4, item 4.13 — the shape is
     * the backend's: the physical `paper` and the printable `contentMm` in
     * mm. The old `width` field did not exist, so the Settings panel showed
     * "Width: undefined").
     */
    getTemplates: () => Promise<Array<{ id: string; name: string; description: string; paper: string; contentMm: number }>>;
    getDesign: () => Promise<{ design: ReceiptDesign; enabled: boolean }>;
    setDesign: (design: ReceiptDesign, enabled?: boolean) => Promise<{ ok: boolean; message: string }>;
    resetDesign: () => Promise<{ ok: boolean; message: string }>;
    previewDesign: (design: ReceiptDesign, paper: string, sample?: string) => Promise<string>;
    getLibrary: () => Promise<ReceiptLibrary>;
    setLibrary: (library: ReceiptLibrary) => Promise<{ ok: boolean; message: string }>;
    testDesign: (design: ReceiptDesign, paper: string, copies?: number, draft?: boolean) => Promise<PrintResult>;
  };
  quotations: {
    list: (filters?: { status?: string; customer_id?: number; from_date?: string; to_date?: string; search?: string }) => Promise<QuotationRow[]>;
    get: (id: number) => Promise<{ quotation: QuotationRow; items: QuotationItemRow[] } | null>;
    create: (input: any) => Promise<{ ok: boolean; id?: number; quote_no?: string; message?: string }>;
    updateStatus: (id: number, status: string) => Promise<{ ok: boolean; message?: string }>;
    delete: (id: number) => Promise<{ ok: boolean; message?: string }>;
    convertToSale: (id: number, actorUserId: number) => Promise<{ ok: boolean; sale_id?: number; invoice_no?: string; message?: string }>;
    expireOld: () => Promise<{ count: number }>;
  };
  templates: {
    list: (type?: string) => Promise<InvoiceTemplateRow[]>;
    get: (id: number) => Promise<InvoiceTemplateRow | null>;
    getDefault: (type: string) => Promise<InvoiceTemplateRow | null>;
    create: (input: any) => Promise<{ ok: boolean; id?: number; message?: string }>;
    update: (id: number, input: any) => Promise<{ ok: boolean; message?: string }>;
    delete: (id: number) => Promise<{ ok: boolean; message?: string }>;
    duplicate: (id: number, newName: string) => Promise<{ ok: boolean; new_id?: number; message?: string }>;
  };
  variants: {
    list: (productId: number) => Promise<ProductVariantRow[]>;
    get: (id: number) => Promise<ProductVariantRow | null>;
    findByBarcode: (barcode: string) => Promise<ProductVariantRow | null>;
    create: (input: any) => Promise<{ ok: boolean; id?: number; message?: string }>;
    update: (id: number, input: any) => Promise<{ ok: boolean; message?: string }>;
    delete: (id: number) => Promise<{ ok: boolean; message?: string }>;
    autoGenerate: (input: any) => Promise<{ ok: boolean; count?: number; message?: string }>;
  };
  attributes: {
    list: () => Promise<VariantAttributeRow[]>;
    getValues: (attributeId: number) => Promise<VariantAttributeValueRow[]>;
    create: (name: string) => Promise<{ ok: boolean; id?: number; message?: string }>;
    addValue: (attributeId: number, value: string) => Promise<{ ok: boolean; id?: number; message?: string }>;
  };
  credits: {
    check: (customerId: number, additionalAmount?: number) => Promise<CreditCheckResult>;
    setCustomerLimit: (customerId: number, limit: number, blockOnExceed: boolean, reason?: string, warningThresholdPct?: number) => Promise<{ ok: boolean; message?: string }>;
    setSupplierLimit: (supplierId: number, limit: number, blockOnExceed: boolean, warningThresholdPct?: number) => Promise<{ ok: boolean; message?: string }>;
    history: (customerId: number, limit?: number) => Promise<CreditLimitHistoryRow[]>;
    listRisks: () => Promise<any[]>;
  };
  branches: {
    list: () => Promise<BranchRow[]>;
    get: (id: number) => Promise<BranchRow | null>;
    getDefault: () => Promise<BranchRow | null>;
    getCurrent: () => Promise<BranchRow | null>;
    create: (input: any) => Promise<{ ok: boolean; id?: number; message?: string }>;
    update: (id: number, input: any) => Promise<{ ok: boolean; message?: string }>;
    delete: (id: number) => Promise<{ ok: boolean; message?: string }>;
    setCurrent: (branchId: number) => Promise<{ ok: boolean; message?: string }>;
  };
  transfers: {
    party: {
      list: () => Promise<PartyTransferRow[]>;
      create: (input: any) => Promise<{ ok: boolean; message?: string }>;
    };
    bank: {
      listAccounts: () => Promise<BankAccountRow[]>;
      createAccount: (input: any) => Promise<{ ok: boolean; id?: number; message?: string }>;
      list: () => Promise<BankTransferRow[]>;
      create: (input: any) => Promise<{ ok: boolean; message?: string }>;
    };
  };
  fifo: {
    isEnabled: () => Promise<boolean>;
    isStrict: () => Promise<boolean>;
    availableBatches: (productId: number) => Promise<Array<{ id: number; batch_number: string; available_qty: number; unit_cost: number; expiry_date: string | null }>>;
    allocate: (productId: number, qty: number) => Promise<{ allocations: Array<{ product_batch_id: number; batch_number: string; allocated_qty: number; unit_cost: number }>; totalCost: number; fullyAllocated: boolean }>;
    stockReport: (productId?: number) => Promise<Array<{ product_id: number; product_name: string; batch_id: number; batch_number: string; total_qty: number; available_qty: number; unit_cost: number; total_value: number }>>;
  };
  commissions: {
    rules: () => Promise<CommissionRuleRow[]>;
    createRule: (input: any) => Promise<{ ok: boolean; id?: number; message?: string }>;
    updateRule: (id: number, input: any) => Promise<{ ok: boolean; message?: string }>;
    deleteRule: (id: number) => Promise<{ ok: boolean; message?: string }>;
    salesmen: () => Promise<Array<{ id: number; username: string; commission_rate: number }>>;
    calculate: (saleId: number) => Promise<{ count: number; total: number }>;
    list: (filters?: { salesman_id?: number; status?: string; from?: string; to?: string }) => Promise<SalesmanCommissionRow[]>;
    updateStatus: (id: number, status: string, userId: number) => Promise<{ ok: boolean; message?: string }>;
    summary: (salesmanId: number, from?: string, to?: string) => Promise<{ total: number; pending: number; paid: number; count: number }>;
  };
  expenses: {
    categories: () => Promise<ExpenseCategoryRow[]>;
    createCategory: (input: any) => Promise<{ ok: boolean; id?: number; message?: string }>;
    updateCategory: (id: number, input: any) => Promise<{ ok: boolean; message?: string }>;
    deleteCategory: (id: number) => Promise<{ ok: boolean; message?: string }>;
    list: (filters?: { category_id?: number; user_id?: number; shift_id?: number; from?: string; to?: string; status?: string }) => Promise<ExpenseRow[]>;
    create: (input: any) => Promise<{ ok: boolean; id?: number; message?: string }>;
    get: (id: number) => Promise<ExpenseRow | null>;
    update: (id: number, input: any) => Promise<{ ok: boolean; message?: string }>;
    delete: (id: number) => Promise<{ ok: boolean; message?: string }>;
    void: (id: number, reason?: string) => Promise<{ ok: boolean; message?: string }>;
    summary: (from?: string, to?: string) => Promise<{ total: number; byCategory: Array<{ category: string; total: number; count: number }>; byStatus: Array<{ status: string; total: number; count: number }> }>;
  };
  customReports: {
    list: (userId?: number) => Promise<CustomReportRow[]>;
    get: (id: number) => Promise<CustomReportRow | null>;
    create: (input: any) => Promise<{ ok: boolean; id?: number; message?: string }>;
    update: (id: number, input: any) => Promise<{ ok: boolean; message?: string }>;
    delete: (id: number) => Promise<{ ok: boolean; message?: string }>;
    tables: () => Promise<string[]>;
    schema: (table: string) => Promise<string[] | null>;
    execute: (id: number, limit?: number) => Promise<{ columns: string[]; rows: any[][] } | null>;
    schedules: () => Promise<ReportScheduleRow[]>;
    createSchedule: (input: any) => Promise<{ ok: boolean; id?: number; message?: string }>;
    updateSchedule: (id: number, input: any) => Promise<{ ok: boolean; message?: string }>;
    deleteSchedule: (id: number) => Promise<{ ok: boolean; message?: string }>;
  };
};

// ── v1.8.0 Advanced Reports types ──

export interface InventoryReportRow {
  id: number;
  product_id: number;
  product_name: string;
  supplier_name: string;
  supplier_id: number;
  quantity_ordered: number;
  quantity_received: number | null;
  unit_name: string | null;
  cost_per_unit: number;
  total_cost: number;
  order_date: string;
  delivery_date: string | null;
  delivery_status: string;
  batch_number: string | null;
  expiry_date: string | null;
}

export interface DailyInventoryRow {
  product_id: number;
  product_name: string;
  unit_name: string | null;
  opening_qty: number;
  purchases_qty: number;
  sales_qty: number;
  closing_qty: number;
  variance_qty: number;
  stock_qty: number;
}

export interface WeeklyInventoryRow {
  product_id: number;
  product_name: string;
  unit_name: string | null;
  opening_qty: number;
  purchases_qty: number;
  sales_qty: number;
  variance_qty: number;
  days_tracked: number;
}

export interface MonthlyInventoryRow {
  product_id: number;
  product_name: string;
  category_name: string | null;
  total_purchased: number;
  total_sold: number;
  supplier_count: number;
  avg_cost: number;
  avg_selling_price: number;
  current_stock: number;
  unit_name: string | null;
}

export interface SupplierMetricRow {
  supplier_id: number;
  supplier_name: string;
  total_orders: number;
  total_spent: number;
  on_time_pct: number;
  average_cost: number;
  reliability_score: number;
  last_order_date: string | null;
  first_order_date: string | null;
  is_active: number;
}

export interface ProductPurchaseSummaryRow {
  id: number;
  order_date: string;
  supplier_name: string;
  quantity: number;
  cost_per_unit: number;
  total_cost: number;
  delivery_status: string;
  expiry_date: string | null;
  batch_number: string | null;
  qty_sold_since: number;
}

export interface ProductProfitRow {
  product_id: number;
  product_name: string;
  category: string | null;
  period: string;
  units_sold: number;
  cost_of_goods: number;
  revenue: number;
  gross_profit: number;
  profit_margin_pct: number;
  avg_cost: number;
  avg_selling_price: number;
}

export interface CategoryProfitRow {
  category_name: string | null;
  product_count: number;
  units_sold: number;
  revenue: number;
  cost_of_goods: number;
  gross_profit: number;
  profit_margin_pct: number;
}

export interface LowProfitRow {
  product_id: number;
  product_name: string;
  cost_price: number;
  sale_price: number;
  profit_per_unit: number;
  margin_pct: number;
  sold_last_30days: number;
  stock_qty: number;
}

export interface WorstProductRow {
  product_id: number;
  product_name: string;
  category: string | null;
  units_sold: number;
  revenue: number;
  cogs: number;
  total_profit: number;
  profit_margin_pct: number | null;
  stock_qty: number;
  days_no_sale: number | null;
}

export interface BreakEvenRow {
  product_id: number;
  product_name: string;
  cost_price: number;
  sale_price: number;
  break_even_price: number;
  units_to_breakeven: number | null;
  status: string;
}

export interface AlertRow {
  id: number;
  alert_type: string;
  product_id: number | null;
  supplier_id: number | null;
  product_name?: string | null;
  supplier_name?: string | null;
  severity: 'critical' | 'warning' | 'info';
  message: string;
  is_read: boolean;
  action_taken: string | null;
  created_at: string;
   resolved_at: string | null;
}

export interface DailySnapshotResult {
  created: number;
  date: string;
}

// ── v2.1.0 Admin Panel types ──

export interface CashDrawerSession {
  id: number;
  shift_id: number;
  opening_cash: number;
  opening_time: string;
  opened_by: number;
  closing_cash: number | null;
  closing_time: string | null;
  closed_by: number | null;
  variance: number;
  notes: string | null;
  opened_by_name?: string;
  closed_by_name?: string;
}

export interface CashDrawerBreakdown {
  cash_sales: number;
  card_sales: number;
  cheque_sales: number;
  easypaisa_sales: number;
  jazzcash_sales: number;
  udhaar_sales: number;
  refunds: number;
  /** Cash an amendment moved into/out of this shift (positive = money in). */
  amendment_cash: number;
  /** Cash paid to a SUPPLIER from this shift (the money that left the drawer). */
  supplier_cash_paid: number;
  /** Cash that came INTO the drawer (a bulk collection round, a supplier refund). */
  cash_collected_in: number;
  /** Cash expenses paid out of this drawer/shift. */
  cash_expenses: number;
  /** Number of active cash expenses linked to this shift. */
  expense_count: number;
  total_bills: number;
  average_bill: number;
}

export interface ShortcutRow {
  id: number;
  action: string;
  shortcut_key: string;
  description: string | null;
  is_active: number;
  updated_at: string;
}

export interface FeatureToggleRow {
  id: number;
  feature_name: string;
  is_enabled: number;
  description: string | null;
  updated_by: number | null;
  updated_at: string;
}

export interface AdminRole {
  id: number;
  name: string;
  description: string | null;
  is_system_role: number;
  created_at: string;
}

export interface RolePermission {
  id: number;
  role_id: number;
  permission_name: string;
  is_allowed: number;
}

export interface AdminSettingsMap {
  [key: string]: string;
}

export interface ActivityLogEntry {
  id: number;
  user_id: number | null;
  action: string;
  entity: string | null;
  entity_id: number | null;
  details: string | null;
  created_at: string;
  username: string | null;
}

export interface AdminUserRow {
  id: number;
  username: string;
  role: string;
  active: number;
  created_at: string;
  last_login?: string | null;
}

export interface SystemHealth {
  total_users: number;
  active_users: number;
  total_products: number;
  total_sales: number;
  total_customers: number;
  db_size_bytes: number;
  db_path: string;
  uptime_seconds: number;
}

export interface TestProductRow {
  id: number;
  name: string;
  sku: string | null;
  stock_qty: number;
  references: number;
  action: 'delete' | 'quarantine';
}

export interface TestDataPreview {
  products: TestProductRow[];
  total_products: number;
  delete_count: number;
  quarantine_count: number;
}

export interface RemoveTestDataResult {
  backupPath: string;
  deleted: number;
  quarantined: number;
  products: TestProductRow[];
}

export interface ActivityFilters {
  from?: string;
  to?: string;
  user_id?: number;
  action?: string;
  limit?: number;
  offset?: number;
}

// ── Phase 1: BILLTEN Parity Types ──

export interface QuotationRow {
  id: number;
  quote_no: string;
  customer_id: number | null;
  customer_name?: string;
  user_id: number;
  username?: string;
  shift_id: number | null;
  valid_until: string | null;
  status: 'draft' | 'sent' | 'accepted' | 'rejected' | 'expired' | 'converted';
  subtotal: number;
  tax_amount: number;
  discount_amount: number;
  discount_pct: number;
  total_amount: number;
  notes: string | null;
  terms: string | null;
  converted_sale_id: number | null;
  converted_at: string | null;
  created_at: string;
  updated_at: string;
  item_count?: number;
}

export interface QuotationItemRow {
  id: number;
  quotation_id: number;
  product_id: number;
  product_name?: string;
  product_barcode?: string;
  qty: number;
  unit_price: number;
  unit_cost: number;
  discount: number;
  discount_pct: number;
  tax_rate: number;
  line_total: number;
}

export type InvoiceTemplateType = 'sale' | 'purchase' | 'quotation' | 'payment' | 'return';

export interface InvoiceTemplateRow {
  id: number;
  name: string;
  type: InvoiceTemplateType;
  paper_size: 'a4' | 'a5' | 'thermal58' | 'thermal80';
  orientation: 'portrait' | 'landscape';
  margin_top: number;
  margin_bottom: number;
  margin_left: number;
  margin_right: number;
  config_json: string;
  is_default: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface TemplateConfig {
  showLogo: boolean;
  showShopName: boolean;
  showShopAddress: boolean;
  showShopPhone: boolean;
  showInvoiceNo: boolean;
  showDate: boolean;
  showCustomer: boolean;
  showItemsTable: boolean;
  showTotals: boolean;
  showPaymentInfo: boolean;
  showFooter: boolean;
  boldInvoiceNo: boolean;
  boldTotal: boolean;
  boldGrandTotal: boolean;
  fontSize: number;
  primaryColor: string;
  footerText: string;
  headerLines: string[];
  customFields?: Record<string, string>;
}

export interface ProductVariantRow {
  id: number;
  product_id: number;
  variant_name: string;
  sku: string | null;
  barcode: string | null;
  mrp: number;
  sale_price: number;
  purchase_price: number;
  stock_qty: number;
  low_stock_threshold: number;
  weight: number;
  image_url: string | null;
  attributes_json: string | null;
  is_active: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface CreditCheckResult {
  allowed: boolean;
  reason?: string;
  severity: 'ok' | 'warning' | 'blocked';
  current_balance: number;
  credit_limit: number;
  available: number;
  utilization_pct: number;
  warning_threshold_pct: number;
}

export interface CreditLimitHistoryRow {
  id: number;
  customer_id: number;
  customer_name?: string;
  old_limit: number | null;
  new_limit: number | null;
  old_block_flag: number | null;
  new_block_flag: number | null;
  reason: string | null;
  changed_by: number | null;
  changed_by_name?: string;
  created_at: string;
}

export interface BranchRow {
  id: number;
  name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  is_active: number;
  is_default: number;
  created_at: string;
  updated_at: string;
}

export interface VariantAttributeRow {
  id: number;
  name: string;
  sort_order: number;
}

export interface VariantAttributeValueRow {
  id: number;
  attribute_id: number;
  value: string;
  sort_order: number;
}

export interface PartyTransferRow {
  id: number;
  from_party_id: number;
  from_party_type: 'customer' | 'supplier';
  from_party_name?: string;
  to_party_id: number;
  to_party_type: 'customer' | 'supplier';
  to_party_name?: string;
  amount: number;
  reference: string | null;
  notes: string | null;
  created_by: number | null;
  created_by_name?: string;
  created_at: string;
}

export interface BankAccountRow {
  id: number;
  name: string;
  bank_name: string | null;
  account_number: string | null;
  iban: string | null;
  branch: string | null;
  currency: string;
  current_balance: number;
  is_active: number;
  is_default?: number;
  created_at: string;
}

export interface BankTransferRow {
  id: number;
  from_account_id: number;
  from_account_name?: string;
  to_account_id: number;
  to_account_name?: string;
  amount: number;
  reference: string | null;
  notes: string | null;
  created_by: number | null;
  created_by_name?: string;
  created_at: string;
}


export interface CommissionRuleRow {
  id: number;
  name: string;
  type: 'percent' | 'fixed';
  value: number;
  scope: 'global' | 'category' | 'product';
  category_id: number | null;
  product_id: number | null;
  min_qty: number;
  max_qty: number | null;
  min_amount: number | null;
  max_amount: number | null;
  start_date: string | null;
  end_date: string | null;
  is_active: number;
  priority: number;
  created_at: string;
  updated_at: string;
}

export interface SalesmanCommissionRow {
  id: number;
  sale_id: number;
  sale_item_id: number | null;
  salesman_id: number;
  salesman_name?: string;
  rule_id: number | null;
  commission_amount: number;
  base_amount: number;
  commission_type: 'percent' | 'fixed';
  commission_rate: number;
  status: 'pending' | 'approved' | 'paid' | 'cancelled';
  notes: string | null;
  created_at: string;
  approved_at: string | null;
  approved_by: number | null;
  paid_at: string | null;
  paid_by: number | null;
}



export interface ExpenseCategoryRow {
  id: number;
  name: string;
  description: string | null;
  color: string;
  is_active: number;
  created_at: string;
}

export interface ExpenseRow {
  id: number;
  category_id: number;
  category_name?: string;
  category_color?: string;
  user_id: number;
  username?: string;
  /** The shift this expense was paid from, when it is a cash-drawer expense. */
  shift_id: number | null;
  title: string;
  description: string | null;
  amount: number;
  expense_date: string;
  attachment_path: string | null;
  is_recurring: number;
  recurrence_type: 'daily' | 'weekly' | 'monthly' | null;
  recurrence_end: string | null;
  status: 'active' | 'paused' | 'cancelled';
  created_at: string;
  updated_at: string;
}


export interface CustomReportRow {
  id: number;
  name: string;
  description: string | null;
  base_table: string;
  columns_json: string;
  filters_json: string | null;
  group_by_json: string | null;
  order_by_json: string | null;
  limit_rows: number | null;
  is_public: number;
  created_by: number;
  created_by_name?: string;
  created_at: string;
  updated_at: string;
}

export interface ReportScheduleRow {
  id: number;
  report_id: number;
  report_name?: string;
  frequency: 'daily' | 'weekly' | 'monthly';
  day_of_week: number | null;
  day_of_month: number | null;
  time_of_day: string;
  format: 'xlsx' | 'csv' | 'pdf';
  recipients_json: string | null;
  is_active: number;
  last_run: string | null;
  next_run: string | null;
  created_at: string;
}

/* ═══════════════════════════════════════════════════════════════════════════
   The deeper product data model (Phase 6, M6.D)
   ═══════════════════════════════════════════════════════════════════════════ */

export interface CompanyRow {
  id: number;
  name: string;
  product_count: number;
}

export interface SubCategoryRow {
  id: number;
  category_id: number | null;
  category_name: string | null;
  name: string;
  product_count: number;
}

export interface TaxRate {
  rate_name: string;
  rate: number;
  inclusive: boolean;
}

export interface TaxGroupRow {
  id: number;
  name: string;
  rates: TaxRate[];
  product_count: number;
}

export interface ProductGroupItemRow {
  id: number;
  group_id: number;
  product_id: number;
  qty: number;
  product_name: string | null;
  cost_price: number;
  stock_qty: number;
}

export interface ProductGroupRow {
  id: number;
  name: string;
  barcode: string | null;
  sale_price: number;
  item_count: number;
  /** How many bundles the shop can still sell (the scarcest component decides). */
  available: number;
}

export interface BundleExpansionLine {
  product_id: number;
  product_name: string | null;
  qty: number;
  price: number;
  line_discount: number;
  tax_rate: number;
}

export interface BundleExpansion {
  group_id: number;
  group_name: string;
  bundle_qty: number;
  lines: BundleExpansionLine[];
}

/** The master data the Inventory screen's pickers need. */
export interface ProductMasters {
  companies: CompanyRow[];
  sub_categories: SubCategoryRow[];
  tax_groups: TaxGroupRow[];
  groups: ProductGroupRow[];
}

/** Phase 6, M6.E — the warehouse master. */
export interface WarehouseRow {
  id: number;
  name: string;
  is_default: number;
}

/** Phase 6, M6.E — per-warehouse stock snapshot. */
export interface WarehouseStockRow {
  product_id: number;
  warehouse_id: number;
  qty: number;
  warehouse_name?: string | null;
}

/** Phase 6, M6.E — a warehouse transfer. */
export interface WarehouseTransferRow {
  id: number;
  from_warehouse_id: number;
  to_warehouse_id: number;
  from_warehouse_name?: string | null;
  to_warehouse_name?: string | null;
  note: string | null;
  created_at: string;
  user_id: number | null;
  status: string;
  item_count: number;
}

/** Phase 6, M6.E — an item in a warehouse transfer. */
export interface WarehouseTransferItemRow {
  id: number;
  transfer_id: number;
  product_id: number;
  product_name?: string | null;
  qty: number;
}

/** Phase 6, M6.E — a serial number (IMEI) row. */
export interface SerialNumberRow {
  serial: string;
  product_id: number;
  warehouse_id: number;
  product_name?: string | null;
  warehouse_name?: string | null;
  status: 'available' | 'sold' | 'returned' | 'damaged';
  sale_item_id?: number | null;
  created_at: string;
}

/**
 * Phase K — one queued sync operation.
 *
 * `op_id` is the UUIDv7 idempotency key: an operation whose id is already in
 * `sync_log` is skipped, so running the same batch twice changes nothing.
 */
export interface SyncOperation {
  op_id: string;
  entity: string;
  entity_id: string;
  op: 'upsert' | 'delete';
  payload: Record<string, unknown> | null;
  server_time?: string | null;
}

/** Phase K — what one `sync:apply` batch did. */
export interface SyncApplyResult {
  applied: number;
  skipped: number;
  failed: number;
  errors: string[];
  /** True when the whole batch was refused because the switch is off. */
  refused?: boolean;
}

