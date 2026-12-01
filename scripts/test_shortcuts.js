#!/usr/bin/env node
/**
 * Shortcut-registry test (pure Node, no Electron).
 *
 * The registry in `src/shared/shortcuts.ts` is the single source of truth for
 * combos (it seeds the admin table AND generates the Billing footer/F1 hints).
 * This suite asserts the invariants that a "unified registry" must hold so the
 * two consumers can never disagree:
 *
 *   - unique ids, non-empty fields;
 *   - no two actions produce the same combo on the same screen (which would make
 *     lookups order-dependent) — a local core key may shadow a DB key, but two
 *     DB keys may not collide;
 *   - DB seed excludes the always-on globals and includes the new save_print;
 *   - resolveCombo precedence (admin > registry default > '');
 *   - isActionAllowedOn scoping (F5 cannot fire on Billing).
 *
 * Run: npm run test:shortcuts   (builds dist/shared first)
 */
const {
  SHORTCUT_ACTIONS,
  DEFAULT_SHORTCUTS,
  resolveCombo,
  resolveCombos,
  defaultCombos,
  isActionAllowedOn,
  hintRows,
  defaultCombo,
} = require('../dist/shared/shortcuts.js');

let checks = 0;
let failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) failures++;
  console.log(`  [${cond ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}

const norm = (s) =>
  String(s || '')
    .split('+')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join('+');

console.log('=== Shortcut registry ===');
check('registry is non-empty', SHORTCUT_ACTIONS.length > 0, `${SHORTCUT_ACTIONS.length} actions`);

// ── Field integrity + unique ids ─────────────────────────────────────────────
const ids = SHORTCUT_ACTIONS.map((a) => a.id);
check('every action has id/label/defaultKey/screens',
  SHORTCUT_ACTIONS.every((a) => a.id && a.label && a.defaultKey && Array.isArray(a.screens) && a.screens.length > 0));
check('action ids are unique', new Set(ids).size === ids.length,
  ids.filter((id, i) => ids.indexOf(id) !== i).join(',') || 'no duplicates');

// ── No duplicate combos on the same screen ───────────────────────────────────
const screens = [...new Set(SHORTCUT_ACTIONS.flatMap((a) => a.screens))];
let collisionReport = '';
for (const screen of screens) {
  const onScreen = SHORTCUT_ACTIONS.filter((a) => a.screens.includes(screen) || a.screens.includes('global'));
  const byCombo = new Map();
  for (const a of onScreen) {
    const combo = norm(a.defaultKey);
    if (!byCombo.has(combo)) byCombo.set(combo, []);
    byCombo.get(combo).push(a);
  }
  for (const [combo, list] of byCombo) {
    const dbBacked = list.filter((a) => a.dbBacked ?? !a.global);
    if (dbBacked.length > 1) collisionReport += `${screen}:${combo}=${dbBacked.map((a) => a.id).join('/')} `;
  }
}
check('no two DB-backed actions share a combo on one screen', collisionReport === '', collisionReport.trim());

// ── DB seed ──────────────────────────────────────────────────────────────────
check('DEFAULT_SHORTCUTS excludes the globals',
  !('command_palette' in DEFAULT_SHORTCUTS) && !('help' in DEFAULT_SHORTCUTS));
check('DEFAULT_SHORTCUTS excludes billing-local keys',
  !('billing_search' in DEFAULT_SHORTCUTS) && !('billing_hold' in DEFAULT_SHORTCUTS));
check('DEFAULT_SHORTCUTS includes save_print = Ctrl+Shift+S',
  DEFAULT_SHORTCUTS.save_print === 'Ctrl+Shift+S', DEFAULT_SHORTCUTS.save_print);
check('the agreed combos are unchanged',
  DEFAULT_SHORTCUTS.save === 'Ctrl+S' &&
  DEFAULT_SHORTCUTS.print === 'Ctrl+P' &&
  DEFAULT_SHORTCUTS.new_return === 'Ctrl+Shift+F',
  `save=${DEFAULT_SHORTCUTS.save} print=${DEFAULT_SHORTCUTS.print} return=${DEFAULT_SHORTCUTS.new_return}`);

// ── resolveCombo precedence ──────────────────────────────────────────────────
check('resolveCombo prefers the admin binding', resolveCombo('save', { save: 'Ctrl+Alt+S' }) === 'Ctrl+Alt+S');
check('resolveCombo falls back to the registry default', resolveCombo('save', {}) === 'Ctrl+S');
check('resolveCombo returns the local default for billing keys', resolveCombo('billing_search', {}) === 'F2');
check('resolveCombo returns "" for an unknown id', resolveCombo('does_not_exist', {}) === '');

// ── Screen scoping ───────────────────────────────────────────────────────────
check('new_product is NOT allowed on billing (F5 stays "New bill")', isActionAllowedOn('new_product', 'billing') === false);
check('new_product IS allowed on inventory', isActionAllowedOn('new_product', 'inventory') === true);
check('save is allowed on billing', isActionAllowedOn('save', 'billing') === true);
check('new_return is allowed on billing', isActionAllowedOn('new_return', 'billing') === true);
check('unknown ids are treated as global', isActionAllowedOn('made_up', 'billing') === true);

// ── Footer / F1 hint rows ────────────────────────────────────────────────────
const hints = hintRows('billing');
const hintIds = hints.map((h) => h.id);
check('billing hints include the core POS keys',
  ['billing_search', 'billing_new', 'billing_repeat', 'billing_express', 'billing_hold', 'billing_held'].every((id) => hintIds.includes(id)),
  hintIds.join(','));
check('billing hints include save / save+print / print / return',
  ['save', 'save_print', 'print', 'new_return'].every((id) => hintIds.includes(id)));
check('every hint row resolves to a non-empty combo',
  hints.every((h) => resolveCombo(h.id, {}) !== '' && h.short));
check('hint rows are only actions allowed on billing',
  hints.every((h) => isActionAllowedOn(h.id, 'billing')));

// ── Registry defaults for the buttons/keys the cashier uses ──────────────────
check('defaultCombo matches the registry table',
  defaultCombo('billing_held') === 'F12' && defaultCombo('help') === 'F1' && defaultCombo('command_palette') === 'Ctrl+K');

// ── Run 13: customer_search (F6) and bill_focus (Pause + F4) ────────────────
check('customer_search defaults to F6', defaultCombo('customer_search') === 'F6', defaultCombo('customer_search'));
check('customer_search is admin-assignable', DEFAULT_SHORTCUTS.customer_search === 'F6', DEFAULT_SHORTCUTS.customer_search);
check('customer_search is allowed on Billing', isActionAllowedOn('customer_search', 'billing') === true);
check('customer_search is NOT allowed on other screens', isActionAllowedOn('customer_search', 'inventory') === false);
check('customer_search appears in the Billing footer hint', hintRows('billing').some((h) => h.id === 'customer_search'),
  hintRows('billing').map((h) => h.id).join(','));
check('customer_search is reassignable (an admin binding wins)',
  resolveCombo('customer_search', { customer_search: 'Ctrl+Alt+C' }) === 'Ctrl+Alt+C' &&
  resolveCombos('customer_search', { customer_search: 'Ctrl+Alt+C' }).join() === 'Ctrl+Alt+C,F3');

check('bill_focus defaults to Pause with F4 as the second default',
  defaultCombo('bill_focus') === 'Pause' && defaultCombos('bill_focus').join() === 'Pause,F4',
  defaultCombos('bill_focus').join());
check('bill_focus is admin-assignable', DEFAULT_SHORTCUTS.bill_focus === 'Pause', DEFAULT_SHORTCUTS.bill_focus);
check('bill_focus is allowed on Billing', isActionAllowedOn('bill_focus', 'billing') === true);
check('bill_focus appears in the Billing footer hint', hintRows('billing').some((h) => h.id === 'bill_focus'),
  hintRows('billing').map((h) => h.id).join(','));
check('bill_focus keeps both defaults when no admin binding exists',
  resolveCombos('bill_focus', {}).join() === 'Pause,F4');
check('bill_focus keeps its fallback key when the owner rebinds the primary',
  resolveCombos('bill_focus', { bill_focus: 'F9' }).join() === 'F9,F4');
check('bill_focus does not use F10 or F11',
  !defaultCombos('bill_focus').includes('F10') && !defaultCombos('bill_focus').includes('F11'));
check('the new actions do not collide with an existing combo',
  ['F6', 'Pause', 'F4'].every((combo) => {
    const users = SHORTCUT_ACTIONS.filter((a) =>
      [a.defaultKey, ...(a.altKeys ?? [])].map(norm).includes(norm(combo)));
    return users.length === 1;
  }));
check('the new actions are NOT globals (they can be rebound)',
  SHORTCUT_ACTIONS.find((a) => a.id === 'customer_search')?.global !== true &&
  SHORTCUT_ACTIONS.find((a) => a.id === 'bill_focus')?.global !== true);

// ── Phase C: additive Billing keys + the disable semantics ──────────────────
check('customer_search answers to F3 as a second default',
  resolveCombos('customer_search', {}).join() === 'F6,F3',
  resolveCombos('customer_search', {}).join());
check('F3 is used by exactly one action',
  SHORTCUT_ACTIONS.filter((a) =>
    [a.defaultKey, ...(a.altKeys ?? [])].map(norm).includes(norm('F3'))).length === 1);
check('billing_quick_sale defaults to F10 and is admin-assignable',
  defaultCombo('billing_quick_sale') === 'F10' && DEFAULT_SHORTCUTS.billing_quick_sale === 'F10');
check('billing_discount defaults to Alt+D and is admin-assignable',
  defaultCombo('billing_discount') === 'Alt+D' && DEFAULT_SHORTCUTS.billing_discount === 'Alt+D');
check('the two new Billing keys are scoped to Billing',
  isActionAllowedOn('billing_quick_sale', 'billing') === true &&
  isActionAllowedOn('billing_discount', 'billing') === true &&
  isActionAllowedOn('billing_quick_sale', 'inventory') === false &&
  isActionAllowedOn('billing_discount', 'inventory') === false);
check('an empty admin binding DISABLES an action',
  resolveCombo('billing_discount', { billing_discount: '' }) === '' &&
  resolveCombos('billing_discount', { billing_discount: '' }).length === 0);
check('disabling an action also suppresses its alt keys',
  resolveCombos('customer_search', { customer_search: '' }).length === 0);
check('a normal binding still brings the alt keys back',
  resolveCombos('customer_search', { customer_search: 'Ctrl+Alt+C' }).join() === 'Ctrl+Alt+C,F3');
check('an unknown action resolves to no combos',
  resolveCombos('does_not_exist', {}).length === 0);

// ── The F1 overlay chrome is bilingual ──────────────────────────────────────
const get = (obj, dotted) => dotted.split('.').reduce((o, k) => (o ? o[k] : undefined), obj);
const enJson = require('../src/renderer/src/i18n/en.json');
const urJson = require('../src/renderer/src/i18n/ur.json');
const overlayKeys = [
  'keyboard.title', 'keyboard.ariaLabel', 'keyboard.searchPlaceholder',
  'keyboard.thisScreen', 'keyboard.everywhere', 'keyboard.navigation',
  'keyboard.noPageKeys', 'keyboard.noResults', 'keyboard.hint',
  'keyboard.navMove', 'keyboard.navFirstLast', 'keyboard.navPage',
  'keyboard.navOpen', 'keyboard.navDelete', 'keyboard.navTypeKey', 'keyboard.navType',
  'shortcuts.enable', 'shortcuts.disable', 'shortcuts.disabled',
  'shortcuts.enabledNotice', 'shortcuts.disabledNotice',
];
check('the F1 chrome exists in English',
  overlayKeys.every((k) => typeof get(enJson, k) === 'string' && get(enJson, k).length > 0));
check('the F1 chrome exists in Urdu',
  overlayKeys.every((k) => typeof get(urJson, k) === 'string' && get(urJson, k).length > 0));

// The new action labels must carry Urdu too (English remains the fallback).
check('the new action labels are bilingual',
  ['billing_quick_sale', 'billing_discount', 'customer_search'].every((id) =>
    SHORTCUT_ACTIONS.find((a) => a.id === id)?.labelUr));

console.log(`\n${failures === 0 ? 'ALL PASSED' : 'FAILURES'}: ${checks - failures}/${checks} checks passed`);
process.exit(failures === 0 ? 0 : 1);
