'use strict';
/**
 * Electron entry point for the tutorial RECORDER.
 *
 * The app's own main process (`dist/main/main.js`) is loaded unchanged — this
 * wrapper only redirects the Electron userData folder at the demo sandbox and
 * points the database at the tutorial copy, so the recording can never read or
 * write a real shop's data.
 *
 * Why a wrapper at all:
 *  - `app.getAppPath()` is overridden to the project root, so the migration
 *    folder and the renderer path resolve exactly as they do for `electron .`.
 *  - `app.setPath('userData', …)` moves the whole Electron profile (logs,
 *    Chromium cache, WhatsApp session) into the tutorial sandbox. The live
 *    profile in %APPDATA%\pos-app is never opened.
 *  - `POS_DB_PATH` / `POS_MIGRATIONS_DIR` point the services at the demo
 *    database and the repository's migration folder.
 *
 * It also owns the FRAME CAPTURE. Playwright's own `recordVideo` cannot be used
 * with Electron here: enabling it attaches a second debugger to the renderer
 * and the page then stops responding (the frame URL stays empty and every
 * evaluate times out). So the frames are grabbed in the main process with
 * `webContents.capturePage()` on a fixed schedule, and every frame is written
 * out with its own timestamp. The recorder turns those into an exact-length
 * video with ffmpeg's concat demuxer.
 *
 * Launched by scripts/tutorial/record.cjs through Playwright's Electron driver.
 */

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const TUTORIAL_ROOT = path.resolve(process.env.ROKAR_TUTORIAL_ROOT || 'E:\\temp\\tutorial');
const USERDATA_DIR = path.join(TUTORIAL_ROOT, 'userdata');

function assertSandbox(target) {
  const resolved = path.resolve(target);
  const rel = path.relative(path.resolve(TUTORIAL_ROOT), resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`refusing to use ${resolved} — outside the tutorial sandbox ${TUTORIAL_ROOT}`);
  }
  const low = resolved.toLowerCase();
  if (low.includes('db-copy') || low.includes('roaming')) {
    throw new Error(`refusing to use ${resolved} — that path looks like a REAL shop's data`);
  }
  return resolved;
}

// 1920x1080 must be 1920x1080 PIXELS. The machine runs at 150% scaling, so
// without this the captured frames would be 2880x1622.
app.commandLine.appendSwitch('force-device-scale-factor', '1');

app.getAppPath = () => PROJECT_ROOT;
assertSandbox(USERDATA_DIR);
app.setPath('userData', USERDATA_DIR);

process.env.POS_DB_PATH = process.env.POS_DB_PATH || path.join(USERDATA_DIR, 'pos.db');
process.env.POS_MIGRATIONS_DIR = process.env.POS_MIGRATIONS_DIR || path.join(PROJECT_ROOT, 'migrations');
process.env.NODE_ENV = process.env.NODE_ENV || 'production';

// ── the frame capture service ────────────────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** True when the frame is (almost) completely black — the recorder's anchor. */
function isBlackish(img) {
  try {
    const bmp = img.toBitmap(); // BGRA
    let sum = 0;
    let n = 0;
    for (let i = 0; i < bmp.length; i += 4 * 97) {
      sum += bmp[i] + bmp[i + 1] + bmp[i + 2];
      n += 3;
    }
    return n > 0 && sum / n < 14;
  } catch {
    return false;
  }
}

const capture = {
  running: false,
  dir: null,
  interval: 80,
  index: 0,
  frames: [],

  async start(dir, interval) {
    this.stop();
    this.dir = dir;
    this.interval = Math.max(30, Number(interval) || 80);
    this.index = 0;
    this.frames = [];
    fs.mkdirSync(this.dir, { recursive: true });
    this.running = true;
    this.loop();
    return true;
  },

  async loop() {
    const w = BrowserWindow.getAllWindows()[0];
    if (!w) return;
    let next = Date.now();
    while (this.running) {
      const started = Date.now();
      try {
        const img = await w.webContents.capturePage();
        const file = path.join(this.dir, `f_${String(this.index).padStart(6, '0')}.jpg`);
        fs.writeFileSync(file, img.toJPEG(88));
        this.frames.push({ idx: this.index, t: started, black: isBlackish(img) });
        this.index += 1;
      } catch {
        /* a frame can fail while the window is repainting — skip it */
      }
      next += this.interval;
      const wait = next - Date.now();
      if (wait > 0) await sleep(wait);
      else next = Date.now();
    }
  },

  stop() {
    this.running = false;
    return this.frames.length;
  },

  /** The frame metadata the recorder needs to build the exact-length video. */
  report() {
    return { frames: this.frames, dir: this.dir };
  },
};

globalThis.__tutCapture = capture;

require(path.join(PROJECT_ROOT, 'dist', 'main', 'main.js'));
