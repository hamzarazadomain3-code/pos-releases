import { getDb } from '../db';
import { can, getSessionUserId, getSecurityPolicy } from './auth';
import { logActivity } from './activity';
import { scryptSync } from 'node:crypto';
import fs from 'node:fs';
import { getDbPath } from '../db';
import { getAllSettings, setSetting } from './settings';
import { DEFAULT_SHORTCUTS } from '../../shared/shortcuts';
import {
  ADMIN_NON_WRITABLE_KEYS,
  ADMIN_PROFILE_MIRROR,
  overlayAdminSettings,
  planAdminBatch,
} from '../../shared/adminSettingsBridge';
import { encryptSecret, isVaultKey } from './secretVault';

// ═══════════════════════════════════════════
//  SHORTCUTS
// ═══════════════════════════════════════════

export interface ShortcutRow {
  id: number;
  action: string;
  shortcut_key: string;
  description: string | null;
  is_active: number;
  updated_at: string;
}

export function getAllShortcuts(): ShortcutRow[] {
  const db = getDb();
  return db.prepare('SELECT * FROM shortcuts ORDER BY action').all() as unknown as ShortcutRow[];
}

export function updateShortcut(action: string, newKey: string): ShortcutRow {
  if (!can('owner')) throw new Error('Only the owner can change shortcuts');
  const db = getDb();

  const existing = db.prepare('SELECT id FROM shortcuts WHERE shortcut_key = ? AND action != ? AND is_active = 1').get(newKey, action) as { id: number } | undefined;
  if (existing) {
    throw new Error(`Shortcut "${newKey}" is already assigned to another action`);
  }

  db.prepare('UPDATE shortcuts SET shortcut_key = ?, updated_at = CURRENT_TIMESTAMP WHERE action = ?').run(newKey, action);
  logActivity('shortcut_updated', 'shortcut', null, `action=${action} key=${newKey}`);
  return db.prepare('SELECT * FROM shortcuts WHERE action = ?').get(action) as unknown as ShortcutRow;
}

/**
 * Turn an admin shortcut on or off without deleting its binding.
 *
 * A disabled row is carried to the renderer as an EMPTY binding, which
 * `resolveCombos()` treats as "no combo"—including the action's alt keys.
 */
export function setShortcutActive(action: string, isActive: boolean): ShortcutRow {
  if (!can('owner')) throw new Error('Only the owner can change shortcuts');
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM shortcuts WHERE action = ?')
    .get(action) as unknown as ShortcutRow | undefined;
  if (!row) throw new Error(`Shortcut "${action}" not found`);

  if (isActive) {
    // Re-enabling must not create a duplicate active binding.
    const dup = db
      .prepare(
        'SELECT id FROM shortcuts WHERE shortcut_key = ? AND action != ? AND is_active = 1',
      )
      .get(row.shortcut_key, action) as { id: number } | undefined;
    if (dup) {
      throw new Error(`Shortcut "${row.shortcut_key}" is already assigned to another action`);
    }
  }

  db.prepare(
    'UPDATE shortcuts SET is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE action = ?',
  ).run(isActive ? 1 : 0, action);
  logActivity(
    isActive ? 'shortcut_enabled' : 'shortcut_disabled',
    'shortcut',
    null,
    `action=${action}`,
  );
  return db.prepare('SELECT * FROM shortcuts WHERE action = ?').get(action) as unknown as ShortcutRow;
}

export function createShortcut(action: string, shortcutKey: string): ShortcutRow {
  if (!can('owner')) throw new Error('Only the owner can add shortcuts');
  const db = getDb();

  const existing = db.prepare('SELECT id FROM shortcuts WHERE action = ?').get(action) as { id: number } | undefined;
  if (existing) {
    throw new Error(`A shortcut for "${action}" already exists. Edit it instead.`);
  }
  const dupKey = db.prepare('SELECT id FROM shortcuts WHERE shortcut_key = ? AND is_active = 1').get(shortcutKey) as { id: number } | undefined;
  if (dupKey) {
    throw new Error(`Shortcut "${shortcutKey}" is already assigned to another action`);
  }

  db.prepare('INSERT INTO shortcuts (action, shortcut_key, is_active, updated_at) VALUES (?, ?, 1, CURRENT_TIMESTAMP)').run(action, shortcutKey);
  logActivity('shortcut_created', 'shortcut', null, `action=${action} key=${shortcutKey}`);
  return db.prepare('SELECT * FROM shortcuts WHERE action = ?').get(action) as unknown as ShortcutRow;
}

export function resetShortcuts(): void {
  if (!can('owner')) throw new Error('Only the owner can reset shortcuts');
  const db = getDb();
  // The canonical combos live in src/shared/shortcuts.ts so the renderer, the
  // F1 help and this seed can never drift apart.
  const defaults: [string, string][] = Object.entries(DEFAULT_SHORTCUTS);
  const stmt = db.prepare('UPDATE shortcuts SET shortcut_key = ?, updated_at = CURRENT_TIMESTAMP WHERE action = ?');
  const insert = db.prepare(
    'INSERT OR IGNORE INTO shortcuts (action, shortcut_key, is_active, updated_at) VALUES (?, ?, 1, CURRENT_TIMESTAMP)',
  );
  for (const [action, key] of defaults) {
    // A reset must also restore an action added by a newer version: an old
    // database has no row for it, and UPDATE alone would silently skip it.
    insert.run(action, key);
    stmt.run(key, action);
  }
  logActivity('shortcuts_reset', 'shortcut', null, 'All shortcuts reset to defaults');
}

// ═══════════════════════════════════════════
//  FEATURE TOGGLES
// ═══════════════════════════════════════════

export interface FeatureToggleRow {
  id: number;
  feature_name: string;
  is_enabled: number;
  description: string | null;
  updated_by: number | null;
  updated_at: string;
}

export function getAllFeatures(): FeatureToggleRow[] {
  const db = getDb();
  return db.prepare('SELECT * FROM feature_toggles ORDER BY feature_name').all() as unknown as FeatureToggleRow[];
}

export function toggleFeature(featureName: string): FeatureToggleRow {
  if (!can('owner')) throw new Error('Only the owner can toggle features');
  const db = getDb();
  const uid = getSessionUserId() ?? 1;

  const current = db.prepare('SELECT is_enabled FROM feature_toggles WHERE feature_name = ?').get(featureName) as { is_enabled: number } | undefined;
  if (!current) throw new Error(`Feature "${featureName}" not found`);

  const newVal = current.is_enabled ? 0 : 1;
  db.prepare('UPDATE feature_toggles SET is_enabled = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP WHERE feature_name = ?')
    .run(newVal, uid, featureName);

  logActivity('feature_toggled', 'feature', null, `feature=${featureName} enabled=${newVal}`);
  return db.prepare('SELECT * FROM feature_toggles WHERE feature_name = ?').get(featureName) as unknown as FeatureToggleRow;
}

export function isFeatureEnabled(featureName: string): boolean {
  const db = getDb();
  const row = db.prepare('SELECT is_enabled FROM feature_toggles WHERE feature_name = ?').get(featureName) as { is_enabled: number } | undefined;
  return row ? row.is_enabled === 1 : false;
}

// ═══════════════════════════════════════════
//  ROLES & PERMISSIONS
// ═══════════════════════════════════════════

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

export function getAllRoles(): AdminRole[] {
  const db = getDb();
  return db.prepare('SELECT * FROM admin_roles ORDER BY id').all() as unknown as AdminRole[];
}

export function createRole(name: string, description?: string): AdminRole {
  if (!can('owner')) throw new Error('Only the owner can create roles');
  if (!name?.trim()) throw new Error('Role name is required');
  const db = getDb();
  const info = db.prepare('INSERT INTO admin_roles (name, description) VALUES (?, ?)').run(name.trim(), description?.trim() || null);
  logActivity('role_created', 'role', Number(info.lastInsertRowid), `name=${name}`);
  return db.prepare('SELECT * FROM admin_roles WHERE id = ?').get(Number(info.lastInsertRowid)) as unknown as AdminRole;
}

export function updateRole(id: number, data: { name?: string; description?: string }): AdminRole {
  if (!can('owner')) throw new Error('Only the owner can update roles');
  const db = getDb();
  const role = db.prepare('SELECT * FROM admin_roles WHERE id = ?').get(id) as AdminRole | undefined;
  if (!role) throw new Error('Role not found');

  const name = data.name?.trim() || role.name;
  const desc = data.description !== undefined ? (data.description?.trim() || null) : role.description;

  db.prepare('UPDATE admin_roles SET name = ?, description = ? WHERE id = ?').run(name, desc, id);
  logActivity('role_updated', 'role', id, `name=${name}`);
  return db.prepare('SELECT * FROM admin_roles WHERE id = ?').get(id) as unknown as AdminRole;
}

export function deleteRole(id: number): boolean {
  if (!can('owner')) throw new Error('Only the owner can delete roles');
  const db = getDb();
  const role = db.prepare('SELECT * FROM admin_roles WHERE id = ?').get(id) as AdminRole | undefined;
  if (!role) throw new Error('Role not found');
  if (role.is_system_role) throw new Error('Cannot delete system roles');

  db.prepare('DELETE FROM admin_role_permissions WHERE role_id = ?').run(id);
  db.prepare('DELETE FROM admin_roles WHERE id = ?').run(id);
  logActivity('role_deleted', 'role', id, `name=${role.name}`);
  return true;
}

export function getRolePermissions(roleId: number): RolePermission[] {
  const db = getDb();
  return db.prepare('SELECT * FROM admin_role_permissions WHERE role_id = ? ORDER BY permission_name').all(roleId) as unknown as RolePermission[];
}

export function setRolePermissions(roleId: number, permissions: { permission_name: string; is_allowed: boolean }[]): void {
  if (!can('owner')) throw new Error('Only the owner can set permissions');
  const db = getDb();
  const role = db.prepare('SELECT * FROM admin_roles WHERE id = ?').get(roleId) as AdminRole | undefined;
  if (!role) throw new Error('Role not found');

  const del = db.prepare('DELETE FROM admin_role_permissions WHERE role_id = ?');
  const ins = db.prepare('INSERT INTO admin_role_permissions (role_id, permission_name, is_allowed) VALUES (?, ?, ?)');

  del.run(roleId);
  for (const p of permissions) {
    ins.run(roleId, p.permission_name, p.is_allowed ? 1 : 0);
  }
  logActivity('role_permissions_updated', 'role', roleId, `permissions=${permissions.length}`);
}

// ═══════════════════════════════════════════
//  ADMIN SETTINGS
// ═══════════════════════════════════════════

export interface AdminSettingsMap {
  [key: string]: string;
}

/**
 * Keys that the Shop Profile (`settings`) owns. Admin-panel screens still show
 * and edit them under their historical names, but the value the whole app reads
 * is the one in `settings`, so editing either screen now agrees.
 *
 * Before this bridge, `Settings → Shop Information` wrote `settings.currency`
 * while receipts and the currency formatter read `admin_settings.currency_symbol`
 * — changing the symbol there did nothing. `receipt_footer` had the same split.
 *
 * `allow_negative_stock` is intentionally NOT an admin key any more: it has
 * three states (yes / warn / no) and the old boolean toggle collapsed "warn"
 * into "off", so Save All could silently turn warning mode into a hard block.
 * It is edited only in Settings → Billing.
 */
function applyProfileOverrides(map: AdminSettingsMap): void {
  const merged = overlayAdminSettings(map, getAllSettings());
  for (const key of Object.keys(map)) delete map[key];
  Object.assign(map, merged);
}

/** Mirror an admin-panel write into the canonical Shop Profile key. */
function mirrorAdminWrite(key: string, value: string): void {
  const target = ADMIN_PROFILE_MIRROR[key];
  if (target) setSetting(target, value);
}

export function getAllAdminSettings(): AdminSettingsMap {
  const db = getDb();
  const rows = db.prepare('SELECT key, value FROM admin_settings').all() as unknown as { key: string; value: string }[];
  const map: AdminSettingsMap = {};
  for (const r of rows) map[r.key] = r.value;
  applyProfileOverrides(map);
  return map;
}

export function getAdminSetting(key: string): string | null {
  const db = getDb();
  const row = db.prepare('SELECT value FROM admin_settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setAdminSetting(key: string, value: string): void {
  if (!can('owner')) throw new Error('Only the owner can change admin settings');
  if (ADMIN_NON_WRITABLE_KEYS.has(key)) {
    throw new Error('Allow Negative Stock is managed in Settings → Billing');
  }
  const db = getDb();
  // Item 0.15 — a credential is never stored as plain text.
  const stored = isVaultKey(key) && value ? encryptSecret(value) : value;
  db.prepare('INSERT OR REPLACE INTO admin_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)').run(key, stored);
  mirrorAdminWrite(key, value);
}

export function setAdminSettingsBatch(settings: Record<string, string>): void {
  if (!can('owner')) throw new Error('Only the owner can change admin settings');
  const db = getDb();

  const rows = db.prepare('SELECT key, value FROM admin_settings').all() as unknown as {
    key: string;
    value: string;
  }[];
  const raw: AdminSettingsMap = {};
  for (const r of rows) raw[r.key] = r.value;

  // `loaded` is what the screen was shown (profile overrides applied). A value
  // that still matches it was not edited and must not be written back.
  const loaded = overlayAdminSettings(raw, getAllSettings());
  const plan = planAdminBatch(raw, loaded, settings);

  const stmt = db.prepare('INSERT OR REPLACE INTO admin_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)');
  for (const [k, v] of Object.entries(plan.writes)) {
    // Item 0.15 — credentials are encrypted before they touch the database.
    stmt.run(k, isVaultKey(k) && v ? encryptSecret(v) : v);
  }
  for (const mirror of plan.mirrors) {
    setSetting(mirror.target, mirror.value);
  }
}

export function resetAdminSettings(): void {
  if (!can('owner')) throw new Error('Only the owner can reset admin settings');
  const db = getDb();
  db.prepare('DELETE FROM admin_settings').run();
  logActivity('admin_settings_reset', 'admin_settings', null, 'All admin settings reset');
}

// ═══════════════════════════════════════════
//  ACTIVITY LOG (enhanced)
// ═══════════════════════════════════════════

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

export interface ActivityFilters {
  from?: string;
  to?: string;
  user_id?: number;
  action?: string;
  status?: string;
  limit?: number;
  offset?: number;
}

export function listActivityLogs(filters: ActivityFilters = {}): { rows: ActivityLogEntry[]; total: number } {
  const db = getDb();
  let where = 'WHERE 1=1';
  const params: any[] = [];

  if (filters.from) { where += ' AND a.created_at >= ?'; params.push(filters.from); }
  if (filters.to) { where += ' AND a.created_at <= ?'; params.push(filters.to + ' 23:59:59'); }
  if (filters.user_id) { where += ' AND a.user_id = ?'; params.push(filters.user_id); }
  if (filters.action) { where += ' AND a.action = ?'; params.push(filters.action); }

  const countRow = db.prepare(`SELECT COUNT(*) AS t FROM activity_log a ${where}`).get(...params) as { t: number };
  const rows = db.prepare(
    `SELECT a.*, u.username FROM activity_log a LEFT JOIN users u ON u.id = a.user_id ${where} ORDER BY a.id DESC LIMIT ? OFFSET ?`
  ).all(...params, filters.limit ?? 100, filters.offset ?? 0) as unknown as ActivityLogEntry[];

  return { rows, total: countRow.t };
}

export function clearOldActivityLogs(retentionDays: number): number {
  if (!can('owner')) throw new Error('Only the owner can clear activity logs');
  const db = getDb();
  const cutoff = new Date(Date.now() - retentionDays * 86400000).toISOString();
  const result = db.prepare('DELETE FROM activity_log WHERE created_at < ?').run(cutoff);
  logActivity('activity_logs_cleared', 'activity_log', null, `retention=${retentionDays} days`);
  return Number(result.changes);
}

// ═══════════════════════════════════════════
//  USER MANAGEMENT (enhanced)
// ═══════════════════════════════════════════

export interface AdminUserRow {
  id: number;
  username: string;
  role: string;
  active: number;
  created_at: string;
  last_login?: string | null;
}

export function listAllUsers(): AdminUserRow[] {
  if (!can('owner')) throw new Error('Only the owner can list users');
  const db = getDb();
  return db.prepare(
    `SELECT u.id, u.username, u.role, u.active, u.created_at,
            (SELECT MAX(created_at) FROM activity_log WHERE user_id = u.id AND action = 'login') AS last_login
     FROM users u ORDER BY u.id`
  ).all() as unknown as AdminUserRow[];
}

export function resetUserPassword(userId: number, newPassword: string): boolean {
  if (!can('owner')) throw new Error('Only the owner can reset passwords');
  if (!newPassword || newPassword.length < getSecurityPolicy().min_password_length) throw new Error(`Password must be at least ${getSecurityPolicy().min_password_length} characters`);
  const db = getDb();
  const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId) as { id: number } | undefined;
  if (!user) throw new Error('User not found');

  const hash = scryptSync(newPassword, 'pos-salt', 64).toString('hex');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, userId);
  logActivity('password_reset', 'user', userId, `user_id=${userId}`);
  return true;
}

// ═══════════════════════════════════════════
//  SYSTEM HEALTH
// ═══════════════════════════════════════════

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

const appStartTime = Date.now();

export function getSystemHealth(): SystemHealth {
  const db = getDb();
  const totalUsers = (db.prepare('SELECT COUNT(*) AS t FROM users').get() as { t: number }).t;
  const activeUsers = (db.prepare('SELECT COUNT(*) AS t FROM users WHERE active = 1').get() as { t: number }).t;
  const totalProducts = (db.prepare('SELECT COUNT(*) AS t FROM products').get() as { t: number }).t;
  const totalSales = (db.prepare('SELECT COUNT(*) AS t FROM sales').get() as { t: number }).t;
  const totalCustomers = (db.prepare('SELECT COUNT(*) AS t FROM customers').get() as { t: number }).t;

  let dbSize = 0;
  let dbPath = '';
  try {
    dbPath = getDbPath();
    dbSize = fs.statSync(dbPath).size;
  } catch { /* ignore */ }

  return {
    total_users: totalUsers,
    active_users: activeUsers,
    total_products: totalProducts,
    total_sales: totalSales,
    total_customers: totalCustomers,
    db_size_bytes: dbSize,
    db_path: dbPath,
    uptime_seconds: Math.floor((Date.now() - appStartTime) / 1000),
  };
}
