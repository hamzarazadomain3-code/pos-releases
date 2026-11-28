import { getDb } from '../db';

/**
 * The AREA master (Phase 6, M6.C).
 *
 * The shop already had a free-text `customers.area` column ("Model Town",
 * "Gulberg"). The bulk collection needs a real master, so this module owns
 * both:
 *
 *   - the `areas` table (the master), and
 *   - the link `customers.area_id` (which customer belongs to which area).
 *
 * The two are kept in step by `linkCustomerByAreaName()`: whenever a customer
 * profile is saved with an area NAME, the master gets that name (if it is new)
 * and the customer is linked to it. Without that, the owner would type an area
 * on the customer and the collection round would not see them.
 *
 * The owner's own free-text `area` column is never rewritten — the master only
 * ADDS a second, structured column.
 */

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

export function listAreas(): AreaRow[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT a.id, a.name,
              (SELECT COUNT(*) FROM customers c WHERE c.area_id = a.id) AS customer_count,
              (SELECT COALESCE(SUM(c.balance), 0) FROM customers c WHERE c.area_id = a.id) AS total_outstanding
         FROM areas a
        ORDER BY a.name COLLATE NOCASE`
    )
    .all() as unknown as AreaRow[];
  return rows.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    customer_count: Number(r.customer_count) || 0,
    total_outstanding: Number(r.total_outstanding) || 0,
  }));
}

/** The master area with this name (null when there is none). */
export function findAreaByName(name: string): AreaRow | null {
  const clean = String(name || '').trim();
  if (!clean) return null;
  const db = getDb();
  const row = db
    .prepare('SELECT id, name FROM areas WHERE name = ? COLLATE NOCASE')
    .get(clean) as { id: number; name: string } | undefined;
  if (!row) return null;
  return listAreas().find((a) => a.id === Number(row.id)) ?? null;
}

/**
 * The id of the master area with this name — CREATING it when it is new.
 *
 * This is what keeps the customer's own area name and the master in step.
 */
export function ensureAreaByName(name: string): number | null {
  const clean = String(name || '').trim();
  if (!clean) return null;
  const existing = findAreaByName(clean);
  if (existing) return existing.id;
  const db = getDb();
  const info = db.prepare('INSERT OR IGNORE INTO areas (name) VALUES (?)').run(clean);
  if (info.changes > 0) return Number(info.lastInsertRowid);
  // Another thread won the race — read it back.
  return findAreaByName(clean)?.id ?? null;
}

export function createArea(name: string): AreaRow {
  const clean = String(name || '').trim();
  if (!clean) throw new Error('An area needs a name');
  if (findAreaByName(clean)) throw new Error(`The area "${clean}" already exists`);
  const db = getDb();
  const info = db.prepare('INSERT INTO areas (name) VALUES (?)').run(clean);
  const id = Number(info.lastInsertRowid);
  return listAreas().find((a) => a.id === id)!;
}

export function renameArea(id: number, name: string): AreaRow {
  const db = getDb();
  const clean = String(name || '').trim();
  if (!clean) throw new Error('An area needs a name');
  const clash = db
    .prepare('SELECT id FROM areas WHERE name = ? COLLATE NOCASE AND id <> ?')
    .get(clean, id) as { id: number } | undefined;
  if (clash) throw new Error(`The area "${clean}" already exists`);
  const info = db.prepare('UPDATE areas SET name = ? WHERE id = ?').run(clean, id);
  if (info.changes === 0) throw new Error('Area not found');
  return listAreas().find((a) => a.id === Number(id))!;
}

/** An area can only go when no customer is linked to it. */
export function deleteArea(id: number): boolean {
  const db = getDb();
  const linked = db
    .prepare('SELECT COUNT(*) AS c FROM customers WHERE area_id = ?')
    .get(id) as { c: number };
  if (Number(linked?.c ?? 0) > 0) {
    throw new Error(`This area still has ${linked?.c} customer(s) — move them first`);
  }
  const info = db.prepare('DELETE FROM areas WHERE id = ?').run(id);
  return info.changes > 0;
}

/** Put a customer in an area (or take them out of it). */
export function setCustomerArea(customerId: number, areaId: number | null): boolean {
  const db = getDb();
  if (areaId != null) {
    const area = db.prepare('SELECT id FROM areas WHERE id = ?').get(areaId) as
      | { id: number }
      | undefined;
    if (!area) throw new Error('Area not found');
  }
  const info = db
    .prepare('UPDATE customers SET area_id = ? WHERE id = ?')
    .run(areaId ?? null, customerId);
  if (info.changes === 0) throw new Error('Customer not found');
  return true;
}

/**
 * Link a customer to the master area that matches their own area NAME.
 *
 * Called when a customer profile is saved, so the owner never has to pick the
 * area twice (once as text on the customer, once in the collection screen).
 */
export function linkCustomerByAreaName(customerId: number, areaName: string | null | undefined): number | null {
  const clean = String(areaName || '').trim();
  if (!clean) return null;
  const areaId = ensureAreaByName(clean);
  if (areaId == null) return null;
  const db = getDb();
  db.prepare('UPDATE customers SET area_id = ? WHERE id = ?').run(areaId, customerId);
  return areaId;
}

/** The customers of an area, with what they owe. */
export function listAreaCustomers(areaId: number | null): AreaCustomerRow[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT c.id AS customer_id, c.name, c.phone, c.balance, c.area_id,
              a.name AS area_name
         FROM customers c
         LEFT JOIN areas a ON a.id = c.area_id
        ${areaId ? 'WHERE c.area_id = ?' : ''}
        ORDER BY c.name COLLATE NOCASE`
    )
    .all(...(areaId ? [areaId] : [])) as unknown as AreaCustomerRow[];
  return rows.map((r) => ({
    customer_id: Number(r.customer_id),
    name: String(r.name),
    phone: r.phone ?? null,
    balance: Number(r.balance) || 0,
    area_id: r.area_id ?? null,
    area_name: r.area_name ?? null,
  }));
}

export const areasService = {
  list: listAreas,
  create: createArea,
  rename: renameArea,
  remove: deleteArea,
  setCustomerArea,
  linkCustomerByAreaName,
  listCustomers: listAreaCustomers,
  ensureByName: ensureAreaByName,
};
