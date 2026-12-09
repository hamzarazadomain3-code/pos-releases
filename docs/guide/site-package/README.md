# The client guide — the website package

This folder is the **ready-to-paste** copy of the Rokar POS client guide for the
marketing site. It was written by `npm run guide:publish`
(`scripts/guide/publish_site.cjs`), which reads the app's own guide source
(`docs/guide/en.json`, `docs/guide/ro.json`, `docs/guide/outline.json` and
`docs/guide/dist/guide.json`) and writes the site's files.

Nothing here is a hand-made summary: every sentence, every button name and
every shortcut key comes from the same files the PDF is built from.

## What is in this folder

| File | What it is |
| --- | --- |
| `ClientGuide.tsx` | The page component (`/client-guide/`). It shows the three PDF buttons, the quick start, the searchable guide text and the offline QR code. |
| `client-guide.css` | The page's styles. The publish script appends them to the site's `src/components/styles-components.css` between two marker comments, so the site's own `npm run verify:contrast` checks them. |
| `downloads/guide.json` | The manifest the page reads: the REAL version, build date and byte sizes of the three PDFs. |
| `downloads/guide-content.en.json` | The English guide text, step by step — this is what the page searches. |
| `downloads/guide-content.ro.json` | The Roman English guide text. |
| `downloads/guide-qr.svg` | The QR code for `/client-guide/`, drawn **offline** (no third-party QR service is called). |

The three PDFs themselves are **not** copied into this folder — they are ~32 MB
and they already live in the app repo at `docs/guide/dist/`. The publish script
copies them into the site's `public/downloads/`.

## The one command

```powershell
cd <the app repo>
npm run guide:publish                       # writes into the sibling site repo
npm run guide:publish -- --site <path>      # or a site repo somewhere else
npm run guide:publish -- --dry-run          # writes nothing, prints the plan
```

It finds the site with `--site`, then `%ROKAR_SITE_DIR%`, then the sibling
`rokar-site` folder next to the app repo's parent.

## The five wirings the script does NOT make (and checks)

The script writes the data and the page, but it does not edit the site's own
files — those are one-line changes in files the site owns. It **verifies** all
five and fails loudly if one is missing, so a half-wired site cannot ship.

1. **`src/App.tsx`** — the route and the lazy import:

   ```tsx
   const ClientGuide = lazy(() => import('./pages/ClientGuide'));
   // ...
   const path = typeof window !== 'undefined' ? window.location.pathname : '';
   const isGuide = path.startsWith('/client-guide');
   // ...
   {isGuide ? (
     <Suspense fallback={<div className="container guide-loading">Loading the client guide…</div>}>
       <ClientGuide />
     </Suspense>
   ) : hash.startsWith('#/admin') ? (
   ```

   The page is lazy on purpose — the site's `npm run verify:bundle` fails if
   the first-load JS grows past its ceiling.

2. **`vercel.json`** — the rewrite, so the clean address works:

   ```json
   { "source": "/client-guide(.*)", "destination": "/index.html" }
   ```

   and the three cache/MIME rules for `/downloads/:file.pdf`,
   `/downloads/:file.json` and `/downloads/:file.svg`.

3. **`src/content.json`** — the nav link:

   ```json
   { "href": "/client-guide/", "label": "Client Guide" }
   ```

4. **`src/components/Footer.tsx`** — the footer link:

   ```tsx
   <a href="/client-guide/">Client Guide (PDF)</a>
   ```

5. **`src/components/Download.tsx`** — the button in the Download section:

   ```tsx
   <a className="btn btn-ghost-dark" href="/client-guide/">
     Client Guide (PDF)
   </a>
   ```

## The file-size check (the host's limits)

The site is deployed to **Vercel** (`vercel.json` + `.vercel/`).

| What | Size | The limit | Verdict |
| --- | --- | --- | --- |
| `rokar-pos-client-guide-en.pdf` | 10,470,583 bytes (9.99 MB) | Vercel: 100 MB of source-file uploads on Hobby, 1 GB on Pro; a single static file may be up to 100 MB | OK |
| `rokar-pos-client-guide-ro.pdf` | 10,487,277 bytes (10.00 MB) | same | OK |
| `rokar-pos-client-guide-bilingual.pdf` | 10,739,061 bytes (10.24 MB) | same | OK |
| all three together | 31,696,921 bytes (30.23 MB) | 100 MB total upload (Hobby) | OK — 3× under the ceiling |
| the page's own JS/HTML | a few KB | the site's own `verify:bundle` ceiling (600 KB first load) | OK — the page is a lazy chunk |

The limits come from Vercel's own limits page
(`https://vercel.com/docs/limits` — "Static File uploads: 100 MB for Hobby,
1 GB for Pro", and "Files: without an account each file can be up to 100 MB").
The numbers above are the **real byte sizes** read from `docs/guide/dist/`,
not estimates — the publish script asserts them against the files it copies.

## Cache busting

Every download link carries `?v=<version>-<buildDate>` (for example
`?v=2.36.4-2026-12-09`), so a new guide is never served from an old cache.
The PDFs and the QR are cached for a year (`immutable`); the two JSON files
are revalidated every five minutes, because they carry the sizes.

## Checking it by hand

```powershell
cd <the app repo>
node scripts/guide/test_site_guide.cjs          # the real browser checks
```

The site has to be built and served first:

```powershell
cd <the site repo>
npm run build
npm run preview -- --port 4173
```
