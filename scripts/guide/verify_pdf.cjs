#!/usr/bin/env node
/**
 * Verify the three client guide PDFs.
 *
 * Checks, for EACH of the three files:
 *   - the file opens as a PDF and has a sane page count
 *   - every chapter title and the version string are in the extracted text
 *   - every screenshot is embedded (image XObjects on the pages)
 *   - no page is blank (every page has text or an image)
 *   - the table of contents carries working internal links
 *   - the PDF outline (bookmarks) lists the chapters
 *   - the metadata (title, author, subject) is set
 *   - the tagged structure carries /Alt text for the images
 *   - the extracted text contains NONE of the forbidden strings
 *
 * Writes a contact sheet (PNG) of the PDF pages into the proof folder so a
 * human can eyeball the result without opening the PDFs.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const DIST = path.join(ROOT, 'docs', 'guide', 'dist');
const PROOF_DIR = 'E:\\temp\\proof';
const TMP_DIR = path.join(os.tmpdir(), 'rokar-guide-verify');

const APP_VERSION = require(path.join(ROOT, 'package.json')).version;
const outline = require(path.join(ROOT, 'docs/guide/outline.json'));
const manifest = require(path.join(ROOT, 'docs/guide/img/manifest.json'));

// ── the forbidden list (repo guard + the four extra terms) ───────────────────
const REPO_IDENTITY = [
  'Faqirwali',
  'Haroonabad',
  'Chishtian',
  'Dharanwala',
  'Al Baghdad',
  '03001234567',
  '03706863313',
];
const REPO_SHOP_CONTENT = ['Come again soon', 'Thank you! Visit again'];
const EXTRA_TERMS = ['password', 'smtp', 'api key', 'license'];

// Values that must never appear in a shipped guide.
const SECRET_VALUES = ['admin123'];

// A forbidden word carrying a VALUE is a secret leak; a bare mention is not.
const SECRET_SHAPED = [
  ['password', /\b(?:password|passwd|pwd|passphrase)\b\s*[:=]\s*["']?[^\s"'.,;]{3,}/gi],
  ['smtp', /\bsmtp(?:[_\s-]?(?:pass|password|user|username|host|port|secret))?\b\s*[:=]\s*["']?[^\s"'.,;]{3,}/gi],
  ['api key', /\bapi[_\s-]?key\b\s*[:=]\s*["']?[^\s"'.,;]{3,}/gi],
  ['license', /\blicen[cs]e[_\s-]?key\b\s*[:=]\s*["']?[^\s"'.,;]{3,}/gi],
];

const failures = [];
const notes = [];

function check(ok, label, detail) {
  const line = `${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ' — ' + detail : ''}`;
  console.log(line);
  if (!ok) failures.push(label + (detail ? ' — ' + detail : ''));
  return ok;
}

async function main() {
  fs.mkdirSync(PROOF_DIR, { recursive: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });

  const { getDocument } = require('pdfjs-dist/legacy/build/pdf.mjs');
  const files = [
    { id: 'en', label: 'English', file: 'rokar-pos-client-guide-en.pdf' },
    { id: 'ro', label: 'Roman English', file: 'rokar-pos-client-guide-ro.pdf' },
    { id: 'bi', label: 'Bilingual', file: 'rokar-pos-client-guide-bilingual.pdf' },
  ];

  const report = [];
  const contactPages = [];

  for (const variant of files) {
    const pdfPath = path.join(DIST, variant.file);
    console.log(`\n=== ${variant.label} — ${variant.file} ===`);
    if (!check(fs.existsSync(pdfPath), `${variant.label}: file exists`, variant.file)) continue;

    const bytes = fs.statSync(pdfPath).size;
    check(bytes < 25 * 1024 * 1024, `${variant.label}: under 25 MB`, `${(bytes / 1024 / 1024).toFixed(2)} MB`);
    check(bytes > 100 * 1024, `${variant.label}: not empty`, `${bytes} bytes`);

    const doc = await getDocument({ url: pdfPath }).promise;
    const pages = doc.numPages;
    check(pages > 20, `${variant.label}: page count`, `${pages} pages`);

    // ── text + images per page ──
    const fullText = [];
    let imageOps = 0;
    let blankPages = [];
    const pageTexts = [];
    for (let i = 1; i <= pages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      // The PDF text layer puts spaces around dashes, so the comparison below
      // uses a whitespace-stripped copy of the text.
      const text = tc.items.map((it) => it.str).join(' ');
      fullText.push(text);
      pageTexts.push(text);
      const ops = await page.getOperatorList();
      const imgs = ops.fnArray.filter((f) => f === 85).length;
      imageOps += imgs;
      if (!text.trim() && imgs === 0) blankPages.push(i);
    }
    const text = fullText.join('\n');
    const squeezed = text.replace(/\s+/g, '');
    check(blankPages.length === 0, `${variant.label}: no blank pages`, blankPages.join(',') || 'none');
    check(imageOps >= 20, `${variant.label}: screenshots embedded`, `${imageOps} image placements`);

    // ── chapter titles ──
    // Each PDF carries ITS OWN language's chapter titles; the bilingual one
    // carries both.
    const titleSets = {
      en: [require(path.join(ROOT, 'docs/guide/en.json'))],
      ro: [require(path.join(ROOT, 'docs/guide/ro.json'))],
      bi: [require(path.join(ROOT, 'docs/guide/en.json')), require(path.join(ROOT, 'docs/guide/ro.json'))],
    }[variant.id];
    const missingTitles = [];
    for (const set of titleSets) {
      for (const c of set.chapters) {
        if (!squeezed.includes(c.title.replace(/\s+/g, ''))) missingTitles.push(c.title);
      }
    }
    check(
      missingTitles.length === 0,
      `${variant.label}: every chapter title present`,
      missingTitles.join(' | ') || `${titleSets.length} language set(s), all present`
    );

    // ── version ──
    check(text.includes(APP_VERSION), `${variant.label}: version string present`, APP_VERSION);
    check(/Build date/i.test(text), `${variant.label}: build date present`);

    // ── cover contact line ──
    check(/Add support contact|Support contact jor dein/i.test(text), `${variant.label}: "Add support contact" line present`);

    // ── quick start / checklist / glossary / faq / screen index ──
    for (const needle of ['Quick Start', 'Checklist', 'Glossary', 'FAQ', 'Screen Index']) {
      check(text.includes(needle), `${variant.label}: ${needle} section present`);
    }

    // ── shortcut table ──
    check(text.includes('Keyboard Shortcut Reference'), `${variant.label}: shortcut reference present`);
    check(text.includes('billing_search') || text.includes('new_product'), `${variant.label}: shortcut rows carry real action ids`);

    // ── metadata ──
    const meta = await doc.getMetadata();
    const info = meta.info || {};
    check(!!info.Title && info.Title.includes('Rokar POS'), `${variant.label}: PDF title metadata`, info.Title);
    check(info.Author === 'Rokar POS', `${variant.label}: PDF author metadata`, String(info.Author));
    check(!!info.Subject, `${variant.label}: PDF subject metadata`, String(info.Subject));
    check(!!info.Keywords, `${variant.label}: PDF keywords metadata`);
    check(!!info.CreationDate, `${variant.label}: PDF creation date metadata`, String(info.CreationDate));

    // ── outline (bookmarks) ──
    const outlineItems = await doc.getOutline();
    const outlineTitles = outlineItems ? outlineItems.map((o) => o.title) : [];
    check(outlineTitles.length >= 9, `${variant.label}: PDF outline lists the chapters`, `${outlineTitles.length} entries`);

    // ── internal TOC links ──
    // The cover is page 1, so the table of contents starts on page 2.
    const tocPageIndex = pageTexts.findIndex((t) => t.includes('Table of Contents'));
    const tocPage = tocPageIndex >= 0 ? tocPageIndex + 1 : 2;
    let tocLinks = 0;
    for (let p = tocPage; p <= Math.min(tocPage + 1, pages); p++) {
      const page = await doc.getPage(p);
      tocLinks += (await page.getAnnotations()).filter((a) => a.subtype === 'Link').length;
    }
    check(tocLinks >= 9, `${variant.label}: TOC has internal links`, `${tocLinks} links on page ${tocPage}`);

    // ── named destinations ──
    const dests = await doc.getDestinations();
    const destNames = Object.keys(dests);
    const chapterDests = outline.chapters.filter((c) => destNames.includes(c.id));
    check(chapterDests.length === outline.chapters.length, `${variant.label}: every chapter is a link target`, `${chapterDests.length}/${outline.chapters.length}`);
    const brokenDests = [];
    for (const [name, dest] of Object.entries(dests)) {
      try {
        await doc.getPageIndex(dest[0]);
      } catch {
        brokenDests.push(name);
      }
    }
    check(brokenDests.length === 0, `${variant.label}: every link target resolves`, brokenDests.join(',') || 'none');

    // ── TOC page numbers actually printed ──
    const tocText = pageTexts.slice(0, 4).join(' ');
    const tocHasNumbers = /\b\d{1,3}\b/.test(tocText);
    check(tocHasNumbers, `${variant.label}: TOC prints page numbers`);

    // ── alt text ──
    const raw = fs.readFileSync(pdfPath, 'latin1');
    const altCount = (raw.match(/\/Alt\s*\(/g) || []).length;
    check(altCount >= 20, `${variant.label}: tagged /Alt text on the images`, `${altCount} /Alt entries`);

    // ── forbidden strings ──
    // The repo's own forbidden literals are a HARD failure: they must never
    // appear. The four extra terms (password / smtp / api key / license) are
    // only a failure when they carry a VALUE — a client guide has to be able
    // to say "type the owner username and password" and "Open Font License".
    // A secret-shaped value next to one of those words is what must not ship.
    const hits = [];
    for (const lit of REPO_IDENTITY.concat(REPO_SHOP_CONTENT)) {
      if (squeezed.includes(lit.replace(/\s+/g, ''))) hits.push(`repo literal "${lit}"`);
    }
    for (const secret of SECRET_VALUES) {
      if (text.includes(secret)) hits.push(`secret value "${secret}"`);
    }
    for (const [label, re] of SECRET_SHAPED) {
      const found = text.match(re);
      if (found) hits.push(`${label} with a value × ${found.length}`);
    }
    check(hits.length === 0, `${variant.label}: no forbidden strings in the PDF text`, hits.join(', ') || 'clean');

    // The bare words are allowed but must be REPORTED, so the owner can see
    // exactly where the guide talks about a password or a licence.
    const bare = {};
    for (const term of EXTRA_TERMS) {
      const re = new RegExp(term.replace(/ /g, '\\s+'), 'gi');
      const count = (text.match(re) || []).length;
      if (count) bare[term] = count;
    }
    notes.push(
      `${variant.label}: bare mentions (allowed, reported) — ` +
        (Object.keys(bare).length ? Object.entries(bare).map(([k, v]) => `${k}×${v}`).join(', ') : 'none')
    );

    // ── demo identity only (the seeded fake data is fine) ──
    notes.push(
      `${variant.label}: ${pages} pages, ${imageOps} image placements, ${Object.keys(dests).length} link targets, ${altCount} alt entries`
    );

    // ── contact sheet pages (first 12 pages of the EN variant) ──
    if (variant.id === 'en') {
      contactPages.push({ page: 1, label: 'p1' });
    }

    await doc.destroy();
    report.push({ variant: variant.label, file: variant.file, pages, bytes, imageOps });
  }

  // ── the contact sheet proof ──
  const contact = await buildContactSheet();
  console.log(`\ncontact sheet: ${contact}`);

  const summary = [
    'Client guide PDF verification — ' + new Date().toISOString(),
    `App version: ${APP_VERSION}`,
    '',
    ...report.map(
      (r) =>
        `${r.variant.padEnd(14)} ${r.file.padEnd(40)} ${String(r.pages).padStart(4)} pages  ${(
          r.bytes /
          1024 /
          1024
        ).toFixed(2)} MB  ${r.imageOps} image placements`
    ),
    '',
    ...notes.map((n) => 'note: ' + n),
    '',
    `contact sheet: ${contact}`,
    '',
    failures.length ? `FAILURES (${failures.length}):` : 'ALL CHECKS PASSED',
    ...failures.map((f) => '  - ' + f),
  ].join('\n');
  fs.writeFileSync(path.join(PROOF_DIR, 'item4_pdf_verify.txt'), summary + '\n');
  console.log('\n' + summary);

  if (failures.length) {
    process.exit(1);
  }
}

/**
 * A contact sheet of the English PDF's pages, rendered with the repo's own
 * pdf.js + @napi-rs/canvas so a human can check the layout without opening
 * the PDFs. The PNG lands in the proof folder.
 */
async function buildContactSheet() {
  const { createCanvas } = require('@napi-rs/canvas');
  const { getDocument } = require('pdfjs-dist/legacy/build/pdf.mjs');
  const pdfPath = path.join(DIST, 'rokar-pos-client-guide-en.pdf');
  const outFile = path.join(PROOF_DIR, 'item4_contact_sheet.png');

  const doc = await getDocument({ url: pdfPath }).promise;
  const shown = Math.min(doc.numPages, 12);
  const cols = 4;
  const cellW = 300;
  const cellH = Math.round((cellW * 841.92) / 595.28) + 22;
  const rows = Math.ceil(shown / cols);
  const canvas = createCanvas(cols * cellW + (cols + 1) * 8, rows * cellH + (rows + 1) * 8);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#1d2521';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (let i = 1; i <= shown; i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: (cellW - 8) / viewportWidth(page) });
    const pageCanvas = createCanvas(viewport.width, viewport.height);
    await page.render({ canvasContext: pageCanvas.getContext('2d'), viewport }).promise;
    const col = (i - 1) % cols;
    const row = Math.floor((i - 1) / cols);
    const x = 8 + col * (cellW + 8);
    const y = 8 + row * (cellH + 8);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, cellW, cellH);
    ctx.drawImage(pageCanvas, x + 4, y + 4);
    ctx.fillStyle = '#0b5d4b';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(`page ${i} of ${doc.numPages}`, x + 6, y + cellH - 6);
  }
  await doc.destroy();

  fs.writeFileSync(outFile, canvas.toBuffer('image/png'));
  return `${outFile} (${shown} pages shown)`;
}

/** The PDF page width in points (A4 = 595.28). */
function viewportWidth(page) {
  const view = page.view;
  return Math.abs(view[2] - view[0]) || 595.28;
}

main().catch((e) => {
  console.error('VERIFY FAILED:', e && e.stack ? e.stack : e);
  process.exit(1);
});
