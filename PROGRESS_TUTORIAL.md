# Rokar POS Tutorial Video — Progress Ledger

**Branch:** `feature/tutorial-video` (no release, no version bump, no push)
**Demo profile only:** `E:\temp\tutorial\userdata` (shop "Demo Bakery", fake customers / suppliers / products)
**Videos (outside git):** `E:\temp\tutorial\out`
**Committable files:** `scripts/tutorial/**`, `package.json`, `PROGRESS_TUTORIAL.md`, `REPORT_TUTORIAL.md`

The app UI stays in **English** for both language versions. The Roman Urdu version
carries a Roman Urdu voice-over and Roman Urdu subtitles; the English version
carries an English voice-over and English subtitles.

## Re-run commands

```powershell
npm run tutorial:seed      # fresh demo database in E:\temp\tutorial\userdata
npm run tutorial:record    # record every chapter (one raw mp4 + timeline + still each)
npm run tutorial:voice     # edge-tts per step (ur-PK-AsadNeural / en-GB-RyanNeural)
npm run tutorial:compose   # burn subtitles, join audio, build both full videos + QC
```

## Chapter ledger

Durations are read from `ffprobe`; they are never estimated.

**Final result: 14 of 14 chapters DONE. 0 failed, 0 skipped.**

| # | Chapter | Status | Raw video | Subtitles (EN / UR) | Raw | EN cut | UR cut |
|---|---------|--------|-----------|---------------------|-----|--------|--------|
| 01 | Introduction, Installation and Login | DONE | `out/chapters/01-intro-login.raw.mp4` | `01-intro-login.en.srt` / `01-intro-login.ur.srt` | 149.6s | 180.3s | 190.7s |
| 02 | Dashboard | DONE | `out/chapters/02-dashboard.raw.mp4` | `02-dashboard.en.srt` / `02-dashboard.ur.srt` | 114.7s | 125.4s | 128.4s |
| 03 | Billing Basics and Keyboard Shortcuts | DONE | `out/chapters/03-billing-basics.raw.mp4` | `03-billing-basics.en.srt` / `03-billing-basics.ur.srt` | 166.2s | 188.7s | 201.6s |
| 04 | Customer Discounts and the Quick Sale Screen | DONE | `out/chapters/04-customer-discount-quicksale.raw.mp4` | `04-customer-discount-quicksale.en.srt` / `04-customer-discount-quicksale.ur.srt` | 127.7s | 154.8s | 166.6s |
| 05 | Returns, Refunds, Voids and Sales History | DONE | `out/chapters/05-returns-void-history.raw.mp4` | `05-returns-void-history.en.srt` / `05-returns-void-history.ur.srt` | 229.0s | 263.3s | 284.4s |
| 06 | Udhaar / Khata | DONE | `out/chapters/06-udhaar-khata.raw.mp4` | `06-udhaar-khata.en.srt` / `06-udhaar-khata.ur.srt` | 149.8s | 176.5s | 186.7s |
| 07 | Inventory | DONE | `out/chapters/07-inventory.raw.mp4` | `07-inventory.en.srt` / `07-inventory.ur.srt` | 160.4s | 184.1s | 185.3s |
| 08 | Purchases, Suppliers, Purchase Orders and Excel Import | DONE | `out/chapters/08-purchases.raw.mp4` | `08-purchases.en.srt` / `08-purchases.ur.srt` | 196.1s | 206.9s | 219.8s |
| 09 | Expenses, Shifts and the Cash Drawer | DONE | `out/chapters/09-expenses-shifts-drawer.raw.mp4` | `09-expenses-shifts-drawer.en.srt` / `09-expenses-shifts-drawer.ur.srt` | 170.9s | 197.9s | 214.9s |
| 10 | Reports | DONE | `out/chapters/10-reports.raw.mp4` | `10-reports.en.srt` / `10-reports.ur.srt` | 149.2s | 167.9s | 182.7s |
| 11 | Label Studio / Barcode and the Receipt / Invoice Designer | DONE | `out/chapters/11-labels-designer.raw.mp4` | `11-labels-designer.en.srt` / `11-labels-designer.ur.srt` | 214.1s | 248.5s | 266.5s |
| 12 | Settings, Admin Panel, Users, Shortcuts, Business Day and Time Zone | DONE | `out/chapters/12-settings-admin.raw.mp4` | `12-settings-admin.en.srt` / `12-settings-admin.ur.srt` | 224.4s | 265.8s | 281.0s |
| 13 | Backup and Restore, Security, Licensing, Web Version and FAQ | DONE | `out/chapters/13-backup-security.raw.mp4` | `13-backup-security.en.srt` / `13-backup-security.ur.srt` | 189.8s | 218.6s | 233.3s |
| 14 | Extras | DONE | `out/chapters/14-extras.raw.mp4` | `14-extras.en.srt` / `14-extras.ur.srt` | 156.2s | 171.5s | 187.6s |
| | **Totals** | **14/14 DONE** | | | **2398.0s** | **2750.3s** | **2929.4s** |

**The two full videos:**

| File | Size | Duration | Audio | Resolution |
|---|---|---|---|---|
| `out/Rokar_POS_Tutorial_EN.mp4` | 103.31 MB | 2750.3s | mean −25.1 dB | 1920×1080 |
| `out/Rokar_POS_Tutorial_UR.mp4` | 110.40 MB | 2929.4s | mean −26.5 dB | 1920×1080 |

**Status legend:** `PENDING` (not started) · `RECORDED` (raw video + still on disk) ·
`NARRATED` (voice + subtitles written) · `DONE` (final chapter video exists and passed QC) ·
`FAILED` (three attempts, skipped — the reason is in the report) · `SKIPPED` (module does not exist).

## Checkpoints

- [x] CHECKPOINT 1 — tool inventory and module list (done before chapter 01)
- [x] CHECKPOINT 2 — chapters 01–04 recorded (ledger + ffprobe durations + one still each)
  - 01 intro/login/roles — 149.6s · 02 dashboard — 114.7s · 03 billing basics — 166.2s · 04 customer discount + quick sale — 127.7s
  - one still per chapter: `out/chapters/NN-*.still.png` (taken from the middle of each chapter)
- [x] CHECKPOINT 3 — chapters 05–09 recorded (ledger + ffprobe durations + one still each)
  - 05 returns/void/history — 229.0s · 06 udhaar/khata — 149.8s · 07 inventory — 160.4s · 08 purchases — 196.1s · 09 expenses/shifts/drawer — 170.9s
- [x] CHECKPOINT 4 — chapters 10–14 recorded (ledger + ffprobe durations + one still each)
  - 10 reports — 149.2s · 11 labels/designer — 214.1s · 12 settings/admin — 224.4s · 13 backup/security — 189.8s · 14 extras — 156.2s
- [x] CHECKPOINT 5 — final files, sizes and durations (both full videos + every chapter)
  - `out/Rokar_POS_Tutorial_EN.mp4` — 103.31 MB, 2750.3s · `out/Rokar_POS_Tutorial_UR.mp4` — 110.40 MB, 2929.4s
  - 28 chapter videos, 28 srt files, 28 narration scripts, 14 raw recordings, 14 stills
  - QC: **all hard gates passed** (ffprobe ok, 1920×1080, audio mean −24.9 … −26.8 dB, cue count == step count)
  - OCR secret gate: **1,374 frames read, 0 secret values** (13 chapters clean; chapter 01 only the "Password" form label)

## Notes

- The recorder drives the real built app (`dist/main` + `dist/renderer`) through
  Playwright's Electron driver; the frames are grabbed in the main process with
  `webContents.capturePage()` (Playwright's own `recordVideo` breaks Electron here).
- Playwright's `recordVideo` is not used; every chapter is a 1920×1080 / 30 fps H.264
  mp4 whose clock is the wall clock, so a step's timestamp maps to a real video time.
- The demo database is re-seeded before every chapter, so a chapter never inherits
  the data of the previous one. The real `%APPDATA%\pos-app\pos.db` and
  `db-copy\pos-copy.db` were never opened by the recorder.
- The burned-in subtitles are rendered from an ASS file written with
  `PlayResX 1920 / PlayResY 1080`. An SRT fed straight to ffmpeg's `subtitles`
  filter is converted with the ASS default PlayRes of 384×288, which makes libass
  scale the text by 3.75 and puts it in the wrong place.
- The full report — per-chapter results, the voice-over fit table, the QC gates
  and the owner-review list — is in `REPORT_TUTORIAL.md`.
- After the first full build, a mechanical check found Roman-Urdu words in
  Latin script inside the Urdu-script narration (30 of 256 steps, chapters 05,
  06 and 13). All 30 were rewritten in the Urdu script, re-synthesised
  (`tts.py --chapter NN`) and re-composed (`compose.cjs --chapter NN --lang ur`),
  then the Urdu full video was rebuilt from the chapter cuts
  (`compose.cjs --full --lang ur`). The English cuts are unchanged; the Urdu cut
  grew from 2886.7 s to 2929.4 s.
