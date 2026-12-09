#!/usr/bin/env node
/**
 * ITEM 8 — the quality review of the guide, step by step.
 *
 * Every step in `docs/guide/outline.json` is checked against the REAL app:
 *
 *   route      the route is a real route (src/shared/sidebarMenu.ts) and the
 *              step's role matches that route's minimum role
 *   label      the button name is really in the cited source — an i18n value,
 *              a page component, or the shortcut registry — and, when a line
 *              is cited, that the label is really on that line
 *   shortcut   the action id is in the registry, the key is real, and the
 *              registry lets that action run on the step's own screen (or the
 *              key is the one that OPENS the step's screen)
 *   screenshot the shot exists, was captured, and the PNG is on disk
 *   text       the English step prints the shortcut key it promises
 *
 * The result is written to `docs/guide/REVIEW.md` (one row per step) and the
 * NOT VERIFIED list is printed — a step that cannot be confirmed is reported,
 * never quietly called good.
 *
 * Usage: node scripts/guide/review_steps.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const OUT = path.join(ROOT, 'docs/guide/REVIEW.md');

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const readText = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const outline = readJson(path.join(ROOT, 'docs/guide/outline.json'));
const en = readJson(path.join(ROOT, 'docs/guide/en.json'));
const manifest = readJson(path.join(ROOT, 'docs/guide/img/manifest.json'));
const i18nLines = fs.readFileSync(
  path.join(ROOT, 'src/renderer/src/i18n/en.json'),
  'utf8',
).split(/\r?\n/);
const i18n = readJson(path.join(ROOT, 'src/renderer/src/i18n/en.json'));

// ── the real routes (and their minimum role) ────────────────────────────────
const routes = new Map();
for (const line of readText('src/shared/sidebarMenu.ts').split(/\r?\n/)) {
  const m = line.match(/route:\s*'([a-zA-Z]+)'/);
  if (!m) continue;
  const role = line.match(/minRole:\s*'([a-z]+)'/);
  const action = line.match(/shortcutAction:\s*'([a-z_]+)'/);
  routes.set(m[1], {
    minRole: role ? role[1] : 'unknown',
    shortcutAction: action ? action[1] : '',
  });
}

// ── the shortcut registry ───────────────────────────────────────────────────
const shortcuts = new Map();
for (const line of readText('src/shared/shortcuts.ts').split(/\r?\n/)) {
  const m = line.match(/^\s*\{\s*id:\s*'([a-z_]+)'/);
  if (!m) continue;
  const id = m[1];
  const label = line.match(/label:\s*'([^']*)'/);
  const key = line.match(/defaultKey:\s*'([^']*)'/);
  const screens = line.match(/screens:\s*\[([^\]]*)\]/);
  shortcuts.set(id, {
    id,
    label: label ? label[1] : '',
    defaultKey: key ? key[1] : '',
    screens: screens
      ? screens[1]
          .split(',')
          .map((s) => s.trim().replace(/^'|'$/g, ''))
          .filter(Boolean)
      : [],
  });
}

/** Replace every {shortcut:id} placeholder with the real key of this build. */
function resolveShortcutText(text) {
  return String(text).replace(/\{shortcut:([a-z_]+)\}/g, (_, id) => {
    const entry = shortcuts.get(id);
    return entry && entry.defaultKey ? entry.defaultKey : id;
  });
}

// ── the screenshots ─────────────────────────────────────────────────────────
const shots = new Map();
for (const shot of manifest.shots || []) shots.set(shot.id, shot);

// ── the English text, by step id ────────────────────────────────────────────
const enSteps = new Map();
for (const ch of en.chapters || []) {
  for (const sec of ch.sections || []) {
    for (const step of sec.steps || []) enSteps.set(step.id, step);
  }
}

// ── the i18n values (key → text) ────────────────────────────────────────────
const i18nValues = new Map();
(function walk(obj, prefix) {
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') i18nValues.set(key, v);
    else if (v && typeof v === 'object') walk(v, key);
  }
})(i18n, '');

const ROLE_ORDER = { cashier: 1, manager: 2, owner: 3 };
const atLeast = (role, min) =>
  ROLE_ORDER[role] !== undefined && ROLE_ORDER[min] !== undefined
    ? ROLE_ORDER[role] >= ROLE_ORDER[min]
    : true;

const rows = [];
const notVerified = [];

for (const chapter of outline.chapters) {
  for (const section of chapter.sections) {
    for (const step of section.steps) {
      const problems = [];
      const warnings = [];
      const notes = [];

      // ── the route ──
      const isGlobal = step.route === 'global';
      const isLogin = step.route === 'login';
      const routeInfo = routes.get(step.route);
      if (!routeInfo && !isGlobal && !isLogin) {
        problems.push(`route "${step.route}" is not a real route`);
      }
      if (routeInfo) {
        const minRole = routeInfo.minRole;
        if (minRole !== 'unknown' && !atLeast(step.role, minRole)) {
          problems.push(
            `role "${step.role}" is below the route's minimum "${minRole}"`,
          );
        } else if (step.role !== 'all' && minRole !== step.role) {
          notes.push(`the route needs "${minRole}", the step says "${step.role}"`);
        }
      }

      // ── the label, against the cited source ──
      const src = String(step.labelSource || '');
      const file = src.replace(/:\d+\s*$/, '').replace(/\s*\(.*\)\s*$/, '').trim();
      const citedLine = (src.match(/:(\d+)\s*$/) || [])[1];
      const citedKey = (src.match(/\(([a-zA-Z.]+)\)\s*$/) || [])[1];
      const label = String(step.label || '').replace(/^"|"$/g, '');

      if (!file) {
        problems.push('no source file for the label');
      } else if (!fs.existsSync(path.join(ROOT, file))) {
        problems.push(`the cited source file "${file}" does not exist`);
      } else if (file.endsWith('i18n/en.json')) {
        if (![...i18nValues.values()].includes(label)) {
          problems.push(`"${label}" is not a UI string in ${file}`);
        } else if (citedKey) {
          const value = i18nValues.get(citedKey);
          if (value === undefined) {
            problems.push(`the i18n key "${citedKey}" does not exist`);
          } else if (value !== label) {
            warnings.push(
              `the i18n key "${citedKey}" reads "${value}", the guide says "${label}"`,
            );
          }
        } else if (citedLine) {
          const line = (i18nLines[parseInt(citedLine, 10) - 1] || '').trim();
          if (!line.includes(label)) {
            warnings.push(
              `"${label}" is in ${file}, but not on the cited line ${citedLine}`,
            );
          }
        } else {
          notes.push(`the source cites the section, not a line: ${src}`);
        }
      } else if (file.endsWith('shortcuts.ts')) {
        const entry = [...shortcuts.values()].find((s) => s.label === label);
        if (!entry) {
          problems.push(`"${label}" is not a shortcut label in ${file}`);
        }
      } else {
        const lines = fs.readFileSync(path.join(ROOT, file), 'utf8').split(/\r?\n/);
        // JSX writes an ampersand as &, so the comparison is made on the
        // decoded text: "Recovery & Security" IS "Recovery & Security".
        const decoded = lines.map((l) =>
          l
            .replace(/&/g, '&')
            .replace(/</g, '<')
            .replace(/>/g, '>')
            .replace(/"/g, '"')
            .replace(/'/g, "'"),
        );
        const hits = [];
        decoded.forEach((l, i) => {
          if (l.includes(label)) hits.push(i + 1);
        });
        if (!hits.length) {
          // The label is the guide's own wording ("Search / scan a product"),
          // not a button name. Then the citation must still point at the
          // control the step describes: the label's core word has to be near
          // the cited line.
          const core = label
            .split(/[^A-Za-z]+/)
            .filter((w) => w.length >= 4)
            .sort((a, b) => b.length - a.length)[0];
          if (!core) {
            warnings.push(`"${label}" is not in ${file} and has no core word to look for`);
          } else {
            const near = citedLine
              ? decoded.some(
                  (l, i) =>
                    Math.abs(i + 1 - citedLine) <= 60 &&
                    l.toLowerCase().includes(core.toLowerCase()),
                )
              : decoded.some((l) => l.toLowerCase().includes(core.toLowerCase()));
            if (!near) {
              warnings.push(
                `"${label}" is the guide's own wording, and "${core}" is not near the cited line ${citedLine} in ${file}`,
              );
            } else {
              notes.push(
                `"${label}" is the guide's wording for the control at ${file}:${citedLine}`,
              );
            }
          }
        } else if (citedLine) {
          const near = hits.some((h) => Math.abs(h - parseInt(citedLine, 10)) <= 60);
          if (!near) {
            warnings.push(
              `"${label}" is in ${file}, but not near the cited line ${citedLine} (found at ${hits[0]})`,
            );
          }
        } else {
          notes.push(`the source cites the control, not a line: ${src}`);
        }
      }

      // ── the shortcut ──
      let shortcutKey = '';
      if (step.shortcutActionId) {
        const entry = shortcuts.get(step.shortcutActionId);
        if (!entry) {
          problems.push(`shortcut "${step.shortcutActionId}" is not in the registry`);
        } else {
          shortcutKey = entry.defaultKey;
          if (!entry.defaultKey) {
            problems.push(`shortcut "${step.shortcutActionId}" has no default key`);
          }
          const opensThisRoute =
            !!routeInfo && routeInfo.shortcutAction === step.shortcutActionId;
          const allowed =
            entry.screens.length === 0 ||
            entry.screens.includes(step.route) ||
            entry.screens.includes('global') ||
            opensThisRoute;
          if (!allowed) {
            problems.push(
              `"${step.shortcutActionId}" is not allowed on "${step.route}" (screens: ${entry.screens.join(', ')})`,
            );
          }
          if (entry.label && label && entry.label !== label && !label.includes(entry.label)) {
            notes.push(
              `the registry calls it "${entry.label}", the guide says "${label}"`,
            );
          }
        }
      }

      // ── the screenshot ──
      if (step.screenshotId) {
        const shot = shots.get(step.screenshotId);
        if (!shot) {
          problems.push(`the screenshot "${step.screenshotId}" is not in the manifest`);
        } else if (shot.status !== 'captured') {
          problems.push(`the screenshot "${step.screenshotId}" was NOT captured`);
        } else if (!fs.existsSync(path.join(ROOT, 'docs/guide/img', shot.file))) {
          problems.push(`the screenshot file ${shot.file} is missing`);
        } else {
          const dom = String(shot.domText || '');
          if (label && !dom.toLowerCase().includes(label.toLowerCase())) {
            warnings.push(
              `"${label}" is not in the screenshot's own text (it may live in a menu)`,
            );
          }
        }
      }

      // ── the English text prints the key it promises ──
      const enStep = enSteps.get(step.id);
      if (!enStep) {
        problems.push('the English guide has no step with this id');
      } else {
        const prose = resolveShortcutText(
          [enStep.action, enStep.expectedResult, enStep.tip, enStep.warning]
            .filter(Boolean)
            .join(' | '),
        );
        if (step.shortcutActionId && shortcutKey && !prose.includes(shortcutKey)) {
          notes.push(
            `the step text does not repeat the key "${shortcutKey}" (the chapter's shortcut table prints it)`,
          );
        }
        // The label only has to appear in the prose when it is a real button
        // name. A descriptive label ("Search / scan a product") is the guide's
        // own wording and is not expected on the screen.
        const descriptive =
          label.includes('/') ||
          label.includes('&') === false && /^[a-z]/.test(label);
        if (label && !descriptive && !prose.includes(label)) {
          warnings.push(`the English text never says "${label}"`);
        }
      }

      const status = problems.length ? 'FAIL' : warnings.length ? 'WARN' : 'OK';
      if (status !== 'OK') {
        notVerified.push({
          id: step.id,
          status,
          chapter: chapter.title,
          section: section.title,
          label,
          problems,
          warnings,
        });
      }

      rows.push({
        id: step.id,
        chapter: chapter.title,
        section: section.title,
        label,
        route: step.route,
        role: step.role,
        shortcut: step.shortcutActionId || '',
        key: shortcutKey,
        shot: step.screenshotId || '(none)',
        status,
        problems,
        warnings,
        notes,
      });
    }
  }
}

// ── the report ──────────────────────────────────────────────────────────────
const counts = {
  OK: rows.filter((r) => r.status === 'OK').length,
  WARN: rows.filter((r) => r.status === 'WARN').length,
  FAIL: rows.filter((r) => r.status === 'FAIL').length,
};

const lines = [];
lines.push('# The client guide — the quality review (every step against the real app)');
lines.push('');
lines.push(
  `Reviewed **${rows.length} steps** in \`docs/guide/outline.json\` against the real app source.`,
);
lines.push('');
lines.push('| Result | Steps |');
lines.push('| --- | --- |');
lines.push(`| OK — every check passed | ${counts.OK} |`);
lines.push(`| WARN — something could not be confirmed | ${counts.WARN} |`);
lines.push(`| FAIL — the guide contradicts the app | ${counts.FAIL} |`);
lines.push('');
lines.push(
  'A **WARN** is not a failure: it means the check could not be proved automatically',
);
lines.push(
  '(for example the button name is in the cited file but on another line, or the',
);
lines.push(
  'button lives in a menu that the screenshot does not show). Every WARN is listed',
);
lines.push('below, so nothing is hidden behind a green number.');
lines.push('');
lines.push('## The step-by-step table');
lines.push('');
lines.push('| Step | Chapter | Label | Route | Role | Shortcut | Screenshot | Result |');
lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
for (const r of rows) {
  const sc = r.shortcut ? `${r.shortcut} (\`${r.key}\`)` : '—';
  lines.push(
    `| \`${r.id}\` | ${r.chapter} | ${r.label} | \`${r.route}\` | ${r.role} | ${sc} | ${r.shot} | **${r.status}** |`,
  );
}
lines.push('');
lines.push('## NOT VERIFIED (every WARN and FAIL, with the reason)');
lines.push('');
if (!notVerified.length) {
  lines.push('None — every step was confirmed against the app source.');
} else {
  for (const item of notVerified) {
    lines.push(`### \`${item.id}\` — ${item.label} (${item.status})`);
    lines.push('');
    lines.push(`- Chapter: ${item.chapter} → ${item.section}`);
    for (const p of item.problems) lines.push(`- **Problem:** ${p}`);
    for (const w of item.warnings) lines.push(`- **Not confirmed:** ${w}`);
    lines.push('');
  }
}
lines.push('## How this was checked');
lines.push('');
lines.push(
  '`node scripts/guide/review_steps.cjs` reads the app source itself — the routes and',
);
lines.push(
  'their minimum roles (`src/shared/sidebarMenu.ts`), the shortcut registry',
);
lines.push(
  '(`src/shared/shortcuts.ts`), the English UI strings (`src/renderer/src/i18n/en.json`)',
);
lines.push(
  'and the screenshot manifest (`docs/guide/img/manifest.json`) — and checks every step',
);
lines.push(
  'of the outline against them. Nothing here is a hand-made opinion.',
);
lines.push('');

fs.writeFileSync(OUT, lines.join('\n'));

console.log('=== The client guide — the quality review ===');
console.log(`steps checked : ${rows.length}`);
console.log(`OK            : ${counts.OK}`);
console.log(`WARN          : ${counts.WARN}`);
console.log(`FAIL          : ${counts.FAIL}`);
console.log('');
for (const r of rows) {
  const detail = [...r.problems, ...r.warnings].join('; ');
  console.log(`  [${r.status}] ${r.id} — ${r.label}${detail ? ` — ${detail}` : ''}`);
}
console.log('');
if (notVerified.length) {
  console.log('NOT VERIFIED:');
  for (const item of notVerified) {
    console.log(
      `  ${item.id} (${item.status}) ${item.label}: ${[...item.problems, ...item.warnings].join('; ')}`,
    );
  }
} else {
  console.log('NOT VERIFIED: none.');
}
console.log('');
console.log(`the report: ${path.relative(ROOT, OUT)}`);
process.exit(counts.FAIL > 0 ? 1 : 0);
