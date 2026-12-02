import { app } from 'electron';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { getDb, getDbPath, closeDb, initDatabase } from '../db';
import { getAdminSetting } from './admin';
import { getAllSettings, setSetting } from './settings';
import { getSecretSetting, hasSecretSetting } from './secretVault';
import { logActivity } from './activity';

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export interface BackupSchedule {
  enabled: boolean;
  time: string;           // "02:00"
  retentionDaily: number; // keep N daily
  retentionWeekly: number;// keep M weekly
  encrypt: boolean;       // passphrase in secretVault
  usbPath?: string;       // second drive
  cloudEnabled: boolean;  // mirror to cloud_backup_folder
}

/**
 * The effective backup schedule.
 *
 * The settings live in the `settings` table. The two legacy keys in
 * `admin_settings` (`auto_backup_enabled` / `backup_time`) are still
 * honoured when the NEW keys have never been written, so an install that
 * configured the old scheduler keeps its behaviour — and there is only ever
 * ONE scheduler, because `main.ts` calls `startBackupScheduler()` and this
 * function is the only thing that decides whether it runs.
 */
export function readSchedule(): BackupSchedule {
  const s = getAllSettings();
  const legacyEnabled = getAdminSetting('auto_backup_enabled');
  const legacyTime = getAdminSetting('backup_time');

  // The new key wins when it exists; the legacy key is the fallback.
  const enabled = s.backup_enabled !== undefined
    ? s.backup_enabled === 'true'
    : !(legacyEnabled === 'false' || legacyEnabled === '0');

  const time = (s.backup_time || legacyTime || '02:00').trim() || '02:00';

  const retentionDaily = clampInt(
    s.backup_retention_daily ?? getAdminSetting('backup_retention_days') ?? undefined,
    1,
    365,
    30
  );
  const retentionWeekly = clampInt(s.backup_retention_weekly, 1, 52, 4);

  return {
    enabled,
    time: /^([01]?\d|2[0-3]):[0-5]\d$/.test(time) ? time : '02:00',
    retentionDaily,
    retentionWeekly,
    encrypt: s.backup_encrypt === 'true',
    usbPath: s.backup_usb_path?.trim() || undefined,
    // Existing installs have a cloud folder but no `backup_cloud_enabled` row:
    // keep mirroring (the pre-Phase-D behaviour) until the owner says no.
    cloudEnabled: s.backup_cloud_enabled !== undefined
      ? s.backup_cloud_enabled === 'true'
      : !!s.cloud_backup_folder?.trim(),
  };
}

function clampInt(raw: string | undefined, min: number, max: number, fallback: number): number {
  const n = parseInt(raw ?? '', 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function getPassphrase(): string | null {
  if (!hasSecretSetting('backup_passphrase')) return null;
  return getSecretSetting('backup_passphrase') || null;
}

/**
 * AES-256-GCM encryption for the backup file.
 *
 * The format is `iv(12) || ciphertext || authTag(16)`. The key is derived
 * from the passphrase with scrypt and a fixed salt, so the same passphrase
 * always opens the same backup.
 */
function encryptFile(srcPath: string, destPath: string, passphrase: string): void {
  const key = crypto.scryptSync(passphrase, 'rokar-backup-salt', 32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = fs.readFileSync(srcPath);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  fs.writeFileSync(destPath, Buffer.concat([iv, encrypted, tag]));
}

/** The inverse of `encryptFile()`. Throws when the passphrase is wrong. */
function decryptFile(srcPath: string, destPath: string, passphrase: string): void {
  const key = crypto.scryptSync(passphrase, 'rokar-backup-salt', 32);
  const buf = fs.readFileSync(srcPath);
  if (buf.length < 12 + 16) throw new Error('Encrypted backup file is truncated');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(buf.length - 16);
  const body = buf.subarray(12, buf.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(body), decipher.final()]);
  fs.writeFileSync(destPath, plain);
}

/**
 * `PRAGMA integrity_check` on a backup file.
 *
 * A backup that cannot be opened, or that reports anything other than `ok`,
 * is NOT a backup — the copy is deleted and the run fails loudly rather than
 * leaving the owner with a file they would trust.
 */
function integrityCheck(dbPath: string): boolean {
  try {
    const probe = new DatabaseSync(dbPath, { readOnly: true });
    const rows = probe.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[];
    probe.close();
    return rows.length === 1 && rows[0].integrity_check === 'ok';
  } catch {
    return false;
  }
}

/**
 * Retention pruning: keep the newest backup of each of the last N days, and
 * the newest backup of each of the last M weeks (so an old week is not lost
 * just because the daily window rolled past it).
 */
function cleanupRetention(dir: string, schedule: BackupSchedule): void {
  try {
    interface Entry { name: string; day: number; week: number; ts: number }
    const entries: Entry[] = [];

    for (const f of fs.readdirSync(dir)) {
      if (!f.startsWith('pos-')) continue;
      const isEnc = f.endsWith('.db.enc');
      if (!isEnc && !f.endsWith('.db')) continue;
      const m = f.slice(4, isEnc ? -7 : -3).match(/^(\d{8})-(\d{6})$/);
      if (!m) continue;
      const year = parseInt(m[1].slice(0, 4), 10);
      const month = parseInt(m[1].slice(4, 6), 10) - 1;
      const day = parseInt(m[1].slice(6, 8), 10);
      const hour = parseInt(m[2].slice(0, 2), 10);
      const minute = parseInt(m[2].slice(2, 4), 10);
      const second = parseInt(m[2].slice(4, 6), 10);
      const fileDate = new Date(year, month, day, hour, minute, second);
      const dayStart = new Date(year, month, day).getTime();
      entries.push({
        name: f,
        day: dayStart,
        week: dayStart - fileDate.getDay() * 86400000,
        ts: fileDate.getTime(),
      });
    }

    // Keep every backup from the newest N days…
    const keep = new Set<string>();
    const days = Array.from(new Set(entries.map((e) => e.day)))
      .sort((a, b) => b - a)
      .slice(0, Math.max(1, schedule.retentionDaily));
    for (const e of entries) if (days.includes(e.day)) keep.add(e.name);

    // …plus the newest backup of each of the newest M weeks, so one old
    // backup per week survives even after the daily window rolls past it.
    const weeks = Array.from(new Set(entries.map((e) => e.week)))
      .sort((a, b) => b - a)
      .slice(0, Math.max(1, schedule.retentionWeekly));
    for (const w of weeks) {
      const newest = entries.filter((e) => e.week === w).sort((a, b) => b.ts - a.ts)[0];
      if (newest) keep.add(newest.name);
    }

    for (const e of entries) {
      if (keep.has(e.name)) continue;
      try { fs.unlinkSync(path.join(dir, e.name)); } catch { /* already gone */ }
    }
  } catch { /* a prune error must never lose the new backup */ }
}

export function runLocalBackup(): string {
  const schedule = readSchedule();
  // Fail BEFORE copying if encryption is on with no key — otherwise the owner
  // gets a plaintext file while the UI says "encrypted".
  const passphrase = schedule.encrypt ? getPassphrase() : null;
  if (schedule.encrypt && !passphrase) {
    throw new Error('Backup encryption is enabled but no passphrase is set. Open Settings → Backup and set one.');
  }
  const db = getDb();
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');

  // Determine backup directory (custom folder or default)
  const customFolder = getAdminSetting('backup_folder')?.trim();
  const defaultFolder = path.join(app.getPath('documents'), 'ShopKeeper POS', 'backups');
  const dir = customFolder && customFolder !== '' ? customFolder : defaultFolder;

  // Ensure the directory exists
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const baseName = `pos-${stamp()}`;
  let dest = path.join(dir, `${baseName}.db`);
  fs.copyFileSync(getDbPath(), dest);

  // Integrity check on the raw copy
  if (!integrityCheck(dest)) {
    try { fs.unlinkSync(dest); } catch { }
    throw new Error('Backup integrity check failed — source database may be corrupt');
  }

  // Encryption
  let finalDest = dest;
  if (schedule.encrypt && passphrase) {
    const encDest = path.join(dir, `${baseName}.db.enc`);
    encryptFile(dest, encDest, passphrase);
    try { fs.unlinkSync(dest); } catch { }
    finalDest = encDest;
  }

  // Update timestamps in both generic and admin settings for compatibility
  const nowIso = new Date().toISOString();
  setSetting('last_backup', nowIso);
  // `setAdminSetting` is owner-gated, but the scheduled backup runs from a timer
  // with no signed-in user, so it would throw and leave `backup_last` unset.
  // This is a system-managed value, so write it directly.
  try {
    db.prepare(
      'INSERT OR REPLACE INTO admin_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)'
    ).run('backup_last', nowIso);
  } catch (e) {
    console.error('backup: could not record backup_last —', e);
  }

  // USB / second drive mirror
  if (schedule.usbPath && fs.existsSync(schedule.usbPath)) {
    try {
      const usbDest = path.join(schedule.usbPath, path.basename(finalDest));
      fs.copyFileSync(finalDest, usbDest);
    } catch (e) {
      console.error('backup: USB mirror failed —', e);
    }
  }

  // Cloud mirror (uses existing cloud_backup_folder if enabled)
  // NOTE: runBackup() below performs the cloud copy after it has the final
  // (possibly encrypted) path; doing it here too would copy twice.

  // Cleanup old backups based on new retention policy
  cleanupRetention(dir, schedule);

  return finalDest;
}

export interface BackupResult {
  localPath: string;
  cloudPath: string | null;
  cloudOk: boolean;
  cloudError: string | null;
}

export function copyToCloud(localPath: string): { cloudPath: string | null; ok: boolean; error: string | null } {
  const folder = (getAllSettings().cloud_backup_folder ?? '').trim();
  if (!folder) {
    setSetting('cloud_backup_status', '');
    return { cloudPath: null, ok: true, error: null };
  }
  if (!fs.existsSync(folder)) {
    const msg = `Cloud backup folder not found: ${folder}`;
    setSetting('cloud_backup_status', msg);
    return { cloudPath: null, ok: false, error: msg };
  }
  try {
    const dest = path.join(folder, path.basename(localPath));
    fs.copyFileSync(localPath, dest);
    setSetting('last_cloud_backup', new Date().toISOString());
    setSetting('cloud_backup_status', '');
    return { cloudPath: dest, ok: true, error: null };
  } catch (e) {
    const msg = `Cloud backup failed: ${e instanceof Error ? e.message : String(e)}`;
    setSetting('cloud_backup_status', msg);
    return { cloudPath: null, ok: false, error: msg };
  }
}

export function runBackup(): BackupResult {
  const localPath = runLocalBackup();
  const schedule = readSchedule();
  let cloud: { cloudPath: string | null; ok: boolean; error: string | null };
  if (schedule.cloudEnabled) {
    cloud = copyToCloud(localPath);
  } else {
    // Mirroring is off. Clear any stale warning from an earlier failed copy,
    // otherwise "Backup Now" keeps showing an error that no longer applies.
    setSetting('cloud_backup_status', '');
    cloud = { cloudPath: null, ok: true, error: null };
  }
  const result: BackupResult = {
    localPath,
    cloudPath: cloud.cloudPath,
    cloudOk: cloud.ok,
    cloudError: cloud.error,
  };
  // Every completed backup is audited in ONE place: the scheduled run, the
  // dashboard button, Settings → Backup Now and the startup catch-up all go
  // through here. A logging failure must never fail a good backup.
  try {
    logActivity('backup_completed', 'backup', null, JSON.stringify(result));
  } catch { /* ignore */ }
  return result;
}

function looksLikeSqlite(filePath: string): boolean {
  const buf = Buffer.alloc(16);
  const fd = fs.openSync(filePath, 'r');
  try {
    const read = fs.readSync(fd, buf, 0, 16, 0);
    if (read < 16) return false;
  } finally {
    fs.closeSync(fd);
  }
  return buf.toString('utf8', 0, 16) === 'SQLite format 3\u0000';
}

export async function restoreBackup(sourcePath: string): Promise<{ ok: boolean; message: string }> {
  if (!sourcePath || !fs.existsSync(sourcePath)) {
    return { ok: false, message: 'Backup file not found.' };
  }

  // An encrypted backup is not SQLite until it is decrypted. Decrypt to a
  // temp file with the vault passphrase, then run the SAME validation and
  // swap as a plain backup — so an encrypted backup is never a dead end.
  let effectiveSource = sourcePath;
  let tempDecrypted: string | null = null;
  const cleanupTemp = (): void => {
    if (!tempDecrypted) return;
    try { fs.unlinkSync(tempDecrypted); } catch { /* already gone */ }
    tempDecrypted = null;
  };

  if (!looksLikeSqlite(sourcePath)) {
    const passphrase = getPassphrase();
    if (!passphrase) {
      return {
        ok: false,
        message: 'This backup is encrypted. Set the backup passphrase in Settings → Backup before restoring it.',
      };
    }
    const temp = path.join(os.tmpdir(), `rokar-restore-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
    try {
      decryptFile(sourcePath, temp, passphrase);
    } catch {
      try { fs.unlinkSync(temp); } catch { /* not created */ }
      return { ok: false, message: 'Could not decrypt the backup — check the backup passphrase.' };
    }
    if (!looksLikeSqlite(temp)) {
      try { fs.unlinkSync(temp); } catch { /* already gone */ }
      return { ok: false, message: 'The decrypted file is not a valid SQLite database.' };
    }
    effectiveSource = temp;
    tempDecrypted = temp;
  }

  try {
    const db = getDb();
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch (_) {
    /* fresh instance — nothing to checkpoint */
  }

  const destination = getDbPath();

  // Safety copy: verify the backup can be opened AND passes integrity_check
  // before touching the live db. Opening alone is not enough — a structurally
  // damaged file can still open and report errors from the pragma.
  try {
    const probe = new DatabaseSync(effectiveSource, { readOnly: true });
    const rows = probe.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[];
    probe.close();
    if (rows.length !== 1 || rows[0].integrity_check !== 'ok') {
      cleanupTemp();
      return { ok: false, message: 'Backup file failed the integrity check.' };
    }
  } catch (e) {
    cleanupTemp();
    return { ok: false, message: `Backup file failed validation: ${e instanceof Error ? e.message : String(e)}` };
  }

  // A restore is destructive. Keep a safety copy of the CURRENT database
  // first, so picking the wrong file is reversible without a reinstall.
  let safetyPath: string | null = null;
  if (fs.existsSync(destination)) {
    try {
      const safetyDir = path.join(path.dirname(destination), 'pre-restore-backups');
      fs.mkdirSync(safetyDir, { recursive: true });
      const candidate = path.join(
        safetyDir,
        `pos-pre-restore-${stamp()}-${Math.random().toString(36).slice(2, 8)}.db`
      );
      fs.copyFileSync(destination, candidate);
      if (!integrityCheck(candidate)) {
        throw new Error('the safety copy failed integrity_check');
      }
      safetyPath = candidate;
    } catch (e) {
      cleanupTemp();
      return {
        ok: false,
        message: `Restore cancelled — could not create a pre-restore safety copy: ${
          e instanceof Error ? e.message : String(e)
        }`,
      };
    }
  }

  closeDb();
  try {
    fs.copyFileSync(effectiveSource, destination);
    // Drop stale WAL/SHM so the copied main file is authoritative
    for (const suffix of ['-wal', '-shm']) {
      try { fs.unlinkSync(destination + suffix); } catch (_) { /* not present */ }
    }
  } catch (e) {
    cleanupTemp();
    return { ok: false, message: `Restore failed while copying: ${e instanceof Error ? e.message : String(e)}` };
  }

  cleanupTemp();
  await initDatabase();
  return {
    ok: true,
    message: safetyPath
      ? `Backup restored successfully. The previous data was saved to ${safetyPath}. Please restart the app so all screens reload.`
      : 'Backup restored successfully. Please restart the app so all screens reload.',
  };
}

let backupTimer: NodeJS.Timeout | null = null;

export function startBackupScheduler(): void {
  if (backupTimer) {
    clearTimeout(backupTimer);
    backupTimer = null;
  }
  const schedule = readSchedule();
  if (!schedule.enabled) return;

  const now = new Date();
  const [hours, minutes] = schedule.time.split(':').map(Number);
  const nextRun = new Date(now);
  nextRun.setHours(hours, minutes, 0, 0);
  if (nextRun <= now) {
    nextRun.setDate(nextRun.getDate() + 1);
  }
  const delayMs = nextRun.getTime() - now.getTime();

  backupTimer = setTimeout(() => {
    runScheduledBackup();
    backupTimer = setInterval(runScheduledBackup, 24 * 60 * 60 * 1000);
  }, delayMs);
}

export function runScheduledBackup(): void {
  try {
    runBackup();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('Scheduled backup failed:', e);
    try {
      logActivity('backup_failed', 'backup', null, message);
    } catch { /* the log must never mask the failure */ }
  }
}

export function stopBackupScheduler(): void {
  if (backupTimer) {
    clearTimeout(backupTimer);
    clearInterval(backupTimer);
    backupTimer = null;
  }
}

export function getBackupStatus(): { enabled: boolean; lastBackup: string | null; nextRun: string | null; passphraseSet: boolean } {
  const schedule = readSchedule();
  const db = getDb();
  const row = db.prepare('SELECT value FROM admin_settings WHERE key = ?').get('backup_last') as { value: string } | undefined;
  const lastBackup = row?.value || null;
  let nextRun: string | null = null;
  if (schedule.enabled) {
    const [hours, minutes] = schedule.time.split(':').map(Number);
    // Start from the last run so the next occurrence is after it; with no
    // previous run (or an unreadable timestamp), use now.
    const fromLast = lastBackup ? new Date(lastBackup) : null;
    const next = fromLast && !Number.isNaN(fromLast.getTime()) ? fromLast : new Date();
    next.setHours(hours, minutes, 0, 0);
    if (next <= new Date()) next.setDate(next.getDate() + 1);
    nextRun = next.toISOString();
  }
  return { enabled: schedule.enabled, lastBackup, nextRun, passphraseSet: hasSecretSetting('backup_passphrase') };
}
