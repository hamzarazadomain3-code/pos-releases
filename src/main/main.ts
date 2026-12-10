import { app, BrowserWindow, dialog, ipcMain, protocol, Menu, shell } from 'electron';
import path from 'path';
import { initDatabase } from './db';
import { registerIpcHandlers } from './ipc';
import { registerPrintProtocol, closeAllPrintWindows, hasUserFacingWindows, PRINT_SCHEME } from './services/printService';
import * as licensing from './services/licensing';
import { runBackup, startBackupScheduler, stopBackupScheduler, readSchedule } from './services/backup';
import { getAllSettings } from './services/settings';
import { getAllAdminSettings } from './services/admin';
import { closeLogger, initLogger, log, logError } from './logger';
import { initUpdater, checkForUpdates, stopUpdater } from './updater';
import { buildAppMenuTemplate, buildHelpMenuTemplate } from './appMenu';
import { openClientGuide } from './clientGuide';
import { TUTORIAL_VIDEOS_SITE_PAGE } from '../shared/clientGuide';
import { initWhatsAppGateway, shutdownWhatsAppGateway } from './whatsapp-gateway';
import { getInventoryReports } from './services/inventoryReports';
import { getAlertService } from './services/alertService';
import { expirePromotions } from './services/promotions';
import { ensureOtpTable } from './services/twoFactorAuth';
import { todayLocal } from './utils/timezone';

const isDev = process.env.NODE_ENV === 'development';

// The print-preview window cannot call window.print() (Electron does not
// implement Chromium's in-app print preview), so its Print button fetches
// posprint://print/<token> and the main process runs the real print pipeline.
// The scheme must be declared privileged before the app is ready.
protocol.registerSchemesAsPrivileged([
  {
    scheme: PRINT_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, bypassCSP: true },
  },
]);

function appIcon(): string | null {
  if (app.isPackaged) {
    const p = path.join(process.resourcesPath, 'icon.ico');
    return p;
  }
  return path.join(app.getAppPath(), 'build', 'icon.ico');
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 600,
    show: false,
    icon: appIcon() ?? undefined,
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  win.webContents.on('render-process-gone', (_e, details) => {
    logError('render-process-gone', new Error(`${details.reason}`));
  });
  win.webContents.on('unresponsive', () => {
    logError('window unresponsive', new Error('renderer unresponsive'));
  });

  win.on('closed', () => {
    // The print service keeps one hidden window alive on purpose (recreating it
    // per job breaks navigation on Electron 43). That window stops
    // `window-all-closed` from ever firing, so without this the process would
    // survive with no window and the database still open. A preview window left
    // open is user-facing, so the app stays up until that is closed too.
    if (!hasUserFacingWindows() && process.platform !== 'darwin') {
      app.quit();
    }
  });

  if (isDev) {
    win.loadURL('http://localhost:5173');
    win.webContents.openDevTools({ mode: 'detach' });
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
}

process.on('uncaughtException', (err) => {
  logError('uncaughtException', err);
});
process.on('unhandledRejection', (reason) => {
  logError('unhandledRejection', reason);
});
// Store interval IDs for cleanup
let dailySnapshotInterval: NodeJS.Timeout | null = null;
let hourlyAlertInterval: NodeJS.Timeout | null = null;
let isQuitting = false;

app.on('before-quit', (e) => {
  if (isQuitting) return;
  isQuitting = true;
  e.preventDefault();

  shutdownWhatsAppGateway()
    .catch(() => {})
    .finally(() => {
      stopUpdater();
      stopBackupScheduler();
      if (dailySnapshotInterval) clearInterval(dailySnapshotInterval);
      if (hourlyAlertInterval) clearInterval(hourlyAlertInterval);
      closeLogger();
      app.quit();
    });
});

app.whenReady().then(async () => {
  initLogger();
  log(`App ready. packaged=${app.isPackaged} version=${app.getVersion()}`);

  // The assistant's microphone. The app asks for the microphone only when the
  // user presses the mic button, and the recording never leaves the computer
  // (the app's own offline recogniser reads it). Every OTHER permission is
  // refused — the app needs no camera, no location and no notifications.
  try {
    const { session } = require('electron');
    session.defaultSession.setPermissionRequestHandler((_wc: unknown, permission: string, callback: (allow: boolean) => void) => {
      callback(permission === 'media');
    });
    session.defaultSession.setPermissionCheckHandler((_wc: unknown, permission: string) => permission === 'media');
  } catch (e) {
    logError('microphone permission', e);
  }

  // Kill orphan Chrome/Puppeteer processes from previous crashed/force-killed runs
  try {
    const { execSync } = require('node:child_process');
    const result = execSync('tasklist /fi "IMAGENAME eq chrome.exe" /fo csv /nh', { encoding: 'utf8', timeout: 3000 });
    const lines = result.trim().split('\n').filter((l: string) => l.includes('chrome.exe'));
    if (lines.length > 0) {
      log(`Cleaning ${lines.length} orphan Chrome processes from previous run`);
      execSync('taskkill /f /im chrome.exe', { stdio: 'pipe', timeout: 5000 });
    }
  } catch { /* no chrome processes found or kill failed — fine */ }

  try {
    await     initDatabase();
    log('Database initialized + migrations applied');
    ensureOtpTable();
    registerPrintProtocol();
      registerIpcHandlers();
      licensing.registerIpc();
    // Expire promotions at app start (idempotent, safe to run multiple times)
    try {
      const expired = expirePromotions();
      if (expired > 0) log(`Startup: expired ${expired} promotion(s)`);
    } catch (e) {
      logError('startup expirePromotions', e);
    }
  } catch (err) {
    logError('startup (db/ipc)', err);
    dialog.showErrorBox('Rokar POS — Startup Error', String(err));
    app.exit(1);
    return;
  }

  // Create window IMMEDIATELY — never block on network calls.
  createWindow();
  log('Window created');

  // License check runs in background AFTER window is visible (non-blocking).
  licensing.checkLicense()
    .then(() => log('License check passed'))
    .catch((e) => logError('license check', e));

  try {
    const adminSettings = getAllAdminSettings();
    const today = todayLocal();
    if (readSchedule().enabled && (!adminSettings.backup_last || !adminSettings.backup_last.startsWith(today))) {
      const res = runBackup();
      log(`Daily backup done${res.cloudOk ? (res.cloudPath ? ' + cloud copy' : ' (cloud not configured)') : ` + cloud FAILED: ${res.cloudError}`}`);
    }
  } catch (err) {
    logError('auto backup', err);
  }

  if (process.env.POS_SMOKE === '1') {
    try {
      const { runSmoke } = require(path.join(app.getAppPath(), 'scripts', 'smoke.js'));
      await runSmoke();
      console.log('SMOKE_PASS');
      app.exit(0);
    } catch (err) {
      console.log('FAIL=' + (err instanceof Error ? err.message : String(err)));
      app.exit(1);
    }
    return;
  }

  // WhatsApp gateway: lazy, non-blocking, fully independent of licensing.
  initWhatsAppGateway()
    .then((ok) => log(ok ? 'WhatsApp gateway initialized' : 'WhatsApp gateway unavailable'))
    .catch((err) => logError('whatsapp init', err));

   // Auto-update: background, non-blocking, fully independent of licensing.
  try {
    initUpdater();
    setTimeout(() => {
      checkForUpdates(false).catch(() => undefined);
    }, 10000);
    log('Updater initialized, background check scheduled');
  } catch (err) {
    logError('updater init', err);
  }

   // ── v1.8.0 Scheduler: daily snapshot + hourly alert checks ──
  scheduleDailySnapshot();
  scheduleHourlyAlerts();
  // ── v2.0.0 Time-based triggers ──
  scheduleTimeBasedTriggers();

  // ── Application Menu ──
  // ONE View menu — the same items in a dev build and a packaged build. The
  // template (and why its three reload-ish items are plain, accelerator-free
  // items instead of Electron roles) lives in ./appMenu.ts, where
  // `npm run test:keyboard` can assert it.
  const appWindow = (): Electron.BrowserWindow | undefined =>
    BrowserWindow.getAllWindows().find((w) => {
      if (w.isDestroyed() || w.webContents.isDestroyed()) return false;
      return !w.webContents.getURL().includes('devtools');
    });
  const menu = Menu.buildFromTemplate([
    buildAppMenuTemplate({
      reload: () => appWindow()?.webContents.reload(),
      forceReload: () => appWindow()?.webContents.reloadIgnoringCache(),
      toggleDevTools: () => appWindow()?.webContents.toggleDevTools(),
      supportRecovery: () => appWindow()?.webContents.send('open-support-recovery'),
    }),
    // Help -> Client Guide (PDF) + Tutorial Videos. The same guide the F1
    // dialog offers; the videos open the public page in the default browser.
    buildHelpMenuTemplate({
      openClientGuide: (language) => {
        void openClientGuide(language).then((result) => {
          if (result.ok) return;
          // The file is not on this machine (or the PDF reader refused it).
          // Say so in plain words instead of failing silently.
          dialog.showMessageBox({
            type: 'info',
            title: 'Client Guide',
            message: result.message,
            buttons: ['OK'],
          });
        });
      },
      openTutorialVideos: () => {
        void shell.openExternal(TUTORIAL_VIDEOS_SITE_PAGE);
      },
    }),
  ]);
  Menu.setApplicationMenu(menu);

  // IPC: Listen for renderer request to open Support Recovery (optional, for completeness)
  ipcMain.on('open-support-recovery', () => {
    appWindow()?.webContents.send('open-support-recovery');
  });


  app.on('activate', () => {
    // A leaked print/preview window used to keep getAllWindows() non-empty, which
    // permanently blocked the main window from being recreated. Clean them up first.
    closeAllPrintWindows();
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

ipcMain.handle('app:get-version', () => app.getVersion());
ipcMain.handle('app:getLogPath', () => require('./logger').getLogFilePath());
ipcMain.handle('app:quit', () => app.quit());
// The F1 dialog's "Client Guide (PDF)" link. The renderer sends the language
// it wants; the main process resolves 'auto' to the shop's own setting.
ipcMain.handle('guide:open', (_e, language?: 'auto' | 'en' | 'ro' | 'bi') =>
  openClientGuide(language ?? 'auto'),
);

// ── v1.8.0 Background Scheduler ──

function scheduleDailySnapshot(): void {
  const now = new Date();
  // Next midnight local time
  const nextMidnight = new Date(now);
  nextMidnight.setHours(24, 0, 0, 0);
  const delayMs = nextMidnight.getTime() - now.getTime();

  setTimeout(() => {
    runSnapshot();
    // Then repeat every 24h
    dailySnapshotInterval = setInterval(() => {
      runSnapshot();
    }, 24 * 60 * 60 * 1000);
  }, delayMs);
}

function runSnapshot(): void {
  try {
    const today = todayLocal();
    const result = getInventoryReports().createDailySnapshot(today);
    log(`Daily snapshot created: ${result.created} products on ${result.date}`);
  } catch (err) {
    logError('daily snapshot', err);
  }
}

function scheduleHourlyAlerts(): void {
  // Check alerts every hour
  const now = new Date();
  const nextHour = new Date(now);
  nextHour.setHours(nextHour.getHours() + 1, 0, 0, 0);
  const delayMs = nextHour.getTime() - now.getTime();

  setTimeout(() => {
    runAlertCheck();
    setInterval(() => {
      runAlertCheck();
    }, 60 * 60 * 1000);
  }, delayMs);
}

function runAlertCheck(): void {
  try {
    try {
      const expired = expirePromotions();
      if (expired > 0) log(`Alert check: expired ${expired} promotion(s)`);
    } catch (e) {
      logError('expirePromotions', e);
    }
    const adminSettings = getAllAdminSettings();
    const lowStockEnabled = adminSettings.low_stock_alert_enabled;
    if (lowStockEnabled === 'false' || lowStockEnabled === '0') return;
    const count = getAlertService().checkAndCreateAlerts();
    log(`Alert check complete: ${count} new alert(s)`);
  } catch (err) {
    logError('alert check', err);
  }
}

// ── v2.0.0 Time-Based Triggers ──

function scheduleTimeBasedTriggers(): void {
  const adminSettings = getAllAdminSettings();
  const udhaarTime = adminSettings.udhaar_reminder_time || '7:00';
  const reportTime = adminSettings.daily_report_time || '22:00';
  const [udhaarH, udhaarM] = udhaarTime.split(':').map(Number);
  const [reportH, reportM] = reportTime.split(':').map(Number);

  if (adminSettings.udhaar_reminder_enabled !== 'false' && adminSettings.udhaar_reminder_enabled !== '0') {
    scheduleDailyAt(udhaarH || 7, udhaarM || 0, runUdhaarReminder);
  }
  if (adminSettings.expiry_alert_enabled !== 'false' && adminSettings.expiry_alert_enabled !== '0') {
    scheduleDailyAt(18, 0, runExpiryAlert);
  }
  if (adminSettings.daily_report_time_enabled !== 'false' && adminSettings.daily_report_time_enabled !== '0') {
    scheduleDailyAt(reportH || 22, reportM || 0, runDailyReport);
  }
  // Daily promotion expiry check at midnight
  scheduleDailyAt(0, 5, () => {
    try {
      const expired = expirePromotions();
      if (expired > 0) log(`Daily promotion expiry: expired ${expired} promotion(s)`);
    } catch (e) {
      logError('daily expirePromotions', e);
    }
  });
  // Automatic backup scheduling (Phase D).
  // `startBackupScheduler()` owns the schedule entirely — it reads the
  // effective schedule (new settings, with the legacy admin keys as a
  // fallback), so there is exactly ONE timer for the daily backup.
  try {
    startBackupScheduler();
    const schedule = readSchedule();
    log(`Backup scheduler ${schedule.enabled ? 'armed' : 'off'} for ${schedule.time}`);
  } catch (e) {
    logError('backup scheduler', e);
  }
}

function scheduleDailyAt(hour: number, minute: number, fn: () => void): void {
  const now = new Date();
  const target = new Date(now);
  target.setHours(hour, minute, 0, 0);
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  const delayMs = target.getTime() - now.getTime();
  setTimeout(() => {
    fn();
    setInterval(fn, 24 * 60 * 60 * 1000);
  }, delayMs);
}

function runUdhaarReminder(): void {
  try {
    const { getDb } = require('./db');
    const db = getDb();
    const overdue = db.prepare(`
      SELECT c.name, c.balance, c.phone
      FROM customers c
      WHERE c.balance > 0
      ORDER BY c.balance DESC
      LIMIT 10
    `).all() as Array<{ name: string; balance: number; phone: string | null }>;
    if (overdue.length === 0) return;
    log(`Udhaar reminder: ${overdue.length} customers with outstanding balance`);
  } catch (err) {
    logError('udhaar reminder', err);
  }
}

function runExpiryAlert(): void {
  try {
    const count = getAlertService().checkExpiry();
    log(`Expiry alert check: ${count} product(s) expiring soon`);
  } catch (err) {
    logError('expiry alert', err);
  }
}

function runDailyReport(): void {
  try {
    const adminSettings = getAllAdminSettings();

    // WhatsApp reports
    if (adminSettings.report_send_whatsapp === 'true' || adminSettings.report_send_whatsapp === '1') {
      getAlertService().sendDailySalesSummary().then((res) => {
        log(`Daily sales summary (WhatsApp): ${res.message}`);
      }).catch((err: unknown) => logError('daily summary WhatsApp', err));
    }

    // Email reports
    if (adminSettings.report_send_email === 'true' || adminSettings.report_send_email === '1') {
      import('./services/emailService').then(({ sendDailySalesReportEmail }) => {
        sendDailySalesReportEmail().then((res) => {
          log(`Daily sales summary (Email): ${res.message}`);
        }).catch((err: unknown) => logError('daily summary email', err));
      }).catch((err: unknown) => logError('email service import', err));
    }

    // Always send alerts via WhatsApp if alerts are enabled
    if (adminSettings.whatsapp_alerts !== 'false' && adminSettings.whatsapp_alerts !== '0') {
      getAlertService().sendAlertsWhatsApp().then((res) => {
        if (res.sent > 0) log(`WhatsApp alerts sent: ${res.sent} ok, ${res.errors} errors`);
      }).catch((err: unknown) => logError('WhatsApp alerts', err));
    }
  } catch (err) {
    logError('daily report', err);
  }
}