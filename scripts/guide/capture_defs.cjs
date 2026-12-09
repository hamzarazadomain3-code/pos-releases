/**
 * Capture definitions for the client guide.
 *
 * This file is REQUIRED by both the Electron capture script and the pure-Node
 * guide tests, so it must never import Electron. Each entry describes how to
 * reach a real screen of the app:
 *
 *   stage   'login' = before sign-in, 'app' = after sign-in, 'phone' = resize
 *   steps   executable actions, in order:
 *             { nav: '<sidebar label>' }
 *             { clickText: '<button text>' }
 *             { clickSel: '<css selector>' }
 *             { key: 'F1' | 'Ctrl+K' }
 *             { fillCart: true }
 *             { wait: '<js expression>' }
 *             { sleep: 1200 }
 *   ready   JS expression polled before capturing (proves the page rendered)
 *   callouts [{ n, selector }] — DOM overlays only; n is the step number the
 *            callout belongs to (validated against outline.json).
 */

const VIEWPORT = { width: 1366, height: 768 };
const PHONE_VIEWPORT = { width: 390, height: 844 };

const pageHeader = (text) =>
  `(document.querySelector('.page-header h1')||{}).innerText === ${JSON.stringify(text)}`;
const pageHead = (text) =>
  `(document.querySelector('.page-head h1')||{}).innerText === ${JSON.stringify(text)}`;
const hasModal = "!!document.querySelector('.modal-overlay')";
const billingReady = "!!document.querySelector('.sale-invoice-title')";

const CAPTURES = [
  {
    id: 'ch1_login_01',
    file: 'ch1_login_01.png',
    stage: 'login',
    title: 'Login screen',
    steps: [],
    ready: "!!document.querySelector('.lock-box')",
    callouts: [],
  },
  {
    id: 'ch1_language_01',
    file: 'ch1_language_01.png',
    stage: 'app',
    title: 'Dashboard with the language switch in the sidebar',
    steps: [{ nav: 'Dashboard' }],
    ready: pageHeader('Dashboard'),
    callouts: [],
  },
  {
    id: 'ch1_settings_01',
    file: 'ch1_settings_01.png',
    stage: 'app',
    title: 'Settings',
    steps: [{ nav: 'Settings' }],
    ready: pageHeader('Settings'),
    callouts: [],
  },
  {
    id: 'ch1_users_01',
    file: 'ch1_users_01.png',
    stage: 'app',
    title: 'Users & Roles',
    steps: [{ nav: 'Users' }],
    ready: pageHead('Users & Roles'),
    callouts: [],
  },
  {
    id: 'ch1_admin_01',
    file: 'ch1_admin_01.png',
    stage: 'app',
    title: 'Admin Control Panel',
    steps: [{ nav: 'Admin Panel' }],
    ready: pageHeader('Admin Control Panel'),
    callouts: [],
  },
  {
    id: 'ch2_billing_01',
    file: 'ch2_billing_01.png',
    stage: 'app',
    title: 'Billing with a real cart',
    steps: [{ nav: 'Billing' }, { fillCart: true }],
    ready: billingReady,
    callouts: [
      { n: 1, selector: '[data-guide-id="billing.search"]' },
      { n: 2, selector: '[data-guide-id="billing.cart"] .cart-row' },
    ],
  },
  {
    id: 'ch2_payment_01',
    file: 'ch2_payment_01.png',
    stage: 'app',
    title: 'Payment window',
    steps: [
      { nav: 'Billing' },
      { fillCart: true },
      { clickText: 'Pay & Save' },
      { wait: hasModal },
    ],
    ready: hasModal,
    callouts: [{ n: 1, text: 'Complete Sale' }],
  },
  {
    id: 'ch2_held_01',
    file: 'ch2_held_01.png',
    stage: 'app',
    title: 'Held Bills',
    steps: [
      { nav: 'Billing' },
      { clickText: 'Held' },
      { wait: hasModal },
    ],
    ready: hasModal,
    callouts: [],
  },
  {
    id: 'ch2_shift_01',
    file: 'ch2_shift_01.png',
    stage: 'app',
    title: 'Shift History',
    steps: [{ nav: 'Shifts' }],
    ready: pageHeader('Shift History'),
    callouts: [],
  },
  {
    id: 'ch2_shortcuts_01',
    file: 'ch2_shortcuts_01.png',
    stage: 'app',
    title: 'F1 Keyboard Shortcuts',
    steps: [{ key: 'F1' }, { wait: "!!document.querySelector('.kb-help')" }],
    ready: "!!document.querySelector('.kb-help')",
    callouts: [],
  },
  {
    id: 'ch3_inventory_01',
    file: 'ch3_inventory_01.png',
    stage: 'app',
    title: 'Inventory',
    steps: [{ nav: 'Inventory' }],
    ready: pageHeader('Inventory'),
    callouts: [{ n: 1, selector: '[data-guide-id="inventory.add"]' }],
  },
  {
    id: 'ch3_product_01',
    file: 'ch3_product_01.png',
    stage: 'app',
    title: 'Add Product',
    steps: [
      { nav: 'Inventory' },
      { clickSel: '[data-guide-id="inventory.add"]' },
      { wait: hasModal },
    ],
    ready: hasModal,
    callouts: [{ n: 1, selector: '[data-guide-id="inventory.form.name"]' }],
  },
  {
    id: 'ch3_ledger_01',
    file: 'ch3_ledger_01.png',
    stage: 'app',
    title: 'Stock Transaction Ledger',
    steps: [{ nav: 'Stock Transaction Ledger' }],
    ready: pageHeader('Stock Transaction Ledger'),
    callouts: [],
  },
  {
    id: 'ch3_fifo_01',
    file: 'ch3_fifo_01.png',
    stage: 'app',
    title: 'FIFO Stock Report',
    steps: [{ nav: 'FIFO Stock Report' }],
    ready: pageHeader('FIFO Stock Report'),
    callouts: [],
  },
  {
    id: 'ch3_reorder_01',
    file: 'ch3_reorder_01.png',
    stage: 'app',
    title: 'Reorder Suggestions',
    steps: [{ nav: 'Reorder' }],
    ready: pageHeader('Reorder Suggestions'),
    callouts: [],
  },
  {
    id: 'ch3_audit_01',
    file: 'ch3_audit_01.png',
    stage: 'app',
    title: 'Stock Audit',
    steps: [{ nav: 'Audits' }],
    ready: pageHead('Stock Audit'),
    callouts: [],
  },
  {
    id: 'ch3_label_01',
    file: 'ch3_label_01.png',
    stage: 'app',
    title: 'Label Studio',
    steps: [{ nav: 'Label Studio' }],
    ready: pageHeader('Label Studio'),
    callouts: [],
  },
  {
    id: 'ch4_purchases_01',
    file: 'ch4_purchases_01.png',
    stage: 'app',
    title: 'Purchases & Suppliers',
    steps: [{ nav: 'Purchases' }],
    ready: pageHead('Purchases & Suppliers'),
    callouts: [],
  },
  {
    id: 'ch4_po_01',
    file: 'ch4_po_01.png',
    stage: 'app',
    title: 'New Purchase Order',
    steps: [
      { nav: 'Purchases' },
      { clickText: 'Purchase Orders' },
      { clickText: 'New Purchase Order' },
      { wait: hasModal },
    ],
    ready: hasModal,
    callouts: [],
  },
  {
    id: 'ch5_udhaar_01',
    file: 'ch5_udhaar_01.png',
    stage: 'app',
    title: 'Udhaar / Khata',
    steps: [{ nav: 'Udhaar' }],
    ready: pageHeader('Udhaar / Khata'),
    callouts: [],
  },
  {
    id: 'ch5_customer_01',
    file: 'ch5_customer_01.png',
    stage: 'app',
    title: 'Add Customer',
    steps: [
      { nav: 'Udhaar' },
      { clickSel: '[data-guide-id="udhaar.new"]' },
      { wait: hasModal },
    ],
    ready: hasModal,
    callouts: [{ n: 1, selector: '.modal-overlay .form-grid > .field.span-2:first-child input' }],
  },
  {
    id: 'ch6_returns_01',
    file: 'ch6_returns_01.png',
    stage: 'app',
    title: 'Returns / Refunds',
    steps: [{ nav: 'Returns' }],
    ready: pageHead('Returns / Refunds'),
    callouts: [],
  },
  {
    id: 'ch6_quotations_01',
    file: 'ch6_quotations_01.png',
    stage: 'app',
    title: 'Quotations',
    steps: [{ nav: 'Quotations' }],
    ready: pageHeader('Quotations'),
    callouts: [],
  },
  {
    id: 'ch6_promotions_01',
    file: 'ch6_promotions_01.png',
    stage: 'app',
    title: 'Promotions',
    steps: [{ nav: 'Promotions' }],
    ready: pageHead('Promotions'),
    callouts: [],
  },
  {
    id: 'ch6_commissions_01',
    file: 'ch6_commissions_01.png',
    stage: 'app',
    title: 'Salesman Commissions',
    steps: [{ nav: 'Commissions' }],
    ready: pageHeader('Salesman Commissions'),
    callouts: [],
  },
  {
    id: 'ch7_dashboard_01',
    file: 'ch7_dashboard_01.png',
    stage: 'app',
    title: 'Dashboard KPIs',
    steps: [{ nav: 'Dashboard' }],
    ready: pageHeader('Dashboard'),
    callouts: [{ n: 1, selector: '[data-guide-id="dashboard.today"]' }],
  },
  {
    id: 'ch7_reports_01',
    file: 'ch7_reports_01.png',
    stage: 'app',
    title: 'Reports & Analytics',
    steps: [{ nav: 'Reports' }],
    ready: pageHeader('Reports & Analytics'),
    callouts: [],
  },
  {
    id: 'ch7_custom_reports_01',
    file: 'ch7_custom_reports_01.png',
    stage: 'app',
    title: 'Custom Reports',
    steps: [{ nav: 'Custom Reports' }],
    ready: pageHeader('Custom Reports'),
    callouts: [],
  },
  {
    id: 'ch7_expenses_01',
    file: 'ch7_expenses_01.png',
    stage: 'app',
    title: 'Expenses',
    steps: [{ nav: 'Expenses' }],
    ready: pageHeader('Expenses'),
    callouts: [],
  },
  {
    id: 'ch8_invoice_designer_01',
    file: 'ch8_invoice_designer_01.png',
    stage: 'app',
    title: 'Invoice Templates / receipt designer',
    steps: [{ nav: 'Invoice Designer' }],
    ready: pageHeader('Invoice Templates'),
    callouts: [],
  },
  {
    id: 'ch9_palette_01',
    file: 'ch9_palette_01.png',
    stage: 'app',
    title: 'Command palette',
    steps: [{ key: 'Ctrl+K' }, { wait: "!!document.querySelector('.command-palette')" }],
    ready: "!!document.querySelector('.command-palette')",
    callouts: [],
  },
  {
    id: 'ch9_phone_01',
    file: 'ch9_phone_01.png',
    stage: 'phone',
    title: 'Billing at phone width (390x844), drawer open',
    steps: [{ nav: 'Billing' }, { clickSel: '.sidebar-toggle' }],
    ready: `(${billingReady}) && !!document.querySelector('.sidebar.open')`,
    callouts: [],
  },
];

/** Every id in the outline must be one of these. */
const CAPTURE_BY_ID = Object.fromEntries(CAPTURES.map((c) => [c.id, c]));

module.exports = { CAPTURES, CAPTURE_BY_ID, VIEWPORT, PHONE_VIEWPORT };
