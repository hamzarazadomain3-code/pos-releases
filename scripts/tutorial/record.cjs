#!/usr/bin/env node
'use strict';
/**
 * Record the Rokar POS tutorial chapters.
 *
 * The real, built app (dist/main + dist/renderer) is driven with Playwright's
 * Electron driver against the tutorial demo database. A visual overlay is
 * injected into the renderer: a visible cursor, a click ripple, a green
 * highlight box around the element under discussion, a step-progress caption
 * bar, a key badge and a small watermark.
 *
 * VIDEO CAPTURE
 * Playwright's own `recordVideo` cannot be used with Electron on this machine:
 * enabling it attaches a second debugger to the renderer and the page then
 * stops responding (its URL stays empty and every evaluate times out — verified
 * with the mini-app and the real app, at every video size). So the frames are
 * grabbed in the MAIN process by `webContents.capturePage()` on a fixed
 * schedule (scripts/tutorial/app-main.cjs) and every frame is written with its
 * own timestamp. The raw video is then assembled with ffmpeg's concat demuxer
 * using those exact per-frame durations, so the video clock and the wall clock
 * agree frame for frame and every step's timestamp maps to a real video time.
 *
 * The recorder holds a black frame over the booting app and removes it at a
 * known moment: the first non-black frame is the anchor, so the raw video
 * starts exactly where the lesson starts (no black lead-in in the output).
 *
 * The app's UI stays in English for BOTH language versions; the Roman Urdu and
 * English captions are burned onto the finished videos later (compose.cjs), so
 * the raw footage carries only a language-neutral step counter.
 *
 * Usage:
 *   node scripts/tutorial/record.cjs --chapter 01
 *   node scripts/tutorial/record.cjs --all
 *   node scripts/tutorial/record.cjs --smoke          (login + dashboard)
 *
 * Output (outside the repository):
 *   E:\temp\tutorial\out\chapters\NN-name.raw.mp4
 *   E:\temp\tutorial\out\chapters\NN-name.timeline.json
 *   E:\temp\tutorial\out\chapters\NN-name.still.png
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const TUTORIAL_ROOT = path.resolve(process.env.ROKAR_TUTORIAL_ROOT || 'E:\\temp\\tutorial');
const USERDATA_DIR = path.join(TUTORIAL_ROOT, 'userdata');
const DB_PATH = path.join(USERDATA_DIR, 'pos.db');
const OUT_DIR = path.join(TUTORIAL_ROOT, 'out');
const CHAPTER_OUT_DIR = path.join(OUT_DIR, 'chapters');
const FRAME_DIR = path.join(OUT_DIR, 'frames');
const CHAPTER_JSON_DIR = path.join(PROJECT_ROOT, 'scripts', 'tutorial', 'chapters');

const FFMPEG = require('ffmpeg-static');
const FFPROBE = require('ffprobe-static').path;
const ELECTRON_EXE = require('electron');

const VIDEO_SIZE = { width: 1920, height: 1080 };
const SLOWMO = Number(process.env.TUTORIAL_SLOWMO || 350);
const CAPTURE_INTERVAL_MS = Number(process.env.TUTORIAL_CAPTURE_MS || 90);
const OWNER_USER = 'admin';
const OWNER_PASSWORD = 'Demo@1234';
const ANCHOR_LEAD_IN_MS = 1200;

// ── command line ─────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const out = { chapter: null, all: false, smoke: false, reseed: true, slowmo: SLOWMO };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--chapter') out.chapter = argv[++i];
    else if (a === '--all') out.all = true;
    else if (a === '--smoke') out.smoke = true;
    else if (a === '--no-reseed') out.reseed = false;
    else if (a === '--slowmo') out.slowmo = Number(argv[++i]);
  }
  return out;
}

// ── ffmpeg / ffprobe helpers ────────────────────────────────────────────────
function run(cmd, args, label) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (res.error) throw new Error(`${label}: ${res.error.message}`);
  if (res.status !== 0) {
    throw new Error(`${label} failed (exit ${res.status}):\n${(res.stderr || '').slice(-4000)}`);
  }
  return res;
}

function probeDuration(file) {
  const res = spawnSync(
    FFPROBE,
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', file],
    { encoding: 'utf8' },
  );
  return Number((res.stdout || '').trim());
}

function probeStream(file) {
  const res = spawnSync(
    FFPROBE,
    ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,r_frame_rate', '-of', 'json', file],
    { encoding: 'utf8' },
  );
  try {
    return JSON.parse(res.stdout || '{}');
  } catch {
    return {};
  }
}

/**
 * Assemble the captured frames into an exact-length video.
 *
 * The concat demuxer honours the per-frame `duration` directives, so the video
 * clock is the capture clock. The frames before the anchor (the black lead-in)
 * are skipped, so the video starts exactly where the lesson starts.
 */
function assembleVideo(frames, anchorIndex, outFile) {
  const listFile = path.join(FRAME_DIR, 'frames.txt');
  const framePath = (idx) => path.join(FRAME_DIR, `f_${String(idx).padStart(6, '0')}.jpg`).split(path.sep).join('/');
  const lines = [];
  for (let i = anchorIndex; i < frames.length; i += 1) {
    const f = frames[i];
    const next = frames[i + 1];
    const duration = next ? Math.max(0.02, (next.t - f.t) / 1000) : 0.09;
    lines.push(`file '${framePath(f.idx)}'`);
    lines.push(`duration ${duration.toFixed(4)}`);
  }
  // The concat demuxer needs the last file repeated to give it a duration.
  const last = frames[frames.length - 1];
  lines.push(`file '${framePath(last.idx)}'`);
  fs.writeFileSync(listFile, lines.join('\n') + '\n');

  run(
    FFMPEG,
    [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listFile,
      '-vf',
      `scale=${VIDEO_SIZE.width}:${VIDEO_SIZE.height}:force_original_aspect_ratio=decrease,pad=${VIDEO_SIZE.width}:${VIDEO_SIZE.height}:(ow-iw)/2:(oh-ih)/2:color=black,fps=30,format=yuv420p`,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-an',
      outFile,
    ],
    'ffmpeg (assemble)',
  );
}

// ── the injected overlay ─────────────────────────────────────────────────────
const OVERLAY_CSS = `
#tut-layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; font-family: "Segoe UI", Arial, sans-serif; }
#tut-black { position: fixed; inset: 0; background: #000; display: block; }
#tut-hl { position: fixed; display: none; border: 3px solid #16a34a; border-radius: 10px; box-shadow: 0 0 0 4px rgba(22,163,74,.22); transition: all .12s ease-out; }
#tut-cursor { position: fixed; width: 26px; height: 26px; margin: -13px 0 0 -13px; border-radius: 50%; background: rgba(255,255,255,.22); border: 3px solid #ef4444; box-shadow: 0 2px 10px rgba(0,0,0,.65); }
#tut-ripple { position: fixed; width: 24px; height: 24px; margin: -12px 0 0 -12px; border-radius: 50%; border: 3px solid #ef4444; opacity: 0; }
#tut-ripple.go { animation: tut-ripple .7s ease-out; }
@keyframes tut-ripple { from { opacity: .95; transform: scale(.4); } to { opacity: 0; transform: scale(3.4); } }
#tut-caption { position: fixed; left: 50%; transform: translateX(-50%); bottom: 26px; min-width: 340px; text-align: center; background: rgba(10,14,22,.82); color: #fff; border-radius: 12px; padding: 10px 26px 12px; font-size: 20px; letter-spacing: .4px; }
#tut-caption i { display: block; height: 4px; margin-top: 8px; border-radius: 3px; background: #ef4444; width: 0%; }
#tut-key { position: fixed; right: 70px; bottom: 130px; background: rgba(250,204,21,.96); color: #111827; font-weight: 700; font-size: 30px; padding: 10px 22px; border-radius: 12px; display: none; box-shadow: 0 6px 18px rgba(0,0,0,.45); }
#tut-wm { position: fixed; top: 16px; right: 26px; background: rgba(10,14,22,.55); color: rgba(255,255,255,.9); padding: 6px 14px; border-radius: 8px; font-size: 17px; }
/* The app switches its MOBILE sidebar backdrop on at every window width, so an
   open menu dims + blurs the whole screen and swallows the menu clicks (the
   backdrop sits above the sidebar, whose z-index is "auto"). The tutorial
   records the desktop layout, so the backdrop is hidden for the capture only -
   the application itself is not modified. */
.sidebar-overlay { display: none !important; }
/* The support-recovery card prints the Device ID of the installation.  It is
   not a credential, but it is an identifier that does not belong in a public
   video, so it is blacked out for the capture only. */
.recovery-device-id { color: transparent !important; background: repeating-linear-gradient(45deg, #cbd5e1 0 6px, #94a3b8 6px 12px); border-radius: 4px; user-select: none; }
`;

const OVERLAY_INIT = `
(() => {
  const CSS = ${JSON.stringify(OVERLAY_CSS)};
  let hlSelector = null;
  let keyTimer = null;

  function mount() {
    if (document.getElementById('tut-layer')) return;
    const host = document.documentElement;
    if (!host) { setTimeout(mount, 0); return; }
    const style = document.createElement('style');
    style.id = 'tut-style';
    style.textContent = CSS;
    host.appendChild(style);
    const root = document.createElement('div');
    root.id = 'tut-layer';
    root.innerHTML = [
      '<div id="tut-black"></div>',
      '<div id="tut-hl"></div>',
      '<div id="tut-cursor"></div>',
      '<div id="tut-ripple"></div>',
      '<div id="tut-caption"><span id="tut-step">STEP 1 / 1</span><i id="tut-bar"></i></div>',
      '<div id="tut-key"></div>',
      '<div id="tut-wm">Rokar POS Tutorial</div>',
    ].join('');
    host.appendChild(root);
    setInterval(updateHl, 120);
    window.addEventListener('scroll', updateHl, true);
    window.addEventListener('resize', updateHl);
  }

  function updateHl() {
    const box = document.getElementById('tut-hl');
    if (!box) return;
    if (!hlSelector) { box.style.display = 'none'; return; }
    let el = null;
    try { el = document.querySelector(hlSelector); } catch (e) { el = null; }
    if (!el) { box.style.display = 'none'; return; }
    const r = el.getBoundingClientRect();
    if (r.width <= 0 && r.height <= 0) { box.style.display = 'none'; return; }
    box.style.display = 'block';
    box.style.left = (r.left - 6) + 'px';
    box.style.top = (r.top - 6) + 'px';
    box.style.width = (r.width + 12) + 'px';
    box.style.height = (r.height + 12) + 'px';
  }

  window.__tut = {
    black(on) {
      const b = document.getElementById('tut-black');
      if (b) b.style.display = on ? 'block' : 'none';
    },
    caption(text, pct) {
      const s = document.getElementById('tut-step');
      const b = document.getElementById('tut-bar');
      if (s) s.textContent = text;
      if (b) b.style.width = Math.max(0, Math.min(100, pct)) + '%';
    },
    move(x, y) {
      const c = document.getElementById('tut-cursor');
      if (c) { c.style.left = x + 'px'; c.style.top = y + 'px'; }
    },
    click(x, y) {
      const r = document.getElementById('tut-ripple');
      if (!r) return;
      r.style.left = x + 'px';
      r.style.top = y + 'px';
      r.classList.remove('go');
      void r.offsetWidth;
      r.classList.add('go');
    },
    highlight(sel) {
      hlSelector = sel || null;
      updateHl();
    },
    key(text) {
      const k = document.getElementById('tut-key');
      if (!k) return;
      k.textContent = text;
      k.style.display = 'block';
      if (keyTimer) clearTimeout(keyTimer);
      keyTimer = setTimeout(() => { k.style.display = 'none'; }, 1700);
    },
    watermark(text) {
      const w = document.getElementById('tut-wm');
      if (w && text) w.textContent = text;
    },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  }
  mount();
})();
`;

// ── chapter files ────────────────────────────────────────────────────────────
function listChapters() {
  if (!fs.existsSync(CHAPTER_JSON_DIR)) return [];
  return fs
    .readdirSync(CHAPTER_JSON_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort();
}

function pickChapterFiles(args) {
  if (args.smoke) return [];
  if (args.all) return listChapters();
  if (args.chapter) {
    const all = listChapters();
    const hit = all.filter((f) => f.startsWith(args.chapter));
    if (!hit.length) throw new Error(`no chapter file starts with "${args.chapter}"`);
    return hit;
  }
  throw new Error('pass --chapter NN, --all or --smoke');
}

// ── seeding ──────────────────────────────────────────────────────────────────
function reseed() {
  const script = path.join(PROJECT_ROOT, 'scripts', 'tutorial', 'seed_demo.cjs');
  console.log('   reseeding the demo database…');
  // The output goes to a FILE, not a pipe: the app spawns a WhatsApp helper
  // process that inherits the standard handles, and spawnSync would then wait
  // for that pipe to close long after Electron itself had exited.
  const logFile = path.join(OUT_DIR, 'seed.log');
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const fd = fs.openSync(logFile, 'w');
  let res;
  try {
    res = spawnSync(ELECTRON_EXE, [script], {
      cwd: PROJECT_ROOT,
      stdio: ['ignore', fd, fd],
      timeout: 180000,
      windowsHide: true,
    });
  } finally {
    fs.closeSync(fd);
  }
  const text = fs.readFileSync(logFile, 'utf8');
  if (!/tutorial seed OK/.test(text)) {
    console.error(text.slice(-4000));
    throw new Error(`the demo seed failed (exit ${res ? res.status : '?'})`);
  }
}

// ── the step engine ──────────────────────────────────────────────────────────
function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function signIn(page) {
  const box = page.locator('.lock-box').last();
  await box.locator('input[placeholder="Username"]').waitFor({ state: 'visible', timeout: 40000 });
  await box.locator('input[placeholder="Username"]').fill(OWNER_USER);
  await box.locator('input[type="password"]').fill(OWNER_PASSWORD);
  await box.locator('button.btn-primary').click();
  await page.locator('.sidebar-nav').waitFor({ state: 'visible', timeout: 40000 });
  await page.waitForTimeout(1200);
}

/**
 * The app starts with the sidebar collapsed (icons only). The tutorial needs
 * the menu names readable, so the sidebar is opened with the app's own
 * collapse button.
 */
async function expandSidebar(page) {
  const open = await page.evaluate(() => {
    const sb = document.querySelector('.sidebar');
    return !!(sb && sb.classList.contains('open'));
  });
  if (open) return false;
  await page.locator('.sidebar-collapse-btn').click();
  await page.waitForTimeout(500);
  return true;
}

/**
 * Prepare the workspace after an automatic sign-in: open the menu and drop
 * the focus so the customer combobox does not sit open on the Billing screen.
 */
async function prepareWorkspace(page) {
  await expandSidebar(page);
  await page.evaluate(() => {
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  });
  await page.waitForTimeout(300);
}

/**
 * Close whatever modal is still open.
 *
 * A modal covers the whole screen, so a leftover one silently blocks the next
 * navigation (the menu button is "intercepted by .modal-overlay"). Escape
 * closes the normal modals; a mandatory decision dialog (showClose={false})
 * ignores Escape, so its Cancel button is pressed instead.
 */
async function closeAnyModal(page) {
  for (let i = 0; i < 4; i++) {
    if ((await page.locator('.modal-overlay').count()) === 0) return true;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(450);
  }
  const closers = page.locator(
    '.modal-overlay button:has-text("Cancel"), .modal-overlay .modal-close, .modal-overlay button[aria-label*="close" i]',
  );
  const n = await closers.count();
  for (let i = n - 1; i >= 0; i--) {
    if ((await page.locator('.modal-overlay').count()) === 0) break;
    await closers
      .nth(i)
      .click({ timeout: 2500 })
      .catch(() => {});
    await page.waitForTimeout(400);
  }
  const left = await page.locator('.modal-overlay').count();
  if (left > 0) console.log(`   (a modal is still open — ${left} overlay(s))`);
  return left === 0;
}

async function navTo(page, label) {
  // A modal can cover the menu, so make sure the screen is clear first.
  await closeAnyModal(page);
  const re = new RegExp(`^\\s*${escapeRe(label)}\\s*$`, 'i');
  const btn = page
    .locator('.sidebar-nav .nav-btn')
    .filter({ has: page.locator('.nav-label', { hasText: re }) })
    .first();
  await btn.waitFor({ state: 'visible', timeout: 20000 });
  await btn.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.__tut.highlight(''));
  const box = await btn.boundingBox();
  await btn.click();
  if (box) {
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.evaluate(([x, y]) => window.__tut.click(x, y), [x, y]);
  }
  await page.waitForTimeout(800);
}

/**
 * A short description of what the screen currently shows, so a failed step
 * says WHY it failed instead of only "selector not found".
 */
async function diagnose(page) {
  return page
    .evaluate(() => {
      const vis = (el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const boxes = Array.from(document.querySelectorAll('.lock-box')).filter(vis);
      const buttons = Array.from(document.querySelectorAll('button'))
        .filter(vis)
        .map((b) => (b.textContent || '').trim().replace(/\s+/g, ' '))
        .filter(Boolean)
        .slice(0, 24);
      const overlays = Array.from(document.querySelectorAll('.modal-overlay, .lock-overlay'))
        .filter(vis)
        .map((o) => o.className);
      return {
        lockBoxes: boxes.length,
        overlays,
        buttons,
        body: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 400),
      };
    })
    .catch(() => ({}));
}

async function highlightSelector(page, selector) {
  if (!selector) return null;
  try {
    const el = page.locator(selector).first();
    // The element may appear a moment later (a login screen after a sign-out,
    // a modal after a click), so WAIT for it instead of counting once.
    await el.waitFor({ state: 'visible', timeout: 20000 });
    await el.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
    await page.evaluate((sel) => window.__tut.highlight(sel), selector);
    return el;
  } catch {
    const info = await diagnose(page);
    console.log('   screen:', JSON.stringify(info));
    return null;
  }
}

/**
 * Click an element with a visible ripple.
 *
 * Playwright's own click is used (not a raw mouse event): it waits for the
 * element to be stable, visible and enabled and it verifies that the click
 * really reaches the element. A raw mouse click happily lands on whatever is
 * painted on top, which is how a sign-out click once ended up on the sidebar
 * backdrop instead of the button.
 */
async function clickWithRipple(page, locator) {
  const box = await locator.boundingBox();
  await locator.click();
  if (box) {
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.evaluate(([x, y]) => window.__tut.click(x, y), [x, y]);
  }
}

async function runStep(page, step, index, total) {
  const action = step.action || 'wait';
  const t0 = Date.now();
  await page.evaluate(
    ([i, n]) => window.__tut.caption('STEP ' + i + ' / ' + n, (i / n) * 100),
    [index, total],
  );

  if (step.watermark) {
    await page.evaluate((t) => window.__tut.watermark(t), step.watermark);
  }

  switch (action) {
    case 'nav': {
      await navTo(page, step.label || step.selector);
      break;
    }
    case 'click': {
      const el = await highlightSelector(page, step.selector);
      if (!el) throw new Error(`step ${index}: selector not found: ${step.selector}`);
      await clickWithRipple(page, el);
      break;
    }
    case 'type': {
      const el = await highlightSelector(page, step.selector);
      if (!el) throw new Error(`step ${index}: selector not found: ${step.selector}`);
      const box = await el.boundingBox();
      if (box) await page.mouse.move(box.x + 20, box.y + box.height / 2, { steps: 10 });
      await el.click();
      // A field that already holds a value must be emptied first, otherwise the
      // typed text is appended to it.
      if (step.clear) await el.fill('');
      await page.keyboard.type(String(step.text ?? ''), { delay: 38 });
      break;
    }
    case 'select': {
      const el = await highlightSelector(page, step.selector);
      if (!el) throw new Error(`step ${index}: selector not found: ${step.selector}`);
      const value = String(step.value ?? '');
      // A select is chosen by its visible label, which is what the owner reads.
      const options = await el.locator('option').allTextContents();
      const wanted = options.find((o) => o.trim() === value) || options.find((o) => o.trim().includes(value));
      if (!wanted) {
        throw new Error(`step ${index}: no option "${value}" (have: ${options.join(' | ')})`);
      }
      await el.selectOption({ label: wanted.trim() });
      break;
    }
    case 'key': {
      if (step.selector) await highlightSelector(page, step.selector);
      const label = step.key_label || step.key;
      await page.evaluate((k) => window.__tut.key(k), label);
      await page.keyboard.press(step.key);
      break;
    }
    case 'wait_for': {
      await page.locator(step.selector).first().waitFor({ state: 'visible', timeout: step.timeout || 25000 });
      break;
    }
    case 'scroll': {
      if (step.selector) {
        const el = page.locator(step.selector).first();
        await el.scrollIntoViewIfNeeded({ timeout: 8000 }).catch(() => {});
      } else {
        await page.mouse.wheel(0, step.dy || 600);
      }
      break;
    }
    case 'hover': {
      const el = await highlightSelector(page, step.selector);
      if (el) {
        const box = await el.boundingBox();
        if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
      }
      break;
    }
    case 'sidebar': {
      await expandSidebar(page);
      break;
    }
    case 'wait':
    default:
      break;
  }

  if (step.ready) {
    await page
      .waitForFunction(step.ready, null, { timeout: step.timeout || 25000 })
      .catch((e) => {
        throw new Error(`step ${index}: ready condition never became true (${step.ready}): ${e.message}`);
      });
  }

  const waitMs = Number(step.wait_ms || 0);
  if (waitMs > 0) await page.waitForTimeout(waitMs);

  const t1 = Date.now();
  return { t0, t1 };
}

// ── the session ──────────────────────────────────────────────────────────────
async function launch(args) {
  const { _electron: electron } = require('playwright');
  const electronApp = await electron.launch({
    executablePath: ELECTRON_EXE,
    args: [path.join(PROJECT_ROOT, 'scripts', 'tutorial', 'app-main.cjs')],
    cwd: PROJECT_ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      ROKAR_TUTORIAL_ROOT: TUTORIAL_ROOT,
      POS_DB_PATH: DB_PATH,
      POS_MIGRATIONS_DIR: path.join(PROJECT_ROOT, 'migrations'),
    },
    slowMo: args.slowmo,
    timeout: 90000,
  });

  const page = await electronApp.firstWindow({ timeout: 90000 });
  await page.waitForTimeout(800);

  // The window must be ON SCREEN (an off-screen window is treated as occluded
  // and Chromium throttles the lazy page imports, which silently leaves the
  // previous page on screen).
  await electronApp.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    if (!w) return null;
    w.setContentSize(1920, 1080);
    w.setPosition(0, 0);
    w.show();
    w.focus();
    return w.getContentSize();
  });
  await page.waitForTimeout(900);

  const size = await electronApp.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    return w ? { content: w.getContentSize(), bounds: w.getBounds() } : null;
  });

  // The overlay goes in first, black, so the very first captured frame is the
  // anchor and the app's own boot is never in the footage.
  await page.evaluate(OVERLAY_INIT);
  await page.waitForTimeout(250);

  return { electronApp, page, size };
}

async function startCapture(electronApp, dir) {
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  await electronApp.evaluate(
    async ({ }, opts) => await globalThis.__tutCapture.start(opts.dir, opts.interval),
    { dir, interval: CAPTURE_INTERVAL_MS },
  );
}

async function stopCapture(electronApp) {
  const report = await electronApp.evaluate(async ({ }) => {
    globalThis.__tutCapture.stop();
    // let the last capture settle
    await new Promise((r) => setTimeout(r, 400));
    return globalThis.__tutCapture.report();
  });
  return report.frames || [];
}

async function closeApp(electronApp, page) {
  await page.close().catch(() => {});
  await electronApp.close().catch(() => {});
  try {
    electronApp.process().kill();
  } catch {
    /* already gone */
  }
  await new Promise((r) => setTimeout(r, 500));
}

async function recordChapter(file, args) {
  const chapter = JSON.parse(fs.readFileSync(path.join(CHAPTER_JSON_DIR, file), 'utf8'));
  const id = chapter.id || path.basename(file, '.json');
  console.log(`\n=== recording ${id}: ${chapter.title || ''}`);

  if (args.reseed) reseed();
  fs.mkdirSync(CHAPTER_OUT_DIR, { recursive: true });

  const { electronApp, page, size } = await launch(args);
  console.log('   window:', JSON.stringify(size));

  await page.locator('.lock-box').last().waitFor({ state: 'visible', timeout: 60000 });
  await startCapture(electronApp, FRAME_DIR);
  await page.waitForTimeout(ANCHOR_LEAD_IN_MS);

  // Reveal the app: the first non-black frame is the video anchor.
  const anchorWall = Date.now();
  await page.evaluate(() => window.__tut.black(false));

  if (chapter.login !== false) {
    await signIn(page);
    await prepareWorkspace(page);
  }

  const steps = chapter.steps || [];
  const timelineSteps = [];
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    const { t0, t1 } = await runStep(page, step, i + 1, steps.length);
    timelineSteps.push({
      index: i + 1,
      action: step.action || 'wait',
      selector: step.selector || null,
      label: step.label || null,
      key: step.key || null,
      text: step.text || null,
      wall_start: t0,
      wall_end: t1,
      offset_start: (t0 - anchorWall) / 1000,
      offset_end: (t1 - anchorWall) / 1000,
      duration: (t1 - t0) / 1000,
      caption_en: step.caption_en || '',
      caption_roman_urdu: step.caption_roman_urdu || '',
      narration_en: step.narration_en || '',
      narration_ur: step.narration_ur || '',
    });
    console.log(
      `   step ${i + 1}/${steps.length} ${step.action || 'wait'} ` +
        `${step.selector || step.label || step.key || ''} (${((t1 - t0) / 1000).toFixed(1)}s)`,
    );
  }

  const frames = await stopCapture(electronApp);
  await closeApp(electronApp, page);

  if (!frames.length) throw new Error('no frames were captured');
  const anchorIndex = frames.findIndex((f) => !f.black);
  if (anchorIndex < 0) throw new Error('no non-black frame was captured (the anchor is missing)');
  const anchorFrame = frames[anchorIndex];
  const fps = frames.length > 1 ? (frames.length - 1) / ((frames[frames.length - 1].t - frames[0].t) / 1000) : 0;

  const rawMp4 = path.join(CHAPTER_OUT_DIR, `${id}.raw.mp4`);
  assembleVideo(frames, anchorIndex, rawMp4);

  for (const s of timelineSteps) {
    s.t_start = Number(((s.wall_start - anchorFrame.t) / 1000).toFixed(3));
    s.t_end = Number(((s.wall_end - anchorFrame.t) / 1000).toFixed(3));
  }

  const duration = probeDuration(rawMp4);
  const streams = probeStream(rawMp4);
  const timeline = {
    id,
    title: chapter.title || '',
    chapter_number: chapter.chapter_number || null,
    recorded_at: new Date().toISOString(),
    video: path.basename(rawMp4),
    video_duration: Number(duration.toFixed(3)),
    anchor: { frame_index: anchorIndex, wall_ms: anchorFrame.t, revealed_at: anchorWall },
    capture: { frames: frames.length, fps: Number(fps.toFixed(2)), interval_ms: CAPTURE_INTERVAL_MS },
    window: size,
    streams,
    steps: timelineSteps,
  };
  fs.writeFileSync(path.join(CHAPTER_OUT_DIR, `${id}.timeline.json`), JSON.stringify(timeline, null, 2));

  // The still is taken from the middle of the chapter, where the lesson is
  // actually showing something, and not from the first frame.
  const stillAt = Math.min(Math.max(2.0, duration * 0.55), Math.max(2.0, duration - 1.0));
  run(
    FFMPEG,
    ['-y', '-ss', String(stillAt), '-i', rawMp4, '-frames:v', '1', path.join(CHAPTER_OUT_DIR, `${id}.still.png`)],
    'ffmpeg (still)',
  );

  console.log(
    `   saved ${path.basename(rawMp4)} — ${duration.toFixed(1)}s, ${frames.length} frames @ ${fps.toFixed(1)} fps, ` +
      `${streams.streams && streams.streams[0] ? streams.streams[0].width + 'x' + streams.streams[0].height : '?'}`,
  );
  return timeline;
}

// ── the smoke test (login + dashboard) ───────────────────────────────────────
async function smoke(args) {
  console.log('\n=== smoke recording (login + dashboard)');
  if (args.reseed) reseed();
  fs.mkdirSync(CHAPTER_OUT_DIR, { recursive: true });

  const { electronApp, page, size } = await launch(args);
  console.log('   window:', JSON.stringify(size));
  await page.locator('.lock-box').last().waitFor({ state: 'visible', timeout: 60000 });
  await startCapture(electronApp, FRAME_DIR);
  await page.waitForTimeout(ANCHOR_LEAD_IN_MS);
  const anchorWall = Date.now();
  await page.evaluate(() => window.__tut.black(false));

  const steps = [
    { action: 'wait', wait_ms: 1200 },
    { action: 'type', selector: '.lock-box input[placeholder="Username"]', text: OWNER_USER, wait_ms: 900 },
    { action: 'type', selector: '.lock-box input[type="password"]', text: OWNER_PASSWORD, wait_ms: 900 },
    { action: 'click', selector: '.lock-box button.btn-primary', wait_ms: 3000 },
    { action: 'nav', label: 'Dashboard', wait_ms: 3000 },
  ];
  const timelineSteps = [];
  for (let i = 0; i < steps.length; i += 1) {
    const { t0, t1 } = await runStep(page, steps[i], i + 1, steps.length);
    timelineSteps.push({
      index: i + 1,
      action: steps[i].action,
      wall_start: t0,
      wall_end: t1,
      offset_start: (t0 - anchorWall) / 1000,
      offset_end: (t1 - anchorWall) / 1000,
    });
  }

  const frames = await stopCapture(electronApp);
  await closeApp(electronApp, page);
  if (!frames.length) throw new Error('no frames were captured');
  const anchorIndex = frames.findIndex((f) => !f.black);
  if (anchorIndex < 0) throw new Error('no non-black frame was captured');
  const anchorFrame = frames[anchorIndex];
  const fps = frames.length > 1 ? (frames.length - 1) / ((frames[frames.length - 1].t - frames[0].t) / 1000) : 0;

  const mp4 = path.join(CHAPTER_OUT_DIR, 'smoke.raw.mp4');
  assembleVideo(frames, anchorIndex, mp4);
  for (const s of timelineSteps) {
    s.t_start = Number(((s.wall_start - anchorFrame.t) / 1000).toFixed(3));
    s.t_end = Number(((s.wall_end - anchorFrame.t) / 1000).toFixed(3));
  }
  const duration = probeDuration(mp4);
  const streams = probeStream(mp4);
  fs.writeFileSync(
    path.join(CHAPTER_OUT_DIR, 'smoke.timeline.json'),
    JSON.stringify(
      {
        id: 'smoke',
        video: path.basename(mp4),
        video_duration: Number(duration.toFixed(3)),
        anchor: { frame_index: anchorIndex, wall_ms: anchorFrame.t },
        capture: { frames: frames.length, fps: Number(fps.toFixed(2)) },
        streams,
        steps: timelineSteps,
      },
      null,
      2,
    ),
  );
  console.log(`   smoke saved: ${mp4} — ${duration.toFixed(1)}s, ${frames.length} frames @ ${fps.toFixed(1)} fps`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(DB_PATH)) {
    throw new Error(`the demo database is missing (${DB_PATH}) — run "npm run tutorial:seed" first`);
  }
  if (args.smoke) {
    await smoke(args);
    return;
  }
  const files = pickChapterFiles(args);
  for (const f of files) {
    await recordChapter(f, args);
  }
  console.log('\nrecording finished');
}

main().catch((err) => {
  console.error('recording FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
