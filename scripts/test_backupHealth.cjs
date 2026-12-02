#!/usr/bin/env node
/**
 * Phase D — Automatic backup & health (the permanent guard).
 *
 * Runs the REAL backup service against a throwaway database:
 *   - migration 098 seeds retention defaults without overriding legacy keys;
 *   - readSchedule() honours the new settings, the legacy admin keys, clamps
 *     bad values and keeps the pre-Phase-D cloud mirror behaviour;
 *   - a local backup is a valid SQLite file and records its timestamp;
 *   - encryption round-trips (AES-256-GCM) and refuses a wrong passphrase;
 *   - enabling encryption with no passphrase FAILS instead of writing a
 *     plaintext file the UI would call encrypted;
 *   - USB and cloud mirrors copy the final (encrypted) file; the cloud mirror
 *     can be turned off;
 *   - the scheduled run writes backup_completed / backup_failed to the audit log;
 *   - retention keeps the newest N days + newest file of the newest M weeks;
 *   - restore validates the file (including integrity_check) and brings data back;
 *   - migration 098 upgrades a populated settings table idempotently.
 *
 * Run: npm run test:backupHealth   (after build:main)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('node:crypto');
const { app } = require('electron');
const { DatabaseSync } = require('node:sqlite');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-backup-health-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'live.db');

const backupDir = path.join(tmpDir, 'backups');
const cloudDir = path.join(tmpDir, 'cloud');
const usbDir = path.join(tmpDir, 'usb');
fs.mkdirSync(backupDir, { recursive: true });
fs.mkdirSync(cloudDir, { recursive: true });
fs.mkdirSync(usbDir, { recursive: true });

let checks = 0;
let failures = 0;

function check(name, condition, detail) {
  checks++;
  if (!condition) failures++;
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}${detail ? ' -- ' + detail : ''}`);
  return condition;
}

function section(title) {
  console.log(`\n=== ${title} ===`);
}

function throws(fn) {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

async function throwsAsync(fn) {
  try {
    await fn();
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

function localStamp(daysAgo) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-120000`;
}

function isSqlite(file) {
  const buf = fs.readFileSync(file).subarray(0, 16);
  return buf.toString('utf8', 0, 16) === 'SQLite format 3\u0000';
}

function decryptBackup(src, dest, passphrase) {
  const key = crypto.scryptSync(passphrase, 'rokar-backup-salt', 32);
  const buf = fs.readFileSync(src);
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(buf.length - 16);
  const body = buf.subarray(12, buf.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  fs.writeFileSync(dest, Buffer.concat([decipher.update(body), decipher.final()]));
}

async function run() {
  const { initDatabase, getDb } = require('../dist/main/db.js');
  await initDatabase();
  let db = getDb();

  const auth = require('../dist/main/services/auth.js');
  const admin = require('../dist/main/services/admin.js');
  const settings = require('../dist/main/services/settings.js');
  const vault = require('../dist/main/services/secretVault.js');
  const backup = require('../dist/main/services/backup.js');

  settings.setSetting('license_lifetime', '1');
  settings.setSetting('license_expires', '2099-12-31');
  auth.setSessionUser(1); // seeded owner

  admin.setAdminSetting('backup_folder', backupDir);

  section('1 - migration 098 seeds retention defaults, not legacy keys');

  check(
    'migration seeded the daily retention (legacy default 30, not 7)',
    settings.getSetting('backup_retention_daily') === '30',
    String(settings.getSetting('backup_retention_daily')),
  );
  check(
    'migration seeded the weekly retention',
    settings.getSetting('backup_retention_weekly') === '4',
    String(settings.getSetting('backup_retention_weekly')),
  );
  check('migration seeded encryption OFF', settings.getSetting('backup_encrypt') === 'false');
  check(
    'backup_enabled is NOT seeded (legacy fallback stays in charge)',
    settings.getSetting('backup_enabled') === null,
  );
  check(
    'backup_time is NOT seeded (legacy fallback stays in charge)',
    settings.getSetting('backup_time') === null,
  );

  section('2 - readSchedule(): legacy fallback, overrides, clamps');

  admin.setAdminSetting('auto_backup_enabled', 'false');
  admin.setAdminSetting('backup_time', '04:30');
  let sched = backup.readSchedule();
  check('legacy auto_backup_enabled=false turns the schedule off', sched.enabled === false);
  check('legacy backup_time is used', sched.time === '04:30', sched.time);

  admin.setAdminSetting('auto_backup_enabled', 'true');
  check('legacy auto_backup_enabled=true turns it on', backup.readSchedule().enabled === true);

  settings.setSetting('backup_enabled', 'false');
  check('the NEW key wins over the legacy key', backup.readSchedule().enabled === false);
  settings.setSetting('backup_enabled', 'true');

  settings.setSetting('backup_time', '05:45');
  check('the NEW time wins over the legacy time', backup.readSchedule().time === '05:45');
  settings.setSetting('backup_time', 'not-a-time');
  check('an invalid time falls back to 02:00', backup.readSchedule().time === '02:00');
  settings.setSetting('backup_time', '25:00');
  check('an out-of-range hour falls back to 02:00', backup.readSchedule().time === '02:00');
  settings.setSetting('backup_time', '05:45');

  settings.setSetting('backup_retention_daily', '0');
  check('daily retention is clamped to at least 1', backup.readSchedule().retentionDaily === 1);
  settings.setSetting('backup_retention_daily', '9999');
  check('daily retention is clamped to at most 365', backup.readSchedule().retentionDaily === 365);
  settings.setSetting('backup_retention_daily', '7');
  settings.setSetting('backup_retention_weekly', '0');
  check('weekly retention is clamped to at least 1', backup.readSchedule().retentionWeekly === 1);
  settings.setSetting('backup_retention_weekly', '4');
  // Migration seeded the new key; remove it to prove the legacy fallback.
  db.prepare("DELETE FROM settings WHERE key = 'backup_retention_daily'").run();
  admin.setAdminSetting('backup_retention_days', '45');
  check('legacy backup_retention_days is the fallback', backup.readSchedule().retentionDaily === 45);
  settings.setSetting('backup_retention_daily', '7');

  settings.setSetting('cloud_backup_folder', cloudDir);
  check(
    'an existing cloud folder keeps the old mirror-on behaviour',
    backup.readSchedule().cloudEnabled === true,
  );
  settings.setSetting('backup_cloud_enabled', 'false');
  check('an explicit OFF disables the cloud mirror', backup.readSchedule().cloudEnabled === false);
  settings.setSetting('backup_cloud_enabled', 'true');

  section('3 - local backup + status');

  const local = backup.runLocalBackup();
  check('a backup file was created', fs.existsSync(local), local);
  check('the backup is a real SQLite database', isSqlite(local));
  check('the file is named pos-*.db', /^pos-\d{8}-\d{6}\.db$/.test(path.basename(local)), path.basename(local));

  let status = backup.getBackupStatus();
  check('getStatus reports the backup as enabled', status.enabled === true);
  check('getStatus reports a last-backup timestamp', !!status.lastBackup, String(status.lastBackup));
  check(
    'the timestamp is recent',
    status.lastBackup && Date.now() - new Date(status.lastBackup).getTime() < 10 * 60 * 1000,
  );
  check('getStatus computes the next run', !!status.nextRun, String(status.nextRun));
  check('no passphrase is set yet', status.passphraseSet === false);

  section('4 - encryption round-trip');

  settings.setSetting('backup_encrypt', 'true');
  const noPass = throws(() => backup.runBackup());
  check('encryption without a passphrase fails loudly', !!noPass, noPass ?? '');

  vault.setSecretSetting('backup_passphrase', 'correct horse battery staple');
  check('the passphrase is stored (hasSecretSetting)', vault.hasSecretSetting('backup_passphrase'));
  check('getStatus sees the passphrase', backup.getBackupStatus().passphraseSet === true);

  const enc = backup.runLocalBackup();
  check('an encrypted backup file was created', enc.endsWith('.db.enc'), path.basename(enc));
  check('the encrypted file is NOT a plaintext SQLite file', !isSqlite(enc));

  const decrypted = path.join(tmpDir, 'decrypted.db');
  decryptBackup(enc, decrypted, 'correct horse battery staple');
  check('the correct passphrase decrypts it', isSqlite(decrypted));
  const probe = new DatabaseSync(decrypted, { readOnly: true });
  const integrity = probe.prepare('PRAGMA integrity_check').all();
  probe.close();
  check(
    'the decrypted backup passes integrity_check',
    integrity.length === 1 && integrity[0].integrity_check === 'ok',
  );
  check(
    'a wrong passphrase cannot decrypt it',
    !!throws(() => decryptBackup(enc, path.join(tmpDir, 'wrong.db'), 'wrong passphrase')),
  );

  vault.setSecretSetting('backup_passphrase', 'wrong passphrase');
  const wrongRestore = await backup.restoreBackup(enc);
  check('restore with the wrong passphrase is refused', wrongRestore.ok === false, wrongRestore.message);
  vault.setSecretSetting('backup_passphrase', 'correct horse battery staple');
  const encRestore = await backup.restoreBackup(enc);
  check('an encrypted backup restores with the right passphrase', encRestore.ok === true, encRestore.message);

  section('5 - USB + cloud mirrors');

  settings.setSetting('backup_usb_path', usbDir);
  const mirrored = backup.runBackup();
  check('the cloud mirror succeeded', mirrored.cloudOk === true && !!mirrored.cloudPath);
  check(
    'the cloud folder holds the encrypted file',
    mirrored.cloudPath && fs.existsSync(mirrored.cloudPath) && mirrored.cloudPath.endsWith('.db.enc'),
  );
  const usbCopy = path.join(usbDir, path.basename(mirrored.localPath));
  check('the USB mirror holds the same file', fs.existsSync(usbCopy), usbCopy);

  settings.setSetting('backup_cloud_enabled', 'false');
  const cloudBefore = fs.readdirSync(cloudDir).length;
  const notMirrored = backup.runBackup();
  check('with the cloud mirror off, no cloud path is returned', notMirrored.cloudPath === null);
  check('the cloud folder did not grow', fs.readdirSync(cloudDir).length === cloudBefore);
  settings.setSetting('backup_cloud_enabled', 'true');

  section('6 - audit log for scheduled runs');

  db = getDb();
  const completedBefore = db
    .prepare("SELECT COUNT(*) AS c FROM activity_log WHERE action = 'backup_completed'")
    .get().c;
  backup.runScheduledBackup();
  const completedAfter = db
    .prepare("SELECT COUNT(*) AS c FROM activity_log WHERE action = 'backup_completed'")
    .get().c;
  check('a scheduled success writes one backup_completed row', completedAfter === completedBefore + 1);

  settings.setSetting('backup_encrypt', 'false');
  vault.clearSecretSetting('backup_passphrase');
  check('clearing the passphrase is reflected in getStatus', backup.getBackupStatus().passphraseSet === false);
  settings.setSetting('backup_encrypt', 'true');
  const failedBefore = db
    .prepare("SELECT COUNT(*) AS c FROM activity_log WHERE action = 'backup_failed'")
    .get().c;
  backup.runScheduledBackup();
  const failedAfter = db
    .prepare("SELECT COUNT(*) AS c FROM activity_log WHERE action = 'backup_failed'")
    .get().c;
  check('a scheduled failure writes one backup_failed row', failedAfter === failedBefore + 1);
  settings.setSetting('backup_encrypt', 'false');

  section('7 - retention: newest N days + newest file of the newest M weeks');

  settings.setSetting('backup_retention_daily', '1');
  settings.setSetting('backup_retention_weekly', '1');

  const fakeFiles = [];
  for (const daysAgo of [1, 2, 8, 20]) {
    const name = `pos-${localStamp(daysAgo)}.db`;
    fs.writeFileSync(path.join(backupDir, name), 'not checked by retention');
    fakeFiles.push(name);
  }
  const fakeEnc = `pos-${localStamp(8)}.db.enc`;
  fs.writeFileSync(path.join(backupDir, fakeEnc), 'not checked by retention');
  fakeFiles.push(fakeEnc);

  const fresh = backup.runLocalBackup();
  check('running a backup keeps the new file', fs.existsSync(fresh));
  for (const name of fakeFiles) {
    check(`old backup ${name} was pruned`, !fs.existsSync(path.join(backupDir, name)));
  }
  check(
    'a file that does not match the pos-*.db pattern is untouched',
    (() => {
      const keep = path.join(backupDir, 'notes.txt');
      fs.writeFileSync(keep, 'keep me');
      backup.runLocalBackup();
      const alive = fs.existsSync(keep);
      fs.unlinkSync(keep);
      return alive;
    })(),
  );

  settings.setSetting('backup_retention_daily', '7');
  settings.setSetting('backup_retention_weekly', '4');

  section('8 - restore round-trip + corrupt file refusal');

  settings.setSetting('sentinel_before_restore', 'value-A');
  const restoreSource = backup.runLocalBackup();
  settings.setSetting('sentinel_before_restore', 'value-B');
  check('the live value changed after the backup', settings.getSetting('sentinel_before_restore') === 'value-B');

  const restored = await backup.restoreBackup(restoreSource);
  check('restore reports success', restored.ok === true, restored.message);
  db = getDb();
  check(
    'restore brought the backed-up value back',
    settings.getSetting('sentinel_before_restore') === 'value-A',
  );
  const safetyDir = path.join(path.dirname(process.env.POS_DB_PATH), 'pre-restore-backups');
  const safetyFiles = fs.existsSync(safetyDir) ? fs.readdirSync(safetyDir).filter((f) => f.endsWith('.db')) : [];
  check('a pre-restore safety copy was created', safetyFiles.length > 0, String(safetyFiles.length));
  check(
    'the safety copy is a valid SQLite database',
    safetyFiles.length > 0 && isSqlite(path.join(safetyDir, safetyFiles[0])),
  );

  const corrupt = path.join(tmpDir, 'corrupt.db');
  fs.writeFileSync(
    corrupt,
    Buffer.concat([Buffer.from('SQLite format 3\u0000', 'utf8'), Buffer.alloc(512, 7)]),
  );
  const bad = await backup.restoreBackup(corrupt);
  check('a corrupt file is refused', bad.ok === false, bad.message);

  const missing = await backup.restoreBackup(path.join(tmpDir, 'does-not-exist.db'));
  check('a missing file is refused', missing.ok === false, missing.message);

  section('9 - scheduler start/stop');

  settings.setSetting('backup_enabled', 'false');
  const startErr = throws(() => backup.startBackupScheduler());
  check('starting the scheduler while disabled does not throw', startErr === null, startErr ?? '');
  const stopErr = throws(() => backup.stopBackupScheduler());
  check('stopping the scheduler does not throw', stopErr === null, stopErr ?? '');
  settings.setSetting('backup_enabled', 'true');
  const armed = throws(() => backup.startBackupScheduler());
  check('starting the scheduler while enabled does not throw', armed === null, armed ?? '');
  backup.stopBackupScheduler();

  section('10 - migration 098 upgrades a populated settings table');

  const upgradeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-backup-upgrade-'));
  const upgradeDb = new DatabaseSync(path.join(upgradeDir, 'pre098.db'));
  upgradeDb.exec(`
    CREATE TABLE settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE admin_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    INSERT INTO settings (key, value) VALUES ('backup_enabled', 'false');
    INSERT INTO settings (key, value) VALUES ('backup_time', '23:59');
    INSERT INTO settings (key, value) VALUES ('currency_symbol', 'Rs');
    INSERT INTO admin_settings (key, value) VALUES ('backup_retention_days', '90');
  `);

  const migration = require('../migrations/098_auto_backup_settings.js');
  migration.up(upgradeDb);
  check(
    'the existing enabled flag is untouched',
    upgradeDb.prepare("SELECT value FROM settings WHERE key = 'backup_enabled'").get()?.value === 'false',
  );
  check(
    'the existing backup time is untouched',
    upgradeDb.prepare("SELECT value FROM settings WHERE key = 'backup_time'").get()?.value === '23:59',
  );
  check(
    'an unrelated setting survives',
    upgradeDb.prepare("SELECT value FROM settings WHERE key = 'currency_symbol'").get()?.value === 'Rs',
  );
  check(
    'the new retention keys were added (legacy 90 days preserved)',
    upgradeDb.prepare("SELECT value FROM settings WHERE key = 'backup_retention_daily'").get()?.value === '90' &&
      upgradeDb.prepare("SELECT value FROM settings WHERE key = 'backup_retention_weekly'").get()?.value === '4',
  );
  check(
    'cloud_enabled is NOT seeded (the folder fallback still works)',
    upgradeDb.prepare("SELECT value FROM settings WHERE key = 'backup_cloud_enabled'").get() === undefined,
  );
  migration.up(upgradeDb);
  check(
    'a second migration run is a no-op',
    upgradeDb.prepare("SELECT COUNT(*) AS c FROM settings WHERE key LIKE 'backup_%'").get().c === 6,
  );
  upgradeDb.close();

  section('11 - English/Urdu parity for the new backup text');

  const en = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'src/renderer/src/i18n/en.json'), 'utf8'));
  const ur = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'src/renderer/src/i18n/ur.json'), 'utf8'));
  const enBackup = Object.keys(en.backup || {}).sort();
  const urBackup = Object.keys(ur.backup || {}).sort();
  check('the backup section exists in both languages', enBackup.length > 0 && urBackup.length > 0);
  check(
    'both languages have the same backup keys',
    JSON.stringify(enBackup) === JSON.stringify(urBackup),
    `${enBackup.length} vs ${urBackup.length}`,
  );
  check(
    'every Urdu backup string is non-empty',
    urBackup.every((k) => typeof ur.backup[k] === 'string' && ur.backup[k].trim().length > 0),
  );
  for (const key of ['backupLast', 'backupNever', 'backupNext']) {
    check(`dashboard.${key} exists in English and Urdu`, !!en.dashboard?.[key] && !!ur.dashboard?.[key]);
  }

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All backup-health checks passed.');
  app.exit(0);
}

run().catch((error) => {
  console.error('Backup-health suite crashed:', error);
  app.exit(1);
});
