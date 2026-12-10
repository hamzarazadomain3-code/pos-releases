#!/usr/bin/env node
/**
 * The YouTube upload gate for the tutorial videos.
 *
 * Reads the website config (`rokar-site/src/content/tutorial-videos.json`) and
 * checks all 30 slots: 14 chapters x 2 voices + the 2 full courses. A slot is
 * filled when it holds a bare 11-character video id OR any recognisable YouTube
 * URL. Reports the missing slots, invalid values and duplicate ids.
 *
 *   node scripts/tutorial/check_youtube_links.cjs [siteRepoPath]
 *
 * Exit code 0 = every slot is filled and unique; 1 = something is missing.
 * Read-only: it never writes a file.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const SITE = process.argv[2] || 'E:\\antigravty\\rokar-site';
const CONFIG_PATH = path.join(SITE, 'src', 'content', 'tutorial-videos.json');
const CHAPTER_DIR = path.join(ROOT, 'scripts', 'tutorial', 'chapters');

const VOICES = ['en', 'ur'];

function videoId(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^www\./, '');
    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0] || '';
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : '';
    }
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      const queryId = url.searchParams.get('v') || '';
      if (/^[A-Za-z0-9_-]{11}$/.test(queryId)) return queryId;
      const match = url.pathname.match(/\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})/);
      if (match) return match[1];
    }
  } catch {
    // Not a URL.
  }
  return '';
}

if (!fs.existsSync(CONFIG_PATH)) {
  console.error(`FAIL  the site config is missing: ${CONFIG_PATH}`);
  process.exit(1);
}

const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
const chapterFiles = fs
  .readdirSync(CHAPTER_DIR)
  .filter((f) => /^\d{2}-.*\.json$/.test(f))
  .sort();
const chapterIds = chapterFiles.map(
  (f) => JSON.parse(fs.readFileSync(path.join(CHAPTER_DIR, f), 'utf8')).id,
);

const slots = [];
for (const voice of VOICES) {
  slots.push({ key: `full.${voice}`, value: (config.full || {})[voice] || '' });
}
for (const id of chapterIds) {
  for (const voice of VOICES) {
    const row = (config.chapters || {})[id] || {};
    slots.push({ key: `chapters.${id}.${voice}`, value: row[voice] || '' });
  }
}

let missing = 0;
let invalid = 0;
const seen = new Map();
for (const slot of slots) {
  if (!String(slot.value || '').trim()) {
    console.log(`MISSING  ${slot.key}`);
    missing++;
    continue;
  }
  const id = videoId(slot.value);
  if (!id) {
    console.log(`INVALID  ${slot.key}  (not a YouTube id or URL: ${JSON.stringify(slot.value)})`);
    invalid++;
    continue;
  }
  if (seen.has(id)) {
    console.log(`DUPLICATE  ${slot.key}  (same id as ${seen.get(id)})`);
    invalid++;
    continue;
  }
  seen.set(id, slot.key);
  console.log(`OK       ${slot.key}  https://youtu.be/${id}`);
}

const total = slots.length;
const filled = total - missing - invalid;
console.log('');
console.log(`Tutorial video links: ${filled}/${total} ready, ${missing} missing, ${invalid} invalid/duplicate.`);
if (missing || invalid) {
  console.log('Fill E:\\antigravty\\rokar-site\\src\\content\\tutorial-videos.json and run this again.');
  process.exit(1);
}
console.log('ALL TUTORIAL VIDEO LINKS ARE READY.');
