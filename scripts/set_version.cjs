#!/usr/bin/env node
/**
 * The version single source of truth.
 *
 * `package.json`'s `version` is the ONLY number anyone writes by hand.
 * Everything else that shows the version to a human or to a tool reads it
 * from there:
 *
 *   - the runtime — `app.getVersion()` (which Electron reads from package.json),
 *   - the release — `scripts/finalize-release.js` reads package.json,
 *   - `package-lock.json` — npm owns it (`npm version` keeps it in step),
 *   - `AGENTS.md` — the agent guide, and THIS script keeps it in step.
 *
 * Before this script the guide carried its own number, and it had already
 * drifted: package.json said 2.34.2 while AGENTS.md still said v2.33.0 — so an
 * agent reading the guide was reading a stale version.
 *
 * Usage:
 *   node scripts/set_version.cjs             write the mirrors
 *   node scripts/set_version.cjs --check     exit 1 if a mirror is stale (CI)
 *   node scripts/set_version.cjs --root DIR  work on another copy (the test)
 *
 * It NEVER writes package-lock.json: npm owns that file's format, so the
 * script only reports a drift there and tells the owner what to run.
 */
const fs = require('node:fs');
const path = require('node:path');

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/** The version in package.json — the ONE source. */
function readSourceVersion(root) {
  const file = path.join(root, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  return String(pkg.version || '');
}

/** The version the guide shows (null when the guide has no version line). */
function readAgentsVersion(root) {
  const file = path.join(root, 'AGENTS.md');
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, 'utf8');
  const index = versionLineIndex(text);
  if (index === -1) return null;
  const match = text.split(/\r?\n/)[index].match(/\*\*v(\d+\.\d+\.\d+[^*]*)\*\*/);
  return match ? match[1] : null;
}

/**
 * The line number of the version line inside the guide's "## Version" section.
 * -1 when there is no such section.
 */
function versionLineIndex(text) {
  const lines = text.split(/\r?\n/);
  const heading = lines.findIndex((line) => /^##\s+Version\s*$/i.test(line.trim()));
  if (heading === -1) return -1;
  for (let i = heading + 1; i < Math.min(lines.length, heading + 10); i++) {
    if (/\*\*v\d+\.\d+\.\d+/.test(lines[i])) return i;
  }
  return -1;
}

/** The guide's text with the version line brought in line. */
function rewriteAgents(text, version) {
  const index = versionLineIndex(text);
  if (index === -1) return null; // no version line — the caller must not guess
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const updated = lines[index].replace(
    /\*\*v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\*\*/,
    `**v${version}**`
  );
  if (updated === lines[index]) return text;
  lines[index] = updated;
  return lines.join(eol);
}

/** The versions package-lock.json carries (npm owns that file). */
function readLockVersions(root) {
  const file = path.join(root, 'package-lock.json');
  if (!fs.existsSync(file)) return null;
  try {
    const lock = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      top: lock.version ? String(lock.version) : null,
      root: lock.packages && lock.packages[''] && lock.packages[''].version
        ? String(lock.packages[''].version)
        : null,
    };
  } catch {
    return null;
  }
}

function main() {
  const argv = process.argv.slice(2);
  const check = argv.includes('--check');
  const rootIndex = argv.indexOf('--root');
  const root =
    rootIndex !== -1 && argv[rootIndex + 1]
      ? path.resolve(argv[rootIndex + 1])
      : path.resolve(__dirname, '..');

  const version = readSourceVersion(root);
  if (!SEMVER.test(version)) {
    console.error(`[set-version] package.json carries an unusable version: ${JSON.stringify(version)}`);
    process.exit(1);
  }

  const problems = [];

  // 1. AGENTS.md — the mirror this script owns.
  const agentsFile = path.join(root, 'AGENTS.md');
  if (!fs.existsSync(agentsFile)) {
    problems.push('AGENTS.md is missing');
  } else {
    const text = fs.readFileSync(agentsFile, 'utf8');
    const current = readAgentsVersion(root);
    if (current === null) {
      problems.push('AGENTS.md has no "**vX.Y.Z**" line under its "## Version" heading');
    } else if (current !== version) {
      if (check) {
        problems.push(`AGENTS.md shows v${current}, package.json says ${version}`);
      } else {
        const updated = rewriteAgents(text, version);
        if (updated === null) {
          problems.push('AGENTS.md has no "**vX.Y.Z**" line under its "## Version" heading');
        } else {
          fs.writeFileSync(agentsFile, updated, 'utf8');
          console.log(`[set-version] AGENTS.md: v${current} -> v${version}`);
        }
      }
    } else {
      console.log(`[set-version] AGENTS.md is in step (v${version}).`);
    }
  }

  // 2. package-lock.json — npm owns it, so this script only reports.
  const lock = readLockVersions(root);
  if (lock) {
    if (lock.top && lock.top !== version) {
      problems.push(`package-lock.json says ${lock.top}, package.json says ${version} (run "npm install")`);
    }
    if (lock.root && lock.root !== version) {
      problems.push(`package-lock.json's root package says ${lock.root}, package.json says ${version} (run "npm install")`);
    }
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`[set-version] ${problem}`);
    if (check) {
      console.error('[set-version] --check: the mirrors are NOT in step.');
      process.exit(1);
    }
    process.exit(1);
  }

  if (check) console.log('[set-version] --check: every mirror is in step.');
  else console.log(`[set-version] The version is ${version} and every mirror agrees.`);
}

main();
