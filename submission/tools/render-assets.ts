// Renders the cover image and the slide deck from the HTML sources in submission/source/
// with headless Chrome: assets/cover-generated.png (the HTML cover; the submitted
// PLANPROOF_COVER.png is the designed one from source/cover-designed-original.png), PLANPROOF_PRESENTATION.pdf,
// and one PNG per slide (used for the PPTX and for visual checks).
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const src = resolve('submission/source');
const out = resolve('submission');
mkdirSync(`${out}/assets/slides`, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();

  await page.goto(pathToFileURL(`${src}/cover.html`).href);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${out}/assets/cover-generated.png`, clip: { x: 0, y: 0, width: 1920, height: 1080 } });

  await page.goto(pathToFileURL(`${src}/slides.html`).href);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
  const n = await page.locator('section.frame').count();
  for (let i = 0; i < n; i++) {
    await page.locator('section.frame').nth(i).screenshot({ path: `${out}/assets/slides/slide-${String(i + 1).padStart(2, '0')}.png` });
  }
  await page.emulateMedia({ media: 'print' });
  await page.pdf({ path: `${out}/PLANPROOF_PRESENTATION.pdf`, width: '1920px', height: '1080px', printBackground: true, margin: { top: '0', right: '0', bottom: '0', left: '0' } });
  console.log(`rendered cover + ${n} slides (PNG + PDF)`);
} finally {
  await browser.close();
}
