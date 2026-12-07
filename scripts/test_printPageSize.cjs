#!/usr/bin/env node
/**
 * The ROLL page geometry — the PURE suite.
 *
 * The desktop print engine and the web print bridge must agree on ONE rule:
 * the page width is the physical paper, and the page height is the measured
 * body plus the cut margin (floored so the page is never landscape).
 *
 * The bug this pins: the web bridge measured `documentElement.scrollHeight`,
 * which is at least as tall as its hidden 600px iframe, so EVERY short
 * receipt asked the browser for a 159mm page — and with the browser's own
 * A4 default the receipt came out as a full sheet.
 *
 * Usage (after `npm run build:main`):
 *   node scripts/test_printPageSize.cjs
 */

const path = require('path');

const PROJECT_ROOT = path.resolve(__dirname, '..');

let checks = 0;
let failures = 0;

function check(name, condition, detail) {
  checks++;
  if (!condition) failures++;
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}${detail ? ' -- ' + detail : ''}`);
  return condition;
}

function section(title) {
  console.log(`\n=== ${title} ===`);
}

const pxToMm = (px) => (px * 25.4) / 96;

function run() {
  const {
    computeRollPageSize,
    isRollPaper,
    paperWidthMm,
    DEFAULT_BOTTOM_FEED_MM,
    MIN_ROLL_HEIGHT_MM,
    MAX_ROLL_HEIGHT_MM,
  } = require(path.join(PROJECT_ROOT, 'dist', 'shared', 'printPageSize.js'));

  console.log('=== Rokar POS - the roll page geometry (pure) ===');

  // ── 1. The regression: a 252px body in a 600px iframe ────────────────────
  section('A short receipt in the 600px web iframe is NOT a 159mm page');
  {
    // The real sample receipt measured 252px tall in the browser.
    const bodyPx = 252;
    const bodyMm = pxToMm(bodyPx);
    const size = computeRollPageSize({
      paper: 'thermal80',
      measuredHeightMm: bodyMm,
      bottomFeedMm: DEFAULT_BOTTOM_FEED_MM,
    });
    check(
      'the page is the 80mm roll, not A4',
      size.widthMm === 80,
      `${size.widthMm}mm`
    );
    check(
      'the page is ~82mm tall (the 80+2mm portrait floor), NOT 159mm',
      size.heightMm === 82,
      `${size.heightMm}mm (body ${bodyMm.toFixed(1)}mm)`
    );
    check(
      'the old viewport-sized page (159mm) is gone',
      size.heightMm !== 159,
      `${size.heightMm}mm`
    );
    check(
      'the page is portrait (height > width)',
      size.heightMm > size.widthMm,
      `${size.widthMm} x ${size.heightMm}mm`
    );
  }

  // ── 2. The width is a PHYSICAL fact ──────────────────────────────────────
  section('The page width is the physical paper, never a stale design value');
  {
    const stale = computeRollPageSize({
      paper: 'thermal80',
      declaredWidthMm: 210, // a design saved while the paper was A4
      measuredWidthMm: 210,
      measuredHeightMm: 60,
    });
    check('a stale 210mm design cannot widen an 80mm receipt', stale.widthMm === 80, `${stale.widthMm}mm`);

    const narrow = computeRollPageSize({
      paper: 'thermal58',
      declaredWidthMm: 80,
      measuredHeightMm: 50,
    });
    check('a 58mm roll stays 58mm', narrow.widthMm === 58, `${narrow.widthMm}mm`);

    const unknown = computeRollPageSize({
      paper: null,
      declaredWidthMm: 72,
      measuredHeightMm: 50,
    });
    check('with no paper the document declares its own width', unknown.widthMm === 72, `${unknown.widthMm}mm`);
  }

  // ── 3. The cut margin ────────────────────────────────────────────────────
  section('The bottom feed is the cut margin');
  {
    const noFeed = computeRollPageSize({ paper: 'thermal80', measuredHeightMm: 200, bottomFeedMm: 0 });
    const withFeed = computeRollPageSize({ paper: 'thermal80', measuredHeightMm: 200, bottomFeedMm: 4 });
    check('the default feed is 4mm', DEFAULT_BOTTOM_FEED_MM === 4, String(DEFAULT_BOTTOM_FEED_MM));
    check('the feed is added to the measured height', withFeed.heightMm === noFeed.heightMm + 4, `${noFeed.heightMm} -> ${withFeed.heightMm}`);
    const clamped = computeRollPageSize({ paper: 'thermal80', measuredHeightMm: 200, bottomFeedMm: 999 });
    check('an absurd feed is clamped to 30mm', clamped.heightMm === noFeed.heightMm + 30, `${clamped.heightMm}mm`);
  }

  // ── 4. The floors and the caps ───────────────────────────────────────────
  section('The height floors and caps');
  {
    const tiny = computeRollPageSize({ paper: 'thermal80', measuredHeightMm: 5, bottomFeedMm: 0 });
    check('a tiny receipt still gets the 80+2mm portrait floor', tiny.heightMm === 82, `${tiny.heightMm}mm`);
    const min = computeRollPageSize({ paper: 'thermal80', measuredHeightMm: 5, bottomFeedMm: 0, minHeightMm: 90 });
    check('a raised minimum height is honoured', min.heightMm === 90, `${min.heightMm}mm`);
    const huge = computeRollPageSize({ paper: 'thermal80', measuredHeightMm: 5000, bottomFeedMm: 4 });
    check('the height is capped', huge.heightMm === MAX_ROLL_HEIGHT_MM, `${huge.heightMm}mm`);
    check('the minimum constant is 40mm', MIN_ROLL_HEIGHT_MM === 40, String(MIN_ROLL_HEIGHT_MM));
    check('the maximum constant is 2000mm', MAX_ROLL_HEIGHT_MM === 2000, String(MAX_ROLL_HEIGHT_MM));
  }

  // ── 5. Labels are NOT receipts ───────────────────────────────────────────
  section('A label page carries no cut margin and no portrait floor');
  {
    const label = computeRollPageSize({
      paper: '38x25',
      measuredHeightMm: 25,
      bottomFeedMm: 4,
    });
    check('a label is not a roll paper', isRollPaper('38x25') === false, '');
    check('a label page is NOT fed a cut margin', label.heightMm === 25, `${label.heightMm}mm`);
    check('a label page is not floored to width+2', label.heightMm < 38 + 2, `${label.heightMm}mm`);
    const roll = computeRollPageSize({ paper: 'thermal80', measuredHeightMm: 25, bottomFeedMm: 4 });
    check('a receipt on the same content still gets the floor', roll.heightMm === 82, `${roll.heightMm}mm`);
  }

  // ── 6. The paper helpers ─────────────────────────────────────────────────
  section('The paper helpers');
  {
    check('thermal80 is a roll', isRollPaper('thermal80') === true, '');
    check('thermal58 is a roll', isRollPaper('thermal58') === true, '');
    check('a4 is not a roll', isRollPaper('a4') === false, '');
    check('the 80mm paper is 80mm wide', paperWidthMm('thermal80') === 80, String(paperWidthMm('thermal80')));
    check('the 58mm paper is 58mm wide', paperWidthMm('thermal58') === 58, String(paperWidthMm('thermal58')));
    check('a label key carries its own width', paperWidthMm('50x30') === 50, String(paperWidthMm('50x30')));
    check('an unknown paper has no width', paperWidthMm('a4') === null, String(paperWidthMm('a4')));
  }

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures) {
    console.log(`FAILED: ${failures} check(s).`);
    process.exit(1);
  }
  console.log('ALL PASSED');
}

run();
