#!/usr/bin/env node
/**
 * Build the three client guide PDFs (English, Roman English, Bilingual).
 *
 * The renderer is the repo's own bundled Chrome headless shell (the same one
 * the WhatsApp gateway ships), driven through the repo's Puppeteer.
 *
 * Spec coverage:
 *   - A4, 15 mm margins, printBackground
 *   - Cover with version, build date and the "Add support contact" line
 *   - Table of contents with internal page links AND real page numbers
 *     (the headless shell has no `target-counter()`, so the numbers are read
 *      back from the first render's named destinations and re-rendered)
 *   - A chapter title page per chapter
 *   - Numbered steps, each with its real screenshot and alt text
 *   - Tip / warning / expected-result boxes
 *   - Keyboard shortcut tables (keys resolved from the app's own registry)
 *   - Quick start page, per-chapter checklist, glossary, FAQ, screen index
 *   - Running header + footer with the page number
 *   - A bundled font embedded in the PDF (Liberation Sans, SIL OFL 1.1)
 *   - PDF metadata (title, author, subject, keywords, producer, dates)
 *   - A tagged PDF (real /Alt text on every screenshot)
 *   - Every PDF under 25 MB
 *
 * The HTML is written to a TEMP file (never into the repo) because the
 * document embeds the screenshots and the font.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const OUT_DIR = path.join(ROOT, 'docs', 'guide', 'dist');
const IMG_DIR = path.join(ROOT, 'docs', 'guide', 'img');
const FONT_DIR = path.join(ROOT, 'resources', 'fonts');
const PROOF_DIR = 'E:\\temp\\proof';
const TMP_DIR = path.join(os.tmpdir(), 'rokar-guide-pdf');

const APP_VERSION = require(path.join(ROOT, 'package.json')).version;
const BUILD_DATE = new Date().toISOString().slice(0, 10);

// Screenshots are captured at device-scale 2 (2732x1536). The guide prints them
// at 180 mm wide, so 1366 px is already ~193 dpi — the extra pixels only make
// the PDF bigger.
const SHOT_WIDTH = 1366;
const MAX_PDF_BYTES = 25 * 1024 * 1024;

// ── the bundled Chrome ───────────────────────────────────────────────────────
function findChrome() {
  const cache = path.join(ROOT, 'build', 'puppeteer-cache', 'chrome-headless-shell');
  if (fs.existsSync(cache)) {
    for (const dir of fs.readdirSync(cache)) {
      for (const sub of fs.readdirSync(path.join(cache, dir))) {
        const exe = path.join(cache, dir, sub, 'chrome-headless-shell.exe');
        if (fs.existsSync(exe)) return exe;
      }
    }
  }
  const home = process.env.USERPROFILE || os.homedir();
  const userCache = path.join(home, '.cache', 'puppeteer', 'chrome');
  if (fs.existsSync(userCache)) {
    for (const dir of fs.readdirSync(userCache)) {
      const exe = path.join(userCache, dir, 'chrome-win64', 'chrome.exe');
      if (fs.existsSync(exe)) return exe;
      const headless = path.join(userCache, dir, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
      if (fs.existsSync(headless)) return headless;
    }
  }
  return null;
}

const CHROME_PATH = findChrome();

// ── content ──────────────────────────────────────────────────────────────────
const outline = require(path.join(ROOT, 'docs/guide/outline.json'));
const en = require(path.join(ROOT, 'docs/guide/en.json'));
const ro = require(path.join(ROOT, 'docs/guide/ro.json'));
const manifest = require(path.join(IMG_DIR, 'manifest.json'));

// ── the shortcut registry (the ONE source of truth for every key) ───────────
const shortcutRegistry = (() => {
  const file = path.join(ROOT, 'src/shared/shortcuts.ts');
  const map = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*\{\s*id:\s*'([a-z_]+)'/);
    if (!m) continue;
    const id = m[1];
    const label = line.match(/label:\s*'([^']*)'/);
    const key = line.match(/defaultKey:\s*'([^']*)'/);
    const screens = line.match(/screens:\s*\[([^\]]*)\]/);
    const alt = line.match(/altKeys:\s*\[([^\]]*)\]/);
    const list = (raw) =>
      raw
        ? raw
            .split(',')
            .map((s) => s.trim().replace(/^'|'$/g, ''))
            .filter(Boolean)
        : [];
    map[id] = {
      id,
      label: label ? label[1] : id,
      defaultKey: key ? key[1] : '',
      altKeys: list(alt && alt[1]),
      screens: list(screens && screens[1]),
    };
  }
  return map;
})();

/** Resolve a {shortcut:id} placeholder to the real key of this build. */
function resolveShortcutText(text) {
  return String(text).replace(/\{shortcut:([a-z_]+)\}/g, (_, id) => {
    const entry = shortcutRegistry[id];
    return entry && entry.defaultKey ? entry.defaultKey : id;
  });
}

// ── screenshots ──────────────────────────────────────────────────────────────
const shots = manifest.shots.filter((s) => s.status === 'captured' && s.file);
const shotById = new Map(shots.map((s) => [s.id, s]));
const shotFiles = new Map(); // id -> absolute path of the scaled copy

// ── static copy per language ────────────────────────────────────────────────
const COPY = {
  en: {
    langName: 'English',
    langTag: 'English',
    toc: 'Table of Contents',
    tocNote: 'Every chapter title below is a link — click it to jump to that chapter.',
    chapter: 'Chapter',
    intro: 'Introduction',
    recap: 'Recap',
    quickStart: 'Quick Start',
    quickStartNote: 'The six things a new shop does first.',
    checklist: 'Checklist',
    checklistNote: 'Tick these as you go through the chapter.',
    glossary: 'Glossary',
    faq: 'FAQ',
    screenIndex: 'Screen Index',
    shortcutTable: 'Keyboard Shortcut Reference',
    action: 'Action',
    expected: 'Expected result',
    tip: 'Tip',
    warning: 'Warning',
    step: 'Step',
    screenshot: 'Screenshot of',
    version: 'Version',
    buildDate: 'Build date',
    supportContact: 'Add support contact',
    supportLine: 'Support contact: ______________________________  (fill this in before you print this guide)',
    noScreenshot: 'No screenshot for this step.',
    screens: 'Screens',
    actionId: 'Action ID',
    label: 'Label',
    defaultKey: 'Default key',
    id: 'ID',
    title: 'Title',
    file: 'File',
    dimensions: 'Dimensions',
    page: 'Page',
    chapterShortcuts: 'Shortcuts used in this chapter',
    noChapterShortcuts: 'This chapter has no keyboard shortcut.',
    credits: 'Typeface: Liberation Sans (SIL Open Font License 1.1), embedded in this PDF.',
    screenIndexNote: 'Every screenshot in this guide, with the file name used in the app.',
  },
  ro: {
    langName: 'Roman English',
    langTag: 'Roman English',
    toc: 'Table of Contents (Mazmoon)',
    tocNote: 'Har chapter title link hai — click karein us chapter par le jaane ke liye.',
    chapter: 'Bab',
    intro: 'Muqaddimah',
    recap: 'Khulasa',
    quickStart: 'Quick Start (Tez Shuru)',
    quickStartNote: 'Naya shop pehle ye cheezein karta hai.',
    checklist: 'Checklist (Tafteesh Faehrist)',
    checklistNote: 'Jaise jaise chapter poora karein, in par tick lagayein.',
    glossary: 'Glossary (Istilahat)',
    faq: 'FAQ (Sawalat)',
    screenIndex: 'Screen Index (Fehrist)',
    shortcutTable: 'Keyboard Shortcut Reference (Shortcut Hawala)',
    action: 'Amal',
    expected: 'Muntazir Nateeja',
    tip: 'Tip (Mashwara)',
    warning: 'Warning (Intibah)',
    step: 'Qadam',
    screenshot: 'Screenshot of',
    version: 'Version',
    buildDate: 'Build date (Banai ka din)',
    supportContact: 'Support contact jor dein',
    supportLine: 'Support contact: ______________________________  (guide print karne se pehle ye line bhar dein)',
    noScreenshot: 'Is qadam ka koi screenshot nahi.',
    screens: 'Screens',
    actionId: 'Action ID',
    label: 'Label',
    defaultKey: 'Default key',
    id: 'ID',
    title: 'Title',
    file: 'File',
    dimensions: 'Dimensions',
    page: 'Page',
    chapterShortcuts: 'Is chapter ke shortcuts',
    noChapterShortcuts: 'Is chapter ka koi keyboard shortcut nahi.',
    credits: 'Typeface: Liberation Sans (SIL Open Font License 1.1), is PDF mein embedded hai.',
    screenIndexNote: 'Is guide ke tamam screenshots, app mein istemal hone wali file name ke saath.',
  },
};

const AMP = String.fromCharCode(38);
const ESC = {
  [AMP]: AMP + 'amp;',
  '<': AMP + 'lt;',
  '>': AMP + 'gt;',
  '"': AMP + 'quot;',
  "'": AMP + '#39;',
};

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ESC[c]);
}

// ── the bundled font ─────────────────────────────────────────────────────────
const FONT_CANDIDATES = [
  { family: 'GuideSans', file: 'LiberationSans-Regular.ttf', weight: 400 },
  { family: 'GuideSansBold', file: 'LiberationSans-Bold.ttf', weight: 700 },
];

function fontFaces() {
  const out = [];
  for (const candidate of FONT_CANDIDATES) {
    let bytes = null;
    const repoCopy = path.join(FONT_DIR, candidate.file);
    if (fs.existsSync(repoCopy)) {
      bytes = fs.readFileSync(repoCopy);
    } else {
      // pdfjs-dist ships the same OFL-licensed Liberation faces.
      const fromPdfJs = path.join(
        ROOT,
        'node_modules',
        'pdfjs-dist',
        'standard_fonts',
        candidate.file
      );
      if (fs.existsSync(fromPdfJs)) bytes = fs.readFileSync(fromPdfJs);
    }
    if (!bytes) continue;
    out.push(
      `@font-face{font-family:'${candidate.family}';src:url(data:font/ttf;base64,${bytes.toString(
        'base64'
      )}) format('truetype');font-weight:${candidate.weight};font-style:normal;}`
    );
  }
  return out.join('\n');
}

const FONT_CSS = fontFaces();
const HAS_BUNDLED_FONT = FONT_CSS.length > 0;
const BODY_FONT = HAS_BUNDLED_FONT
  ? "'GuideSans','GuideSansBold','Segoe UI',Arial,sans-serif"
  : "'Segoe UI',Arial,sans-serif";

// ── glossary / faq (the same in both languages) ─────────────────────────────
const GLOSSARY = [
  ['Udhaar', 'The credit a shop gives to a customer — the amount they owe.', 'Wo raqam jo dukaan customer ko udhaar deta hai.'],
  ['FIFO (First In, First Out)', 'The earliest expiry batch is sold first.', 'Sabse purana batch sabse pehle bikta hai.'],
  ['Held Bill', 'A bill parked for later; it does not move stock.', 'Rukayi hui bill; is se stock nahi hilta.'],
  ['Quotation', 'A price offer that becomes a sale only when it is converted.', 'Price offer jo sirf convert hone par sale banta hai.'],
  ['Shift', 'The cashier session with opening and closing cash counts.', 'Cashier ka session jisme opening aur closing cash gini jati hai.'],
  ['Batch', 'A stock batch with its own quantity, cost and expiry.', 'Stock batch jis ki apni quantity, cost aur expiry hai.'],
  ['Reorder Point', 'The level below which the app suggests buying again.', 'Wo level jiske neeche app dobara khareedne ki salah deta hai.'],
  ['Promotion', 'An automatic discount rule applied at the till.', 'Automatic discount rule jo till par lagta hai.'],
  ['Manager Threshold', 'The refund amount above which a manager must approve.', 'Wo refund amount jis se upar manager ki manzuri lagti hai.'],
  ['F1', 'Opens the shortcut help for the screen you are on.', 'Current screen ke shortcut help kholta hai.'],
];

const FAQ = [
  [
    'Can I change the shortcut keys?',
    'Yes. Admin → Keyboard Shortcuts lets the owner remap any key. The guide prints the key this build ships with.',
    'Haan. Admin → Keyboard Shortcuts mein owner koi bhi key remap kar sakta hai. Guide usi build ki key dikhata hai.',
  ],
  [
    'Do I need the internet to bill?',
    'No. Only the activation check and the update check use the internet.',
    'Nahi. Sirf activation check aur update check internet use karte hain.',
  ],
  [
    'Why can a cashier not open Settings?',
    'Settings, Users and Admin are owner-only pages. The role decides what each account sees.',
    'Settings, Users aur Admin sirf owner ke hain. Role decide karta hai ke har account kya dekhta hai.',
  ],
  [
    'My receipt prints half the width.',
    'Run the test page after changing the paper size in Settings → Printers & Paper; it prints a millimetre ruler.',
    'Settings → Printers & Paper mein paper size badalne ke baad test page chalayein; wo millimetre ruler print karta hai.',
  ],
  [
    'Where is the client guide on my computer?',
    'Help → Client Guide (PDF) opens it, and the same guide is downloadable from the Rokar website.',
    'Help → Client Guide (PDF) se khul jata hai, aur wahi guide Rokar website se bhi download ho jati hai.',
  ],
];

// ── the quick start (real steps, taken from the guide content) ───────────────
const QUICK_START_IDS = [
  'ch1_s1_step1',
  'ch1_s2_step1',
  'ch1_s4_step1',
  'ch2_s1_step1',
  'ch2_s2_step1',
  'ch2_s4_step1',
];

function findStep(data, id) {
  for (const ch of data.chapters) {
    for (const sec of ch.sections) {
      const step = sec.steps.find((s) => s.id === id);
      if (step) return { chapter: ch, section: sec, step };
    }
  }
  return null;
}

// ── HTML rendering ───────────────────────────────────────────────────────────
function stepText(step, t) {
  const tip = step.tip
    ? `<div class="box box-tip"><span class="box-label">${t.tip}:</span> ${escapeHtml(
        resolveShortcutText(step.tip)
      )}</div>`
    : '';
  const warning = step.warning
    ? `<div class="box box-warning"><span class="box-label">${t.warning}:</span> ${escapeHtml(
        resolveShortcutText(step.warning)
      )}</div>`
    : '';
  return `
      <p class="step-action"><span class="box-label">${t.action}:</span> ${escapeHtml(
        resolveShortcutText(step.action)
      )}</p>
      <p class="step-expected"><span class="box-label">${t.expected}:</span> ${escapeHtml(
        resolveShortcutText(step.expectedResult)
      )}</p>
      ${tip}
      ${warning}`;
}

function stepFigure(step, t) {
  const shot = step.screenshotId ? shotById.get(step.screenshotId) : null;
  const file = shot ? shotFiles.get(shot.id) : null;
  if (!shot || !file) {
    return `<p class="no-shot">${escapeHtml(t.noScreenshot)}</p>`;
  }
  const url = 'file:///' + file.replace(/\\/g, '/');
  return `
      <figure class="shot">
        <img src="${url}" alt="${escapeHtml(t.screenshot + ' ' + shot.title)}" />
        <figcaption>${escapeHtml(shot.title)}</figcaption>
      </figure>`;
}

function renderStep(step, t, options = {}) {
  const number = options.stepLabel;
  const role = step.role && step.role !== 'all' ? `<span class="role">${escapeHtml(step.role)}</span>` : '';
  const shortcut = step.shortcutActionId
    ? `<span class="step-shortcut">${escapeHtml(
        (shortcutRegistry[step.shortcutActionId] || {}).defaultKey || ''
      )}</span>`
    : '';
  const head = `
        <header class="step-head">
          <span class="step-number">${escapeHtml(number)}</span>
          <span class="step-title">${escapeHtml(step.label.replace(/^"|"$/g, ''))}</span>
          ${role}
          ${shortcut}
        </header>`;

  if (options.bilingual && options.otherStep) {
    return `
    <article class="step step-bilingual">
      ${head}
      <div class="bi-grid">
        <div class="bi-col">
          <span class="lang-tag lang-en">${t.langTag === 'English' ? 'English' : 'English'}</span>
          ${stepText(step, t)}
        </div>
        <div class="bi-col">
          <span class="lang-tag lang-ro">Roman English</span>
          ${stepText(options.otherStep, t)}
        </div>
      </div>
      ${stepFigure(step, t)}
    </article>`;
  }

  return `
    <article class="step">
      ${head}
      ${stepText(step, t)}
      ${stepFigure(step, t)}
    </article>`;
}

function chapterShortcutsTable(ch, t) {
  const ids = new Set();
  for (const sec of ch.sections) {
    for (const step of sec.steps) {
      if (step.shortcutActionId) ids.add(step.shortcutActionId);
    }
  }
  const rows = [...ids]
    .filter((id) => shortcutRegistry[id])
    .sort()
    .map((id) => {
      const s = shortcutRegistry[id];
      const keys = [s.defaultKey].concat(s.altKeys).filter(Boolean);
      return `<tr>
        <td><code>${escapeHtml(s.id)}</code></td>
        <td>${escapeHtml(s.label)}</td>
        <td>${keys.map((k) => `<kbd>${escapeHtml(k)}</kbd>`).join(' / ')}</td>
        <td>${escapeHtml(s.screens.join(', ') || 'global')}</td>
      </tr>`;
    });
  if (!rows.length) {
    return `<p class="muted">${escapeHtml(t.noChapterShortcuts)}</p>`;
  }
  return `<table>
        <thead><tr><th>${t.actionId}</th><th>${t.label}</th><th>${t.defaultKey}</th><th>${t.screens}</th></tr></thead>
        <tbody>${rows.join('')}</tbody>
      </table>`;
}

function renderChapter(ch, otherCh, t, options = {}) {
  const bilingual = !!options.bilingual;
  const index = options.index + 1;

  // Continuous per-chapter step numbers: 1.1, 1.2, 1.3...
  let stepCounter = 0;

  const sections = ch.sections
    .map((sec) => {
      const otherSec = otherCh ? otherCh.sections.find((s) => s.id === sec.id) : null;
      const steps = sec.steps
        .map((step) => {
          const otherStep = otherSec ? otherSec.steps.find((s) => s.id === step.id) : null;
          stepCounter += 1;
          const number = `${t.step} ${index}.${stepCounter}`;
          return renderStep(step, t, { bilingual, otherStep, stepLabel: number });
        })
        .join('');
      return `
        <section class="section" id="${sec.id}">
          <h2>${escapeHtml(sec.title)}</h2>
          ${steps}
        </section>`;
    })
    .join('');

  const checklist = ch.sections
    .flatMap((sec) => sec.steps)
    .map(
      (s) =>
        `<li><span class="box">&#9745;</span> ${escapeHtml(
          s.label.replace(/^"|"$/g, '')
        )} — ${escapeHtml(resolveShortcutText(s.action))}</li>`
    )
    .join('');

  const otherTitle = otherCh ? `<p class="chapter-other-title">${escapeHtml(otherCh.title)}</p>` : '';

  return `
    <section class="chapter" id="${ch.id}">
      <div class="chapter-title-page">
        <div class="chapter-number">${t.chapter} ${index}</div>
        <h1 class="chapter-title">${escapeHtml(ch.title)}</h1>
        ${otherTitle}
        <p class="chapter-strap">${escapeHtml(
          (ch.sections[0] && ch.sections[0].title) || ''
        )}</p>
      </div>
      <div class="chapter-body">
        <div class="box box-intro">
          <span class="box-label">${t.intro}</span>
          <p>${escapeHtml(ch.intro)}</p>
        </div>
        <div class="box box-shortcuts">
          <span class="box-label">${t.chapterShortcuts}</span>
          ${chapterShortcutsTable(ch, t)}
        </div>
        ${sections}
        <div class="box box-recap">
          <span class="box-label">${t.recap}</span>
          <p>${escapeHtml(ch.recap)}</p>
        </div>
        <div class="box box-checklist">
          <span class="box-label">${t.checklist}</span>
          <p class="box-note">${escapeHtml(t.checklistNote)}</p>
          <ul class="check">${checklist}</ul>
        </div>
      </div>
    </section>`;
}

function buildHtml(langCode, bilingual, pageMap) {
  const t = COPY[langCode];
  const data = langCode === 'en' ? en : ro;
  const other = bilingual ? (langCode === 'en' ? ro : en) : null;
  const title = `Rokar POS v${APP_VERSION} Client Guide`;
  const subject = bilingual ? 'English + Roman English' : t.langName;

  const toc = data.chapters
    .map((ch, i) => {
      const num = pageMap && pageMap[ch.id] ? String(pageMap[ch.id]) : '';
      return `
        <li class="toc-chapter">
          <div class="toc-row">
            <a href="#${ch.id}"><span class="toc-num">${i + 1}</span> ${escapeHtml(ch.title)}</a>
            <span class="toc-leader"></span>
            <span class="toc-page">${escapeHtml(num)}</span>
          </div>
          <ol class="toc-sections">
            ${ch.sections
              .map((s) => {
                const snum = pageMap && pageMap[s.id] ? String(pageMap[s.id]) : '';
                return `<li><div class="toc-row"><a href="#${s.id}">${escapeHtml(
                  s.title
                )}</a><span class="toc-leader"></span><span class="toc-page">${escapeHtml(
                  snum
                )}</span></div></li>`;
              })
              .join('')}
          </ol>
        </li>`;
    })
    .join('');

  const quick = QUICK_START_IDS.map((id) => {
    const found = findStep(data, id);
    if (!found) return '';
    const otherFound = other ? findStep(other, id) : null;
    const action = resolveShortcutText(found.step.action);
    const otherAction = otherFound ? resolveShortcutText(otherFound.step.action) : '';
    return `<li class="quick-item">
        <span class="quick-label">${escapeHtml(found.step.label.replace(/^"|"$/g, ''))}</span>
        <span class="quick-action">${escapeHtml(action)}</span>
        ${otherAction ? `<span class="quick-action quick-ro">${escapeHtml(otherAction)}</span>` : ''}
      </li>`;
  }).join('');

  const globalShortcutRows = Object.values(shortcutRegistry)
    .filter((s) => s.defaultKey)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((s) => {
      const keys = [s.defaultKey].concat(s.altKeys).filter(Boolean);
      return `<tr>
        <td><code>${escapeHtml(s.id)}</code></td>
        <td>${escapeHtml(s.label)}</td>
        <td>${keys.map((k) => `<kbd>${escapeHtml(k)}</kbd>`).join(' / ')}</td>
        <td>${escapeHtml(s.screens.join(', ') || 'global')}</td>
      </tr>`;
    })
    .join('');

  const screenRows = shots
    .map(
      (s) => `<tr>
        <td><code>${escapeHtml(s.id)}</code></td>
        <td>${escapeHtml(s.title)}</td>
        <td><code>${escapeHtml(s.file)}</code></td>
        <td>${s.width}&times;${s.height}</td>
      </tr>`
    )
    .join('');

  const glossary = GLOSSARY.map(
    ([term, e, r]) =>
      `<dt>${escapeHtml(term)}</dt><dd>${escapeHtml(
        bilingual ? e + ' — ' + r : langCode === 'en' ? e : r
      )}</dd>`
  ).join('');

  const faq = FAQ.map(
    ([q, e, r]) => `<div class="faq-item">
        <p class="faq-q">${escapeHtml(q)}</p>
        <p class="faq-a">${escapeHtml(bilingual ? e + ' — ' + r : langCode === 'en' ? e : r)}</p>
      </div>`
  ).join('');

  const chapters = data.chapters
    .map((ch, i) => renderChapter(ch, other ? other.chapters[i] : null, t, { bilingual, index: i }))
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)} (${escapeHtml(subject)})</title>
<style>
${FONT_CSS}
@page { size: A4; margin: 15mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  font-family: ${BODY_FONT};
  font-size: 9.6pt;
  line-height: 1.5;
  color: #1d2521;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
h1, h2, h3 { font-family: ${BODY_FONT}; color: #0b5d4b; }
a { color: #0b5d4b; text-decoration: none; }
code, kbd { font-family: Consolas, 'Courier New', monospace; font-size: 8.4pt; }
kbd { background: #f0f4f2; border: 1px solid #cdd8d3; border-bottom-width: 2px; border-radius: 3px; padding: 0 4px; }
.muted { color: #7b8a82; font-style: italic; }

/* ── cover ── */
.cover { page-break-after: always; text-align: center; padding-top: 34mm; }
.cover-mark { width: 26mm; height: 26mm; margin: 0 auto 10mm; }
.cover h1 { font-size: 28pt; margin: 0 0 3mm; letter-spacing: -0.3pt; }
.cover .cover-sub { font-size: 13pt; color: #4a5a52; margin-bottom: 14mm; }
.cover .cover-meta { font-size: 10pt; color: #33413a; line-height: 1.9; }
.cover .cover-support { margin-top: 16mm; font-size: 9.5pt; color: #4a5a52; font-weight: 700; }
.cover .cover-contact { margin-top: 2mm; font-size: 9pt; color: #6b7a72; }
.cover .cover-credits { margin-top: 14mm; font-size: 7.4pt; color: #93a29a; }

/* ── table of contents ── */
.toc { page-break-after: always; }
.toc h1 { font-size: 20pt; margin: 0 0 3mm; border-bottom: 2px solid #0b5d4b; padding-bottom: 2mm; }
.toc-note { font-size: 8.6pt; color: #6b7a72; margin: 0 0 5mm; }
.toc ol, .toc ul { list-style: none; margin: 0; padding: 0; }
.toc-chapter { margin-bottom: 3mm; }
.toc-row { display: flex; align-items: baseline; gap: 2mm; }
.toc-row a { flex: 0 1 auto; font-size: 10.4pt; font-weight: 700; color: #14352c; }
.toc-sections .toc-row a { font-size: 9pt; font-weight: 400; color: #4a5a52; }
.toc-leader { flex: 1 1 auto; border-bottom: 0.4mm dotted #b9c6c0; }
.toc-page { flex: 0 0 8mm; text-align: right; font-size: 9pt; color: #0b5d4b; font-weight: 700; }
.toc-num { display: inline-block; width: 6mm; color: #0b5d4b; }
.toc-sections { margin: 1mm 0 0 6mm; }
.toc-sections li { margin: 0.8mm 0; }

/* ── quick start ── */
.quick { page-break-after: always; }
.quick h1 { font-size: 20pt; margin: 0 0 3mm; border-bottom: 2px solid #0b5d4b; padding-bottom: 2mm; }
.quick-note { font-size: 9pt; color: #6b7a72; margin: 0 0 4mm; }
.quick-item { border-left: 2.5mm solid #4f8f3f; background: #f2f8ef; padding: 2.4mm 3mm; margin-bottom: 2.4mm; }
.quick-label { display: block; font-weight: 700; color: #14352c; }
.quick-action { display: block; font-size: 9pt; color: #33413a; }
.quick-ro { color: #4a5a52; font-style: italic; }

/* ── chapter ── */
.chapter { page-break-before: always; }
.chapter-title-page { text-align: center; padding-top: 42mm; page-break-after: always; }
.chapter-number { font-size: 11pt; letter-spacing: 2pt; text-transform: uppercase; color: #6b7a72; margin-bottom: 4mm; }
.chapter-title { font-size: 25pt; margin: 0; }
.chapter-other-title { font-size: 12pt; color: #4a5a52; margin: 3mm 0 0; }
.chapter-strap { font-size: 9.5pt; color: #6b7a72; margin-top: 5mm; }
.chapter-body { padding-top: 3mm; }
.section { margin-bottom: 7mm; }
.section h2 { font-size: 13pt; margin: 0 0 3mm; padding-bottom: 1.5mm; border-bottom: 1px solid #d7e0dc; break-after: avoid; page-break-after: avoid; }

/* ── step ── */
.step { border: 1px solid #d7e0dc; border-radius: 3mm; padding: 3.5mm 4mm; margin-bottom: 4mm; background: #fbfdfc; page-break-inside: avoid; }
.step-head { display: flex; align-items: baseline; gap: 2.5mm; margin-bottom: 2mm; }
.step-number { background: #0b5d4b; color: #fff; border-radius: 2mm; padding: 0.5mm 2.2mm; font-size: 8.4pt; font-weight: 700; white-space: nowrap; }
.step-title { font-weight: 700; font-size: 10.4pt; color: #14352c; }
.role { font-size: 7.8pt; color: #4a5a52; border: 0.3mm solid #cdd8d3; border-radius: 2mm; padding: 0.2mm 1.6mm; text-transform: uppercase; letter-spacing: 0.4pt; }
.step-shortcut { margin-left: auto; background: #fdf1e0; border: 1px solid #f0d4ac; color: #9a5b06; border-radius: 2mm; padding: 0.4mm 1.8mm; font-size: 8.2pt; font-weight: 700; white-space: nowrap; }
.step p { margin: 0 0 1.6mm; }
.box-label { font-weight: 700; color: #0b5d4b; }
.box { border-radius: 2mm; padding: 2mm 3mm; margin: 2mm 0; page-break-inside: avoid; }
.box p { margin: 1mm 0 0; }
.box-note { font-size: 8.6pt; color: #6b7a72; margin: 0 0 1.5mm !important; }
.box-intro { background: #eef6f2; border-left: 2.5mm solid #0b5d4b; }
.box-recap { background: #eef6f2; border-left: 2.5mm solid #0b5d4b; }
.box-checklist { background: #fdf6ec; border-left: 2.5mm solid #d08b28; }
.check { margin: 1mm 0 0; padding-left: 4mm; }
.check li { margin-bottom: 1.2mm; }
.box-shortcuts { background: #f5f7fb; border-left: 2.5mm solid #3f5f8f; }
.box-tip { background: #eef6ee; border-left: 2.5mm solid #3f8f4a; font-size: 9.2pt; }
.box-warning { background: #fdf0ec; border-left: 2.5mm solid #c2543a; font-size: 9.2pt; }
.no-shot { font-size: 8.6pt; color: #7b8a82; font-style: italic; }
.shot { margin: 2.5mm 0 0; page-break-inside: avoid; text-align: center; }
.shot img { width: 100%; border: 1px solid #cdd8d3; border-radius: 1.5mm; }
.shot figcaption { font-size: 8.4pt; color: #6b7a72; margin-top: 1.2mm; }

/* ── bilingual ── */
.bi-grid { display: flex; gap: 4mm; }
.bi-col { flex: 1 1 50%; min-width: 0; }
.bi-col + .bi-col { border-left: 0.4mm solid #d7e0dc; padding-left: 4mm; }
.lang-tag { display: inline-block; font-size: 7.6pt; font-weight: 700; letter-spacing: 0.6pt; text-transform: uppercase; color: #fff; background: #0b5d4b; border-radius: 1.5mm; padding: 0.4mm 1.6mm; margin-bottom: 1.5mm; }
.lang-ro { background: #4a5a52; }

/* ── reference pages ── */
.reference { page-break-before: always; }
.reference h1 { font-size: 19pt; margin: 0 0 3mm; border-bottom: 2px solid #0b5d4b; padding-bottom: 2mm; }
.reference-note { font-size: 8.8pt; color: #6b7a72; margin: 0 0 4mm; }
table { width: 100%; border-collapse: collapse; font-size: 8.4pt; margin-top: 2mm; }
th, td { border: 0.4mm solid #d7e0dc; padding: 1.4mm 2mm; text-align: left; vertical-align: top; }
th { background: #0b5d4b; color: #fff; font-weight: 700; }
tbody tr:nth-child(even) td { background: #f6faf8; }
dl { margin: 0; }
dt { font-weight: 700; color: #14352c; margin-top: 2.5mm; }
dd { margin: 0.6mm 0 0 5mm; }
.faq-item { margin-bottom: 3mm; page-break-inside: avoid; }
.faq-q { font-weight: 700; margin: 0 0 1mm; color: #14352c; }
.faq-a { margin: 0; }
.credits { margin-top: 6mm; font-size: 7.6pt; color: #93a29a; }
</style>
</head>
<body>

<div class="cover">
  <svg class="cover-mark" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <rect x="2.5" y="3" width="19" height="18" rx="2.5" fill="#0b5d4b"/>
    <path d="M7 9h10M7 12.5h6M7 16h4" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>
  </svg>
  <h1>${escapeHtml(title)}</h1>
  <div class="cover-sub">${escapeHtml(subject)}</div>
  <div class="cover-meta">
    <div><strong>${t.version}:</strong> ${APP_VERSION}</div>
    <div><strong>${t.buildDate}:</strong> ${BUILD_DATE}</div>
  </div>
  <div class="cover-support"><strong>${escapeHtml(t.supportContact)}</strong></div>
  <div class="cover-contact">${escapeHtml(t.supportLine)}</div>
  <div class="cover-credits">${escapeHtml(t.credits)}</div>
</div>

<div class="toc">
  <h1>${t.toc}</h1>
  <p class="toc-note">${escapeHtml(t.tocNote)}</p>
  <ol>${toc}</ol>
</div>

<div class="quick">
  <h1>${t.quickStart}</h1>
  <p class="quick-note">${escapeHtml(t.quickStartNote)}</p>
  <ol>${quick}</ol>
</div>

${chapters}

<div class="reference" id="shortcuts">
  <h1>${t.shortcutTable}</h1>
  <p class="reference-note">${escapeHtml(
    'Every key comes from the app\'s own shortcut registry (src/shared/shortcuts.ts). An owner can remap them in Admin → Keyboard Shortcuts.'
  )}</p>
  <table>
    <thead><tr><th>${t.actionId}</th><th>${t.label}</th><th>${t.defaultKey}</th><th>${t.screens}</th></tr></thead>
    <tbody>${globalShortcutRows}</tbody>
  </table>
</div>

<div class="reference" id="glossary">
  <h1>${t.glossary}</h1>
  <dl>${glossary}</dl>
</div>

<div class="reference" id="faq">
  <h1>${t.faq}</h1>
  ${faq}
</div>

<div class="reference" id="screen-index">
  <h1>${t.screenIndex}</h1>
  <p class="reference-note">${escapeHtml(t.screenIndexNote)}</p>
  <table>
    <thead><tr><th>${t.id}</th><th>${t.title}</th><th>${t.file}</th><th>${t.dimensions}</th></tr></thead>
    <tbody>${screenRows}</tbody>
  </table>
  <p class="credits">${escapeHtml(t.credits)}</p>
</div>

</body>
</html>`;
}

// ── rendering ────────────────────────────────────────────────────────────────
async function scaleShots(browser) {
  const dir = path.join(TMP_DIR, 'shots');
  fs.mkdirSync(dir, { recursive: true });
  const page = await browser.newPage();
  let total = 0;
  for (const shot of shots) {
    const src = path.join(IMG_DIR, shot.file);
    const out = path.join(dir, shot.file);
    const dataUrl = 'data:image/png;base64,' + fs.readFileSync(src).toString('base64');
    const scaled = await page.evaluate(
      async (url, width) => {
        const img = new Image();
        img.src = url;
        await img.decode();
        const height = Math.round((img.naturalHeight * width) / img.naturalWidth);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);
        return canvas.toDataURL('image/png');
      },
      dataUrl,
      SHOT_WIDTH
    );
    const bytes = Buffer.from(scaled.split(',')[1], 'base64');
    fs.writeFileSync(out, bytes);
    shotFiles.set(shot.id, out);
    total += bytes.length;
  }
  await page.close();
  return total;
}

async function renderPdf(browser, htmlFile, outFile, title, subject) {
  const page = await browser.newPage();
  try {
    await page.goto('file:///' + htmlFile.replace(/\\/g, '/'), { waitUntil: 'load', timeout: 240000 });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.pdf({
      path: outFile,
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      tagged: true,
      outline: true,
      displayHeaderFooter: true,
      headerTemplate: `<div style="font-size:7pt;color:#6b7a72;width:100%;text-align:center;padding:0 15mm;font-family:'Segoe UI',Arial,sans-serif;">${escapeHtml(
        'Rokar POS Client Guide · ' + subject + ' · v' + APP_VERSION
      )}</div>`,
      footerTemplate: `<div style="font-size:8pt;color:#33413a;width:100%;text-align:center;padding:0 15mm;font-family:'Segoe UI',Arial,sans-serif;"><span class="pageNumber"></span> / <span class="totalPages"></span></div>`,
      margin: { top: '15mm', right: '15mm', bottom: '15mm', left: '15mm' },
      timeout: 300000,
    });
  } finally {
    await page.close();
  }
}

/** Read the named destinations of a PDF and map each anchor to its page. */
async function readPageMap(pdfFile) {
  const { getDocument } = require('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await getDocument({ url: pdfFile }).promise;
  const dests = await doc.getDestinations();
  const map = {};
  for (const [name, dest] of Object.entries(dests)) {
    try {
      const index = await doc.getPageIndex(dest[0]);
      map[name] = index + 1;
    } catch {
      /* a destination without a page is not ours */
    }
  }
  await doc.destroy();
  return map;
}

/** Post-process the PDF: the metadata the cover promises. */
async function applyMetadata(pdfFile, title, subject) {
  const { PDFDocument } = require('pdf-lib');
  const bytes = fs.readFileSync(pdfFile);
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  pdf.setTitle(title);
  pdf.setAuthor('Rokar POS');
  pdf.setSubject(subject);
  pdf.setKeywords(['Rokar POS', 'client guide', 'user manual', subject, 'v' + APP_VERSION]);
  pdf.setCreator('Rokar POS client guide builder (scripts/guide/build_pdf.cjs)');
  pdf.setProducer('scripts/guide/build_pdf.cjs');
  const now = new Date();
  pdf.setCreationDate(now);
  pdf.setModificationDate(now);
  const saved = await pdf.save({ useObjectStreams: false });
  fs.writeFileSync(pdfFile, saved);
  return saved.length;
}

// ── main ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log('=== Rokar POS — client guide PDF build ===');
  console.log(`   version ${APP_VERSION} · build ${BUILD_DATE}`);
  if (!CHROME_PATH) throw new Error('no bundled Chrome found (build/puppeteer-cache)');
  console.log(`   chrome: ${CHROME_PATH}`);
  console.log(`   bundled font: ${HAS_BUNDLED_FONT ? 'yes (Liberation Sans, OFL 1.1)' : 'NO'}`);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(PROOF_DIR, { recursive: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });

  const puppeteer = require('puppeteer');
  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'shell',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'],
  });

  let scaledBytes = 0;
  try {
    scaledBytes = await scaleShots(browser);
    console.log(`   scaled ${shots.length} screenshots to ${SHOT_WIDTH}px wide — ${(scaledBytes / 1024 / 1024).toFixed(2)} MB`);
  } finally {
    await browser.close();
  }

  const variants = [
    { key: 'en', label: 'English', subject: 'English', file: 'rokar-pos-client-guide-en.pdf' },
    { key: 'ro', label: 'Roman English', subject: 'Roman English', file: 'rokar-pos-client-guide-ro.pdf' },
    { key: 'bi', label: 'Bilingual', subject: 'English + Roman English', file: 'rokar-pos-client-guide-bilingual.pdf' },
  ];

  const results = [];
  for (const variant of variants) {
    const bilingual = variant.key === 'bi';
    const title = `Rokar POS v${APP_VERSION} Client Guide`;
    const htmlFile = path.join(TMP_DIR, `guide-${variant.key}.html`);
    const outFile = path.join(OUT_DIR, variant.file);

    // Pass 1 — no page numbers yet.
    fs.writeFileSync(htmlFile, buildHtml(bilingual ? 'en' : variant.key, bilingual, null));
    const browser2 = await puppeteer.launch({
      executablePath: CHROME_PATH,
      headless: 'shell',
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'],
    });
    try {
      await renderPdf(browser2, htmlFile, outFile, title, variant.subject);
    } finally {
      await browser2.close();
    }
    const pageMap = await readPageMap(outFile);

    // Pass 2 — the same document with the real page numbers in the TOC.
    fs.writeFileSync(htmlFile, buildHtml(bilingual ? 'en' : variant.key, bilingual, pageMap));
    const browser3 = await puppeteer.launch({
      executablePath: CHROME_PATH,
      headless: 'shell',
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'],
    });
    try {
      await renderPdf(browser3, htmlFile, outFile, title, variant.subject);
    } finally {
      await browser3.close();
    }

    const finalMap = await readPageMap(outFile);
    const drift = Object.keys(pageMap).filter((k) => pageMap[k] !== finalMap[k]);
    if (drift.length) {
      console.warn(`   NOTE: ${variant.label}: ${drift.length} anchor(s) moved between passes (page numbers may be off by one)`);
    }

    const size = await applyMetadata(outFile, `${title} (${variant.subject})`, variant.subject);
    const mb = size / 1024 / 1024;
    console.log(`   ${variant.label}: ${variant.file} — ${mb.toFixed(2)} MB (${finalMap.ch1 ? 'TOC page numbers read back' : 'no page map'})`);
    if (size >= MAX_PDF_BYTES) {
      throw new Error(`${variant.file} is ${mb.toFixed(2)} MB — the limit is 25 MB`);
    }
    results.push({ ...variant, size, mb });
  }

  const guideJson = {
    schemaVersion: 1,
    app: 'Rokar POS',
    version: APP_VERSION,
    buildDate: BUILD_DATE,
    generatedAt: new Date().toISOString(),
    fonts: HAS_BUNDLED_FONT ? ['LiberationSans-Regular.ttf', 'LiberationSans-Bold.ttf'] : [],
    chapters: outline.chapters.map((c) => ({ id: c.id, title: c.title })),
    files: results.map((r) => ({
      id: r.key,
      label: r.label,
      file: r.file,
      bytes: r.size,
      sizeMB: Number(r.mb.toFixed(2)),
    })),
  };
  fs.writeFileSync(path.join(OUT_DIR, 'guide.json'), JSON.stringify(guideJson, null, 2) + '\n');

  const summary = [
    `Client guide PDF build — ${new Date().toISOString()}`,
    `App: Rokar POS v${APP_VERSION} · build date ${BUILD_DATE}`,
    `Chrome: ${CHROME_PATH}`,
    `Bundled font: ${HAS_BUNDLED_FONT ? 'Liberation Sans (SIL OFL 1.1), embedded in every PDF' : 'NONE'}`,
    `Screenshots: ${shots.length} scaled to ${SHOT_WIDTH}px wide (${(scaledBytes / 1024 / 1024).toFixed(2)} MB total)`,
    '',
    ...results.map((r) => `${r.label.padEnd(14)} ${r.file.padEnd(40)} ${r.mb.toFixed(2)} MB  (${r.size} bytes)`),
    '',
    'guide.json written to docs/guide/dist/guide.json',
  ].join('\n');
  fs.writeFileSync(path.join(PROOF_DIR, 'item4_pdf_summary.txt'), summary + '\n');
  console.log('\n' + summary);
}

main().catch((e) => {
  console.error('\nPDF BUILD FAILED:', e && e.stack ? e.stack : e);
  process.exit(1);
});
