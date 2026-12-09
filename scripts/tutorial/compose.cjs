#!/usr/bin/env node
'use strict';
/**
 * Compose the Rokar POS tutorial videos.
 *
 * Takes the raw recordings made by record.cjs, the per-step voice clips made
 * by tts.py and the chapter scripts, and builds:
 *
 *   out/chapters/NN-name.en.srt          the English subtitles
 *   out/chapters/NN-name.ur.srt          the Roman Urdu subtitles
 *   out/chapters/NN-name.narration_en.txt  the English voice-over script
 *   out/chapters/NN-name.narration_ur.txt  the Urdu voice-over script
 *   out/chapters/NN-name.en.mp4          the chapter with the English voice
 *   out/chapters/NN-name.ur.mp4          the chapter with the Urdu voice
 *   out/Rokar_POS_Tutorial_EN.mp4        the whole course, English
 *   out/Rokar_POS_Tutorial_UR.mp4        the whole course, Urdu
 *   out/chapters.txt                     the chapter list with timestamps
 *
 * HOW A CHAPTER IS BUILT
 * The raw recording is cut into one segment per recorded step and the
 * segments are put back together with ffmpeg's concat filter.  A step whose
 * narration is longer than its screen time gets a longer segment (the video
 * freezes on its last frame for the extra seconds), so NO word of speech is
 * ever cut and the picture never runs ahead of the voice.
 *
 * The English and the Roman Urdu versions are timed independently, because
 * the two voice-over lengths are different.
 *
 * The burned-in subtitles are the short per-step captions (one cue per
 * narration step), the title card is two seconds long, and the key badge
 * shows the key of the step for as long as the step lasts.
 *
 * Usage:
 *   node scripts/tutorial/compose.cjs --chapter 07
 *   node scripts/tutorial/compose.cjs --all
 *   node scripts/tutorial/compose.cjs --qc
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const TUTORIAL_ROOT = path.resolve(process.env.ROKAR_TUTORIAL_ROOT || 'E:\\temp\\tutorial');
const OUT_DIR = path.join(TUTORIAL_ROOT, 'out');
const CHAPTER_OUT_DIR = path.join(OUT_DIR, 'chapters');
const VOICE_DIR = path.join(OUT_DIR, 'voice');
const CHAPTER_JSON_DIR = path.join(PROJECT_ROOT, 'scripts', 'tutorial', 'chapters');

const FFMPEG = require('ffmpeg-static');
const FFPROBE = require('ffprobe-static').path;

const WIDTH = 1920;
const HEIGHT = 1080;
const TITLE_CARD_SECONDS = 2;
const FONTS = {
  regular: 'C\\:/Windows/Fonts/arial.ttf',
  bold: 'C\\:/Windows/Fonts/arialbd.ttf',
};
const LANGUAGES = ['en', 'ur'];
const LANGUAGE_LABEL = { en: 'English', ur: 'Urdu (Roman Urdu subtitles)' };

// ── command line ─────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const out = { chapter: null, all: false, qc: false, full: false, lang: null };
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--chapter') out.chapter = argv[++i];
    else if (a === '--all') out.all = true;
    else if (a === '--qc') out.qc = true;
    else if (a === '--full') out.full = true;
    else if (a === '--lang') {
      out.lang = argv[++i];
      if (!LANGUAGES.includes(out.lang)) throw new Error('--lang must be en or ur');
    } else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

// ── helpers ──────────────────────────────────────────────────────────────────
function run(cmd, args, label) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    const tail = `${res.stderr || ''}\n${res.stdout || ''}`.split('\n').slice(-25).join('\n');
    throw new Error(`${label || cmd} failed (${res.status}):\n${tail}`);
  }
  return res.stdout || '';
}

function probeJson(file) {
  const out = run(FFPROBE, ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file], 'ffprobe');
  return JSON.parse(out);
}

function probeDuration(file) {
  const p = probeJson(file);
  const d = Number(p.format && p.format.duration);
  return Number.isFinite(d) ? d : 0;
}

function srtTime(seconds) {
  const s = Math.max(0, seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(sec)},${pad(ms, 3)}`;
}

// The burned-in subtitles are rendered from an ASS file we write ourselves.
// An SRT fed straight to the `subtitles` filter is converted with the ASS
// default PlayRes of 384x288, so libass scales it by 1080/288 = 3.75 and the
// text ends up huge and in the wrong place.  Writing the ASS with the real
// PlayResX/PlayResY makes libass render it 1:1.
const SUB_FONT_SIZE = 40;
const SUB_MARGIN_L = 140;
const SUB_MARGIN_R = 140;
const SUB_MARGIN_V = 150;

function assTime(seconds) {
  const s = Math.max(0, seconds);
  let cs = Math.round((s - Math.floor(s)) * 100);
  let sec = Math.floor(s % 60);
  let min = Math.floor((s % 3600) / 60);
  let hour = Math.floor(s / 3600);
  if (cs >= 100) {
    cs -= 100;
    sec += 1;
  }
  if (sec >= 60) {
    sec -= 60;
    min += 1;
  }
  if (min >= 60) {
    min -= 60;
    hour += 1;
  }
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${hour}:${pad(min)}:${pad(sec)}.${pad(cs, 2)}`;
}

function writeAss(file, segments, lang) {
  const head = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${WIDTH}`,
    `PlayResY: ${HEIGHT}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,Arial,${SUB_FONT_SIZE},&H00FFFFFF,&H000000FF,&H60000000,&HA0000000,-1,0,0,0,100,100,0,0,3,1,0,2,${SUB_MARGIN_L},${SUB_MARGIN_R},${SUB_MARGIN_V},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const events = [];
  for (const seg of segments) {
    const text = (lang === 'en' ? seg.caption_en : seg.caption_roman_urdu) || '';
    if (!text.trim()) continue;
    const start = seg.start;
    const end = seg.start + Math.max(0.4, seg.length - 0.12);
    const clean = text.trim().replace(/\r?\n/g, '\\N');
    events.push(`Dialogue: 0,${assTime(start)},${assTime(end)},Default,,0,0,0,,${clean}`);
  }
  fs.writeFileSync(file, [...head, ...events, ''].join('\n'), 'utf8');
  return events.length;
}

function escapeDrawText(text) {
  return String(text)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%')
    .replace(/:/g, '\\:')
    .replace(/,/g, '\\,')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/;/g, '\\;');
}

function escapeFilterPath(p) {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function listChapters() {
  return fs
    .readdirSync(CHAPTER_JSON_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort();
}

// ── the subtitles ────────────────────────────────────────────────────────────
/**
 * One cue per narration step.  The cue carries the short caption of the step
 * (English or Roman Urdu), so the number of cues always equals the number of
 * narration steps - the QC gate checks exactly that.
 */
function writeSrt(file, segments, lang) {
  const lines = [];
  let n = 1;
  for (const seg of segments) {
    const text = (lang === 'en' ? seg.caption_en : seg.caption_roman_urdu) || '';
    if (!text.trim()) continue;
    const start = seg.start;
    const end = seg.start + Math.max(0.4, seg.length - 0.12);
    lines.push(String(n));
    lines.push(`${srtTime(start)} --> ${srtTime(end)}`);
    lines.push(text.trim());
    lines.push('');
    n += 1;
  }
  fs.writeFileSync(file, lines.join('\n'), 'utf8');
  return n - 1;
}

function writeNarrationScript(file, chapter, lang) {
  const head = lang === 'en' ? chapter.title : chapter.title_roman_urdu || chapter.title;
  const lines = [head, '='.repeat(Math.min(70, head.length)), ''];
  chapter.steps.forEach((step, i) => {
    const text = step[`narration_${lang}`] || '';
    lines.push(`[${String(i + 1).padStart(2, '0')}] ${text}`);
    lines.push('');
  });
  fs.writeFileSync(file, lines.join('\n'), 'utf8');
}

// ── one chapter ──────────────────────────────────────────────────────────────
function buildChapter(chapterFile, langs) {
  const chapter = readJson(chapterFile);
  const id = chapter.id;
  const timingFile = path.join(VOICE_DIR, id, 'timing.json');
  if (!fs.existsSync(timingFile)) {
    console.log(`   ${id}: no voice timing yet — skipped`);
    return null;
  }
  const timing = readJson(timingFile);
  const rawFile = path.join(CHAPTER_OUT_DIR, timing.video);
  if (!fs.existsSync(rawFile)) {
    console.log(`   ${id}: no raw video yet — skipped`);
    return null;
  }

  const results = [];
  for (const lang of langs) {
    const plan = timing.languages[lang];
    const segments = plan.segments;
    if (!segments.length) continue;

    const srtFile = path.join(CHAPTER_OUT_DIR, `${id}.${lang}.srt`);
    const assFile = path.join(CHAPTER_OUT_DIR, `${id}.${lang}.ass`);
    const cueCount = writeSrt(srtFile, segments, lang);
    writeAss(assFile, segments, lang);
    writeNarrationScript(path.join(CHAPTER_OUT_DIR, `${id}.narration_${lang}.txt`), chapter, lang);

    const outFile = path.join(CHAPTER_OUT_DIR, `${id}.${lang}.mp4`);
    const tmpFile = path.join(CHAPTER_OUT_DIR, `${id}.${lang}.tmp.mp4`);

    // ── the inputs ──────────────────────────────────────────────────────────
    const inputs = ['-i', rawFile];
    const audioInputs = [];
    for (const seg of segments) {
      if (!seg.audio) continue;
      const file = path.join(OUT_DIR, seg.audio);
      if (!fs.existsSync(file)) {
        console.log(`   ${id} (${lang}): missing voice clip ${seg.audio} — skipped`);
        return null;
      }
      inputs.push('-i', file);
      audioInputs.push({ seg, index: audioInputs.length + 1 });
    }
    const titleVideoIndex = audioInputs.length + 1;
    const titleAudioIndex = titleVideoIndex + 1;
    inputs.push('-f', 'lavfi', '-i', `color=c=0x0B1220:s=${WIDTH}x${HEIGHT}:r=30:d=${TITLE_CARD_SECONDS}`);
    inputs.push('-f', 'lavfi', '-i', `anullsrc=r=48000:cl=stereo:d=${TITLE_CARD_SECONDS}`);

    // ── the filter graph ────────────────────────────────────────────────────
    const filters = [];

    // the body: every recorded step as its own segment
    segments.forEach((seg, i) => {
      const parts = [
        `[0:v]trim=start=${seg.raw_start}:end=${seg.raw_end}`,
        'setpts=PTS-STARTPTS',
        'scale=' + WIDTH + ':' + HEIGHT,
        'setsar=1',
        'fps=30',
      ];
      if (seg.extend > 0.02) parts.push(`tpad=stop_mode=clone:stop_duration=${seg.extend}`);
      filters.push(`${parts.join(',')}[v${i}]`);
    });
    filters.push(`${segments.map((_, i) => `[v${i}]`).join('')}concat=n=${segments.length}:v=1:a=0[body]`);

    // the burned-in subtitles and the key badges
    const subs = `ass=filename='${escapeFilterPath(assFile)}'`;
    const badgeFilters = keyBadgeFilters(segments, plan);
    filters.push(`[body]${subs}${badgeFilters ? ',' + badgeFilters : ''}[body2]`);

    // the title card
    filters.push(`[${titleVideoIndex}:v]${titleCardFilters(chapter, lang)}[title]`);
    filters.push(`[title][body2]concat=n=2:v=1:a=0[vout]`);

    // the voice: every narration padded to the length of its segment
    const bodyDuration = segments.reduce((a, s) => a + s.length, 0);
    for (const { seg, index } of audioInputs) {
      filters.push(
        `[${index}:a]aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,` +
          `apad=whole_dur=${seg.length},atrim=0:${seg.length},asetpts=N/SR/TB[a${index}]`,
      );
    }
    if (audioInputs.length) {
      filters.push(`${audioInputs.map(({ index }) => `[a${index}]`).join('')}concat=n=${audioInputs.length}:v=0:a=1[abody]`);
      filters.push(`[abody]apad=whole_dur=${bodyDuration},atrim=0:${bodyDuration},asetpts=N/SR/TB[abody2]`);
    } else {
      filters.push(`[${titleAudioIndex}:a]atrim=0:${bodyDuration},asetpts=N/SR/TB[abody2]`);
    }
    filters.push(`[${titleAudioIndex}:a]aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,atrim=0:${TITLE_CARD_SECONDS},asetpts=N/SR/TB[atitle]`);
    filters.push(`[atitle][abody2]concat=n=2:v=0:a=1[aout]`);

    const args = [
      '-y',
      ...inputs,
      '-filter_complex',
      filters.join(';'),
      '-map',
      '[vout]',
      '-map',
      '[aout]',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '21',
      '-pix_fmt',
      'yuv420p',
      '-r',
      '30',
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      '-ar',
      '48000',
      '-movflags',
      '+faststart',
      '-t',
      String(TITLE_CARD_SECONDS + bodyDuration),
      tmpFile,
    ];
    // ROKAR_TUT_DUMP_FILTER=1 writes the filter graph to the disk, which makes
    // a broken graph easy to bisect.
    if (process.env.ROKAR_TUT_DUMP_FILTER) {
      fs.mkdirSync(path.join(OUT_DIR, 'qc'), { recursive: true });
      fs.writeFileSync(path.join(OUT_DIR, 'qc', `filter.${id}.${lang}.txt`), filters.join(';\n'), 'utf8');
    }
    run(FFMPEG, args, `ffmpeg ${id} (${lang})`);
    fs.renameSync(tmpFile, outFile);

    const duration = probeDuration(outFile);
    results.push({ lang, file: outFile, duration, cues: cueCount, steps: chapter.steps.length });
    console.log(
      `   ${id} (${lang}): ${duration.toFixed(1)}s, ${cueCount} cues, ${fs.statSync(outFile).size} bytes`,
    );
  }
  return { chapter, results };
}

/**
 * The lower-third key badge: the key of every step that used one, shown for as
 * long as the step lasts.  One drawtext per distinct key.
 */
function keyBadgeFilters(segments, plan) {
  const byLabel = new Map();
  segments.forEach((seg, i) => {
    const label = seg.key_label;
    if (!label) return;
    if (!byLabel.has(label)) byLabel.set(label, []);
    byLabel.get(label).push(seg);
  });
  const out = [];
  for (const [label, segs] of byLabel.entries()) {
    const enable = segs
      .map((s) => `between(t\\,${s.start.toFixed(3)}\\,${(s.start + s.length).toFixed(3)})`)
      .join('+');
    out.push(
      `drawtext=fontfile='${FONTS.bold}':text='${escapeDrawText(label)}':` +
        `fontcolor=0x111827:fontsize=26:box=1:boxcolor=0xFACC15@0.96:boxborderw=14:` +
        `x=60:y=h-112:enable='${enable}'`,
    );
  }
  return out.join(',');
}

function titleCardFilters(chapter, lang) {
  const number = String(chapter.chapter_number || '').padStart(2, '0');
  // the English cut shows the English title, the Urdu cut the Roman Urdu one
  const title = lang === 'ur' ? chapter.title_roman_urdu || chapter.title : chapter.title;
  return [
    `drawtext=fontfile='${FONTS.bold}':text='ROKAR POS':fontcolor=0xFACC15:fontsize=64:x=(w-text_w)/2:y=h/2-170`,
    `drawtext=fontfile='${FONTS.bold}':text='${escapeDrawText(`CHAPTER ${number}`)}':fontcolor=0xFFFFFF:fontsize=40:x=(w-text_w)/2:y=h/2-80`,
    `drawtext=fontfile='${FONTS.regular}':text='${escapeDrawText(title)}':fontcolor=0xC7D2DE:fontsize=34:x=(w-text_w)/2:y=h/2-10`,
    `drawtext=fontfile='${FONTS.regular}':text='${escapeDrawText('Rokar POS Tutorial')}':fontcolor=0x8A97A6:fontsize=24:x=(w-text_w)/2:y=h/2+80`,
  ].join(',');
}

// ── the whole course ─────────────────────────────────────────────────────────
function buildFull(lang, chapterResults) {
  const files = chapterResults.map((r) => r.results.find((x) => x.lang === lang)).filter(Boolean);
  if (!files.length) return null;
  const listFile = path.join(OUT_DIR, `concat.${lang}.txt`);
  fs.writeFileSync(listFile, files.map((f) => `file '${f.file.replace(/\\/g, '/')}'`).join('\n'), 'utf8');
  const outFile = path.join(OUT_DIR, `Rokar_POS_Tutorial_${lang === 'ur' ? 'UR' : 'EN'}.mp4`);
  run(FFMPEG, ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', outFile], `ffmpeg full ${lang}`);
  const duration = probeDuration(outFile);
  console.log(`   full ${lang}: ${duration.toFixed(1)}s, ${fs.statSync(outFile).size} bytes`);
  return { lang, file: outFile, duration, chapters: files };
}

function writeChaptersTxt(chapterResults) {
  const lines = [];
  for (const lang of LANGUAGES) {
    let cursor = 0;
    lines.push(`# Rokar POS Tutorial — ${LANGUAGE_LABEL[lang]}`);
    for (const r of chapterResults) {
      const f = r.results.find((x) => x.lang === lang);
      if (!f) continue;
      const n = String(r.chapter.chapter_number || '').padStart(2, '0');
      const title = lang === 'ur' ? r.chapter.title_roman_urdu || r.chapter.title : r.chapter.title;
      lines.push(`${srtTime(cursor)}\t${f.duration.toFixed(1)}s\t${n} ${title}`);
      cursor += f.duration;
    }
    lines.push('');
  }
  fs.writeFileSync(path.join(OUT_DIR, 'chapters.txt'), lines.join('\n'), 'utf8');
}

// ── the quality gates ────────────────────────────────────────────────────────
function hasTesseract() {
  const res = spawnSync('tesseract', ['--version'], { encoding: 'utf8', windowsHide: true });
  return !res.error && res.status === 0;
}

function volumeCheck(file) {
  const res = spawnSync(
    FFMPEG,
    ['-hide_banner', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
  );
  const text = `${res.stdout || ''}\n${res.stderr || ''}`;
  const m = text.match(/mean_volume:\s*(-?\d+(?:\.\d+)?) dB/);
  return m ? Number(m[1]) : null;
}

/**
 * The secret gate: no frame may show a password, a token or a secret.
 *
 * When tesseract is installed every sampled frame is read with OCR.  The
 * literal secret VALUES are a HARD failure ("Demo@1234"), the words
 * "password", "token", "secret" and "passcode", the demo PIN and a
 * licence-key shape go on the manual-review list (a bill total can be 4321),
 * and without tesseract the sampled frames are written out with their
 * timestamps so a human can look at them - that is the documented fallback.
 *
 * The demo credentials are known and fake ("Demo@1234", the cashier PIN), and
 * the login field is a real masked input (type="password"), so the typed
 * password is never readable in a frame.  The review list names the chapters
 * that legitimately show a PASSWORD FIELD (a label, not a value).
 */
const SECRET_WORDS = ['password', 'token', 'secret', 'passcode'];
/** A readable VALUE here can never be a false positive — hard fail. */
const HARD_SECRET_VALUES = ['demo@1234'];
/** Weaker signals: worth a human look, not a failure on their own. */
const SOFT_SECRET_PATTERNS = [
  { label: 'pin 4321', re: /\b4321\b/ },
  { label: 'licence-key shape', re: /\b[a-z0-9]{5}(?:-[a-z0-9]{5}){4}\b/i },
];
const PASSWORD_FIELD_CHAPTERS = {
  '01-intro-login': 'the sign-in form shows a masked password field',
  '12-settings-admin': 'the Add User form shows a masked password field',
  '13-backup-security': 'the security and recovery screens show the rules, never a value',
};

function secretScan(file, label) {
  const dir = path.join(OUT_DIR, 'qc', 'frames', label);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const pattern = path.join(dir, 'frame_%04d.png');
  run(
    FFMPEG,
    ['-y', '-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'fps=1/2,scale=960:-1', '-frames:v', '240', pattern],
    'qc frames',
  );

  const frames = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
  const ocr = hasTesseract();
  const hits = [];
  const hard = [];
  if (ocr) {
    for (const f of frames) {
      const res = spawnSync('tesseract', [path.join(dir, f), 'stdout'], { encoding: 'utf8', windowsHide: true });
      const text = `${res.stdout || ''}`.toLowerCase();
      for (const w of SECRET_WORDS) {
        if (text.includes(w)) hits.push({ frame: f, word: w });
      }
      for (const v of HARD_SECRET_VALUES) {
        if (text.includes(v)) hard.push({ frame: f, value: v });
      }
      for (const p of SOFT_SECRET_PATTERNS) {
        if (p.re.test(text)) hits.push({ frame: f, word: p.label });
      }
    }
  }
  const manifest = frames.map((f, i) => `| ${f} | ${(i * 2).toFixed(0)}s |`).join('\n');
  const findings = ocr
    ? [
        ...hard.map((h) => `- **HARD**: \`${h.value}\` is readable in \`${h.frame}\``),
        ...hits.map((h) => `- review: \`${h.word}\` in \`${h.frame}\``),
      ].join('\n') || '- none'
    : '- OCR not available on this machine — every frame above needs a human look.';
  fs.writeFileSync(
    path.join(dir, 'REVIEW.md'),
    `# Secret review — ${label}\n\n` +
      `Frames sampled every 2 seconds of the finished chapter.\n` +
      `Look for a readable password, token, licence key, recovery code or PIN.\n` +
      `The demo password is typed only into a masked input (type="password"), so it is never readable.\n\n` +
      `## OCR findings\n\n${findings}\n\n` +
      `| frame | time |\n|---|---|\n${manifest}\n`,
    'utf8',
  );
  return { ocr, frames, hits, hard, dir };
}

function qc(chapterResults, fullResults) {
  console.log('\n=== QC ===');
  const failures = [];
  const manual = [];

  const check = (file, label, cues, steps) => {
    let probe;
    try {
      probe = probeJson(file);
    } catch (err) {
      failures.push(`${label}: ffprobe failed — ${err.message}`);
      return;
    }
    const video = (probe.streams || []).find((s) => s.codec_type === 'video');
    const audio = (probe.streams || []).find((s) => s.codec_type === 'audio');
    if (!video) failures.push(`${label}: no video stream`);
    else if (video.width !== WIDTH || video.height !== HEIGHT)
      failures.push(`${label}: ${video.width}x${video.height}, expected ${WIDTH}x${HEIGHT}`);
    if (!audio) failures.push(`${label}: no audio stream`);
    else {
      const mean = volumeCheck(file);
      if (mean === null) failures.push(`${label}: volumedetect gave nothing`);
      else if (mean <= -45) failures.push(`${label}: mean volume ${mean} dB is too quiet`);
      else console.log(`   ${label}: ${video.width}x${video.height}, audio mean ${mean} dB`);
    }
    if (cues !== undefined && cues !== steps)
      failures.push(`${label}: ${cues} subtitle cues for ${steps} narration steps`);
    else if (cues !== undefined) console.log(`   ${label}: ${cues} subtitle cues = ${steps} narration steps`);
  };

  for (const r of chapterResults) {
    for (const f of r.results) {
      check(f.file, `${r.chapter.id}.${f.lang}`, f.cues, f.steps);
    }
  }
  for (const f of fullResults) {
    check(f.file, `FULL ${f.lang}`);
  }

  // the secret gate (sampled once per chapter, on the English cut)
  console.log('\n--- secret scan (password / token / secret / a readable VALUE) ---');
  for (const r of chapterResults) {
    const f = r.results.find((x) => x.lang === 'en');
    if (!f) continue;
    const scan = secretScan(f.file, r.chapter.id);
    if (scan.hard.length) {
      console.log(`   ${r.chapter.id}: ${scan.hard.length} frame(s) show a SECRET VALUE — FAIL`);
      for (const h of scan.hard.slice(0, 12)) console.log(`      ${h.frame} → "${h.value}"`);
      failures.push(`${r.chapter.id}: a secret VALUE is readable in ${scan.hard.length} frame(s)`);
    }
    if (!scan.ocr) {
      manual.push(
        `${r.chapter.id}: ${scan.frames.length} frames for a manual look in ${scan.dir}` +
          (PASSWORD_FIELD_CHAPTERS[r.chapter.id] ? ` (${PASSWORD_FIELD_CHAPTERS[r.chapter.id]})` : ''),
      );
    } else if (scan.hits.length) {
      const byWord = new Set(scan.hits.map((h) => h.word));
      console.log(`   ${r.chapter.id}: ${scan.hits.length} hits for ${[...byWord].join(', ')} — REVIEW`);
      for (const h of scan.hits.slice(0, 12)) console.log(`      ${h.frame} → "${h.word}"`);
      manual.push(`${r.chapter.id}: OCR found ${[...byWord].join(', ')} in ${scan.hits.length} frames`);
    } else if (!scan.hard.length) {
      console.log(`   ${r.chapter.id}: clean (${scan.frames.length} frames read with OCR)`);
    }
  }

  console.log('\n--- result ---');
  if (failures.length) {
    console.log(`FAILED (${failures.length}):`);
    for (const f of failures) console.log(`   x ${f}`);
  } else {
    console.log('all hard gates passed');
  }
  if (manual.length) {
    console.log(`manual review (${manual.length}):`);
    for (const m of manual) console.log(`   ! ${m}`);
  }
  return failures;
}

// ── main ─────────────────────────────────────────────────────────────────────
function main() {
  const args = parseArgs(process.argv);
  fs.mkdirSync(CHAPTER_OUT_DIR, { recursive: true });
  fs.mkdirSync(VOICE_DIR, { recursive: true });

  if (args.all && args.lang) {
    throw new Error('--all builds both languages; use --full --lang for one');
  }
  const langs = args.lang ? [args.lang] : LANGUAGES;

  if (args.qc) {
    // re-run the gates over what is already on disk
    const files = listChapters();
    const results = [];
    for (const f of files) {
      const chapter = readJson(path.join(CHAPTER_JSON_DIR, f));
      const rs = LANGUAGES.map((lang) => {
        const file = path.join(CHAPTER_OUT_DIR, `${chapter.id}.${lang}.mp4`);
        if (!fs.existsSync(file)) return null;
        const srt = path.join(CHAPTER_OUT_DIR, `${chapter.id}.${lang}.srt`);
        const cues = fs.existsSync(srt) ? countCues(srt) : 0;
        return { lang, file, duration: probeDuration(file), cues, steps: chapter.steps.length };
      }).filter(Boolean);
      if (rs.length) results.push({ chapter, results: rs });
    }
    const fullResults = LANGUAGES.map((lang) => {
      const file = path.join(OUT_DIR, `Rokar_POS_Tutorial_${lang === 'ur' ? 'UR' : 'EN'}.mp4`);
      if (!fs.existsSync(file)) return null;
      return { lang, file, duration: probeDuration(file) };
    }).filter(Boolean);
    const failures = qc(results, fullResults);
    process.exitCode = failures.length ? 1 : 0;
    return;
  }

  if (args.full) {
    // rebuild the full video(s) from the chapter cuts that are already on disk
    const all = listChapters();
    const results = [];
    for (const f of all) {
      const chapter = readJson(path.join(CHAPTER_JSON_DIR, f));
      const rs = LANGUAGES.map((lang) => {
        const file = path.join(CHAPTER_OUT_DIR, `${chapter.id}.${lang}.mp4`);
        if (!fs.existsSync(file)) return null;
        const srt = path.join(CHAPTER_OUT_DIR, `${chapter.id}.${lang}.srt`);
        const cues = fs.existsSync(srt) ? countCues(srt) : 0;
        return { lang, file, duration: probeDuration(file), cues, steps: chapter.steps.length };
      }).filter(Boolean);
      if (rs.length) results.push({ chapter, results: rs });
    }
    for (const lang of langs) buildFull(lang, results);
    writeChaptersTxt(results);
    console.log('\nfull video(s) rebuilt from the chapter cuts; run --qc to re-check the gates');
    return;
  }

  let files = listChapters();
  if (args.chapter) files = files.filter((f) => f.startsWith(args.chapter));
  if (!files.length) throw new Error('no chapters selected');

  const results = [];
  for (const f of files) {
    const built = buildChapter(path.join(CHAPTER_JSON_DIR, f), langs);
    if (built) results.push(built);
  }

  if (args.all) {
    const fullResults = [];
    for (const lang of langs) {
      const full = buildFull(lang, results);
      if (full) fullResults.push(full);
    }
    writeChaptersTxt(results);
    const failures = qc(results, fullResults);
    process.exitCode = failures.length ? 1 : 0;
  }
}

function countCues(file) {
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/).filter((l) => l.includes('-->'));
  return lines.length;
}

main();
