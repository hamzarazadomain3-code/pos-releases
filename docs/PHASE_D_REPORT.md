# Phase D — Automatic Backup & Health — Report

**Status: DONE WITH GAPS** (all features implemented and service-tested; the gaps are listed
honestly in the "Gaps / not verified" section — no feature was silently skipped)

**Date:** 2026-12-02
**Commit:** `phase D: automatic backup, encryption, retention, restore safety and health banner`

---

## 1. What Phase D delivers

| Roadmap item | Delivered | Where |
| --- | --- | --- |
| `BackupSchedule` model | yes | `src/main/services/backup.ts` (`readSchedule()`), mirrored in `src/shared/types.ts` |
| Scheduler (one owner) | yes | `startBackupScheduler()` / `stopBackupScheduler()` in `backup.ts`; the old `main.ts` `scheduleDailyAt` backup block was replaced |
| Integrity check after each backup | yes | `integrityCheck()` (`PRAGMA integrity_check`) — a copy that is not `ok` is deleted and the run fails loudly |
| Optional AES-256-GCM encryption | yes | `encryptFile()` / `decryptFile()`, passphrase in the credential vault (`backup_passphrase`) |
| USB / second-drive mirror | yes | `backup_usb_path` — the final (possibly encrypted) file is copied there |
| Cloud mirror | yes | the existing `cloud_backup_folder` copy, now gated by `backup_cloud_enabled` (see D64) |
| Daily + weekly retention | yes | `cleanupRetention()` — union of the newest N days and the newest file of each of the newest M weeks |
| Dashboard banner | yes | `src/renderer/src/pages/Dashboard.tsx` — "last backup Xh ago", green under 48 h / red over, next run, and an owner-only **Backup Now** button |
| Admin/owner settings UI | yes | `src/renderer/src/pages/Settings.tsx` → Backup panel (enable, time, retention, encryption, passphrase, USB path, cloud mirror) |
| Restore flow | yes | confirm dialog → decrypt (if encrypted) → `integrity_check` → **pre-restore safety copy** → swap → re-run migrations |
| Audit log | yes | `backup_completed`, `backup_failed`, `backup_restored`, `backup_restore_failed` in `activity_log` |
| Migration | yes | `migrations/098_auto_backup_settings.js` (idempotent, non-destructive) |
| Tests | yes | `scripts/test_backupHealth.cjs` → `npm run test:backupHealth` (73 checks) |

---

## 2. Files changed (Phase D only)

**New**
- `migrations/098_auto_backup_settings.js`
- `scripts/test_backupHealth.cjs`
- `docs/PHASE_D_REPORT.md` (this file)

**Modified**
- `src/main/services/backup.ts` — schedule reader, integrity check, encryption, retention, USB mirror, scheduler, status, safe restore
- `src/main/services/secretVault.ts` — `backup_passphrase` as a vault key, `setSecretSetting()`, `clearSecretSetting()`
- `src/main/ipc.ts` — `backup:getSchedule|setSchedule|setPassphrase|clearPassphrase|getStatus|runNow`, restore dialog now accepts `.enc`, restore audit
- `src/main/main.ts` — one scheduler (`startBackupScheduler()`), startup catch-up respects `enabled`, `stopBackupScheduler()` on `before-quit`
- `src/preload/preload.ts` — the six new bridge methods
- `src/shared/types.ts` — `BackupSchedule`, the backup bridge types
- `src/renderer/src/pages/Dashboard.tsx` — health banner + owner-only **Backup Now**
- `src/renderer/src/pages/Settings.tsx` — the Automatic-backup panel
- `src/renderer/src/i18n/en.json`, `ur.json` — 25 new bilingual `backup.*` keys + 3 `dashboard.backup*` keys
- `cloud/src/crypto-shim.ts` — `createCipheriv` / `createDecipheriv` stubs + a default export, so the Worker bundle of the real `backup.ts` still builds
- `package.json` — `test:backupHealth`
- `docs/DECISIONS.md` — D60 … D69

**Deliberately NOT touched:** the user's uncommitted work in `cloud/**` (except the one shim file
Phase D needed), `src/main/services/auth.ts`, `src/shared/passwordPolicy.ts`,
`scripts/seed_demo.js`, `package-lock.json` and the untracked user scripts.

---

## 3. Decisions (D60 – D69 in `docs/DECISIONS.md`)

- **D60** — the new keys live in `settings`; `auto_backup_enabled` / `backup_time` stay as fallbacks.
- **D61** — daily retention defaults to the legacy 30 days (not 7) so an upgrade never prunes early.
- **D62** — AES-256-GCM, `iv(12) || ciphertext || tag(16)`, scrypt key, passphrase in the vault.
- **D63** — encryption without a passphrase **fails** the backup instead of writing plaintext.
- **D64** — encrypted backups are restorable from the same dialog (decrypt → validate → swap).
- **D65** — retention keeps the union of the daily and weekly windows; only `pos-*.db`/`.db.enc` are candidates.
- **D66** — restore creates a verified pre-restore safety copy and is audited; no app-version gate yet (gap).
- **D67** — one scheduler; every completed backup is audited once, inside `runBackup()`.
- **D68** — backup *status* is readable by any signed-in role; the schedule/passphrase/run/restore stay owner-only.
- **D69** — the banner is shop-wide; **Backup Now** is owner-only; backups are not branch-scoped.

---

## 4. Verification (what was actually run)

### 4.1 Typecheck / build / hygiene
| Check | Result |
| --- | --- |
| `npm run typecheck` (main + renderer) | **PASS** (exit 0) |
| `npm run build` (renderer + main) | **PASS** (exit 0) |
| packaged secret scan (`check:secrets:packaged`) | **PASS** — 516 packaged files clean |
| `npm run test:utf8` | **PASS** — 0 mojibake sequences, 0 U+FFFD |
| `npm run test:noSecrets` | **PASS** (15/15) |
| `git diff --check` on every Phase D file | **PASS** (no whitespace errors) |
| debug scan (`console.log` / `TODO` / `debugger` in the new code) | clean (only pre-existing `console.error` diagnostics in the service) |

### 4.2 Automated suites run in this phase (≈ 955 checks)
| Suite | Result |
| --- | --- |
| `test:backupHealth` (**new**) | **73/73** |
| `test:cloudShim` (Worker build with the new `backup.ts`) | 13/13 |
| `test:ipcError` | 38/38 |
| `test:security` (vault + password policy) | 24/24 |
| `test:shortcuts` | 49/49 |
| `test:shortcutAdmin` | 27/27 |
| `test:dashboardPeriod` | 11/11 |
| `test:reorder` / `test:reorderMath` | 56/56, 36/36 |
| `test:billingSmoke` (backup folder compatibility) | 46/46 |
| `test:holdresume` | 26/26 |
| `test:purchaseOrderHardening` | 60/60 |
| `test:keyboard` (real renderer) | 94/94 |
| `test:ui` (real renderer + screenshots) | 30/30 |
| `test:testdata` (calls `runLocalBackup()`) | 5/5 |
| `test:smartPo` | 16/16 |
| `test:alerts` (scheduler service) | 5/5 |
| `test:settingsbridge` | 16/16 |
| sidebar suites (11) + `test:layoutMode` | 315 checks, all green |

### 4.3 The new suite in detail — `npm run test:backupHealth` (73 checks)
Runs the **real** backup service against a throwaway database and covers:
1. migration 098 seeds the retention defaults and **does not** seed the legacy keys;
2. `readSchedule()` — legacy fallback, new-key precedence, time validation (`25:00` → `02:00`), retention clamps, cloud-folder fallback;
3. a local backup is a real SQLite file named `pos-YYYYMMDD-HHMMSS.db`, and `getBackupStatus()` reports a fresh timestamp + the next run;
4. encryption — no passphrase ⇒ the backup **fails loudly**; with a passphrase the file is not a plaintext SQLite file, decrypts correctly, passes `integrity_check`, and a wrong passphrase fails;
5. USB + cloud mirrors copy the final (encrypted) file, and the cloud mirror can be switched off;
6. the audit log records `backup_completed` and `backup_failed`;
7. retention prunes the old day/week buckets and never touches a file that is not `pos-*.db`/`.db.enc`;
8. restore — round-trip brings the data back, a corrupt file and a missing file are refused, and a pre-restore safety copy is created and is itself valid SQLite;
9. the scheduler starts and stops without throwing, enabled or disabled;
10. migration 098 upgrades a populated pre-098 database (existing keys untouched, legacy 90-day retention preserved, a second run is a no-op);
11. English/Urdu parity for every new `backup.*` and `dashboard.backup*` key.

### 4.4 Migrations on a COPY of a populated database
`npm run check:migrations` (copies `E:\antigravty\db-copy\pos-copy.db` to a temp file first):
- migration 098 applied in 118 ms, migrations 096/097 applied before it;
- **Integrity check: ok**; 216 events read back (207 sale, 6 return, 3 void), **0 sales without events**;
- **the original database was untouched** ("Done. Original DB untouched.").

### 4.5 Self-review of the diff
Re-read every changed file after the last edit. Checked and fixed during the review:
- a `??`/`>` precedence bug in the dashboard banner (it would have painted the banner red after the first hour);
- a Malayalam character that had slipped into the Urdu `dashboard.backupNever` string;
- a **double cloud copy** (`runLocalBackup` and `runBackup` both copied to the cloud folder);
- the startup catch-up backup ignoring the "automatic backup off" setting;
- `restoreBackup()` accepting a structurally damaged file (it only *opened* the file, it did not check `integrity_check`'s result);
- the restore leaving the live DB **closed** when the pre-restore safety copy failed (the safety copy now happens before `closeDb()`);
- `getBackupStatus()` throwing on a malformed `backup_last` timestamp;
- the Worker build breaking because `backup.ts` imports `crypto` as a default export the crypto shim did not have.

---

## 5. Gaps / not verified (honest list)

1. **No renderer test for the new UI.** The Settings → Backup panel and the dashboard banner button
   are covered by the typecheck and by the renderer's boot in `test:ui`, but no suite clicks the
   new controls. The service behaviour underneath is fully covered.
2. **The whole 122-script suite was not re-run.** A 20-suite battery (≈ 955 checks) was run,
   chosen to cover every module Phase D touches. The families **not** re-run here (the assistant
   suite, print/printPipeline, receipt/receiptdesigner, recovery, purchaseOrderUi, …) do not
   touch the backup code path, but they are not "verified in this phase".
3. **No fake-clock test of the scheduler firing.** The schedule reader, the next-run computation
   and scheduler start/stop are tested; no test waits for a real timer to fire at the configured
   time.
4. **Restore has no app-version / licence gate.** A backup written by a *newer* build is not
   explicitly refused (migrations only move forward). Logged as a gap (D66).
5. **Encryption loads the whole database into memory** (no streaming). Fine for a normal shop
   database; not designed for a multi-gigabyte file.
6. **The passphrase is not portable.** It is stored in the Windows key store (DPAPI), so on
   another PC it reads as empty and the owner must re-enter it before restoring an encrypted
   backup. The owner must keep the passphrase somewhere safe.
7. **The USB mirror has no retention of its own** — old copies on the second drive are never
   deleted (the folder can fill up).
8. **Service/IPC error strings are English-only** (the same convention as the rest of the app's
   service layer). The user-facing renderer messages are bilingual.
9. **No Phase D screenshot.** The `test:ui` screenshots from this run cover other screens; there
   is no captured image of the backup panel or the banner yet.
10. **The Worker shim's `createCipheriv` / `createDecipheriv` throw on purpose** — the Worker
    never runs a backup; they exist only so the real desktop `backup.ts` can be bundled.

---

## 6. Owner manual actions

1. **Test a restore by hand once** — Settings → Backup → *Restore Backup*, pick a `.db` (or `.db.enc`)
   file, confirm, and check the data. The dialog/confirm path is not automated.
2. If you want encrypted backups: set a passphrase in Settings → Backup, **write it down somewhere
   safe** (it cannot be recovered from another PC), and check that the file really is `*.db.enc`.
3. If you use a second drive, point the "Second drive / USB folder" at it and confirm the copy
   appears after the next backup.
4. If you use OneDrive/Google Drive, confirm the "Cloud sync folder" path — the cloud mirror keeps
   the old "mirror every backup" behaviour until you turn it off explicitly.
5. **Still outstanding from Phase A:** rotate the exposed credentials (GitHub token, licence-server
   key, `ROKAR_SUPPORT_KEY`, Cloudflare token, SMTP password, Vercel token) and log the linked
   WhatsApp devices out.
