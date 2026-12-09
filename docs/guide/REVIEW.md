# The client guide — the quality review (every step against the real app)

Reviewed **46 steps** in `docs/guide/outline.json` against the real app source.

| Result | Steps |
| --- | --- |
| OK — every check passed | 35 |
| WARN — something could not be confirmed | 11 |
| FAIL — the guide contradicts the app | 0 |

A **WARN** is not a failure: it means the check could not be proved automatically
(for example the button name is in the cited file but on another line, or the
button lives in a menu that the screenshot does not show). Every WARN is listed
below, so nothing is hidden behind a green number.

## The step-by-step table

| Step | Chapter | Label | Route | Role | Shortcut | Screenshot | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ch1_s1_step1` | Getting Started | Login | `login` | all | — | ch1_login_01 | **OK** |
| `ch1_s2_step1` | Getting Started | English | `dashboard` | all | — | ch1_language_01 | **WARN** |
| `ch1_s3_step1` | Getting Started | Shop Name | `settings` | owner | — | ch1_settings_01 | **OK** |
| `ch1_s4_step1` | Getting Started | Add User | `users` | owner | — | ch1_users_01 | **OK** |
| `ch1_s4_step2` | Getting Started | Recovery & Security | `users` | owner | — | ch1_users_01 | **OK** |
| `ch1_s5_step1` | Getting Started | Activate | `admin` | owner | — | ch1_admin_01 | **WARN** |
| `ch2_s1_step1` | Billing — the Till | Search / scan a product | `billing` | cashier | billing_search (`F2`) | ch2_billing_01 | **WARN** |
| `ch2_s1_step2` | Billing — the Till | Add it to the cart | `billing` | cashier | — | ch2_billing_01 | **WARN** |
| `ch2_s2_step1` | Billing — the Till | + Customer | `billing` | cashier | customer_search (`F6`) | ch2_billing_01 | **OK** |
| `ch2_s2_step2` | Billing — the Till | Discount | `billing` | cashier | billing_discount (`Alt+D`) | (none) | **WARN** |
| `ch2_s3_step1` | Billing — the Till | Pay & Save | `billing` | cashier | save (`Ctrl+S`) | ch2_payment_01 | **OK** |
| `ch2_s4_step1` | Billing — the Till | Held | `billing` | cashier | billing_hold (`F9`) | ch2_held_01 | **OK** |
| `ch2_s4_step2` | Billing — the Till | Return / Refund | `billing` | cashier | new_return (`Ctrl+Shift+F`) | (none) | **OK** |
| `ch2_s5_step1` | Billing — the Till | Open | `billing` | cashier | open_shift (`Ctrl+O`) | ch2_shift_01 | **OK** |
| `ch2_s6_step1` | Billing — the Till | Keyboard Shortcuts | `billing` | all | help (`F1`) | ch2_shortcuts_01 | **OK** |
| `ch3_s1_step1` | Inventory and Stock | + Add Product | `inventory` | manager | new_product (`F5`) | ch3_product_01 | **OK** |
| `ch3_s2_step1` | Inventory and Stock | Stock Transaction Ledger | `stockLedger` | manager | — | ch3_ledger_01 | **OK** |
| `ch3_s2_step2` | Inventory and Stock | FIFO Stock Report | `fifoStock` | manager | — | ch3_fifo_01 | **OK** |
| `ch3_s2_step3` | Inventory and Stock | Reorder Suggestions | `reorder` | manager | — | ch3_reorder_01 | **OK** |
| `ch3_s3_step1` | Inventory and Stock | Start New Audit | `audits` | manager | — | ch3_audit_01 | **OK** |
| `ch3_s4_step1` | Inventory and Stock | Label Studio | `labelStudio` | manager | — | ch3_label_01 | **OK** |
| `ch4_s1_step1` | Purchases and Suppliers | Add Supplier | `purchases` | manager | — | ch4_purchases_01 | **OK** |
| `ch4_s2_step1` | Purchases and Suppliers | New Purchase Order | `purchases` | manager | — | ch4_po_01 | **OK** |
| `ch4_s2_step2` | Purchases and Suppliers | Receive | `purchases` | manager | — | ch4_purchases_01 | **WARN** |
| `ch4_s3_step1` | Purchases and Suppliers | Record payment | `purchases` | manager | — | ch4_purchases_01 | **WARN** |
| `ch5_s1_step1` | Customers and Udhaar | + Add Customer | `udhaar` | manager | new_customer (`F9`) | ch5_customer_01 | **OK** |
| `ch5_s2_step1` | Customers and Udhaar | Ledger | `udhaar` | manager | — | ch5_udhaar_01 | **OK** |
| `ch5_s2_step2` | Customers and Udhaar | Receive | `udhaar` | manager | — | ch5_udhaar_01 | **OK** |
| `ch6_s1_step1` | Returns, Quotations and Sales Tools | Returns / Refunds | `returns` | manager | new_return (`Ctrl+Shift+F`) | ch6_returns_01 | **OK** |
| `ch6_s2_step1` | Returns, Quotations and Sales Tools | New Quotation | `quotations` | manager | — | ch6_quotations_01 | **OK** |
| `ch6_s3_step1` | Returns, Quotations and Sales Tools | New Promotion | `promotions` | manager | — | ch6_promotions_01 | **OK** |
| `ch6_s4_step1` | Returns, Quotations and Sales Tools | Salesman Commissions | `commissions` | manager | — | ch6_commissions_01 | **OK** |
| `ch7_s1_step1` | Dashboard, Reports and Expenses | Dashboard | `dashboard` | manager | — | ch7_dashboard_01 | **OK** |
| `ch7_s2_step1` | Dashboard, Reports and Expenses | Reports & Analytics | `reports` | manager | reports (`Ctrl+R`) | ch7_reports_01 | **OK** |
| `ch7_s3_step1` | Dashboard, Reports and Expenses | Custom Reports | `customReports` | manager | — | ch7_custom_reports_01 | **OK** |
| `ch7_s4_step1` | Dashboard, Reports and Expenses | + New Expense | `expenses` | manager | — | ch7_expenses_01 | **OK** |
| `ch8_s1_step1` | Settings, Printing and Admin | Settings | `settings` | owner | settings (`Alt+S`) | ch1_settings_01 | **OK** |
| `ch8_s2_step1` | Settings, Printing and Admin | Printers & Paper | `settings` | owner | — | ch1_settings_01 | **OK** |
| `ch8_s2_step2` | Settings, Printing and Admin | Invoice Templates | `invoiceAdmin` | owner | — | ch8_invoice_designer_01 | **OK** |
| `ch8_s3_step1` | Settings, Printing and Admin | Admin Control Panel | `admin` | owner | admin_panel (`Alt+A`) | ch1_admin_01 | **OK** |
| `ch8_s4_step1` | Settings, Printing and Admin | Backup | `admin` | owner | — | ch1_admin_01 | **OK** |
| `ch9_s1_step1` | Keyboard Shortcuts and Daily Speed | Keyboard Shortcuts | `global` | all | help (`F1`) | ch2_shortcuts_01 | **WARN** |
| `ch9_s1_step2` | Keyboard Shortcuts and Daily Speed | Go to page (command palette) | `global` | all | command_palette (`Ctrl+K`) | ch9_palette_01 | **WARN** |
| `ch9_s2_step1` | Keyboard Shortcuts and Daily Speed | Focus search / barcode input | `billing` | cashier | billing_search (`F2`) | ch2_billing_01 | **WARN** |
| `ch9_s2_step2` | Keyboard Shortcuts and Daily Speed | Save & print receipt | `billing` | cashier | save_print (`Ctrl+Shift+S`) | (none) | **WARN** |
| `ch9_s3_step1` | Keyboard Shortcuts and Daily Speed | Billing | `billing` | cashier | — | ch9_phone_01 | **OK** |

## NOT VERIFIED (every WARN and FAIL, with the reason)

### `ch1_s2_step1` — English (WARN)

- Chapter: Getting Started → Switch the language
- **Not confirmed:** "English" is not in the screenshot's own text (it may live in a menu)

### `ch1_s5_step1` — Activate (WARN)

- Chapter: Getting Started → Activation and licence status
- **Not confirmed:** "Activate" is not in the screenshot's own text (it may live in a menu)

### `ch2_s1_step1` — Search / scan a product (WARN)

- Chapter: Billing — the Till → Start and fill a bill
- **Not confirmed:** "Search / scan a product" is not in the screenshot's own text (it may live in a menu)

### `ch2_s1_step2` — Add it to the cart (WARN)

- Chapter: Billing — the Till → Start and fill a bill
- **Not confirmed:** "Add it to the cart" is not in the screenshot's own text (it may live in a menu)
- **Not confirmed:** the English text never says "Add it to the cart"

### `ch2_s2_step2` — Discount (WARN)

- Chapter: Billing — the Till → Customer and discount
- **Not confirmed:** the English text never says "Discount"

### `ch4_s2_step2` — Receive (WARN)

- Chapter: Purchases and Suppliers → Create and receive a purchase order
- **Not confirmed:** "Receive" is not in the screenshot's own text (it may live in a menu)

### `ch4_s3_step1` — Record payment (WARN)

- Chapter: Purchases and Suppliers → Pay the supplier
- **Not confirmed:** "Record payment" is not in the screenshot's own text (it may live in a menu)

### `ch9_s1_step1` — Keyboard Shortcuts (WARN)

- Chapter: Keyboard Shortcuts and Daily Speed → F1 help and the page finder
- **Not confirmed:** the English text never says "Keyboard Shortcuts"

### `ch9_s1_step2` — Go to page (command palette) (WARN)

- Chapter: Keyboard Shortcuts and Daily Speed → F1 help and the page finder
- **Not confirmed:** "Go to page (command palette)" is not in the screenshot's own text (it may live in a menu)
- **Not confirmed:** the English text never says "Go to page (command palette)"

### `ch9_s2_step1` — Focus search / barcode input (WARN)

- Chapter: Keyboard Shortcuts and Daily Speed → The till keys worth memorising
- **Not confirmed:** "Focus search / barcode input" is not in the screenshot's own text (it may live in a menu)

### `ch9_s2_step2` — Save & print receipt (WARN)

- Chapter: Keyboard Shortcuts and Daily Speed → The till keys worth memorising
- **Not confirmed:** the English text never says "Save & print receipt"

## How this was checked

`node scripts/guide/review_steps.cjs` reads the app source itself — the routes and
their minimum roles (`src/shared/sidebarMenu.ts`), the shortcut registry
(`src/shared/shortcuts.ts`), the English UI strings (`src/renderer/src/i18n/en.json`)
and the screenshot manifest (`docs/guide/img/manifest.json`) — and checks every step
of the outline against them. Nothing here is a hand-made opinion.
