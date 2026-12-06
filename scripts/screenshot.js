#!/usr/bin/env node
'use strict';
// UI check with headless Chrome via Playwright (not part of `npm test`, needs Playwright installed):
//   NODE_PATH=$(npm root -g) node scripts/screenshot.js [outDir]
// Writes docs/screenshot.png (1280x900 @2x) and, into outDir, a mobile screenshot, print PDF and CSV,
// and reports console errors and horizontal overflow.
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

(async () => {
  const root = path.join(__dirname, '..');
  const out = process.argv[2] || path.join(root, 'docs');
  fs.mkdirSync(out, { recursive: true });
  const url = 'file://' + path.join(root, 'index.html');
  const exe = fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined;
  const browser = await chromium.launch({ executablePath: exe });
  const errors = [];

  const desk = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  desk.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  desk.on('pageerror', (e) => errors.push(String(e)));
  await desk.goto(url);
  await desk.waitForSelector('#rankingTable tbody tr');
  await desk.screenshot({ path: path.join(root, 'docs/screenshot.png') });
  await desk.screenshot({ path: path.join(out, 'desktop-full.png'), fullPage: true });
  const [dl] = await Promise.all([desk.waitForEvent('download'), desk.click('[data-action="export-csv"]')]);
  const csvPath = path.join(out, 'export.csv');
  await dl.saveAs(csvPath);
  await desk.emulateMedia({ media: 'print' });
  await desk.pdf({ path: path.join(out, 'print.pdf'), format: 'A4', printBackground: true });
  await desk.screenshot({ path: path.join(out, 'print-view.png'), fullPage: true });

  const mob = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  mob.on('pageerror', (e) => errors.push(String(e)));
  await mob.goto(url);
  await mob.waitForSelector('#rankingTable tbody tr');
  const widths = await mob.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  await mob.screenshot({ path: path.join(out, 'mobile-full.png'), fullPage: true });
  await mob.screenshot({ path: path.join(out, 'mobile.png') });
  await browser.close();
  const csv = fs.readFileSync(csvPath, 'utf8');
  console.log(JSON.stringify({ errors, mobile: widths, csvFirstLines: csv.split('\r\n').slice(0, 8), csvBOM: csv.charCodeAt(0) === 0xfeff }, null, 2));
})();
