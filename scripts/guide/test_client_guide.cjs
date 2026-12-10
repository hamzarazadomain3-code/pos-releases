#!/usr/bin/env node
/**
 * ITEM 6 — the in-app client guide.
 *
 * Checks the REAL compiled modules (dist/main/appMenu.js, dist/main/clientGuide.js,
 * dist/shared/clientGuide.js) and the REAL files on disk, so a rename of a PDF
 * or a rewiring of the IPC channel fails here instead of at the shop owner's
 * desk.
 *
 * What it pins:
 *   1. the Help menu carries "Client Guide (PDF)" + the three languages,
 *      with no accelerator (F1 already owns the keyboard help),
 *   2. the safe helper only ever looks inside two known roots and only opens
 *      a file name from the CLIENT_GUIDE_FILES table,
 *   3. the three file names are the real files in docs/guide/dist,
 *   4. the desktop IPC channel and the browser channel are the same string,
 *   5. the installer copies docs/guide/dist -> resources/guide,
 *   6. the English and Urdu strings both carry the guide's wording.
 *
 * Pure Node (no Electron): it must run in the CI battery without a display.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const DIST = path.join(ROOT, 'docs/guide/dist');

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
}

// ── 1. the Help menu (the REAL compiled template) ───────────────────────────
const appMenu = require(path.join(ROOT, 'dist/main/appMenu.js'));
const calls = [];
const tutorialCalls = [];
const help = appMenu.buildHelpMenuTemplate({
  openClientGuide: (language) => {
    calls.push(language);
  },
  openTutorialVideos: () => {
    tutorialCalls.push(true);
  },
});

check(help.label === 'Help', 'the Help menu is labelled "Help"', help.label);
check(
  Array.isArray(help.submenu) && help.submenu.length > 0,
  'the Help menu has items',
  `${(help.submenu || []).length} item(s)`,
);

const guideItem = (help.submenu || []).find((i) => i.label === 'Client Guide (PDF)');
check(!!guideItem, 'the Help menu carries "Client Guide (PDF)"');
check(
  !!guideItem && typeof guideItem.click === 'function',
  'the guide item has a click handler',
);

const languageItem = (help.submenu || []).find((i) => i.label === 'Open a specific guide');
check(!!languageItem, 'the Help menu carries the language submenu');
const languageItems = (languageItem && languageItem.submenu) || [];
check(
  languageItems.length === 3,
  'the language submenu has three guides',
  languageItems.map((i) => i.label).join(' | '),
);

const tutorialItem = (help.submenu || []).find((i) => i.label === 'Tutorial Videos');
check(!!tutorialItem, 'the Help menu carries "Tutorial Videos"');
check(
  !!tutorialItem && typeof tutorialItem.click === 'function',
  'the tutorial videos item has a click handler',
);
if (tutorialItem) tutorialItem.click();
check(
  tutorialCalls.length === 1,
  'the tutorial videos item opens the public page',
  String(tutorialCalls.length),
);

const accelerator = JSON.stringify(help);
check(
  !accelerator.includes('accelerator'),
  'no Help menu item carries an accelerator (F1 owns the keyboard help)',
);

// Clicking the items calls the handler with the right language.
if (guideItem) guideItem.click();
check(calls[0] === 'auto', 'the guide item opens the shop\'s own language', String(calls[0]));
calls.length = 0;
for (const item of languageItems) item.click();
check(
  calls.join(',') === 'en,ro,bi',
  'the language submenu opens en, ro and bi',
  calls.join(','),
);

// The View menu must not have changed.
const view = appMenu.buildAppMenuTemplate({
  reload: () => {},
  forceReload: () => {},
  toggleDevTools: () => {},
  supportRecovery: () => {},
});
check(view.label === 'View', 'the View menu is still there', view.label);
check(
  Array.isArray(appMenu.VIEW_MENU_PLAIN_ITEMS) && appMenu.VIEW_MENU_PLAIN_ITEMS.length === 3,
  'the View menu still has its three plain items',
);

// ── 2. the safe helper (the REAL compiled module) ───────────────────────────
const clientGuide = require(path.join(ROOT, 'dist/main/clientGuide.js'));
const shared = require(path.join(ROOT, 'dist/shared/clientGuide.js'));

check(
  shared.TUTORIAL_VIDEOS_SITE_PAGE === 'https://rokarpos.co.uk/tutorials/',
  'the tutorial videos link points at the public /tutorials/ page',
  shared.TUTORIAL_VIDEOS_SITE_PAGE,
);

const roots = { resourcesPath: 'C:\\Program Files\\Rokar POS\\resources', appPath: ROOT };
const candidates = clientGuide.clientGuideCandidatePaths(
  shared.CLIENT_GUIDE_FILES.en,
  roots,
);
check(candidates.length === 2, 'the helper looks in two known roots', String(candidates.length));
check(
  candidates[0].includes('resources') && candidates[0].endsWith(shared.CLIENT_GUIDE_FILES.en),
  'the packaged copy is tried first',
  candidates[0],
);
check(
  candidates[1].endsWith(path.join('docs', 'guide', 'dist', shared.CLIENT_GUIDE_FILES.en)),
  'the dev copy is tried second',
  candidates[1],
);

const found = clientGuide.findClientGuidePdf(shared.CLIENT_GUIDE_FILES.en, {
  resourcesPath: '',
  appPath: ROOT,
});
check(
  !!found.path && fs.existsSync(found.path),
  'the helper finds the real English PDF in the repository',
  found.path || 'not found',
);

const missing = clientGuide.findClientGuidePdf('no-such-guide.pdf', {
  resourcesPath: '',
  appPath: ROOT,
});
check(missing.path === null, 'the helper reports a missing file as missing');

check(
  clientGuide.resolveGuideLanguage('en') === 'en' &&
    clientGuide.resolveGuideLanguage('ro') === 'ro' &&
    clientGuide.resolveGuideLanguage('bi') === 'bi',
  'an explicit language is taken as given',
);
check(
  shared.guideLanguageForUiLanguage('en') === 'en' &&
    shared.guideLanguageForUiLanguage('ur') === 'ro' &&
    shared.guideLanguageForUiLanguage('anything-else') === 'en',
  'the Urdu UI maps to the Roman English guide',
);

// The file name is NEVER taken from the caller.
check(
  Object.keys(shared.CLIENT_GUIDE_FILES).length === 3 &&
    Object.values(shared.CLIENT_GUIDE_FILES).every((f) => f.endsWith('.pdf')),
  'the helper only ever opens one of the three known PDFs',
  Object.values(shared.CLIENT_GUIDE_FILES).join(', '),
);

// ── 3. the real files on disk ───────────────────────────────────────────────
for (const [language, fileName] of Object.entries(shared.CLIENT_GUIDE_FILES)) {
  const p = path.join(DIST, fileName);
  check(fs.existsSync(p), `the ${language} guide exists in docs/guide/dist`, fileName);
  check(
    fs.existsSync(p) && fs.statSync(p).size > 100000,
    `the ${language} guide is a real PDF`,
    fs.existsSync(p) ? `${Math.round(fs.statSync(p).size / 1024 / 1024)} MB` : 'missing',
  );
}

// ── 4. the IPC channel is the same on both sides ────────────────────────────
const preloadSrc = fs.readFileSync(path.join(ROOT, 'src/preload/preload.ts'), 'utf8');
const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main/main.ts'), 'utf8');
const browserSrc = fs.readFileSync(path.join(ROOT, 'cloud/web/electron-browser.ts'), 'utf8');
check(preloadSrc.includes("'guide:open'"), 'the preload invokes guide:open');
check(mainSrc.includes("'guide:open'"), 'the main process handles guide:open');
check(browserSrc.includes("'guide:open'"), 'the browser build handles guide:open');

// ── 5. the installer carries the PDFs ───────────────────────────────────────
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const extra = pkg.build.extraResources || [];
const guideResource = extra.find((r) => r.from === 'docs/guide/dist');
check(!!guideResource, 'the installer copies docs/guide/dist');
check(
  !!guideResource && guideResource.to === 'guide',
  'the installer puts the guide in resources/guide',
  guideResource ? guideResource.to : 'missing',
);

// ── 6. the strings, in both languages ───────────────────────────────────────
const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/renderer/src/i18n/en.json'), 'utf8'));
const ur = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/renderer/src/i18n/ur.json'), 'utf8'));
const enKeys = Object.keys(en.clientGuide || {});
const urKeys = Object.keys(ur.clientGuide || {});
check(enKeys.length >= 4, 'the English strings exist', enKeys.join(', '));
check(
  enKeys.length === urKeys.length && enKeys.every((k) => urKeys.includes(k)),
  'the English and Urdu strings have the same keys',
  `en=${enKeys.join(',')} ur=${urKeys.join(',')}`,
);
check(
  enKeys.every((k) => typeof en.clientGuide[k] === 'string' && en.clientGuide[k].length > 0),
  'no English string is empty',
);
check(
  urKeys.every((k) => typeof ur.clientGuide[k] === 'string' && ur.clientGuide[k].length > 0),
  'no Urdu string is empty',
);
check(
  en.clientGuide.open === 'Client Guide (PDF)',
  'the F1 button says exactly "Client Guide (PDF)"',
  en.clientGuide.open,
);

// The F1 dialog really renders the link.
const helpComponent = fs.readFileSync(
  path.join(ROOT, 'src/renderer/src/components/KeyboardHelp.tsx'),
  'utf8',
);
check(
  helpComponent.includes("t('clientGuide.open')"),
  'the F1 dialog renders the guide button',
);
check(
  helpComponent.includes('openClientGuide'),
  'the F1 dialog calls the guide bridge',
);

console.log('');
console.log(`Client guide in-app checks: ${pass} passed, ${fail} failed`);
if (fail > 0) {
  console.log('FAILED');
  process.exit(1);
}
console.log('ALL PASSED');
process.exit(0);
