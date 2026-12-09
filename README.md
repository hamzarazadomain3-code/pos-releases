# Rokar POS

Local Billing & Inventory Management System for small retail shops.

## Tech Stack

- **Electron** (desktop shell)
- **React + TypeScript** (renderer UI)
- **Vite** (bundler / dev server)
- **SQLite** (`node:sqlite`, built into Node 24 — no native compilation needed)
- Lightweight built-in migration runner (migrations in `migrations/`)
- **electron-builder** for packaging Windows installer

## Project Structure

```
pos-app/
├── src/
│   ├── main/          # Electron main process
│   │   ├── main.ts    # Window creation, IPC handlers
│   │   └── db.ts      # SQLite initialization & migrations
│   ├── preload/
│   │   └── preload.ts # contextBridge API for renderer
│   ├── renderer/      # React app
│   │   ├── index.html
│   │   └── src/
│   │       ├── main.tsx
│   │       ├── App.tsx
│   │       └── styles.css
│   └── shared/        # Shared types between main & renderer
├── migrations/        # SQL migrations (run by Umzug)
├── dist/              # Compiled output (main + renderer)
├── release/           # electron-builder output
├── package.json
├── tsconfig.json
├── tsconfig.main.json
├── tsconfig.renderer.json
└── vite.config.ts
```

## Setup

```bash
npm install
```

## Development

```bash
npm run dev
```

This starts:
- Vite dev server (http://localhost:5173)
- TypeScript compiler in watch mode (compiles main process to `dist/main`)
- Electron app loading the dev server

## Build

```bash
npm run build
```

Outputs compiled main process (`dist/main`) and built renderer (`dist/renderer`).

## Client Guide (PDF)

Rokar POS ships a printed-style **client guide** for the shop owner and the
cashier: three PDFs (English, Roman English, and English + Roman English
bilingual) built from the real app, with real screenshots.

| File | What it is |
|------|------------|
| `docs/guide/outline.json` | The 9-chapter outline, written from the real routes, labels and shortcuts |
| `docs/guide/en.json` | The English text for every step |
| `docs/guide/ro.json` | The Roman English text for every step (same step ids) |
| `docs/guide/img/*.png` | 32 screenshots captured from the real app against a throwaway demo database |
| `docs/guide/dist/*.pdf` | The three built PDFs |
| `docs/guide/dist/guide.json` | The manifest the website and the app read: version, build date, real byte sizes |

### Rebuild it

```bash
npm run guide:seed      # fresh throwaway demo DB (never the shop's own pos.db)
npm run guide:capture   # real Electron UI -> one PNG per screenshot id
npm run guide:build     # the three PDFs + guide.json
npm run guide:test      # shortcut resolution + version check + PDF verification
npm run guide:all       # all four, in order
```

`guide:seed` and `guide:capture` write ONLY to a temporary database and to
`docs/guide/img/`. `guide:build` writes only to `docs/guide/dist/`. No step ever
opens the shop's own `pos.db`.

### Checks

- `scripts/guide/validate_shortcuts.cjs` — every `{shortcut:id}` in the content
  resolves against the live registry in `src/shared/shortcuts.ts`, and the
  English/Roman English step ids match.
- `scripts/guide/check_version.cjs` — the guide, its manifest and the PDFs all
  carry the **same version as `package.json`**. A version bump without a guide
  rebuild fails here.
- `scripts/guide/verify_pdf.cjs` — page count, chapter titles, version string,
  image placements, TOC links, PDF bookmarks, `/Alt` text, metadata, no blank
  pages, the forbidden-text scan, and a contact sheet.

### In the app

The guide opens from **Help → Client Guide (PDF)** and from the **F1** shortcut
dialog. The PDFs are copied into the installer through `build.extraResources`
(`docs/guide/dist` → `resources/guide`).

## Package (Windows Installer)

```bash
npm run package
```

Creates an NSIS installer in `release/`.

## Database

- Stored at `%APPDATA%\ShopKeeper POS\pos.db` (Windows). The internal folder name predates the Rokar rebrand — your data is safe here.
- Migrations live in `migrations/` and run automatically on app start.

## Roadmap (MVP)

1. Inventory & Stock CRUD
2. Barcode generation & scanning
3. Billing / POS screen
4. Udhaar (Credit) ledger
5. Tax configuration
6. Receipt printing

## License

Commercial – annual subscription.

## Changelog

### v1.5.7 (2026-08-19)
#### ✨ New Features
- **Decimal Quantity Support**: 0.78 kg, 1.5 liter — 6-digit decimal precision in Gram/Kilogram mode
- **BayLan RLS1100 Scale Integration**: Weight-embedded barcodes (`2PPPPPPWWWWWC`) scan & auto-calculate weight × rate
- **Visual Analytics Dashboard**: Hourly sales trend line chart, top-5 products bar/pie charts, daily summary cards
- **Barcode Sticker Printer**: 38×25mm / 50×30mm / 100×50mm thermal labels (JsBarcode, CODE128)
- **WhatsApp Receipt Alerts**: Customer receipts via WhatsApp (QR pairing in Settings, optional)
- **Receipt Customization**: `receipt_settings` table (shop name, address, footer, paper width) merged into printed receipts

#### 🐛 Fixes
- Gram mode integer forcing removed (decimals now supported everywhere in billing)
- Unit name always shown on receipt (base units included)
- Scale item handling improved (`setScannerLastSeen` on scale scans)
- whatsapp-web.js `Client` export resolution fixed; headless-shell browser bundled for packaged installs

#### 📦 Package Changes
- Added: `recharts`, `jsbarcode`, `whatsapp-web.js`, `qrcode`
- Installer: bundles Chrome for Testing (headless shell) for WhatsApp receipts
