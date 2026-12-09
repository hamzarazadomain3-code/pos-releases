#!/usr/bin/env node
/**
 * ITEM 7 — the client guide page on the marketing site, in a REAL browser.
 *
 * The site must be built and served first:
 *   cd <site> && npm run build && npm run preview
 * Then:
 *   node scripts/guide/test_site_guide.cjs [--url http://localhost:4173/client-guide/]
 *
 * It checks what a screenshot cannot:
 *   - the three PDF buttons are really there, with the REAL byte sizes,
 *   - the links point at the published files (with the cache-busting key),
 *   - the search really filters the steps (English and Roman English),
 *   - the offline QR image really loads,
 *   - the page is usable at 360 px wide (nothing overflows),
 *   - the meta tags for the page are present.
 *
 * Screenshots are written next to the proof folder.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const PROOF_DIR = process.env.ROKAR_PROOF_DIR || 'E:\\temp\\proof';
const CHROME_PATH = (() => {
  const base = path.join(ROOT, 'build', 'puppeteer-cache');
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return null;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const hit = walk(p);
        if (hit) return hit;
      } else if (entry.name === 'chrome-headless-shell.exe') {
        return p;
      }
    }
    return null;
  };
  return walk(base);
})();

const args = process.argv.slice(2);
const urlIndex = args.indexOf('--url');
const PAGE_URL = urlIndex >= 0 ? args[urlIndex + 1] : 'http://localhost:4173/client-guide/';

let pass = 0;
let fail = 0;
function check(ok, label, detail) {
  if (ok) {
    pass++;
    console.log(`PASS  ${label}${detail ? ` — ${detail}` : ''}`);
  } else {
    fail++;
    console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  }
  return ok;
}

/**
 * Clear the search box the way a user would. React ignores a plain
 * `el.value = ''`, so the native setter and a bubbling input event are used.
 */
async function clearSearch(page) {
  await page.$eval('#guide-search-input', (el) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, '');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 300));
}

async function main() {
  if (!CHROME_PATH) throw new Error('no bundled Chrome found (build/puppeteer-cache)');
  console.log(`chrome: ${CHROME_PATH}`);
  console.log(`page:   ${PAGE_URL}`);

  const puppeteer = require('puppeteer');
  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'shell',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  try {
    const page = await browser.newPage();
    const failedRequests = [];
    page.on('requestfailed', (r) => failedRequests.push(`${r.url()} — ${r.failure()?.errorText}`));
    page.on('response', (r) => {
      if (r.status() >= 400) failedRequests.push(`${r.url()} — HTTP ${r.status()}`);
    });

    await page.setViewport({ width: 1366, height: 900, deviceScaleFactor: 1 });
    await page.goto(PAGE_URL, { waitUntil: 'networkidle2', timeout: 60000 });

    // ── the heading and the meta tags ──
    const h1 = await page.$eval('h1', (el) => el.textContent?.trim() || '');
    check(!!h1, 'the page has a heading', h1);
    const meta = await page.evaluate(() => ({
      title: document.title,
      description: document.querySelector('meta[name="description"]')?.getAttribute('content') || '',
      ogTitle: document.querySelector('meta[property="og:title"]')?.getAttribute('content') || '',
      ogUrl: document.querySelector('meta[property="og:url"]')?.getAttribute('content') || '',
      canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '',
    }));
    check(/Client Guide/i.test(meta.title), 'the document title names the client guide', meta.title);
    check(meta.description.length > 20, 'the meta description is present', meta.description.slice(0, 60));
    check(meta.ogTitle.length > 0, 'the og:title is present', meta.ogTitle);
    check(meta.ogUrl.includes('/client-guide'), 'the og:url points at the guide page', meta.ogUrl);
    check(meta.canonical.includes('/client-guide'), 'the canonical link points at the guide page', meta.canonical);

    // ── the three PDF buttons, with the REAL sizes ──
    await page.waitForSelector('.guide-file', { timeout: 20000 });
    const files = await page.$$eval('.guide-file', (els) =>
      els.map((a) => ({
        label: a.querySelector('.guide-file-name')?.textContent?.trim() || '',
        meta: a.querySelector('.guide-file-meta')?.textContent?.trim() || '',
        href: a.getAttribute('href') || '',
        download: a.getAttribute('download'),
      })),
    );
    check(files.length === 3, 'the page offers three guides', String(files.length));
    check(
      files.map((f) => f.label).join(',') === 'English,Roman English,Bilingual',
      'the three guides are named correctly',
      files.map((f) => f.label).join(', '),
    );
    for (const f of files) {
      check(/\d+\.\d+ MB/.test(f.meta), `the ${f.label} button shows its real size`, f.meta);
      check(f.download === '', `the ${f.label} link is a download`, f.download || '(empty)');
      check(/\?v=/.test(f.href), `the ${f.label} link is cache-busted`, f.href);
      check(/\.pdf$/.test(f.href.split('?')[0]), `the ${f.label} link points at a PDF`, f.href.split('?')[0]);
    }

    // The manifest behind the page (the real size/version/date).
    const manifest = await page.evaluate(async () => {
      const r = await fetch('/downloads/guide.json');
      return r.ok ? await r.json() : null;
    });
    check(!!manifest, 'the manifest is published');
    check(
      !!manifest && manifest.version === '2.36.4',
      'the manifest carries the app version',
      manifest ? manifest.version : 'missing',
    );
    check(
      !!manifest && /^\d{4}-\d{2}-\d{2}$/.test(manifest.buildDate),
      'the manifest carries the build date',
      manifest ? manifest.buildDate : 'missing',
    );
    check(
      !!manifest && manifest.files.length === 3,
      'the manifest lists the three files',
      manifest ? String(manifest.files.length) : 'missing',
    );
    check(
      !!manifest &&
        manifest.files.every((f) => f.bytes > 1000000 && f.sizeMB > 1),
      'the manifest carries the real byte sizes',
      manifest ? manifest.files.map((f) => `${f.id}=${f.bytes}`).join(' ') : 'missing',
    );

    // ── the quick start ──
    const quick = await page.$$eval('.guide-quick-list li', (els) => els.length);
    check(quick === 6, 'the quick start lists six steps', String(quick));

    // ── the search (English) ──
    const totalSteps = await page.$$eval('.guide-step', (els) => els.length);
    check(totalSteps > 40, 'every step is on the page', String(totalSteps));
    await page.type('#guide-search-input', 'held');
    await new Promise((r) => setTimeout(r, 400));
    const filteredSteps = await page.$$eval('.guide-step', (els) => els.length);
    check(
      filteredSteps > 0 && filteredSteps < totalSteps,
      'the search really filters the steps',
      `${totalSteps} → ${filteredSteps}`,
    );
    const statusText = await page.$eval('.guide-search [role="status"]', (el) => el.textContent || '');
    check(/found/.test(statusText), 'the search reports how many steps it found', statusText.trim());

    // A search with no hit.
    await clearSearch(page);
    await page.type('#guide-search-input', 'zzzzz-not-a-real-word');
    await new Promise((r) => setTimeout(r, 400));
    const noHits = await page.$$eval('.guide-step', (els) => els.length);
    check(noHits === 0, 'a search with no hit shows nothing', String(noHits));

    // ── the Roman English text ──
    await clearSearch(page);
    await page.click('.guide-lang-btn[aria-pressed="false"]');
    await page.waitForFunction(
      () => document.querySelectorAll('.guide-step').length > 0,
      { timeout: 20000 },
    );
    const roText = await page.$eval('.guide-step', (el) => el.textContent || '');
    check(
      /aur|karein|hai|karta/i.test(roText),
      'the Roman English text really loads',
      roText.replace(/\s+/g, ' ').slice(0, 70),
    );
    const roButton = await page.$eval('.guide-lang-btn[aria-pressed="true"]', (el) => el.textContent?.trim());
    check(roButton === 'Roman English', 'the language toggle moves', String(roButton));

    // ── the offline QR ──
    const qr = await page.$eval('.guide-qr-img', (img) => ({
      src: img.getAttribute('src') || '',
      width: img.naturalWidth,
      height: img.naturalHeight,
    }));
    check(qr.src.includes('guide-qr.svg'), 'the QR image points at the published SVG', qr.src);
    check(qr.width > 0 && qr.height > 0, 'the QR image really loads', `${qr.width}x${qr.height}`);

    // ── the MIME types the files are served with ──
    const mime = await page.evaluate(async () => {
      const out = [];
      const urls = [
        '/downloads/rokar-pos-client-guide-en.pdf',
        '/downloads/guide.json',
        '/downloads/guide-content.ro.json',
        '/downloads/guide-qr.svg',
      ];
      for (const u of urls) {
        const r = await fetch(u, { method: 'GET' });
        out.push({ url: u, type: r.headers.get('content-type') || '', status: r.status });
      }
      return out;
    });
    for (const m of mime) {
      check(m.status === 200, `${m.url} is served`, `HTTP ${m.status}`);
      if (m.url.endsWith('.pdf')) {
        check(/application\/pdf/.test(m.type), `${m.url} is served as a PDF`, m.type);
      } else if (m.url.endsWith('.json')) {
        check(/application\/json/.test(m.type), `${m.url} is served as JSON`, m.type);
      } else if (m.url.endsWith('.svg')) {
        check(/image\/svg\+xml/.test(m.type), `${m.url} is served as an SVG`, m.type);
      }
    }

    // ── the accessibility bits ──
    const a11y = await page.evaluate(() => ({
      searchLabel: !!document.querySelector('label[for="guide-search-input"]'),
      main: !!document.querySelector('main#main'),
      h2: document.querySelectorAll('h2').length,
      langGroup: !!document.querySelector('[role="group"][aria-label]'),
    }));
    check(a11y.searchLabel, 'the search box has a label');
    check(a11y.main, 'the page has the main landmark');
    check(a11y.h2 >= 3, 'the page has its section headings', String(a11y.h2));
    check(a11y.langGroup, 'the language buttons are a labelled group');

    // ── 360 px ──
    await page.setViewport({ width: 360, height: 740, deviceScaleFactor: 1 });
    await new Promise((r) => setTimeout(r, 400));
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    check(overflow <= 1, 'nothing overflows at 360 px', `${overflow}px`);

    fs.mkdirSync(PROOF_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(PROOF_DIR, 'item7_site_guide_360.png'),
      fullPage: false,
    });
    await page.setViewport({ width: 1366, height: 900, deviceScaleFactor: 1 });
    await new Promise((r) => setTimeout(r, 300));
    await page.screenshot({
      path: path.join(PROOF_DIR, 'item7_site_guide_desktop.png'),
      fullPage: false,
    });

    const realFailures = failedRequests.filter((f) => !f.includes('favicon'));
    check(realFailures.length === 0, 'no request failed on the page', realFailures.join(' | '));

    console.log('');
    console.log(`Site guide checks: ${pass} passed, ${fail} failed`);
    console.log(`screenshots: ${path.join(PROOF_DIR, 'item7_site_guide_360.png')}`);
    console.log(`            ${path.join(PROOF_DIR, 'item7_site_guide_desktop.png')}`);
    if (fail > 0) {
      console.log('FAILED');
      process.exit(1);
    }
    console.log('ALL PASSED');
    process.exit(0);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('test_site_guide crashed:', err && err.stack ? err.stack : err);
  process.exit(1);
});
