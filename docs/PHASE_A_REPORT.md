# PHASE A — Secrets & Repo Hygiene

**Date:** 2026-12-01
**Status:** DONE
**Version:** 2.34.2

---

## 1. What changed

| File | Change |
| --- | --- |
| `scripts/check-no-secrets.js` | **New.** Two-mode guard (see §3). |
| `scripts/test_noSecrets.cjs` | **New.** 15-check pure-Node test suite. |
| `.gitignore` | Added every build/debug artefact, token helper, key material, real env file and local database pattern found in Phase A. |
| `package.json` | Added `check:secrets`, `check:secrets:packaged`, `test:noSecrets`; wired the guard into **`npm run build`** (source check → build → packaged check); added `!` exclusions to `build.files`. |
| `key.txt`, `err.txt`, `eb-err.txt`, `build-output.txt`, `build-error.txt` | **Removed from the git index only** (`git rm --cached`). The files still exist on disk. |

No application/runtime code was touched in this phase.

---

## 2. Secret / local-data inventory (names only — no values)

### 2.1 Files that were tracked in git (removed from the index)

| File | Size | In git history since | Content check | Action |
| --- | --- | --- | --- | --- |
| `key.txt` | 19 B | `154a32c` | not opened (policy) | **Rotate the key it holds.** See §4. |
| `build-error.txt` | 0 B | `154a32c` | empty | removed from index |
| `build-output.txt` | 429 B | `154a32c` | no token patterns | removed from index |
| `err.txt` | 170 B | `154a32c` | no token patterns | removed from index |
| `eb-err.txt` | 0 B | `154a32c` | empty | removed from index |

`.env` has **never** been in git history (`git log --all -- .env` is empty).

### 2.2 Files on disk, correctly ignored (never tracked, never packaged)

| File / dir | Size | Notes |
| --- | --- | --- |
| `.env` | 873 B | Real runtime secrets. Never committed. |
| `.env.example` | 905 B | Placeholders only — **stays tracked on purpose**. |
| `eb_token.txt` | 40 B | Classic GitHub-token length. Untracked, ignored. **Rotate the token.** |
| `cred_input.txt` | 30 B | Credential input. Untracked, ignored. **Rotate what it holds.** |
| `get_token.cmd`, `get_token.ps1` | 191 / 243 B | Token helper scripts. Ignored. |
| `.wwebjs_auth/`, `.wwebjs_cache/` | — | WhatsApp Web session. Ignored, excluded from the installer. **Log out linked devices** if the folder ever left this PC. |
| `pos.db`, `pos.db-wal`, `pos.db-shm` | 434 KB / 32 KB / 0 B | Local shop database. Ignored. |
| `license-server/test.db` | 20 KB | License-server test DB. The whole `license-server/` checkout is ignored. |
| `ShopKeeper POS/backups/pos-*.db` | 2 files | Local shop backups. Ignored via `*.db`. |

### 2.3 Packaged installer input

`build.files` is an allowlist (`dist/**/*`, `package.json`, `scripts/smoke.js`) plus fixed
`extraResources` (migrations, icon, fonts, voice). None of the files above can enter the
installer through that config; the new `!` patterns add defence-in-depth if the list is ever
widened. The packaged-mode guard scanned **507 real files** from the current `dist/` tree and
found zero violations.

---

## 3. The guard (`scripts/check-no-secrets.js`)

### Modes

| Mode | When it runs | What it checks |
| --- | --- | --- |
| `source` | Start of `npm run build` | Every git-tracked file **plus** every untracked-but-not-ignored file (exactly what `git add -A` would stage). Fails on forbidden **file names**. Falls back to a tree walk when git is unavailable. |
| `packaged` | End of `npm run build` | Exactly electron-builder's input (`dist/**`, `package.json`, `scripts/smoke.js`, `migrations/**`, `resources/**`, `build/icon.ico`). Fails on forbidden names **and** credential-shaped strings. |

### Forbidden names

Real `.env` (not `.env.example`), `key/secret/credential.*`, `eb_token/cred_input/cred_out/token.*`,
`get_token.*`, `pos.db*`, any `*.db|sqlite|sqlite3`, `.wwebjs_auth|cache`, build/debug logs
(`build-output.txt`, `build-error.txt`, `err.txt`, `eb-err.txt`, `*.log`, `*.err`), key material
(`*.pem|key|pfx|p12|jks|keystore`, `id_rsa*`, `id_ed25519*`), `build/puppeteer-cache/`.

### Credential shapes (packaged content)

OpenAI `sk-…`, GitHub `ghp_/github_pat_…`, Slack `xox…`, AWS `AKIA…`, NVIDIA `nvapi-…`,
PEM private-key blocks, long `Bearer …` literals, `ROKAR_SUPPORT_KEY=…`, embedded
`api_key/password/secret/token` assignments, and 64-char hex keys.

### Deliberate allowances (documented, not accidental)

- `dist/main/generated/supportKey.js` (+ `.map`) — the Support Recovery key is **embedded on
  purpose** so offline recovery codes work. It is generated at build time from `.env`, is
  gitignored, and never exists as a tracked source file.
- `scripts/**test**` files — they hold obvious fake credentials as fixtures.
- Placeholder values (`your-…`, `example`, `dummy`, `test`, all-zero/repeated strings,
  snake_case setting names like `assistant_api_key`) and 64-hex strings in `sha256/checksum`
  context (release checksums in docs).

### Wiring

```
npm run build
  └─ npm run check:secrets              # source gate (names)
  └─ npm run build:main
  └─ npm run build:renderer
  └─ npm run check:secrets:packaged     # shipped-content gate (names + strings)
```

`npm run package`, `npm run package:dir` and `npm run release` all run `build`, so the guard
cannot be bypassed by the normal release path.

---

## 4. Credentials the owner MUST rotate

`key.txt` was tracked in a **public** repository since `154a32c`. Treat everything that may
have travelled in the uploaded zip / the public history as compromised:

| # | Credential | Why | Where to rotate |
| --- | --- | --- | --- |
| 1 | **GitHub token** (`eb_token.txt`, 40 B; also `GH_TOKEN`/`GITHUB_TOKEN` in `.env`) | Token-length file present on disk; `.env` shipped in the zip | GitHub → Settings → Developer settings → Tokens → revoke + regenerate |
| 2 | **License-server admin/API key** (`key.txt`, 19 B; `cred_input.txt`, 30 B) | `key.txt` was in public git history; `cred_input.txt` holds a credential | License server admin panel / Cloudflare secrets |
| 3 | **Support Recovery key** (`ROKAR_SUPPORT_KEY` in `.env`) | `.env` travelled in the zip (not in git) | Generate a new 64-hex value; old recovery codes stop working |
| 4 | **Cloudflare API token / account id** (`.env`) | `.env` travelled in the zip | Cloudflare dashboard → API Tokens |
| 5 | **SMTP password** (`.env`) | `.env` travelled in the zip | Mail provider |
| 6 | **Vercel token** (`.env`, if used) | `.env` travelled in the zip | Vercel account settings |
| 7 | **WhatsApp Web session** (`.wwebjs_auth/`) | Session folder travelled in the zip | WhatsApp → Linked devices → log out unknown devices |

The four log files (`err.txt`, `build-output.txt`, `build-error.txt`, `eb-err.txt`) were
scanned for token patterns: **none found** (empty or plain build output).

---

## 5. Gate — commands and real results

| Check | Command | Result |
| --- | --- | --- |
| New guard tests | `npm run test:noSecrets` | **ALL PASSED (15/15)** |
| Source gate | `npm run check:secrets` | **OK — 682 source files, 0 violations** |
| Packaged gate | `npm run check:secrets:packaged` | **OK — 507 packaged files, 0 violations** |
| Typecheck | `npm run typecheck` | **PASS** (main + renderer, forbidden-strings clean, support key injected) |
| UTF-8 scan | `node scripts/test_mojibake.cjs` | **clean** (0 mojibake, 0 U+FFFD) |
| Shortcut registry | `node scripts/test_shortcuts.js` | **37/37** |
| Hold/resume cart | `node scripts/test_hold_resume.js` | **26/26** |
| IPC error boundary | `node scripts/test_ipcError.cjs` | **38/38** |
| Worker/electron shim | `node scripts/test_cloudShim.cjs` | **13/13** |

The 15 guard checks cover: clean tree, real `.env`, `key.txt`, `pos.db`, `.log`, OpenAI key,
bearer token, 64-hex key, support-key allowlist, `.env.example` allowance, placeholder
allowance, missing-`dist` failure, source-mode `key.txt` failure, clean source tree, and the
real repository itself.

---

## 6. Known gaps / honest notes

1. **The full 140+ suite was not run for this phase.** No runtime code changed; the focused
   suites above were chosen to prove the build/preload/shared layers and the Worker shim are
   untouched. The full battery is scheduled to run at the final verification gate.
2. **Git history was not rewritten.** `key.txt` and the log files remain in old commits.
   Purging them requires `git filter-repo` + a force-push and would rewrite every commit;
   that is an owner decision, not an unattended change. Rotation (§4) is mandatory regardless.
3. **Source maps are still packaged** (`tsconfig.main.json` has `sourceMap: true`). They are
   not secrets, but they expose original main-process source to anyone with the installer.
   Optional hardening for a later phase (not changed here to avoid release-size surprises).
4. **Build guard is not a pre-commit hook.** The source gate runs on `npm run build`, not on
   `git commit`. A pre-commit hook can be added if desired.
5. `check-no-secrets.js` scans text files ≤ 3 MB; a secret hidden in a larger bundled asset or
   inside a binary file would not be detected.
