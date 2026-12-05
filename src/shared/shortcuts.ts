/**
 * SINGLE SOURCE OF TRUTH for every keyboard shortcut in the app.
 *
 * Both processes import this module:
 *   - main  → `admin.resetShortcuts()` seeds the `shortcuts` table from
 *             `DEFAULT_SHORTCUTS`, so the canonical combos live here, not in SQL
 *             (previously duplicated between `admin.ts` and `shortcuts.ts`).
 *   - renderer → the global provider resolves combos with `resolveCombo()`; each
 *             page declares its screen id; and Billing's footer hint bar + F1
 *             help are generated from these same rows.
 *
 * `screens` is what stops one action firing on the wrong page: lookups are
 * scoped to the actions allowed on the current screen, so F5 can mean
 * "New bill" on Billing and "New product" on Inventory.
 *
 * Order matters: it drives the footer hint bar and the F1 help list.
 */

export type ScreenId =
  | 'global'
  | 'billing'
  | 'quicksale'
  | 'inventory'
  | 'audits'
  | 'promotions'
  | 'purchases'
  | 'udhaar'
  | 'returns'
  | 'shifts'
  | 'reports'
  | 'settings'
  | 'users'
  | 'barcode'
  | 'admin'
  | 'quotations'
  | 'invoiceAdmin'
  | 'branches'
  | 'transfers'
  | 'expenses'
  | 'commissions'
  | 'customReports'
  | 'fifoStock'
  | 'labelStudio'
  | 'dashboard'
  | 'stockLedger'
  | 'reorder';

export interface ShortcutActionDef {
  /** Action id (matches `admin.shortcuts.action` where one exists). */
  id: string;
  /** Human description, reused by the F1 help overlay. */
  label: string;
  /** Optional Urdu label for the F1 overlay (English stays the fallback). */
  labelUr?: string;
  /** Combo used when the admin shortcut table has no binding for this action. */
  defaultKey: string;
  /**
   * Extra default combos for the same action (all admin-assignable). The
   * action fires on ANY of them. `bill_focus` uses this for its second
   * default key.
   */
  altKeys?: string[];
  /** Screens where the action may run. `global` means everywhere. */
  screens: ScreenId[];
  /** Built-ins cannot be rebound and are always active. */
  global?: boolean;
  /** Seeded into the admin `shortcuts` table. Defaults to true (false for globals). */
  dbBacked?: boolean;
  /** Shown in Billing's one-line footer hint bar. */
  hint?: boolean;
  /** Short label for the footer strip. */
  short?: string;
}

export const SHORTCUT_ACTIONS: ShortcutActionDef[] = [
  // ── Always-on built-ins (not rebindable) ──────────────────────────────────
  { id: 'command_palette', label: 'Go to page (command palette)', defaultKey: 'Ctrl+K', screens: ['global'], global: true, dbBacked: false },
  { id: 'help', label: 'Keyboard shortcuts help', defaultKey: 'F1', screens: ['global'], global: true, dbBacked: false },

  // ── Billing-local keys (fixed; the core POS workflow) ─────────────────────
  { id: 'billing_search', label: 'Focus search / barcode input', defaultKey: 'F2', screens: ['billing'], dbBacked: false, hint: true, short: 'search' },
  { id: 'billing_new', label: 'New bill (clear cart)', defaultKey: 'F5', screens: ['billing'], dbBacked: false, hint: true, short: 'new' },
  { id: 'billing_repeat', label: 'Repeat last sale', defaultKey: 'F7', screens: ['billing'], dbBacked: false, hint: true, short: 'repeat' },
  { id: 'billing_express', label: 'Express checkout (cash)', defaultKey: 'F8', screens: ['billing'], dbBacked: false, hint: true, short: 'express' },
  { id: 'billing_hold', label: 'Hold current bill', defaultKey: 'F9', screens: ['billing'], dbBacked: false, hint: true, short: 'hold' },
  { id: 'billing_held', label: 'Open held bills list', defaultKey: 'F12', screens: ['billing'], dbBacked: false, hint: true, short: 'held' },
  // Phase C — two additive, admin-assignable Billing keys. They sit on combos
  // that were free on Billing (F10 / Alt+D), so no existing key moved.
  { id: 'billing_quick_sale', label: 'Open the Quick Sale screen', labelUr: 'فوری فروخت اسکرین کھولیں', defaultKey: 'F10', screens: ['billing'] },
  { id: 'billing_discount', label: 'Focus the bill discount', labelUr: 'بل کی رعایت پر جائیں', defaultKey: 'Alt+D', screens: ['billing'] },

  // ── Admin-editable app actions ────────────────────────────────────────────
  { id: 'new_sale', label: 'New sale / bill', defaultKey: 'F2', screens: ['billing'] },
  { id: 'new_product', label: 'Add product', defaultKey: 'F5', screens: ['inventory'] },
  { id: 'new_customer', label: 'Add customer', defaultKey: 'F9', screens: ['udhaar'] },
  { id: 'save', label: 'Save (Pay & Save)', defaultKey: 'Ctrl+S', screens: ['billing', 'quicksale', 'purchases'], hint: true, short: 'save' },
  { id: 'save_print', label: 'Save & print receipt', defaultKey: 'Ctrl+Shift+S', screens: ['billing'], hint: true, short: 'save+print' },
  { id: 'print', label: 'Print last sale', defaultKey: 'Ctrl+P', screens: ['billing', 'quotations'], hint: true, short: 'print' },
  { id: 'new_return', label: 'Return / Refund', defaultKey: 'Ctrl+Shift+F', screens: ['billing'], hint: true, short: 'return' },
  { id: 'customer_search', label: 'Customer search', labelUr: 'گاہک تلاش کریں', defaultKey: 'F6', altKeys: ['F3'], screens: ['billing'], hint: true, short: 'customer' },
  { id: 'bill_focus', label: 'Pause — edit the current bill', defaultKey: 'Pause', altKeys: ['F4'], screens: ['billing'], hint: true, short: 'pause' },
  { id: 'search', label: 'Focus search', defaultKey: 'Ctrl+F', screens: ['inventory', 'billing', 'udhaar', 'returns', 'barcode', 'labelStudio', 'purchases', 'expenses', 'transfers', 'promotions', 'commissions', 'branches', 'users', 'customReports', 'quotations', 'audits', 'invoiceAdmin', 'fifoStock', 'reports'] },
  { id: 'duplicate_sale', label: 'Repeat last sale', defaultKey: 'Shift+F2', screens: ['billing'] },
  { id: 'bulk_product', label: 'Bulk add products', defaultKey: 'Shift+F5', screens: ['inventory'] },
  { id: 'permanent_delete', label: 'Permanently delete selected', defaultKey: 'Shift+Delete', screens: ['inventory'] },
  { id: 'cash_drawer', label: 'Open cash drawer', defaultKey: 'Ctrl+D', screens: ['billing', 'shifts'] },
  { id: 'open_shift', label: 'Open shift', defaultKey: 'Ctrl+O', screens: ['billing', 'shifts'] },
  { id: 'close_shift', label: 'Close shift', defaultKey: 'Ctrl+Shift+C', screens: ['billing', 'shifts'] },
  { id: 'hold_bill', label: 'Hold bill', defaultKey: 'Ctrl+H', screens: ['billing'] },
  { id: 'recall_bill', label: 'Recall held bill', defaultKey: 'Ctrl+Shift+H', screens: ['billing'] },
  { id: 'quit', label: 'Quit application', defaultKey: 'Ctrl+Q', screens: ['billing', 'inventory', 'admin', 'settings'] },
  { id: 'reports', label: 'Reports', defaultKey: 'Ctrl+R', screens: ['billing', 'inventory', 'admin', 'reports'] },
  { id: 'logout', label: 'Log out', defaultKey: 'Ctrl+L', screens: ['billing', 'inventory', 'admin', 'settings'] },
  { id: 'settings', label: 'Settings', defaultKey: 'Alt+S', screens: ['billing', 'inventory', 'admin'] },
  { id: 'admin_panel', label: 'Admin panel', defaultKey: 'Alt+A', screens: ['billing', 'inventory'] },
  // The assistant. Ctrl+J is free in the app; the browser build rewrites the
  // SEEDED default to Ctrl+Alt+J because Ctrl+J is the browser's downloads
  // panel (the same treatment `save_print` gets).
  { id: 'assistant_open', label: 'Open the assistant', defaultKey: 'Ctrl+J', screens: ['global'], hint: true, short: 'assistant' },
];

const ACTION_BY_ID: Record<string, ShortcutActionDef> = Object.fromEntries(
  SHORTCUT_ACTIONS.map((a) => [a.id, a]),
);

/** Combos seeded into the admin `shortcuts` table (everything not global). */
export const DEFAULT_SHORTCUTS: Record<string, string> = Object.fromEntries(
  SHORTCUT_ACTIONS.filter((a) => (a.dbBacked ?? !a.global)).map((a) => [a.id, a.defaultKey]),
);

export function getAction(id: string): ShortcutActionDef | undefined {
  return ACTION_BY_ID[id];
}

/** The default combo for an action, or '' when the id is unknown. */
export function defaultCombo(id: string): string {
  return ACTION_BY_ID[id]?.defaultKey ?? '';
}

/** Actions allowed on a screen (globals included), in registry order. */
export function actionsForScreen(screen: ScreenId): ShortcutActionDef[] {
  return SHORTCUT_ACTIONS.filter((a) => a.screens.includes('global') || a.screens.includes(screen));
}

/** Whether an action may run on a screen. Unknown ids are treated as global. */
export function isActionAllowedOn(id: string, screen: ScreenId): boolean {
  const a = ACTION_BY_ID[id];
  if (!a) return true;
  return a.screens.includes('global') || a.screens.includes(screen);
}

/**
 * Resolve the effective combo for an action: the admin binding first, then the
 * registry default. Returns '' when unbound.
 */
export function resolveCombo(id: string, shortcutMap: Record<string, string> = {}): string {
  return shortcutMap[id] ?? ACTION_BY_ID[id]?.defaultKey ?? '';
}

/**
 * EVERY combo that triggers an action: the admin binding (or the registry
 * default) PLUS the action's extra default keys.
 *
 * The extra defaults are the "fallback" keys of an action with two defaults
 * (bill_focus = Pause, and F4). They always fire, so an owner who never
 * touches the setting still gets both keys, and the action keeps working even
 * if the admin table has no row for it yet.
 */
export function resolveCombos(id: string, shortcutMap: Record<string, string> = {}): string[] {
  const def = ACTION_BY_ID[id];
  if (!def) return [];
  const primary = shortcutMap[id] ?? def.defaultKey;
  // An explicit empty binding is the admin's DISABLE. It must suppress the
  // extra defaults too, otherwise disabling bill_focus would still fire on F4.
  if (!primary) return [];
  return [primary, ...(def.altKeys ?? [])];
}

/** Every default combo of an action (registry only, no admin binding). */
export function defaultCombos(id: string): string[] {
  const def = ACTION_BY_ID[id];
  if (!def) return [];
  return [def.defaultKey, ...(def.altKeys ?? [])];
}

/** Registry rows for a screen that should appear in the footer hint strip. */
export function hintRows(screen: ScreenId): { id: string; key: string; label: string; short: string }[] {
  return SHORTCUT_ACTIONS
    .filter((a) => a.hint && a.screens.includes(screen))
    .map((a) => ({ id: a.id, key: a.defaultKey, label: a.label, short: a.short ?? a.label }));
}

/**
 * The rows the F1 help shows under "Everywhere": the built-ins plus every
 * action that runs on EVERY screen (the assistant). They keep their admin
 * binding, so an owner can move them like any other shortcut.
 */
export const GLOBAL_SHORTCUT_ACTIONS: ShortcutActionDef[] = SHORTCUT_ACTIONS.filter(
  (a) => a.global || a.screens.includes('global')
);

// ── Phase C gap closure: the browser build ──────────────────────────────────
//
// A web page never receives a keydown the browser has already claimed (F5
// reloads, F12 opens DevTools, Ctrl+T/W/N/L/R are tab/window/address-bar
// commands). The registry must stay correct for the desktop, so the fix is a
// WEB-ONLY translation layer:
//
//   - keyed BY ACTION, not by combo: F5 is the default of both `billing_new`
//     and `new_product`, and they need different web chords;
//   - applied ONLY while the binding still holds the seeded registry default,
//     so an owner's own binding is never overruled;
//   - an explicitly empty binding (a disabled row) stays empty.
//
// The cloud shim (`cloud/web/electron-browser.ts`) rewrites the rows it serves,
// and the renderer translates its map with `effectiveShortcutMap()`. One list,
// one rule, so the served binding, the footer hint and the handler agree.

export type ShortcutPlatform = 'desktop' | 'web';

/** Modifier order every combo comparison uses (matches `eventCombo()`). */
export const MODIFIER_ORDER = ['ctrl', 'alt', 'shift'] as const;

/** Canonical lowercase combo, modifiers in MODIFIER_ORDER. */
export function normalizeCombo(combo: string): string {
  const parts = String(combo || '')
    .split('+')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const mods = MODIFIER_ORDER.filter((m) => parts.includes(m));
  const keys = parts.filter((p) => !(MODIFIER_ORDER as readonly string[]).includes(p));
  return [...mods, ...keys].join('+');
}

/** Compare two combos without caring about case or modifier order. */
export function comboEquals(a: string, b: string): boolean {
  return normalizeCombo(a) === normalizeCombo(b);
}

/** Combos a browser claims before any page script sees them. */
export const BROWSER_RESERVED_COMBOS: readonly string[] = [
  'F5', 'Shift+F5', 'F11', 'F12',
  'Ctrl+T', 'Ctrl+Shift+T', 'Ctrl+W', 'Ctrl+Shift+W',
  'Ctrl+N', 'Ctrl+Shift+N', 'Ctrl+L',
  'Ctrl+R', 'Ctrl+Shift+R',
  'Ctrl+Shift+I', 'Ctrl+Shift+J', 'Ctrl+Shift+C',
  'Ctrl+Shift+S', 'Ctrl+J',
];

/** True when a combo is claimed by the browser before the page runs. */
export function isBrowserReserved(combo: string): boolean {
  return BROWSER_RESERVED_COMBOS.some((reserved) => comboEquals(reserved, combo));
}

/**
 * The browser-safe default for an action, or undefined when its default is
 * already safe. Every reserved registry default MUST have an entry here -
 * `scripts/test_shortcuts.js` pins that rule.
 */
export const BROWSER_SAFE_KEYS: Record<string, string> = {
  billing_new: 'Ctrl+Alt+N',
  billing_held: 'Ctrl+Alt+H',
  new_product: 'Ctrl+Alt+P',
  bulk_product: 'Ctrl+Alt+Shift+P',
  save_print: 'Ctrl+Alt+Shift+S',
  assistant_open: 'Ctrl+Alt+J',
  reports: 'Ctrl+Alt+R',
  logout: 'Ctrl+Alt+Shift+L',
  close_shift: 'Ctrl+Alt+Shift+C',
  // Not a registry action: `new_record` is the provider built-in every page
  // scope uses for "open the primary New modal". The provider reads this entry
  // through `keyboard/shortcuts.ts`; it is never a DB row, so the rewrite rule
  // above does not apply to it.
  new_record: 'Ctrl+Alt+Shift+N',
};

/**
 * A binding as the given platform will actually receive it.
 *
 * The web replaces the combo ONLY when it still equals the action's registry
 * default. An owner binding, an unknown action and an explicit empty binding
 * are returned untouched.
 */
export function browserSafeBinding(
  actionId: string,
  combo: string,
  platform: ShortcutPlatform
): string {
  if (platform !== 'web') return combo;
  const safe = BROWSER_SAFE_KEYS[actionId];
  if (!safe || !combo) return combo;
  if (!comboEquals(combo, defaultCombo(actionId))) return combo;
  return safe;
}

/**
 * Rewrite the admin `shortcuts` rows served to the browser. Kept structural so
 * the cloud shim can hand it the raw RPC result without importing row types.
 */
export function browserSafeShortcutRows(rows: unknown, platform: ShortcutPlatform): unknown {
  if (platform !== 'web' || !Array.isArray(rows)) return rows;
  return rows.map((row) => {
    if (!row || typeof row !== 'object') return row;
    const r = row as { action?: unknown; shortcut_key?: unknown };
    const key = String(r.shortcut_key ?? '');
    const next = browserSafeBinding(String(r.action ?? ''), key, platform);
    return next === key ? row : { ...r, shortcut_key: next };
  });
}

/**
 * The renderer shortcut map as the platform will actually receive it.
 *
 * - admin rows keep owner bindings; a seeded default is translated on the web;
 * - actions with NO row fall back to their registry default at lookup time, so
 *   the web-safe combo is added for them explicitly;
 * - an explicit empty binding (disabled) is preserved and never filled in.
 */
export function effectiveShortcutMap(
  shortcutMap: Record<string, string> = {},
  platform: ShortcutPlatform = 'desktop'
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, combo] of Object.entries(shortcutMap)) {
    out[id] = browserSafeBinding(id, combo, platform);
  }
  if (platform === 'web') {
    for (const [id, safe] of Object.entries(BROWSER_SAFE_KEYS)) {
      if (!(id in out)) out[id] = safe;
    }
  }
  return out;
}

/** The combo to show/handle for one action on one platform. */
export function platformCombo(
  actionId: string,
  platform: ShortcutPlatform,
  shortcutMap: Record<string, string> = {}
): string {
  return effectiveShortcutMap(shortcutMap, platform)[actionId] ?? defaultCombo(actionId);
}
