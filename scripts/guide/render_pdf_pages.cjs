#!/usr/bin/env node
/**
 * Render chosen pages of the three client-guide PDFs to PNG, so a human can
 * look at the printed guide without opening the PDFs.
 *
 * It uses the repo's own pdf.js + @napi-rs/canvas (the same pair
 * `verify_pdf.cjs` uses for the contact sheet) — no new dependency.
 *
 * Usage:
 *   node scripts/guide/render_pdf_pages.cjs                 # the default pages
 *   node scripts/guide/render_pdf_pages.cjs en 1 2 7       # one file, some pages
 *   node scripts/guide/render_pdf_pages.cjs --all 1 2 3     # every language
 *
 * The PNGs are written to the proof folder (ROKAR_PROOF_DIR, default
 * E:\temp\proof) as show_<language>_p<page>.png.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const DIST = path.join(ROOT, 'docs/guide/dist');
const PROOF_DIR = process.env.ROKAR_PROOF_DIR || 'E:\\temp\\proof';

const FILES = {
  en: 'rokar-pos-client-guide-en.pdf',
  ro: 'rokar-pos-client-guide-ro.pdf',
  bi: 'rokar-pos-client-guide-bilingual.pdf',
};

/** The pages worth looking at: the cover, the TOC, the quick start, a chapter. */
const DEFAULT_PAGES = [1, 2, 4, 7, 8];

function viewportWidth(page) {
  const view = page.view;
  return Math.abs(view[2] - view[0]) || 595.28;
}

async function render(language, pages) {
  const { createCanvas } = require('@napi-rs/canvas');
  const { getDocument } = require('pdfjs-dist/legacy/build/pdf.mjs');
  const pdfPath = path.join(DIST, FILES[language]);
  if (!fs.existsSync(pdfPath)) throw new Error(`missing ${pdfPath}`);

  const doc = await getDocument({ url: pdfPath }).promise;
  const written = [];
  for (const n of pages) {
    if (n < 1 || n > doc.numPages) {
      console.log(`   page ${n} is outside the document (${doc.numPages} pages)`);
      continue;
    }
    const page = await doc.getPage(n);
    const targetW = 900;
    const viewport = page.getViewport({ scale: targetW / viewportWidth(page) });
    const canvas = createCanvas(viewport.width, viewport.height);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    const out = path.join(PROOF_DIR, `show_${language}_p${n}.png`);
    fs.mkdirSync(PROOF_DIR, { recursive: true });
    fs.writeFileSync(out, canvas.toBuffer('image/png'));
    written.push(out);
    console.log(`   ${out}`);
  }
  await doc.destroy();
  return written;
}

async function main() {
  const args = process.argv.slice(2);
  let languages = ['en'];
  let pages = DEFAULT_PAGES;
  if (args[0] === '--all') {
    languages = Object.keys(FILES);
    pages = args.slice(1).map(Number).filter(Boolean);
  } else if (args[0] && FILES[args[0]]) {
    languages = [args[0]];
    pages = args.slice(1).map(Number).filter(Boolean);
  } else {
    const nums = args.map(Number).filter(Boolean);
    if (nums.length) pages = nums;
  }

  console.log('=== The client guide — the pages as PNGs ===');
  for (const language of languages) {
    console.log(`\n-- ${language} (${FILES[language]}) --`);
    await render(language, pages);
  }
}

main().catch((err) => {
  console.error('render_pdf_pages failed:', err && err.stack ? err.stack : err);
  process.exit(1);
});
