# Rokar POS — Tutorial Video Report

**Branch:** `feature/tutorial-video` · **no release** · **no version bump** · **no push**
**Application version (unchanged):** `v2.36.4`
**Videos (outside git):** `E:\temp\tutorial\out`
**Committable files:** `scripts/tutorial/**`, `package.json`, `PROGRESS_TUTORIAL.md`, `REPORT_TUTORIAL.md`

The tutorial is one recording per chapter, cut into **two language versions**:

| Version | Voice | Subtitles |
|---|---|---|
| **EN** | `en-GB-RyanNeural` (edge-tts) | English, burned in + a separate `.en.srt` |
| **UR** | `ur-PK-AsadNeural` (edge-tts) | Roman Urdu (Latin script), burned in + a separate `.ur.srt` |

The application UI itself stays in **English** in both versions, so a shop owner
can follow either voice-over on the same screen.

---

## 1. How the videos were made

| Stage | Script | What it does |
|---|---|---|
| Seed | `scripts/tutorial/seed_demo.cjs` | Builds a **fresh demo database** in `E:\temp\tutorial\userdata` with the fictional shop "Demo Bakery" — 30 products, 5 customers, 3 suppliers, 3 received purchase orders, 42 back-dated bills, 1 return, 6 expenses and an open shift with Rs 5 000. The seeder refuses to write anywhere outside `E:\temp\tutorial`. |
| Record | `scripts/tutorial/record.cjs` | Drives the **real built app** (`dist/main` + `dist/renderer`) through Playwright's Electron driver and writes `NN-name.raw.mp4` (1920×1080 / 30 fps H.264), `NN-name.timeline.json` and one `NN-name.still.png` per chapter. The database is re-seeded before **every** chapter. |
| Voice | `scripts/tutorial/tts.py` | One mp3 per step per language through edge-tts, cached by a hash of the text, plus the per-language timing plan (`out/voice/<chapter>/timing.json`). |
| Compose | `scripts/tutorial/compose.cjs` | Joins picture + voice, burns the subtitles and the key badges, adds the 2-second title card, builds the 14 chapter videos per language, the two full videos, `chapters.txt`, and runs the QC gates. |

### The recording method (and why it is unusual)

Playwright's own `recordVideo` **breaks Electron** in this app: the second
debugger connection leaves the page URL empty and `page.evaluate` times out at
every window size. The recorder therefore grabs the frames in the **main
process** with `webContents.capturePage()` (`scripts/tutorial/app-main.cjs`,
`globalThis.__tutCapture`), writes them as `f_%06d.jpg` together with a
per-frame timestamp, and assembles them with the ffmpeg **concat demuxer** using
an explicit `duration` directive per frame. The result is a 30 fps 1920×1080
mp4 whose clock **is the wall clock**, so a step's timestamp maps to a real
video time and the voice-over can be locked to the picture.

### The overlay

The recorder paints its own layer over the app: a visible cursor dot, a click
ripple, a green highlight box on the element the step acts on, a step-progress
caption bar (`STEP n / N` — language-neutral), a transient key badge, and the
watermark "Rokar POS Tutorial".

Two capture-time CSS rules hide things that would otherwise spoil the shot.
**The application itself is not modified.**

* `.sidebar-overlay { display: none }` — the app switches its *mobile* sidebar
  backdrop on at every window width, so an open menu dims and blurs the whole
  screen (z-index 90 over a sidebar with `z-index: auto`) and swallows the menu
  clicks. This is an **application defect**; it is listed for the owner in
  section 5.
* `.recovery-device-id` — the support-recovery card prints the Device ID of
  the installation. It is not a credential, but it is an identifier that does
  not belong in a public video, so it is blacked out for the capture only.

### Never cut a word of speech

The English and the Roman Urdu voice-overs are **timed independently** (the two
voices have different speeds). For every step the compose script compares the
real mp3 length with the recorded screen time:

* the speech is shorter → the picture simply keeps running;
* the speech is longer → the segment is **extended** with
  `tpad=stop_mode=clone` (the last frame is held) and the next step starts
  later.

No narration is ever cut, and the picture never runs ahead of the voice.

---

## 2. Chapter results

**Every chapter is DONE. Nothing failed, nothing was skipped.**

Every duration below is read from **ffprobe** on the produced file — nothing is
estimated.

| # | Chapter | Status | Steps | Raw recording | EN cut | UR cut | EN srt | UR srt | Narration EN / UR | Still |
|---|---|---|---|---|---|---|---|---|---|---|
| 01 | Introduction, Installation and Login | **DONE** | 19 | 149.6s | 180.3s | 190.7s | yes | yes | yes | yes |
| 02 | The Dashboard, Your Morning Report | **DONE** | 12 | 114.7s | 125.4s | 128.4s | yes | yes | yes | yes |
| 03 | Billing Basics and Keyboard Shortcuts | **DONE** | 21 | 166.2s | 188.7s | 201.6s | yes | yes | yes | yes |
| 04 | Customer Discounts and the Quick Sale Screen | **DONE** | 16 | 127.7s | 154.8s | 166.6s | yes | yes | yes | yes |
| 05 | Returns, Refunds, Voids and Sales History | **DONE** | 25 | 229.0s | 263.3s | 255.7s | yes | yes | yes | yes |
| 06 | Udhaar and the Customer Khata | **DONE** | 16 | 149.8s | 176.5s | 173.1s | yes | yes | yes | yes |
| 07 | Inventory and Stock | **DONE** | 17 | 160.4s | 184.1s | 185.3s | yes | yes | yes | yes |
| 08 | Purchases, Suppliers, Purchase Orders and Excel Import | **DONE** | 20 | 196.1s | 206.9s | 219.8s | yes | yes | yes | yes |
| 09 | Expenses, Shifts and the Cash Drawer | **DONE** | 18 | 170.9s | 197.9s | 214.9s | yes | yes | yes | yes |
| 10 | Reports and Analytics | **DONE** | 15 | 149.2s | 167.9s | 182.7s | yes | yes | yes | yes |
| 11 | Label Studio, Quick Labels and the Receipt / Invoice Designers | **DONE** | 22 | 214.1s | 248.5s | 266.5s | yes | yes | yes | yes |
| 12 | Settings, the Admin Panel, Users, Shortcuts, Business Day and Time Zone | **DONE** | 22 | 224.4s | 265.8s | 281.0s | yes | yes | yes | yes |
| 13 | Backup and Restore, Security, Licensing, the Web Version and FAQ | **DONE** | 18 | 189.8s | 218.6s | 232.8s | yes | yes | yes | yes |
| 14 | Extras: Reorder, Quotations, Custom Reports, Stock Audit, Branches and the Command Palette | **DONE** | 15 | 156.2s | 171.5s | 187.6s | yes | yes | yes | yes |

**Totals** — raw footage 2398.0s (39 min 58 s) · English cut 2750.3s (45 min 50 s)
· Urdu cut 2886.6s (48 min 07 s).

### The two full videos

| File | Size | Duration | Audio | Resolution |
|---|---|---|---|---|
| `out/Rokar_POS_Tutorial_EN.mp4` | 103.31 MB | 2750.3s | mean −25.1 dB | 1920×1080 |
| `out/Rokar_POS_Tutorial_UR.mp4` | 108.53 MB | 2886.7s | mean −26.5 dB | 1920×1080 |

`out/chapters.txt` holds the chapter list with the start timestamp and the length
of every chapter, for both languages.

### The voice-over fit (never a cut word)

A step whose narration is longer than its screen time is **extended** — the last
frame of that step is held and the next step starts later. No speech is ever cut
and the picture never runs ahead of the voice.

| Chapter | Steps over their window (EN + UR) | Extra seconds |
|---|---|---|
| 01 intro/login/roles | 35 | 67.3s |
| 02 dashboard | 16 | 27.2s |
| 03 billing basics | 32 | 60.6s |
| 04 customer discount + quick sale | 30 | 69.5s |
| 05 returns/void/history | 30 | 64.1s |
| 06 udhaar/khata | 22 | 52.2s |
| 07 inventory | 26 | 51.8s |
| 08 purchases | 19 | 35.6s |
| 09 expenses/shifts/drawer | 26 | 72.6s |
| 10 reports | 22 | 54.3s |
| 11 labels/designer | 29 | 89.3s |
| 12 settings/admin | 38 | 100.1s |
| 13 backup/security | 28 | 75.4s |
| 14 extras | 26 | 49.9s |

Out of 256 steps per language, **379 of the 512 step/language pairs** needed an
extension; the median extension is about 2 s. The steps that needed **3 seconds
or more** (every other extension is under 3 s) are listed here so the owner can
see exactly where a still frame is held:

| Chapter | Step | Language | Over by | | Chapter | Step | Language | Over by |
|---|---|---|---|---|---|---|---|---|
| 01 intro | 1 | en | 3.5s | | 08 purchases | 20 | en | 3.1s |
| 01 intro | 9 | en | 3.1s | | 08 purchases | 17 | ur | 3.1s |
| 01 intro | 1 | ur | 3.7s | | 08 purchases | 20 | ur | 4.8s |
| 01 intro | 4 | ur | 3.2s | | 09 expenses | 2 | en | 3.1s |
| 01 intro | 6 | ur | 3.5s | | 09 expenses | 3 | en | 4.2s |
| 01 intro | 9 | ur | 3.1s | | 09 expenses | 18 | en | 3.9s |
| 01 intro | 18 | ur | 4.0s | | 09 expenses | 1 | ur | 4.9s |
| 03 billing | 20 | en | 3.1s | | 09 expenses | 2 | ur | 3.8s |
| 03 billing | 4 | ur | 3.1s | | 09 expenses | 3 | ur | 4.2s |
| 03 billing | 12 | ur | 3.8s | | 09 expenses | 4 | ur | 4.2s |
| 03 billing | 16 | ur | 3.7s | | 09 expenses | 7 | ur | 4.7s |
| 03 billing | 17 | ur | 3.3s | | 09 expenses | 9 | ur | 3.6s |
| 03 billing | 20 | ur | 4.5s | | 09 expenses | 11 | ur | 3.9s |
| 04 customer | 16 | en | 4.6s | | 09 expenses | 16 | ur | 4.8s |
| 04 customer | 1 | ur | 4.3s | | 10 reports | 4 | ur | 3.3s |
| 04 customer | 4 | ur | 3.2s | | 10 reports | 9 | ur | 4.1s |
| 04 customer | 5 | ur | 3.8s | | 10 reports | 10 | ur | 3.3s |
| 04 customer | 7 | ur | 3.5s | | 10 reports | 11 | ur | 3.6s |
| 04 customer | 14 | ur | 3.6s | | 10 reports | 13 | ur | 4.5s |
| 04 customer | 15 | ur | 3.1s | | 10 reports | 14 | ur | 4.2s |
| 04 customer | 16 | ur | 4.5s | | 10 reports | 15 | ur | 4.5s |
| 05 returns | 1 | en | 3.4s | | 11 labels | 5 | en | 3.4s |
| 05 returns | 2 | en | 3.3s | | 11 labels | 8 | en | 4.7s |
| 05 returns | 23 | en | 3.3s | | 11 labels | 16 | en | 3.6s |
| 05 returns | 1 | ur | 4.2s | | 11 labels | 22 | en | 3.9s |
| 05 returns | 10 | ur | 4.5s | | 11 labels | 1 | ur | 3.1s |
| 06 udhaar | 4 | en | 3.9s | | 11 labels | 2 | ur | 4.4s |
| 06 udhaar | 6 | en | 3.5s | | 11 labels | 3 | ur | 4.1s |
| 06 udhaar | 14 | en | 3.5s | | 11 labels | 4 | ur | 3.3s |
| 06 udhaar | 3 | ur | 3.3s | | 11 labels | 5 | ur | 4.6s |
| 06 udhaar | 4 | ur | 3.8s | | 11 labels | 7 | ur | 3.1s |
| 06 udhaar | 6 | ur | 3.8s | | 11 labels | 8 | ur | 3.6s |
| 06 udhaar | 15 | ur | 4.0s | | 11 labels | 11 | ur | 3.2s |
| 07 inventory | 1 | en | 3.8s | | 11 labels | 12 | ur | 4.2s |
| 07 inventory | 4 | en | 3.2s | | 11 labels | 13 | ur | 4.0s |
| | | | | | 11 labels | 16 | ur | 3.7s |
| | | | | | 11 labels | 21 | ur | 4.5s |
| | | | | | 11 labels | 22 | ur | 3.9s |
| 12 settings | 5 | en | 3.3s | | 13 backup | 12 | en | 3.5s |
| 12 settings | 6 | en | 4.6s | | 13 backup | 17 | en | 4.5s |
| 12 settings | 13 | en | 3.7s | | 13 backup | 18 | en | 3.8s |
| 12 settings | 14 | en | 3.7s | | 13 backup | 2 | ur | 4.6s |
| 12 settings | 15 | en | 3.0s | | 13 backup | 3 | ur | 4.9s |
| 12 settings | 22 | en | 3.9s | | 13 backup | 4 | ur | 4.5s |
| 12 settings | 2 | ur | 3.8s | | 13 backup | 6 | ur | 4.0s |
| 12 settings | 6 | ur | 4.0s | | 13 backup | 13 | ur | 3.4s |
| 12 settings | 9 | ur | 3.1s | | 13 backup | 17 | ur | 4.1s |
| 12 settings | 10 | ur | 3.6s | | 14 extras | 12 | en | 3.4s |
| 12 settings | 12 | ur | 4.0s | | 14 extras | 4 | ur | 3.4s |
| 12 settings | 13 | ur | 4.1s | | 14 extras | 5 | ur | 3.2s |
| 12 settings | 14 | ur | 4.1s | | 14 extras | 9 | ur | 4.1s |
| 12 settings | 15 | ur | 4.9s | | 14 extras | 12 | ur | 4.2s |
| 12 settings | 18 | ur | 3.4s | | 14 extras | 15 | ur | 3.5s |

### The produced files

Per chapter the output directory holds:

| Per chapter | What it is |
|---|---|
| `NN-name.raw.mp4` | the recording, 1920×1080 / 30 fps |
| `NN-name.en.mp4` / `NN-name.ur.mp4` | the chapter with the English / Urdu voice, subtitles burned in |
| `NN-name.en.srt` / `NN-name.ur.srt` | the subtitles on their own (one cue per narration step) |
| `NN-name.narration_en.txt` / `NN-name.narration_ur.txt` | the voice-over script of the chapter |
| `NN-name.still.png` | one still frame of the chapter |
| `NN-name.timeline.json` | the recorded step timings (the ground truth of the picture) |

That is **28** srt files, **28** narration scripts, **14** stills, **14** raw
recordings and **28** chapter videos, plus `chapters.txt` and
`qc/frames/<chapter>/` (the secret-scan frames + `REVIEW.md`).

### The QC result

`node scripts/tutorial/compose.cjs --qc` printed **"all hard gates passed"**:

* every one of the 30 produced mp4s is readable by ffprobe and exactly
  1920×1080;
* every one of them carries an audio stream with a mean volume between
  **−24.9 dB** and **−26.8 dB** (the gate is −45 dB);
* the number of subtitle cues equals the number of narration steps in every
  chapter, in both languages;
* the secret scan found **no** secret value on any frame;
* the secret scan is no longer a fallback — `tesseract` is installed, so the
  OCR gate actually read **1,374 frames** (one every 2 seconds of every English
  chapter cut) and looked for the literal values as well as the words. It found
  **no `Demo@1234`, no PIN and no licence-key shape**. The only hits are the
  word **"Password"** on 4 frames of chapter 01: that is the sign-in form's own
  label, above a masked (`type="password"`) field.

---

## 3. Exact re-run commands

```powershell
# 0. one-off tools (NOT written to package.json / package-lock.json)
npm i --no-save --no-package-lock playwright ffmpeg-static ffprobe-static
pip install edge-tts pillow
# optional but recommended: the OCR secret gate (per-user, no admin)
scoop install tesseract
#   and put eng.traineddata in …\scoop\apps\tesseract\current\tessdata\

# 1. a fresh demo database (safe: it only ever writes to E:\temp\tutorial)
npm run tutorial:seed

# 2. record every chapter (one raw mp4 + timeline + still each)
npm run tutorial:record

# 3. the voice-over (edge-tts per step, per language)
npm run tutorial:voice

# 4. burn the subtitles, build both full videos, run the QC gates
npm run tutorial:compose
```

Useful extras:

```powershell
node scripts/tutorial/record.cjs --chapter 07    # re-record one chapter
python scripts/tutorial/tts.py --chapter 07      # re-voice one chapter
python scripts/tutorial/tts.py --report          # only the fit report (no synthesis)
node scripts/tutorial/compose.cjs --chapter 07   # re-build one chapter
node scripts/tutorial/compose.cjs --qc           # re-run the QC gates on what is on disk
```

`npm run tutorial:record` runs `record.cjs --all`, and `npm run tutorial:compose`
runs `compose.cjs --all`. Both scripts live entirely outside the repository's
normal build, and they never touch the real shop database
(`%APPDATA%\pos-app\pos.db`) or `db-copy\pos-copy.db`.

---

## 4. The QC gates

`compose.cjs --all` prints the result of every gate. A gate that fails makes
the script exit with code 1.

| Gate | Rule |
|---|---|
| ffprobe | every produced mp4 must be readable by ffprobe |
| Resolution | every produced mp4 must be exactly 1920×1080 |
| Audio | every produced mp4 must carry an audio stream, and `volumedetect` must report a **mean volume above −45 dB** |
| Subtitles | the number of SRT cues must equal the number of narration steps of that chapter |
| Secrets | no frame may show a secret **value**. With `tesseract` on PATH every sampled frame is read with OCR and a readable `Demo@1234` is a **hard failure**; the PIN, a licence-key shape and the words password / token / secret go on the manual list. Without `tesseract` the frames + a `REVIEW.md` manifest are written for a human look (the documented fallback) |

The secret values that must never be readable in a frame:

| Value | Where it comes from | Why it is safe |
|---|---|---|
| `Demo@1234` | the demo owner password | typed only into a real masked input (`type="password"`), so it renders as dots |
| `4321` | the demo cashier PIN | the PIN pad shows dots, never the digits |
| the licence key | the licence field | the demo database has **no** `license_key` row, so the field renders empty |
| the recovery code | the Recovery & Security card | the code is only revealed by the "Show recovery code" button, which the recording never presses |
| API tokens | the secret vault | never displayed by the app |

Frames that legitimately contain the **word** "password" (a field label, not a
value) are listed in the manual-review list below.

---

## 5. Owner-review list

This is the part that needs a human eye before the videos are published.

### (a) The Urdu narration has to be read by an Urdu speaker

The Urdu voice-over is spoken in the **Urdu script** (that is what
`ur-PK-AsadNeural` reads; the earlier Roman-Urdu draft was rewritten for this
reason), while the **burned-in subtitle is Roman Urdu in the Latin script** —
the owner asked for Roman Urdu subtitles, so the picture and the voice use two
different scripts on purpose.

Please have one Urdu speaker read these files once, top to bottom:

```
E:\temp\tutorial\out\chapters\*.narration_ur.txt
```

They are the exact text that was synthesised, one numbered paragraph per
recorded step. Anything the speaker trips on can be edited in
`scripts/tutorial/chapters/NN-*.json` and re-voiced with
`python scripts/tutorial/tts.py --chapter NN` (only the changed paragraphs are
re-synthesised — the rest is cached).

The same check is worth doing on `*.narration_en.txt` for the English cut.

### (b) Screens where real data might appear

Nothing from a real shop can appear in these videos, but here is exactly why,
so the owner can check it rather than trust it:

| Risk | What was done |
|---|---|
| The real shop database | The recorder launches Electron with `POS_DB_PATH` **and** `app.setPath('userData', …)` pointing at `E:\temp\tutorial\userdata`. The real `%APPDATA%\pos-app\pos.db` and `db-copy\pos-copy.db` were never opened. (The owner's own installed app was running separately during the recording and wrote its own hourly-alert rows there — that is the installed app, not the tutorial.) |
| The database | Re-seeded from scratch **before every chapter**, so no chapter inherits the previous chapter's data. The seeder refuses to write anywhere outside `E:\temp\tutorial`. |
| The data itself | Fictional only: shop "Demo Bakery", customers "Sana Test" / "Bilal Test" / …, suppliers "Fresh Flour Co." / …, 30 fake products, 42 back-dated bills, fake phone numbers. No real name, number or amount appears. |
| The owner password | `Demo@1234` is typed into a real `type="password"` input, so it renders as dots. It is never readable in a frame. |
| The cashier PIN | `4321` is entered on the PIN pad, which shows dots, never digits. |
| The licence key | The demo database has **no** `license_key` row, so the licence field renders empty. |
| The recovery code | Only the "Show recovery code" / "Generate a new code" buttons are on screen; the button that reveals the code is never pressed. |
| The Device ID | The Recovery & Security card prints the installation's Device ID. It is not a credential, but it is an identifier that does not belong in a public video, so it is blacked out with a capture-time CSS rule (`.recovery-device-id`). |
| API tokens / the secret vault | Never displayed by the app. |
| The WhatsApp gateway | It creates its `.wwebjs_auth` folder inside the **demo** userData, never in the real profile. |
| The backup folder | "Backup Now" in chapter 13 writes into `E:\temp\tutorial\backups`. |

**One application defect was found while recording (the app itself was NOT
changed):** the `.sidebar-overlay` — the backdrop for the *mobile* sidebar — gets
its `open` class at **every** window width. On a 1920-pixel-wide window it
therefore paints a full-screen 50 % dark, `blur(4px)` layer (z-index 90) over a
sidebar whose z-index is `auto`, which dims and blurs the whole screen and
swallows the sidebar clicks. The tutorial hides it with a capture-time CSS rule
so the videos are clean, but the underlying defect is still in the app and
should be fixed separately.

### (c) Failed chapters

None. Every one of the 14 chapters produced a raw recording, a still, both
language cuts, both `.srt` files and both narration scripts. The per-chapter
status table is in section 2.

### (d) What was deliberately *not* clicked

| Thing | Why |
|---|---|
| **"Restore Backup…"** (chapter 13) | It opens the **native Windows file picker**, which would sit on top of the recording and hang the capture. The recording scrolls to the button and the narration explains what it does. |
| **The Urdu-UI toggle** (chapter 12) | The UI stays in English in **both** language versions, so a shop owner can follow either voice-over on the same screen. |
| **The in-app FAQ page** (chapter 13) | **Rokar POS has no FAQ page.** The FAQ part of chapter 13 is narration only — the three questions (where is my data, can two computers use it, does it work without the internet) are answered by the voice-over and not by a screen, because no such screen exists. |
| Stock Adjustment, FIFO Stock Report, Stock Ledger, Promotions, Commissions, Staff & Payroll, Restaurant, Transfers | These modules exist and are listed in the sidebar, but chapter 14 only mentions them in the narration — they are outside the 14-chapter plan and were not recorded. |

### (e) One thing to know about the timings

A step whose narration is longer than its screen time is **extended**: the last
frame of that step is held and the next step starts later. No speech is ever
cut and the picture never runs ahead of the voice, but a viewer will see a
still frame for a second or two at the end of a step where the voice is still
talking. Section 2 lists every step that needed such an extension, with the
exact number of seconds.

### (f) The QC secret scan ran with OCR — and what it found

`tesseract` **is** installed on this machine (5.5.3, per-user via scoop, no
admin rights needed):

```powershell
scoop install tesseract
# then once, because the scoop package ships no language data:
#   put eng.traineddata in …\scoop\apps\tesseract\current\tessdata\
```

`node scripts/tutorial/compose.cjs --qc` reads a frame every 2 seconds of every
English chapter cut with OCR and **fails the run** when the literal
**`Demo@1234`** is readable. The demo PIN (`4321`) and a licence-key shape go on
the manual-review list instead of failing, because a legitimate bill total can
be `4321`; the words password / token / secret / passcode are on that list too.

**Result: 1,374 frames read, 0 secret values.** 13 chapters came back clean.
The 4 hits in chapter 01 are the word "Password" — the form's own label, above
a masked field — which is why that chapter is on the review list at all.

The sampled frames and their `REVIEW.md` (now carrying the OCR findings per
frame) are still written to:

```
E:\temp\tutorial\out\qc\frames\<chapter>\
```

On a machine **without** tesseract the same command still works: it writes the
frames and the manifest and puts every chapter on the manual list — the
documented fallback.
