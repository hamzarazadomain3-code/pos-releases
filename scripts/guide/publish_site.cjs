#!/usr/bin/env node
/**
 * ITEM 7 — publish the client guide to the Rokar marketing site.
 *
 * What it writes into the site:
 *
 *   public/downloads/rokar-pos-client-guide-{en,ro,bilingual}.pdf  the PDFs
 *   public/downloads/guide.json                 the manifest (REAL size/version/date)
 *   public/downloads/guide-content.en.json      the English text, step by step
 *   public/downloads/guide-content.ro.json      the Roman English text, step by step
 *   public/downloads/guide-qr.svg                an OFFLINE QR code for the page
 *   src/pages/ClientGuide.tsx                   the page component
 *   src/components/styles-components.css        the page's styles (one block)
 *
 * What it does NOT do: it never deploys, never pushes and never edits the
 * site's App.tsx / vercel.json / content.json — those are one-line wirings the
 * README in this folder lists, and the script VERIFIES they are in place, so a
 * site that was never wired fails loudly instead of shipping a dead page.
 *
 * Usage:
 *   node scripts/guide/publish_site.cjs [--site <path>] [--dry-run]
 *
 *   --site <path>   the site repository (default: %ROKAR_SITE_DIR%, then the
 *                   sibling ../rokar-site folder next to this repo's parent)
 *   --dry-run       write nothing; print what would happen
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const PACKAGE_DIR = path.join(ROOT, 'docs/guide/site-package');
const GUIDE_DIST = path.join(ROOT, 'docs/guide/dist');

const SITE_URL = 'https://rokarpos.co.uk';
const PAGE_PATH = '/client-guide/';
const DOWNLOAD_DIR = 'downloads';

let failures = 0;
function check(ok, label, detail) {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? ` — ${detail}` : ''}`);
  return ok;
}

function section(title) {
  console.log(`\n── ${title} ──`);
}

// ── arguments ───────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const siteArgIndex = args.indexOf('--site');
const siteArg = siteArgIndex >= 0 ? args[siteArgIndex + 1] : '';

/** The site repository: --site, then %ROKAR_SITE_DIR%, then the sibling folder. */
function findSiteDir() {
  const candidates = [];
  if (siteArg) candidates.push(path.resolve(siteArg));
  if (process.env.ROKAR_SITE_DIR) candidates.push(path.resolve(process.env.ROKAR_SITE_DIR));
  // <repo>/billing softwere/pos-app -> <workspace>/rokar-site
  candidates.push(path.resolve(ROOT, '..', '..', 'rokar-site'));
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'package.json')) && fs.existsSync(path.join(dir, 'src'))) {
      return dir;
    }
  }
  return null;
}

// ── the guide source ────────────────────────────────────────────────────────
function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/**
 * The shortcut registry — the ONE source of truth for every key.
 * The same reader the PDF builder uses, so the page and the PDF always print
 * the same key.
 */
function readShortcutRegistry() {
  const file = path.join(ROOT, 'src/shared/shortcuts.ts');
  const map = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*\{\s*id:\s*'([a-z_]+)'/);
    if (!m) continue;
    const id = m[1];
    const label = line.match(/label:\s*'([^']*)'/);
    const key = line.match(/defaultKey:\s*'([^']*)'/);
    map[id] = { id, label: label ? label[1] : id, defaultKey: key ? key[1] : '' };
  }
  return map;
}

/** The six Quick Start steps — read from the PDF builder, never a second copy. */
function readQuickStartIds() {
  const file = path.join(ROOT, 'scripts/guide/build_pdf.cjs');
  const src = fs.readFileSync(file, 'utf8');
  const m = src.match(/const QUICK_START_IDS\s*=\s*\[([\s\S]*?)\];/);
  if (!m) {
    throw new Error(
      'QUICK_START_IDS could not be read from scripts/guide/build_pdf.cjs — ' +
        'the publish script must not keep its own copy of the quick start.',
    );
  }
  const ids = [];
  const re = /'([a-z0-9_]+)'/g;
  let hit;
  while ((hit = re.exec(m[1])) !== null) ids.push(hit[1]);
  return ids;
}

/** Replace every {shortcut:id} placeholder with the real key of this build. */
function resolveShortcutText(text, registry) {
  return String(text).replace(/\{shortcut:([a-z_]+)\}/g, (_, id) => {
    const entry = registry[id];
    return entry && entry.defaultKey ? entry.defaultKey : id;
  });
}

function findStep(content, id) {
  for (const ch of content.chapters || []) {
    for (const sec of ch.sections || []) {
      for (const step of sec.steps || []) {
        if (step.id === id) return { chapter: ch, section: sec, step };
      }
    }
  }
  return null;
}

/** The searchable text for one language. */
function buildContent(source, registry, quickStartIds) {
  const chapters = (source.chapters || []).map((ch, chIdx) => ({
    id: ch.id,
    title: ch.title,
    intro: ch.intro || '',
    recap: ch.recap || '',
    sections: (ch.sections || []).map((sec) => ({
      id: sec.id,
      title: sec.title,
      steps: (sec.steps || []).map((step, stepIdx) => {
        // Continuous per-chapter step numbers: 1.1, 1.2, 1.3...
        const runningNo = ch.sections
          .flatMap((s) => s.steps)
          .findIndex((s) => s.id === step.id) + 1;
        return {
          id: step.id,
          no: runningNo,
          label: String(step.label || '').replace(/^"|"$/g, ''),
          action: resolveShortcutText(step.action || '', registry),
          result: resolveShortcutText(step.expectedResult || '', registry),
          shortcut: step.shortcutActionId
            ? (registry[step.shortcutActionId] || {}).defaultKey || ''
            : '',
          tip: resolveShortcutText(step.tip || '', registry),
          warning: resolveShortcutText(step.warning || '', registry),
          page: step.page || '',
          route: step.route || '',
          role: step.role || '',
        };
      }),
    })),
  }));

  const quickStart = quickStartIds
    .map((id) => {
      const found = findStep(source, id);
      if (!found) return null;
      return {
        id,
        label: String(found.step.label || '').replace(/^"|"$/g, ''),
        action: resolveShortcutText(found.step.action || '', registry),
      };
    })
    .filter(Boolean);

  return {
    language: source.language,
    label: source.language === 'ro' ? 'Roman English' : 'English',
    quickStart,
    chapters,
  };
}

// ── the site manifest ───────────────────────────────────────────────────────
function buildManifest(guideJson) {
  const cacheKey = `${guideJson.version}-${guideJson.buildDate}`;
  return {
    schemaVersion: 1,
    app: 'Rokar POS',
    version: guideJson.version,
    buildDate: guideJson.buildDate,
    generatedAt: guideJson.generatedAt,
    siteUrl: `${SITE_URL}${PAGE_PATH}`,
    cacheKey,
    files: guideJson.files.map((f) => ({
      id: f.id,
      label: f.label,
      file: f.file,
      bytes: f.bytes,
      sizeMB: f.sizeMB,
      url: `/${DOWNLOAD_DIR}/${f.file}`,
    })),
  };
}

/** The QR code, drawn OFFLINE (no third-party QR service is ever called). */
async function buildQrSvg(url) {
  const QRCode = require('qrcode');
  return QRCode.toString(url, {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 360,
    color: { dark: '#041c15', light: '#ffffff' },
  });
}

// ── the one-line wirings the script does NOT make ───────────────────────────
const WIRINGS = [
  {
    file: 'src/App.tsx',
    must: [
      { label: 'imports the page', find: /import\(['"]\.\/pages\/ClientGuide['"]\)/ },
      { label: 'renders it on /client-guide', find: /\/client-guide/ },
    ],
  },
  {
    file: 'vercel.json',
    must: [{ label: 'rewrites /client-guide to the app shell', find: /"source"\s*:\s*"\/client-guide/ }],
  },
  {
    file: 'src/content.json',
    must: [{ label: 'has the nav link', find: /"href"\s*:\s*"\/client-guide\/"/ }],
  },
  {
    file: 'src/components/Footer.tsx',
    must: [{ label: 'has the footer link', find: /\/client-guide\// }],
  },
  {
    file: 'src/components/Download.tsx',
    must: [{ label: 'has the Download-section button', find: /\/client-guide\// }],
  },
];

function writeFile(target, content) {
  if (dryRun) {
    console.log(`     would write ${path.relative(SITE_DIR, target)} (${content.length} bytes)`);
    return;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

/** Replace the CSS block between the markers, or append it once. */
function mergeCss(cssPath, css) {
  const START = '/* ─── The client guide page (/client-guide/) ───';
  const END = '/* ── end client guide ── */';
  let current = '';
  try {
    current = fs.readFileSync(cssPath, 'utf8');
  } catch {
    current = '';
  }
  const start = current.indexOf(START);
  const end = current.indexOf(END);
  if (start >= 0 && end > start) {
    const next = current.slice(0, start) + css.trimEnd() + current.slice(end + END.length);
    writeFile(cssPath, next);
    return 'replaced';
  }
  const next = current.trimEnd() + '\n\n' + css.trimEnd() + '\n';
  writeFile(cssPath, next);
  return 'appended';
}

let SITE_DIR = null;

async function main() {
  console.log('=== Rokar POS — publish the client guide to the site ===');

  section('The guide source');
  const guideJson = readJson(path.join(GUIDE_DIST, 'guide.json'));
  const en = readJson(path.join(ROOT, 'docs/guide/en.json'));
  const ro = readJson(path.join(ROOT, 'docs/guide/ro.json'));
  const registry = readShortcutRegistry();
  const quickStartIds = readQuickStartIds();

  check(
    guideJson.version === readJson(path.join(ROOT, 'package.json')).version,
    'the guide version matches package.json',
    guideJson.version,
  );
  check(quickStartIds.length === 6, 'the quick start has six steps', String(quickStartIds.length));
  console.log(`   ${guideJson.files.length} PDF(s) · v${guideJson.version} · built ${guideJson.buildDate}`);

  section('The site repository');
  SITE_DIR = findSiteDir();
  if (!check(!!SITE_DIR, 'the site repository was found', siteArg || process.env.ROKAR_SITE_DIR || '(default)')) {
    console.log('\nFAILED: no site repository. Pass --site <path> or set ROKAR_SITE_DIR.');
    process.exit(1);
  }
  console.log(`   ${SITE_DIR}`);
  const downloadRoot = path.join(SITE_DIR, 'public', DOWNLOAD_DIR);

  section('The files');
  const manifest = buildManifest(guideJson);
  const enContent = buildContent(en, registry, quickStartIds);
  const roContent = buildContent(ro, registry, quickStartIds);

  // The PDFs.
  for (const f of guideJson.files) {
    const from = path.join(GUIDE_DIST, f.file);
    const to = path.join(downloadRoot, f.file);
    if (!fs.existsSync(from)) {
      check(false, `the ${f.label} PDF exists in docs/guide/dist`, f.file);
      continue;
    }
    const bytes = fs.statSync(from).size;
    check(bytes === f.bytes, `the ${f.label} PDF is the size the manifest claims`, `${bytes} bytes`);
    if (!dryRun) {
      fs.mkdirSync(downloadRoot, { recursive: true });
      fs.copyFileSync(from, to);
    } else {
      console.log(`     would copy ${f.file} (${bytes} bytes)`);
    }
  }

  // The manifest + the searchable text.
  writeFile(
    path.join(downloadRoot, 'guide.json'),
    JSON.stringify(manifest, null, 2) + '\n',
  );
  writeFile(
    path.join(downloadRoot, 'guide-content.en.json'),
    JSON.stringify(enContent, null, 2) + '\n',
  );
  writeFile(
    path.join(downloadRoot, 'guide-content.ro.json'),
    JSON.stringify(roContent, null, 2) + '\n',
  );

  // The offline QR.
  const qrSvg = await buildQrSvg(manifest.siteUrl);
  writeFile(path.join(downloadRoot, 'guide-qr.svg'), qrSvg);

  // The page component + its styles.
  const pageSource = path.join(PACKAGE_DIR, 'ClientGuide.tsx');
  const cssSource = path.join(PACKAGE_DIR, 'client-guide.css');
  check(fs.existsSync(pageSource), 'the page component is in the package folder', 'docs/guide/site-package');
  check(fs.existsSync(cssSource), 'the page styles are in the package folder', 'docs/guide/site-package');
  if (fs.existsSync(pageSource)) {
    writeFile(path.join(SITE_DIR, 'src/pages/ClientGuide.tsx'), fs.readFileSync(pageSource, 'utf8'));
  }
  if (fs.existsSync(cssSource)) {
    const css = fs.readFileSync(cssSource, 'utf8');
    const how = mergeCss(path.join(SITE_DIR, 'src/components/styles-components.css'), css);
    console.log(`     the stylesheet block was ${how}`);
  }

  section('The one-line wirings (not written by this script)');
  for (const wiring of WIRINGS) {
    const p = path.join(SITE_DIR, wiring.file);
    let src = '';
    try {
      src = fs.readFileSync(p, 'utf8');
    } catch {
      check(false, `${wiring.file} exists`);
      continue;
    }
    for (const must of wiring.must) {
      check(must.find.test(src), `${wiring.file} ${must.label}`);
    }
  }

  section('The package folder (the copy the owner can paste by hand)');
  const packageDownloads = path.join(PACKAGE_DIR, 'downloads');
  writeFile(path.join(packageDownloads, 'guide.json'), JSON.stringify(manifest, null, 2) + '\n');
  writeFile(path.join(packageDownloads, 'guide-content.en.json'), JSON.stringify(enContent, null, 2) + '\n');
  writeFile(path.join(packageDownloads, 'guide-content.ro.json'), JSON.stringify(roContent, null, 2) + '\n');
  writeFile(path.join(packageDownloads, 'guide-qr.svg'), qrSvg);
  console.log(`   ${path.relative(ROOT, packageDownloads)}`);

  console.log('');
  if (failures > 0) {
    console.log(`FAILED: ${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log('ALL PASSED: the client guide is published to the site (nothing was deployed).');
  console.log(`   page:  ${manifest.siteUrl}`);
  for (const f of manifest.files) {
    console.log(`   file:  ${SITE_URL}${f.url} (${f.sizeMB} MB)`);
  }
}

main().catch((err) => {
  console.error('publish_site failed:', err && err.stack ? err.stack : err);
  process.exit(1);
});
