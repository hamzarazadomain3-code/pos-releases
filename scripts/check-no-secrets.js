#!/usr/bin/env node
/**
 * Phase A guard — secrets & local-data hygiene.
 *
 * Two modes:
 *
 *   --mode source    (default for `npm run check:secrets`)
 *       Lists every git-tracked file plus every untracked-but-not-ignored file
 *       (fallback: walks the tree when git is unavailable) and fails on a
 *       forbidden FILE NAME. This is the "nothing secret can be committed"
 *       gate that runs at the START of `npm run build`.
 *
 *   --mode packaged  (default when no --mode is passed)
 *       Scans exactly the files electron-builder will ship — `dist/**`,
 *       `package.json`, `scripts/smoke.js`, `migrations/**`, `resources/**`,
 *       `build/icon.ico` — and fails on a forbidden file name OR a string that
 *       matches a known credential shape. This is the "nothing secret can ship
 *       to a customer" gate that runs at the END of `npm run build`.
 *
 * Forbidden names include real `.env` files (but not `.env.example`), key /
 * token / credential files, local SQLite databases, WhatsApp sessions, build
 * logs and private-key material.
 *
 * Allowlisted on purpose: `dist/main/generated/supportKey.js` (+ its `.map`).
 * That file is generated at build time from `ROKAR_SUPPORT_KEY` and the key is
 * INTENTIONALLY embedded so offline Support Recovery works. It is gitignored
 * and is never a source file.
 *
 * Tested by scripts/test_noSecrets.cjs (`npm run test:noSecrets`).
 *
 * Exit codes: 0 clean, 1 violations, 2 bad arguments.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');

// ---------------------------------------------------------------------------
// Forbidden file names (matched against the basename)
// ---------------------------------------------------------------------------
const NAME_RULES = [
  { re: /^\.env$/i, why: 'real environment file' },
  { re: /^\.env\.(?!example$).+/i, why: 'real environment file' },
  {
    re: /^(key|secret|secrets|credential|credentials)\.(txt|json|ya?ml)$/i,
    why: 'credential file',
  },
  { re: /^(eb_token|cred_input|cred_out|cred|token)\.(txt|json)$/i, why: 'token file' },
  { re: /^get_token\.(ps1|cmd|bat)$/i, why: 'token helper script' },
  { re: /^pos\.db(-wal|-shm|-journal)?$/i, why: 'local shop database' },
  { re: /\.(db|sqlite|sqlite3)(-wal|-shm|-journal)?$/i, why: 'local database' },
  { re: /^(build-output|build-error|err|eb-err)\.txt$/i, why: 'build/debug log' },
  { re: /\.(log|err)$/i, why: 'log file' },
  { re: /\.(pem|key|pfx|p12|jks|keystore)$/i, why: 'key material' },
  { re: /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i, why: 'SSH key' },
];

// Forbidden path segments (a directory name cannot be matched by NAME_RULES)
const PATH_RULES = [
  {
    re: /(^|[\\/])\.wwebjs_(auth|cache)([\\/]|$)/i,
    why: 'WhatsApp session/cache',
  },
  {
    re: /(^|[\\/])build\/puppeteer-cache([\\/]|$)/i,
    why: 'bundled browser cache',
  },
];

// ---------------------------------------------------------------------------
// Credential-shaped strings (packaged mode only)
// ---------------------------------------------------------------------------
const CONTENT_RULES = [
  { re: /\bsk-[A-Za-z0-9_-]{20,}\b/g, why: 'OpenAI-style API key' },
  { re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g, why: 'GitHub token' },
  { re: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/g, why: 'GitHub fine-grained token' },
  { re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, why: 'Slack token' },
  { re: /\bAKIA[0-9A-Z]{16}\b/g, why: 'AWS access key id' },
  { re: /\bnvapi-[A-Za-z0-9_-]{20,}\b/g, why: 'NVIDIA API key' },
  { re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g, why: 'private key block' },
  { re: /\bBearer\s+[A-Za-z0-9._~+/=-]{30,}/g, why: 'bearer token literal' },
  {
    re: /\bROKAR_SUPPORT_KEY\b\s*[:=]\s*['"]?[0-9a-fA-F]{32,}/g,
    why: 'support recovery key in a non-generated file',
  },
  {
    re: /\b(?:smtp_pass|smtp_password|db_password|api_key|apikey|api_secret|auth_token|access_token|secret_key|private_key)\b\s*[:=]\s*['"][^'"\r\n]{12,}['"]/gi,
    why: 'embedded credential',
  },
  { re: /\b[0-9a-fA-F]{64}\b/g, why: '64-char hex key' },
];

// A value that is clearly a placeholder is not a leaked credential.
const PLACEHOLDER_RE =
  /your[-_ ]|example|placeholder|changeme|change-me|dummy|sample|fake|redacted|xxx+|\btest\b|<[^>]+>/i;

// The generated support key is intentionally embedded in the packaged app.
// Test scripts are allowed to hold obvious fake credentials as fixtures.
const CONTENT_ALLOWLIST = [
  /(^|[\\/])dist[\\/]main[\\/]generated[\\/]supportKey\.js(\.map)?$/i,
  /(^|[\\/])scripts[\\/][^\\/]*test[^\\/]*\.(?:c|m)?[jt]s$/i,
];

/** `assistant_api_key` is a setting NAME, not a credential value. */
const SNAKE_CASE_VALUE_RE = /'[a-z][a-z0-9]*(?:_[a-z0-9]+)+'/;

const TEXT_EXTENSIONS = new Set([
  '.js',
  '.cjs',
  '.mjs',
  '.jsx',
  '.ts',
  '.tsx',
  '.json',
  '.map',
  '.html',
  '.htm',
  '.css',
  '.txt',
  '.md',
  '.yml',
  '.yaml',
  '.env',
  '.nsh',
  '.ps1',
  '.cmd',
  '.bat',
  '.xml',
  '.svg',
]);

const MAX_TEXT_BYTES = 3 * 1024 * 1024;

// ---------------------------------------------------------------------------
// File listing
// ---------------------------------------------------------------------------
function walkFiles(dir, out) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(p, out);
    else if (entry.isFile()) out.push(p);
  }
  return out;
}

/**
 * The packaged input, mirroring electron-builder `build.files` +
 * `build.extraResources`. Returns null when `dist/` does not exist (the caller
 * must build first).
 */
function packagedFiles(root) {
  const dist = path.join(root, 'dist');
  if (!fs.existsSync(dist)) return null;

  const files = [];
  walkFiles(dist, files);
  for (const rel of ['package.json', path.join('scripts', 'smoke.js'), path.join('build', 'icon.ico')]) {
    const p = path.join(root, rel);
    if (fs.existsSync(p)) files.push(p);
  }
  for (const rel of [
    'migrations',
    path.join('resources', 'fonts'),
    path.join('resources', 'voice'),
    // The client guide PDFs (extraResources: docs/guide/dist -> resources/guide).
    path.join('docs', 'guide', 'dist'),
  ]) {
    walkFiles(path.join(root, rel), files);
  }
  return files;
}

/**
 * Tracked + untracked-but-not-ignored files — exactly what a `git add -A`
 * would stage. Falls back to a tree walk when git is unavailable.
 */
function sourceFiles(root) {
  try {
    const out = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'ls-files', '-z', '-co', '--exclude-standard'],
      {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      }
    );
    return out
      .split('\0')
      .filter(Boolean)
      .map((rel) => path.join(root, rel));
  } catch {
    /* fall through to a walk */
  }

  const skip = new Set([
    'node_modules',
    '.git',
    'dist',
    'dist_release',
    'release',
    'backups',
    '.wwebjs_auth',
    '.wwebjs_cache',
    'license-server',
    'ShopKeeper POS',
  ]);
  const out = [];
  (function rec(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skip.has(entry.name)) rec(p);
      } else if (entry.isFile()) {
        out.push(p);
      }
    }
  })(root);
  return out;
}

// ---------------------------------------------------------------------------
// Scanning
// ---------------------------------------------------------------------------
function nameViolation(rel) {
  const base = path.basename(rel);
  for (const rule of NAME_RULES) {
    if (rule.re.test(base)) return rule.why;
  }
  for (const rule of PATH_RULES) {
    if (rule.re.test(rel)) return rule.why;
  }
  return null;
}

function scanFile(file, root, issues) {
  const rel = path.relative(root, file) || path.basename(file);

  const nameWhy = nameViolation(rel);
  if (nameWhy) {
    issues.push({ rel, line: 0, why: nameWhy });
    return; // no point scanning the contents of a forbidden file
  }

  if (CONTENT_ALLOWLIST.some((re) => re.test(file))) return;

  const ext = path.extname(file).toLowerCase();
  if (!TEXT_EXTENSIONS.has(ext)) return;

  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return;
  }
  if (stat.size > MAX_TEXT_BYTES) return;

  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return;
  }

  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length < 20) continue;
    for (const rule of CONTENT_RULES) {
      rule.re.lastIndex = 0;
      let match;
      while ((match = rule.re.exec(line)) !== null) {
        const value = match[0];

        // Intentionally fake values and repeated characters (e.g. an all-zero
        // support-key shim) are not leaks.
        const repeated = /^(.)\1+$/.test(value);
        const settingName = rule.why === 'embedded credential' && SNAKE_CASE_VALUE_RE.test(value);
        const hashContext =
          rule.why === '64-char hex key' &&
          /sha(?:256|512)|checksum|integrity|\bhash\b/i.test(
            line.slice(Math.max(0, match.index - 48), match.index)
          );

        if (!PLACEHOLDER_RE.test(value) && !repeated && !settingName && !hashContext) {
          issues.push({ rel, line: i + 1, why: rule.why });
          break; // one finding per rule per line is enough
        }
        if (match.index === rule.re.lastIndex) rule.re.lastIndex++;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function usage() {
  console.log(
    'Usage: node scripts/check-no-secrets.js [--mode packaged|source] [--root <dir>]\n' +
      '  packaged (default)  scan the files electron-builder will ship\n' +
      '  source              scan tracked + untracked-not-ignored file names\n'
  );
}

function parseArgs(argv) {
  const args = { mode: 'packaged', root: ROOT };
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--mode') {
      args.mode = argv[++i];
    } else if (arg === '--root') {
      args.root = path.resolve(argv[++i]);
    } else if (arg === '--help' || arg === '-h') {
      usage();
      process.exit(0);
    } else {
      console.error(`[secrets] unknown argument: ${arg}`);
      usage();
      process.exit(2);
    }
  }
  if (args.mode !== 'packaged' && args.mode !== 'source') {
    console.error(`[secrets] invalid --mode: ${args.mode}`);
    usage();
    process.exit(2);
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv);
  const files = args.mode === 'source' ? sourceFiles(args.root) : packagedFiles(args.root);

  if (files === null) {
    console.error(
      `[secrets] FAIL — ${path.join(args.root, 'dist')} not found. ` +
        'Run this check after `npm run build`, or use --mode source.'
    );
    process.exit(1);
  }

  const issues = [];
  for (const file of files) scanFile(file, args.root, issues);

  // De-duplicate (same file/line/reason can be produced by overlapping rules)
  const seen = new Set();
  const unique = issues.filter((issue) => {
    const key = `${issue.rel}:${issue.line}:${issue.why}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  if (unique.length > 0) {
    console.error(
      `[secrets] FAIL — ${unique.length} violation(s) across ${files.length} ${args.mode} file(s):`
    );
    for (const issue of unique.slice(0, 60)) {
      const at = issue.line ? `${issue.rel}:${issue.line}` : issue.rel;
      console.error(`  ${at} — ${issue.why}`);
    }
    if (unique.length > 60) console.error(`  ... and ${unique.length - 60} more`);
    console.error(
      '\nRemove the file, or move the value into .env / the secret vault at runtime. ' +
        'Never commit or package it.'
    );
    process.exit(1);
  }

  console.log(
    `[secrets] OK — no secrets or local data in ${files.length} ${args.mode} file(s).`
  );
}

main();
