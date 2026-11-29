/**
 * The deeper product data model — the masters behind the product
 * (Phase 6, M6.D).
 *
 * One module owns:
 *   - the COMPANY master (the brand),
 *   - the SUB-CATEGORY master (the shelf inside a category),
 *   - the PRODUCT GROUP (a bundle: one barcode, several products),
 *   - the TAX GROUP (a product that carries several tax rates at once).
 *
 * The money split of a bundle lives in the PURE module `shared/bundleMath.ts`,
 * so the screen and the sale can never disagree about it.
 *
 * Two rules this module pins:
 *   - a group's BARCODE is unique across the shop (a barcode belongs to ONE
 *     thing — a product or a bundle, never both);
 *   - a product can be in SEVERAL groups (the link table is the truth, so
 *     there is no "the group" column on the product to drift).
 */
import { getDb } from '../db';
import { logActivity } from './activity';
import { allocateBundleMoney, BundleError, money4, type BundleComponent } from '../../shared/bundleMath';
import type {
  BundleExpansion,
  CompanyRow,
  ProductGroupItemRow,
  ProductGroupRow,
  SubCategoryRow,
  TaxGroupRow,
  TaxRate,
} from '../../shared/types';

export type {
  CompanyRow,
  SubCategoryRow,
  TaxRate,
  TaxGroupRow,
  ProductGroupRow,
  ProductGroupItemRow,
  BundleExpansion,
};

/* ── the tax group's JSON ────────────────────────────────────────────────── */

export function normalizeTaxRates(value: unknown): TaxRate[] {
  let raw: unknown = value;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = [];
    }
  }
  if (!Array.isArray(raw)) return [];
  const out: TaxRate[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const rate = Number(row.rate);
    if (!Number.isFinite(rate)) continue;
    const name = String(row.rate_name ?? row.name ?? '').trim();
    out.push({
      rate_name: name || `Tax ${out.length + 1}`,
      rate,
      inclusive: row.inclusive === true || Number(row.inclusive) === 1,
    });
  }
  return out;
}

/* ── the COMPANY master ──────────────────────────────────────────────────── */

export function listCompanies(): CompanyRow[] {
  const db = getDb();
  return db
    .prepare(
      `SELECT c.id, c.name, COUNT(p.id) AS product_count
       FROM companies c
       LEFT JOIN products p ON p.company_id = c.id
       GROUP BY c.id
       ORDER BY c.name COLLATE NOCASE`
    )
    .all() as unknown as CompanyRow[];
}

export function createCompany(name: string): CompanyRow {
  const db = getDb();
  const clean = String(name || '').trim();
  if (!clean) throw new Error('The company needs a name.');
  const existing = db
    .prepare('SELECT id FROM companies WHERE name = ? COLLATE NOCASE')
    .get(clean) as { id: number } | undefined;
  if (existing) throw new Error(`"${clean}" is already a company.`);
  const info = db.prepare('INSERT INTO companies (name) VALUES (?)').run(clean);
  const id = Number(info.lastInsertRowid);
  logActivity('company_created', 'company', id, clean);
  return { id, name: clean, product_count: 0 };
}

export function renameCompany(id: number, name: string): CompanyRow {
  const db = getDb();
  const clean = String(name || '').trim();
  if (!clean) throw new Error('The company needs a name.');
  const row = db.prepare('SELECT id, name FROM companies WHERE id = ?').get(id) as
    | { id: number; name: string }
    | undefined;
  if (!row) throw new Error('Company not found.');
  const clash = db
    .prepare('SELECT id FROM companies WHERE name = ? COLLATE NOCASE AND id <> ?')
    .get(clean, id) as { id: number } | undefined;
  if (clash) throw new Error(`"${clean}" is already a company.`);
  db.prepare('UPDATE companies SET name = ? WHERE id = ?').run(clean, id);
  return { id, name: clean, product_count: productCountForCompany(id) };
}

export function deleteCompany(id: number): boolean {
  const db = getDb();
  // The products keep working — they simply have no company any more.
  db.prepare('UPDATE products SET company_id = NULL WHERE company_id = ?').run(id);
  const info = db.prepare('DELETE FROM companies WHERE id = ?').run(id);
  if (info.changes > 0) logActivity('company_deleted', 'company', id);
  return info.changes > 0;
}

function productCountForCompany(id: number): number {
  const db = getDb();
  const row = db.prepare('SELECT COUNT(*) AS c FROM products WHERE company_id = ?').get(id) as { c: number };
  return Number(row?.c || 0);
}

/* ── the SUB-CATEGORY master ─────────────────────────────────────────────── */

export function listSubCategories(categoryId?: number | null): SubCategoryRow[] {
  const db = getDb();
  const params: number[] = [];
  let sql = `
    SELECT s.id, s.category_id, c.name AS category_name, s.name,
           (SELECT COUNT(*) FROM products p WHERE p.sub_category_id = s.id) AS product_count
    FROM sub_categories s
    LEFT JOIN categories c ON c.id = s.category_id
  `;
  if (categoryId !== undefined && categoryId !== null) {
    sql += ' WHERE s.category_id = ?';
    params.push(categoryId);
  }
  sql += ' ORDER BY s.name COLLATE NOCASE';
  return db.prepare(sql).all(...params) as unknown as SubCategoryRow[];
}

export function createSubCategory(categoryId: number | null, name: string): SubCategoryRow {
  const db = getDb();
  const clean = String(name || '').trim();
  if (!clean) throw new Error('The sub-category needs a name.');
  if (categoryId !== null && categoryId !== undefined) {
    const cat = db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId);
    if (!cat) throw new Error('Category not found.');
  }
  const existing = db
    .prepare(
      'SELECT id FROM sub_categories WHERE name = ? COLLATE NOCASE AND category_id IS ?'
    )
    .get(clean, categoryId ?? null) as { id: number } | undefined;
  if (existing) throw new Error(`"${clean}" is already a sub-category here.`);
  const info = db
    .prepare('INSERT INTO sub_categories (category_id, name) VALUES (?, ?)')
    .run(categoryId ?? null, clean);
  const id = Number(info.lastInsertRowid);
  logActivity('sub_category_created', 'sub_category', id, clean);
  return { id, category_id: categoryId ?? null, category_name: null, name: clean, product_count: 0 };
}

export function renameSubCategory(id: number, name: string): SubCategoryRow {
  const db = getDb();
  const clean = String(name || '').trim();
  if (!clean) throw new Error('The sub-category needs a name.');
  const row = db.prepare('SELECT id, category_id FROM sub_categories WHERE id = ?').get(id) as
    | { id: number; category_id: number | null }
    | undefined;
  if (!row) throw new Error('Sub-category not found.');
  const clash = db
    .prepare(
      'SELECT id FROM sub_categories WHERE name = ? COLLATE NOCASE AND category_id IS ? AND id <> ?'
    )
    .get(clean, row.category_id, id) as { id: number } | undefined;
  if (clash) throw new Error(`"${clean}" is already a sub-category here.`);
  db.prepare('UPDATE sub_categories SET name = ? WHERE id = ?').run(clean, id);
  return {
    id,
    category_id: row.category_id,
    category_name: null,
    name: clean,
    product_count: 0,
  };
}

export function deleteSubCategory(id: number): boolean {
  const db = getDb();
  db.prepare('UPDATE products SET sub_category_id = NULL WHERE sub_category_id = ?').run(id);
  const info = db.prepare('DELETE FROM sub_categories WHERE id = ?').run(id);
  if (info.changes > 0) logActivity('sub_category_deleted', 'sub_category', id);
  return info.changes > 0;
}

/* ── the TAX GROUP master ────────────────────────────────────────────────── */

export function listTaxGroups(): TaxGroupRow[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT t.id, t.name, t.rates_json,
              (SELECT COUNT(*) FROM products p WHERE p.tax_group_id = t.id) AS product_count
       FROM tax_groups t
       ORDER BY t.name COLLATE NOCASE`
    )
    .all() as unknown as { id: number; name: string; rates_json: string; product_count: number }[];
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    rates: normalizeTaxRates(r.rates_json),
    product_count: Number(r.product_count || 0),
  }));
}

export function getTaxGroup(id: number): TaxGroupRow | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT t.id, t.name, t.rates_json,
              (SELECT COUNT(*) FROM products p WHERE p.tax_group_id = t.id) AS product_count
       FROM tax_groups t WHERE t.id = ?`
    )
    .get(id) as { id: number; name: string; rates_json: string; product_count: number } | undefined;
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    rates: normalizeTaxRates(row.rates_json),
    product_count: Number(row.product_count || 0),
  };
}

export function createTaxGroup(name: string, rates: TaxRate[]): TaxGroupRow {
  const db = getDb();
  const clean = String(name || '').trim();
  if (!clean) throw new Error('The tax group needs a name.');
  const cleanRates = normalizeTaxRates(rates);
  if (cleanRates.length === 0) throw new Error('A tax group needs at least one rate.');
  const existing = db.prepare('SELECT id FROM tax_groups WHERE name = ? COLLATE NOCASE').get(clean) as
    | { id: number }
    | undefined;
  if (existing) throw new Error(`"${clean}" is already a tax group.`);
  const info = db
    .prepare('INSERT INTO tax_groups (name, rates_json) VALUES (?, ?)')
    .run(clean, JSON.stringify(cleanRates));
  const id = Number(info.lastInsertRowid);
  invalidateTaxGroupCache();
  logActivity('tax_group_created', 'tax_group', id, clean);
  return { id, name: clean, rates: cleanRates, product_count: 0 };
}

export function updateTaxGroup(id: number, name: string, rates: TaxRate[]): TaxGroupRow {
  const db = getDb();
  const clean = String(name || '').trim();
  if (!clean) throw new Error('The tax group needs a name.');
  const cleanRates = normalizeTaxRates(rates);
  if (cleanRates.length === 0) throw new Error('A tax group needs at least one rate.');
  const row = db.prepare('SELECT id FROM tax_groups WHERE id = ?').get(id);
  if (!row) throw new Error('Tax group not found.');
  const clash = db
    .prepare('SELECT id FROM tax_groups WHERE name = ? COLLATE NOCASE AND id <> ?')
    .get(clean, id) as { id: number } | undefined;
  if (clash) throw new Error(`"${clean}" is already a tax group.`);
  db.prepare('UPDATE tax_groups SET name = ?, rates_json = ? WHERE id = ?').run(
    clean,
    JSON.stringify(cleanRates),
    id
  );
  invalidateTaxGroupCache();
  return { id, name: clean, rates: cleanRates, product_count: 0 };
}

export function deleteTaxGroup(id: number): boolean {
  const db = getDb();
  // The products keep their own tax_rate — the group was only an override.
  db.prepare('UPDATE products SET tax_group_id = NULL WHERE tax_group_id = ?').run(id);
  const info = db.prepare('DELETE FROM tax_groups WHERE id = ?').run(id);
  invalidateTaxGroupCache();
  if (info.changes > 0) logActivity('tax_group_deleted', 'tax_group', id);
  return info.changes > 0;
}

/**
 * The tax rates that apply to a product.
 *
 * The product's OWN `tax_rate` stays the primary. A tax group OVERRIDES it —
 * but only when the group is set on the product. A product with no group
 * behaves exactly as it always did.
 */
export function resolveProductTaxRates(product: {
  tax_rate?: number | null;
  tax_group_id?: number | null;
}): TaxRate[] {
  const own = Number(product?.tax_rate) || 0;
  if (!product?.tax_group_id) {
    return own ? [{ rate_name: 'Tax', rate: own, inclusive: false }] : [];
  }
  const group = getTaxGroup(Number(product.tax_group_id));
  if (!group || group.rates.length === 0) {
    return own ? [{ rate_name: 'Tax', rate: own, inclusive: false }] : [];
  }
  return group.rates;
}

/** The ONE rate the bill line uses (the group's first rate, else the product's). */
export function resolveProductTaxRate(product: {
  tax_rate?: number | null;
  tax_group_id?: number | null;
}): number {
  const rates = resolveProductTaxRates(product);
  return rates.length ? Number(rates[0].rate) || 0 : 0;
}

/* ── the tax group's cache ───────────────────────────────────────────────── */

/**
 * The tax groups, cached.
 *
 * The product list is read on every screen and the sale reads a product per
 * line, so the groups are loaded ONCE and kept in memory. Any write to a tax
 * group throws the cache away (`invalidateTaxGroupCache`).
 */
let taxGroupCache: Map<number, TaxGroupRow> | null = null;

export function invalidateTaxGroupCache(): void {
  taxGroupCache = null;
}

function cachedTaxGroups(): Map<number, TaxGroupRow> {
  if (!taxGroupCache) {
    taxGroupCache = new Map(listTaxGroups().map((g) => [g.id, g]));
  }
  return taxGroupCache;
}

export function getTaxGroupCached(id: number): TaxGroupRow | null {
  return cachedTaxGroups().get(Number(id)) ?? null;
}

/**
 * The tax a product is sold at — the group's rate when a group is set, the
 * product's own rate otherwise.
 *
 * The INCLUSIVE flag comes with it: an inclusive tax is already inside the
 * price, so the bill's maths must not add it again.
 */
export function effectiveTaxFor(product: {
  tax_rate?: number | null;
  tax_group_id?: number | null;
}): { tax_rate: number; tax_inclusive: boolean } {
  const own = Number(product?.tax_rate) || 0;
  if (!product?.tax_group_id) return { tax_rate: own, tax_inclusive: false };
  const group = getTaxGroupCached(Number(product.tax_group_id));
  if (!group || group.rates.length === 0) return { tax_rate: own, tax_inclusive: false };
  const primary = group.rates[0];
  return { tax_rate: Number(primary.rate) || 0, tax_inclusive: !!primary.inclusive };
}

/* ── the PRODUCT GROUP (the bundle) ──────────────────────────────────────── */

export function listProductGroups(): ProductGroupRow[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT g.id, g.name, g.barcode, g.sale_price,
              (SELECT COUNT(*) FROM product_group_items i WHERE i.group_id = g.id) AS item_count
       FROM product_groups g
       ORDER BY g.name COLLATE NOCASE`
    )
    .all() as unknown as { id: number; name: string; barcode: string | null; sale_price: number; item_count: number }[];
  return rows.map((r) => ({ ...r, available: groupAvailability(r.id) }));
}

export function getProductGroup(id: number): ProductGroupRow | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT g.id, g.name, g.barcode, g.sale_price,
              (SELECT COUNT(*) FROM product_group_items i WHERE i.group_id = g.id) AS item_count
       FROM product_groups g WHERE g.id = ?`
    )
    .get(id) as
    | { id: number; name: string; barcode: string | null; sale_price: number; item_count: number }
    | undefined;
  if (!row) return null;
  return { ...row, available: groupAvailability(row.id) };
}

export function getProductGroupByBarcode(barcode: string): ProductGroupRow | null {
  const clean = String(barcode || '').trim();
  if (!clean) return null;
  const db = getDb();
  const row = db
    .prepare(
      `SELECT g.id, g.name, g.barcode, g.sale_price,
              (SELECT COUNT(*) FROM product_group_items i WHERE i.group_id = g.id) AS item_count
       FROM product_groups g WHERE g.barcode = ?`
    )
    .get(clean) as
    | { id: number; name: string; barcode: string | null; sale_price: number; item_count: number }
    | undefined;
  if (!row) return null;
  return { ...row, available: groupAvailability(row.id) };
}

/**
 * How many bundles the shop can still sell — the SCARCEST component decides.
 */
export function groupAvailability(groupId: number): number {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT i.qty, COALESCE(p.stock_qty, 0) AS stock
       FROM product_group_items i
       LEFT JOIN products p ON p.id = i.product_id
       WHERE i.group_id = ?`
    )
    .all(groupId) as unknown as { qty: number; stock: number }[];
  if (!rows.length) return 0;
  let available = Number.POSITIVE_INFINITY;
  for (const r of rows) {
    const per = Number(r.qty) || 0;
    if (per <= 0) return 0;
    available = Math.min(available, Math.floor(Number(r.stock || 0) / per));
  }
  return Number.isFinite(available) ? Math.max(0, available) : 0;
}

export function createProductGroup(input: {
  name: string;
  barcode?: string | null;
  sale_price?: number | null;
}): ProductGroupRow {
  const db = getDb();
  const clean = String(input.name || '').trim();
  if (!clean) throw new Error('The bundle needs a name.');
  const barcode = input.barcode ? String(input.barcode).trim() : null;
  const price = Number(input.sale_price ?? 0) || 0;
  const clashName = db
    .prepare('SELECT id FROM product_groups WHERE name = ? COLLATE NOCASE')
    .get(clean) as { id: number } | undefined;
  if (clashName) throw new Error(`"${clean}" is already a bundle.`);
  if (barcode) {
    // A barcode belongs to ONE thing: a product or a bundle, never both.
    const clashBarcode = db
      .prepare('SELECT id FROM product_groups WHERE barcode = ?')
      .get(barcode) as { id: number } | undefined;
    if (clashBarcode) throw new Error(`Barcode ${barcode} is already used by another bundle.`);
    const productClash = db
      .prepare('SELECT id FROM products WHERE barcode = ?')
      .get(barcode) as { id: number } | undefined;
    if (productClash) throw new Error(`Barcode ${barcode} belongs to a product already.`);
  }
  const info = db
    .prepare('INSERT INTO product_groups (name, barcode, sale_price) VALUES (?, ?, ?)')
    .run(clean, barcode, price);
  const id = Number(info.lastInsertRowid);
  logActivity('product_group_created', 'product_group', id, clean);
  return { id, name: clean, barcode, sale_price: price, item_count: 0, available: 0 };
}

export function updateProductGroup(
  id: number,
  input: { name: string; barcode?: string | null; sale_price?: number | null }
): ProductGroupRow {
  const db = getDb();
  const clean = String(input.name || '').trim();
  if (!clean) throw new Error('The bundle needs a name.');
  const row = db.prepare('SELECT id FROM product_groups WHERE id = ?').get(id);
  if (!row) throw new Error('Bundle not found.');
  const barcode = input.barcode ? String(input.barcode).trim() : null;
  const clashName = db
    .prepare('SELECT id FROM product_groups WHERE name = ? COLLATE NOCASE AND id <> ?')
    .get(clean, id) as { id: number } | undefined;
  if (clashName) throw new Error(`"${clean}" is already a bundle.`);
  if (barcode) {
    const clashBarcode = db
      .prepare('SELECT id FROM product_groups WHERE barcode = ? AND id <> ?')
      .get(barcode, id) as { id: number } | undefined;
    if (clashBarcode) throw new Error(`Barcode ${barcode} is already used by another bundle.`);
    const productClash = db
      .prepare('SELECT id FROM products WHERE barcode = ?')
      .get(barcode) as { id: number } | undefined;
    if (productClash) throw new Error(`Barcode ${barcode} belongs to a product already.`);
  }
  const price = Number(input.sale_price ?? 0) || 0;
  db.prepare('UPDATE product_groups SET name = ?, barcode = ?, sale_price = ? WHERE id = ?').run(
    clean,
    barcode,
    price,
    id
  );
  return { id, name: clean, barcode, sale_price: price, item_count: groupItemCount(id), available: groupAvailability(id) };
}

export function deleteProductGroup(id: number): boolean {
  const db = getDb();
  const info = db.prepare('DELETE FROM product_groups WHERE id = ?').run(id);
  if (info.changes > 0) logActivity('product_group_deleted', 'product_group', id);
  return info.changes > 0;
}

function groupItemCount(groupId: number): number {
  const db = getDb();
  const row = db
    .prepare('SELECT COUNT(*) AS c FROM product_group_items WHERE group_id = ?')
    .get(groupId) as { c: number };
  return Number(row?.c || 0);
}

/* ── the group's items (the bundle's contents) ───────────────────────────── */

export function listGroupItems(groupId: number): ProductGroupItemRow[] {
  const db = getDb();
  return db
    .prepare(
      `SELECT i.id, i.group_id, i.product_id, i.qty,
              p.name AS product_name, COALESCE(p.cost_price, 0) AS cost_price,
              COALESCE(p.stock_qty, 0) AS stock_qty
       FROM product_group_items i
       LEFT JOIN products p ON p.id = i.product_id
       WHERE i.group_id = ?
       ORDER BY p.name COLLATE NOCASE`
    )
    .all(groupId) as unknown as ProductGroupItemRow[];
}

export function addGroupItem(groupId: number, productId: number, qty: number): ProductGroupItemRow {
  const db = getDb();
  const group = db.prepare('SELECT id FROM product_groups WHERE id = ?').get(groupId);
  if (!group) throw new Error('Bundle not found.');
  const product = db.prepare('SELECT id FROM products WHERE id = ?').get(productId);
  if (!product) throw new Error('Product not found.');
  const amount = Number(qty);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('The quantity in a bundle must be greater than zero.');
  }
  const existing = db
    .prepare('SELECT id FROM product_group_items WHERE group_id = ? AND product_id = ?')
    .get(groupId, productId) as { id: number } | undefined;
  if (existing) {
    db.prepare('UPDATE product_group_items SET qty = ? WHERE id = ?').run(amount, existing.id);
    return listGroupItems(groupId).find((i) => i.id === existing.id) as ProductGroupItemRow;
  }
  const info = db
    .prepare('INSERT INTO product_group_items (group_id, product_id, qty) VALUES (?, ?, ?)')
    .run(groupId, productId, amount);
  return listGroupItems(groupId).find((i) => i.id === Number(info.lastInsertRowid)) as ProductGroupItemRow;
}

export function updateGroupItem(id: number, qty: number): ProductGroupItemRow {
  const db = getDb();
  const amount = Number(qty);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('The quantity in a bundle must be greater than zero.');
  }
  const row = db.prepare('SELECT group_id FROM product_group_items WHERE id = ?').get(id) as
    | { group_id: number }
    | undefined;
  if (!row) throw new Error('Bundle item not found.');
  db.prepare('UPDATE product_group_items SET qty = ? WHERE id = ?').run(amount, id);
  return listGroupItems(row.group_id).find((i) => i.id === id) as ProductGroupItemRow;
}

export function removeGroupItem(id: number): boolean {
  const db = getDb();
  const info = db.prepare('DELETE FROM product_group_items WHERE id = ?').run(id);
  return info.changes > 0;
}

/** The groups a product is in (the link table is the truth). */
export function listGroupsForProduct(productId: number): (ProductGroupRow & { qty: number })[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT g.id, g.name, g.barcode, g.sale_price, i.qty,
              (SELECT COUNT(*) FROM product_group_items x WHERE x.group_id = g.id) AS item_count
       FROM product_group_items i
       JOIN product_groups g ON g.id = i.group_id
       WHERE i.product_id = ?
       ORDER BY g.name COLLATE NOCASE`
    )
    .all(productId) as unknown as {
    id: number;
    name: string;
    barcode: string | null;
    sale_price: number;
    qty: number;
    item_count: number;
  }[];
  return rows.map((r) => ({ ...r, available: groupAvailability(r.id) }));
}

/* ── the bundle expansion (the sale path) ────────────────────────────────── */

function bundleComponents(groupId: number): BundleComponent[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT i.product_id, i.qty, COALESCE(p.cost_price, 0) AS cost_price
       FROM product_group_items i
       LEFT JOIN products p ON p.id = i.product_id
       WHERE i.group_id = ?`
    )
    .all(groupId) as unknown as { product_id: number; qty: number; cost_price: number }[];
  return rows.map((r) => ({
    product_id: Number(r.product_id),
    qty: Number(r.qty) || 0,
    cost_price: Number(r.cost_price) || 0,
  }));
}

/**
 * The bundle's OWN cost — the components' cost added up.
 *
 * The price floor uses this: a bundle is ONE line on the bill and it is
 * compared with the bundle's cost, never with one component's cost.
 */
export function bundleCost(groupId: number): number {
  const components = bundleComponents(groupId);
  return money4(components.reduce((s, c) => s + Number(c.qty) * Number(c.cost_price), 0));
}

/**
 * The tax rate a bundle is sold at.
 *
 * A bundle is ONE thing with ONE tax rate: the first component's effective
 * rate (its tax group if it has one, otherwise its own rate). The cart uses
 * this so the bill the cashier sees is the bill the shop gets.
 */
export function groupTaxRate(groupId: number): number {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT i.product_id, p.tax_rate, p.tax_group_id
       FROM product_group_items i
       JOIN products p ON p.id = i.product_id
       WHERE i.group_id = ?
       ORDER BY i.id
       LIMIT 1`
    )
    .get(groupId) as { product_id: number; tax_rate: number; tax_group_id: number | null } | undefined;
  if (!row) return 0;
  return resolveProductTaxRate({ tax_rate: row.tax_rate, tax_group_id: row.tax_group_id });
}

/**
 * Expand a bundle line into its component lines.
 *
 * The component quantities are the bundle's quantity times the component's
 * quantity, and the bundle's money is split by cost (see `shared/bundleMath`).
 * The components' money adds up to the bundle's money EXACTLY.
 */
export function expandBundle(
  groupId: number,
  bundleQty: number,
  unitPrice: number,
  lineDiscount = 0,
  taxRate = 0
): BundleExpansion {
  const db = getDb();
  const group = db
    .prepare('SELECT id, name FROM product_groups WHERE id = ?')
    .get(groupId) as { id: number; name: string } | undefined;
  if (!group) throw new BundleError('Bundle not found.');
  const components = bundleComponents(groupId);
  const allocation = allocateBundleMoney(
    bundleQty,
    unitPrice,
    lineDiscount,
    taxRate,
    components
  );
  const names = db
    .prepare(
      `SELECT id, name FROM products WHERE id IN (${allocation.map(() => '?').join(',') || 'NULL'})`
    )
    .all(...allocation.map((l) => l.product_id)) as unknown as { id: number; name: string }[];
  const nameOf = new Map(names.map((n) => [Number(n.id), n.name]));
  return {
    group_id: group.id,
    group_name: group.name,
    bundle_qty: money4(Number(bundleQty)),
    lines: allocation.map((l) => ({
      product_id: l.product_id,
      product_name: nameOf.get(l.product_id) ?? null,
      qty: l.qty,
      price: l.price,
      line_discount: l.line_discount,
      tax_rate: l.tax_rate,
    })),
  };
}

/**
 * Expand a bill's bundle lines into their component lines.
 *
 * This is what the SALE path calls, and it runs BEFORE anything else (the
 * totals, the stock checks, the FIFO deduction and the receipt), so the whole
 * sale only ever sees real products. The bundle's trace stays on every
 * component line (`bundle_group_id` / `bundle_qty`), so a report can still
 * see the bundle header.
 *
 * A line that is NOT a bundle is passed through untouched.
 */
export function expandBundleLines<T extends {
  product_id: number;
  qty: number;
  price: number;
  line_discount: number;
  tax_rate: number;
  bundle_group_id?: number | null;
}>(items: T[]): (T | {
  product_id: number;
  qty: number;
  price: number;
  line_discount: number;
  tax_rate: number;
  bundle_group_id: number;
  bundle_qty: number;
})[] {
  const out: (T | {
    product_id: number;
    qty: number;
    price: number;
    line_discount: number;
    tax_rate: number;
    bundle_group_id: number;
    bundle_qty: number;
  })[] = [];
  for (const item of items) {
    if (!item.bundle_group_id) {
      out.push(item);
      continue;
    }
    const expansion = expandBundle(
      Number(item.bundle_group_id),
      Number(item.qty),
      Number(item.price),
      Number(item.line_discount) || 0,
      Number(item.tax_rate) || 0
    );
    for (const line of expansion.lines) {
      out.push({
        product_id: line.product_id,
        qty: line.qty,
        price: line.price,
        line_discount: line.line_discount,
        tax_rate: line.tax_rate,
        bundle_group_id: expansion.group_id,
        bundle_qty: expansion.bundle_qty,
      });
    }
  }
  return out;
}

/** Everything the Inventory screen's pickers need, in one call. */
export function listMasters(): {
  companies: CompanyRow[];
  sub_categories: SubCategoryRow[];
  tax_groups: TaxGroupRow[];
  groups: ProductGroupRow[];
} {
  return {
    companies: listCompanies(),
    sub_categories: listSubCategories(),
    tax_groups: listTaxGroups(),
    groups: listProductGroups(),
  };
}
