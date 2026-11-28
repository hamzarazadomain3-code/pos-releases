/**
 * Report toolkit — the shared, pure column-picker model (Phase 6, M6.B).
 *
 * The Billten toolkit promises a column picker, a paper size and an export
 * format on every report tab. The picker itself is a renderer concern, but the
 * *shape* of a report tab — its columns, its default paper, its importable
 * `ReportColumnDef` — has to be one definition shared by the Renderer (which
 * renders/chooses) and the Main process (which exports). It lives here, pure
 * and dependency-free, so the two can never disagree.
 *
 * "Pure" means: no `electron`, no database, no IO. Only the exported helpers
 * are used outside this file.
 */

export interface ReportColumnDef {
  /** machine key, unique within a tab */
  key: string;
  /** the i18n key (report.columns.<key>) the UI labels it with */
  labelKey: string;
  /** default visibility in this tab (the Billten picker respects a saved pick) */
  visible?: boolean;
  /** an optional right-align style hint for numeric columns */
  align?: 'left' | 'right';
}

export type ReportPaper = 'a4' | 'a5' | 'thermal80' | 'thermal58';

export type ReportExport = 'excel' | 'pdf' | 'print';

/** The report tabs that exist today, as a stable list. */
export const REPORT_TABS = [
  'sales',
  'purchases',
  'inventory',
  'profit',
  'categories',
  'topCustomers',
  'dailyTrend',
  'tax',
  'paymentReconciliation',
  'udhaar',
  'stockLedger',
] as const;

export type ReportTab = (typeof REPORT_TABS)[number];

export interface ReportToolkitPrefs {
  enabled: boolean;
  paper: ReportPaper;
  export: ReportExport;
  /** saved column visibility per tab: tab -> array of visible keys (in order) */
  columns: Record<string, string[]>;
}

export const DEFAULT_TOOLKIT_PREFS: ReportToolkitPrefs = {
  enabled: true,
  paper: 'a4',
  export: 'excel',
  columns: {},
};

/**
 * The default columns for a tab. A report that has no explicit column list
 * (e.g. a future tab) gets an empty list — the UI then renders the tabs' own
 * columns as-is until the picker is given a def.
 */
export function defaultColumnsFor(tab: ReportTab): ReportColumnDef[] {
  switch (tab) {
    case 'sales':
      return [
        { key: 'invoice_no', labelKey: 'invoice_no', visible: true },
        { key: 'date', labelKey: 'date', visible: true },
        { key: 'customer', labelKey: 'customer', visible: true },
        { key: 'items', labelKey: 'items', visible: true },
        { key: 'subtotal', labelKey: 'subtotal', visible: true, align: 'right' },
        { key: 'discount', labelKey: 'discount', visible: true, align: 'right' },
        { key: 'tax', labelKey: 'tax', visible: true, align: 'right' },
        { key: 'total', labelKey: 'total', visible: true, align: 'right' },
        { key: 'paid', labelKey: 'paid', visible: true, align: 'right' },
        { key: 'balance', labelKey: 'balance', visible: true, align: 'right' },
        { key: 'payment_mode', labelKey: 'payment_mode', visible: false },
        { key: 'user', labelKey: 'user', visible: false },
      ];
    case 'purchases':
      return [
        { key: 'po_no', labelKey: 'po_no', visible: true },
        { key: 'date', labelKey: 'date', visible: true },
        { key: 'supplier', labelKey: 'supplier', visible: true },
        { key: 'items', labelKey: 'items', visible: true },
        { key: 'total', labelKey: 'total', visible: true, align: 'right' },
        { key: 'status', labelKey: 'status', visible: true },
        { key: 'payment_mode', labelKey: 'payment_mode', visible: false },
      ];
    case 'inventory':
      return [
        { key: 'name', labelKey: 'name', visible: true },
        { key: 'sku', labelKey: 'sku', visible: true },
        { key: 'barcode', labelKey: 'barcode', visible: true },
        { key: 'category', labelKey: 'category', visible: true },
        { key: 'unit', labelKey: 'unit', visible: false },
        { key: 'cost', labelKey: 'cost', visible: true, align: 'right' },
        { key: 'price', labelKey: 'price', visible: true, align: 'right' },
        { key: 'stock', labelKey: 'stock', visible: true, align: 'right' },
        { key: 'low_stock', labelKey: 'low_stock', visible: true, align: 'right' },
      ];
    case 'profit':
      return [
        { key: 'date', labelKey: 'date', visible: true },
        { key: 'revenue', labelKey: 'revenue', visible: true, align: 'right' },
        { key: 'cogs', labelKey: 'cogs', visible: true, align: 'right' },
        { key: 'gross', labelKey: 'gross', visible: true, align: 'right' },
        { key: 'expenses', labelKey: 'expenses', visible: true, align: 'right' },
        { key: 'net', labelKey: 'net', visible: true, align: 'right' },
      ];
    case 'categories':
      return [
        { key: 'category', labelKey: 'category', visible: true },
        { key: 'sales', labelKey: 'sales', visible: true, align: 'right' },
        { key: 'bills', labelKey: 'bills', visible: true, align: 'right' },
      ];
    case 'topCustomers':
      return [
        { key: 'name', labelKey: 'name', visible: true },
        { key: 'phone', labelKey: 'phone', visible: true },
        { key: 'purchases', labelKey: 'purchases', visible: true, align: 'right' },
        { key: 'spent', labelKey: 'spent', visible: true, align: 'right' },
        { key: 'segment', labelKey: 'segment', visible: true },
      ];
    case 'dailyTrend':
      return [
        { key: 'date', labelKey: 'date', visible: true },
        { key: 'bills', labelKey: 'bills', visible: true, align: 'right' },
        { key: 'total', labelKey: 'total', visible: true, align: 'right' },
      ];
    case 'tax':
      return [
        { key: 'category', labelKey: 'category', visible: true },
        { key: 'sales', labelKey: 'sales', visible: true, align: 'right' },
        { key: 'tax', labelKey: 'tax', visible: true, align: 'right' },
      ];
    case 'paymentReconciliation':
      return [
        { key: 'date', labelKey: 'date', visible: true },
        { key: 'mode', labelKey: 'mode', visible: true },
        { key: 'collected', labelKey: 'collected', visible: true, align: 'right' },
        { key: 'reconciled', labelKey: 'reconciled', visible: true, align: 'right' },
        { key: 'difference', labelKey: 'difference', visible: true, align: 'right' },
      ];
    case 'udhaar':
      return [
        { key: 'customer', labelKey: 'customer', visible: true },
        { key: 'phone', labelKey: 'phone', visible: true },
        { key: 'total', labelKey: 'total', visible: true, align: 'right' },
        { key: 'paid', labelKey: 'paid', visible: true, align: 'right' },
        { key: 'balance', labelKey: 'balance', visible: true, align: 'right' },
        { key: 'overdue_days', labelKey: 'overdue_days', visible: true, align: 'right' },
      ];
    case 'stockLedger':
      return [
        { key: 'date', labelKey: 'date', visible: true },
        { key: 'ref_type', labelKey: 'ref_type', visible: true },
        { key: 'reason', labelKey: 'reason', visible: true },
        { key: 'change', labelKey: 'change', visible: true, align: 'right' },
        { key: 'balance', labelKey: 'balance', visible: true, align: 'right' },
        { key: 'user', labelKey: 'user', visible: false },
        { key: 'branch', labelKey: 'branch', visible: false },
      ];
    default:
      return [];
  }
}

/**
 * The columns that are currently visible for a tab, honouring a saved pick.
 * `saved` is the raw stored array of visible keys; unknown keys are ignored and
 * missing keys fall back to the default.
 */
export function visibleColumns(
  tab: ReportTab,
  saved?: string[] | null
): ReportColumnDef[] {
  const defs = defaultColumnsFor(tab);
  if (!Array.isArray(saved) || saved.length === 0) return defs.filter((c) => c.visible !== false);
  const want = new Set(saved);
  const list: ReportColumnDef[] = [];
  for (const def of defs) {
    if (want.has(def.key)) list.push(def);
  }
  // a saved pick that hides everything is a pick, not a bug
  return list.length > 0 ? list : defs.filter((c) => c.visible !== false);
}

/** Turn a { enabled, paper, export, columns } raw prefs blob into a complete prefs. */
export function normalizeToolkitPrefs(raw: unknown): ReportToolkitPrefs {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const paper = (['a4', 'a5', 'thermal80', 'thermal58'] as string[]).includes(String(r.paper ?? ''))
    ? (r.paper as ReportPaper)
    : DEFAULT_TOOLKIT_PREFS.paper;
  const exp = (['excel', 'pdf', 'print'] as string[]).includes(String(r.export ?? ''))
    ? (r.export as ReportExport)
    : DEFAULT_TOOLKIT_PREFS.export;
  const columnsRaw = r.columns && typeof r.columns === 'object' ? (r.columns as Record<string, unknown>) : {};
  const columns: Record<string, string[]> = {};
  for (const tab of REPORT_TABS) {
    const cell = columnsRaw[tab];
    if (Array.isArray(cell)) columns[tab] = cell.filter((k) => typeof k === 'string') as string[];
  }
  return {
    enabled: r.enabled === false ? false : true,
    paper,
    export: exp,
    columns,
  };
}
