# Rokar POS — YouTube upload kit (the tutorial videos)

**Status:** the 30 videos are recorded, checked and ready. They are **not uploaded**
yet — the owner uploads them to YouTube, then the links are pasted into the website
config (one small file) and the site is deployed again. No app release is needed for
the video links: the desktop's **Help → Tutorial Videos** item opens the same public
page, so the links go live the moment the site is updated.

| What | Where |
|---|---|
| The 14 chapter cuts (EN + Roman Urdu) | `E:\temp\tutorial\out\chapters\NN-name.en.mp4` / `.ur.mp4` |
| The two full courses | `E:\temp\tutorial\out\Rokar_POS_Tutorial_EN.mp4` (103.3 MB, 45:50) · `Rokar_POS_Tutorial_UR.mp4` (110.4 MB, 48:49) |
| Subtitles (one per chapter cut) | `E:\temp\tutorial\out\chapters\NN-name.en.srt` / `.ur.srt` |
| Thumbnails (1920×1080 stills) | `E:\temp\tutorial\out\chapters\NN-name.still.png` |
| The website config to fill | `E:\antigravty\rokar-site\src\content\tutorial-videos.json` |
| The page that shows them | `https://rokarpos.co.uk/tutorials/` |

The recordings were made against **v2.36.4** (before the new Help menu item), so the
videos do not show `Help → Tutorial Videos` on screen. Everything the tutorials teach
is unchanged; re-recording is a separate ~1 hour job, not required for publishing.

---

## 1. Suggested YouTube settings (apply to every video)

| Setting | Value |
|---|---|
| Audience | **No, it's not made for kids** |
| Age restriction | No |
| Category | Education |
| Visibility | **Unlisted** until the links are in the site, then **Public** (unlisted works too if that is preferred) |
| Language | `English` for the `.en` cuts, `Urdu` for the `.ur` cuts |
| Subtitles | Upload the matching `NN-name.en.srt` / `NN-name.ur.srt` (YouTube accepts `.srt` directly) |
| Thumbnail | The matching `NN-name.still.png` (already 1920×1080) |
| Playlist | Create one public playlist, **Rokar POS Tutorials**, and add all 30 videos in order |

Suggested **title pattern** (the number matches the chapter):

```
Rokar POS Tutorial 01 — Introduction, Installation and Login (English)
Rokar POS Tutorial 01 — Introduction, Installation and Login (Roman Urdu)
```

Full courses:

```
Rokar POS Complete Tutorial — English (14 chapters)
Rokar POS Complete Tutorial — Roman Urdu (14 chapters)
```

Suggested **description pattern** for a chapter (replace the number, title and voice):

```
Rokar POS tutorial, chapter 01 of 14: Introduction, Installation and Login.
Voice-over: English. The screen stays in English; the shop is a fictional sample bakery
(Demo Bakery), so no real shop data appears.

Written guide (PDF): https://rokarpos.co.uk/client-guide/
All tutorial videos: https://rokarpos.co.uk/tutorials/
```

Roman Urdu version of the same text:

```
Rokar POS tutorial, chapter 01 (14 mein se): Introduction, Installation aur Login.
Voice-over: Roman Urdu. Screen English mein rehti hai; dukaan ek sample bakery (Demo
Bakery) hai, is liye koi asli shop data nahi dikhta.

Likhi hui guide (PDF): https://rokarpos.co.uk/client-guide/
Saari tutorial videos: https://rokarpos.co.uk/tutorials/
```

---

## 2. The 14 chapters — files, sizes, durations

| # | Chapter | EN cut | UR cut | Still / SRT |
|---|---|---|---|---|
| 01 | Introduction, Installation and Login | 6.1 MB · 3:00 | 6.6 MB · 3:11 | `01-intro-login.*` |
| 02 | The Dashboard, Your Morning Report | 5.8 MB · 2:05 | 6.0 MB · 2:08 | `02-dashboard.*` |
| 03 | Billing Basics and Keyboard Shortcuts | 7.0 MB · 3:09 | 7.5 MB · 3:22 | `03-billing-basics.*` |
| 04 | Customer Discounts and the Quick Sale Screen | 6.2 MB · 2:35 | 6.8 MB · 2:47 | `04-customer-discount-quicksale.*` |
| 05 | Returns, Refunds, Voids and Sales History | 10.1 MB · 4:23 | 10.6 MB · 4:44 | `05-returns-void-history.*` |
| 06 | Udhaar and the Customer Khata | 6.3 MB · 2:57 | 6.7 MB · 3:07 | `06-udhaar-khata.*` |
| 07 | Inventory and Stock | 6.9 MB · 3:04 | 7.0 MB · 3:05 | `07-inventory.*` |
| 08 | Purchases, Suppliers, Purchase Orders and Excel Import | 7.2 MB · 3:27 | 7.7 MB · 3:40 | `08-purchases.*` |
| 09 | Expenses, Shifts and the Cash Drawer | 7.5 MB · 3:18 | 7.9 MB · 3:35 | `09-expenses-shifts-drawer.*` |
| 10 | Reports and Analytics | 6.7 MB · 2:48 | 7.3 MB · 3:03 | `10-reports.*` |
| 11 | Label Studio, Quick Labels and the Receipt / Invoice Designers | 9.7 MB · 4:09 | 10.6 MB · 4:27 | `11-labels-designer.*` |
| 12 | Settings, the Admin Panel, Users, Shortcuts, Business Day and Time Zone | 10.1 MB · 4:26 | 10.8 MB · 4:41 | `12-settings-admin.*` |
| 13 | Backup and Restore, Security, Licensing, the Web Version and FAQ | 7.7 MB · 3:39 | 8.2 MB · 3:53 | `13-backup-security.*` |
| 14 | Extras: Reorder, Quotations, Custom Reports, Stock Audit, Branches and the Command Palette | 6.0 MB · 2:52 | 6.6 MB · 3:08 | `14-extras.*` |

Every row has two independent uploads (English voice and Roman Urdu voice). That is
**28 chapter videos + 2 full courses = 30 uploads**.

---

## 3. Full-course descriptions (ready to paste)

### English — 45:50

```
The complete Rokar POS tutorial: all 14 chapters in one video, with an English
voice-over. The shop is a fictional sample bakery (Demo Bakery), so no real shop data
appears. The screen stays in English throughout.

Chapters
00:00 01 Introduction, Installation and Login
03:00 02 The Dashboard, Your Morning Report
05:05 03 Billing Basics and Keyboard Shortcuts
08:14 04 Customer Discounts and the Quick Sale Screen
10:49 05 Returns, Refunds, Voids and Sales History
15:12 06 Udhaar and the Customer Khata
18:09 07 Inventory and Stock
21:13 08 Purchases, Suppliers, Purchase Orders and Excel Import
24:40 09 Expenses, Shifts and the Cash Drawer
27:58 10 Reports and Analytics
30:45 11 Label Studio, Quick Labels and the Receipt / Invoice Designers
34:54 12 Settings, the Admin Panel, Users, Shortcuts, Business Day and Time Zone
39:20 13 Backup and Restore, Security, Licensing, the Web Version and FAQ
42:58 14 Extras: Reorder, Quotations, Custom Reports, Stock Audit, Branches and the Command Palette

Written guide (PDF): https://rokarpos.co.uk/client-guide/
All tutorial videos: https://rokarpos.co.uk/tutorials/
```

### Roman Urdu — 48:49

```
Rokar POS ka mukammal tutorial: saare 14 chapters ek video mein, Roman Urdu
voice-over ke saath. Dukaan ek sample bakery (Demo Bakery) hai, is liye koi asli shop
data nahi dikhta. Screen English mein rehti hai.

Chapters
00:00 01 Introduction, Installation aur Login
03:10 02 Dashboard, Aap ki Subah ki Report
05:19 03 Billing ki Buniyadi aur Keyboard Shortcuts
08:40 04 Customer Discount aur Quick Sale Screen
11:27 05 Returns, Refunds, Voids aur Sales History
16:11 06 Udhaar aur Gahak ka Khata
19:18 07 Inventory aur Stock
22:23 08 Purchases, Suppliers, Purchase Orders aur Excel Import
26:03 09 Expenses, Shifts aur Cash Drawer
29:38 10 Reports aur Analytics
32:41 11 Label Studio, Quick Labels aur Receipt / Invoice Designers
37:07 12 Settings, Admin Panel, Users, Shortcuts, Business Day aur Time Zone
41:48 13 Backup aur Restore, Security, Licensing, Web Version aur FAQ
45:41 14 Mazeeda: Reorder, Quotations, Custom Reports, Stock Audit, Branches aur Command Palette

Likhi hui guide (PDF): https://rokarpos.co.uk/client-guide/
Saari tutorial videos: https://rokarpos.co.uk/tutorials/
```

(The timestamps are read from the composer's own `E:\temp\tutorial\out\chapters.txt`,
so they line up with the real start of each chapter in the concatenated full video.)

---

## 4. After uploading — fill the site config

Paste every link into `E:\antigravty\rokar-site\src\content\tutorial-videos.json`.
A bare video id **or** any YouTube URL (`youtu.be/…`, `watch?v=…`, `shorts/…`) is
accepted. An empty string keeps the friendly **Coming soon** panel on the page.

```json
{
  "updated": "2026-12-10",
  "full": {
    "en": "https://youtu.be/XXXXXXXXXXX",
    "ur": "https://youtu.be/XXXXXXXXXXX"
  },
  "chapters": {
    "01-intro-login": { "en": "https://youtu.be/XXXXXXXXXXX", "ur": "https://youtu.be/XXXXXXXXXXX" },
    "02-dashboard": { "en": "", "ur": "" }
  }
}
```

Check what is still missing (exits 1 while any of the 30 links is empty or invalid,
and reports duplicate ids):

```powershell
node scripts/tutorial/check_youtube_links.cjs "E:\antigravty\rokar-site"
```

Then deploy the site (the two known `verify:claims` failures are pre-existing and
unrelated — the licensing check needs the app folder):

```powershell
cd "E:\antigravty\rokar-site"
$env:ROKAR_APP_DIR="E:\antigravty\billing softwere\pos-app"
npm run verify
vercel --prod --yes --scope hamzarazadomain3-code
```

Finally open `https://rokarpos.co.uk/tutorials/` and confirm the embeds appear. No
desktop release is needed: `Help → Tutorial Videos` opens this page, so the new
links are visible immediately.
