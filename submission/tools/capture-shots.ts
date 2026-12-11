// Captures real screenshots of the public demo (read-only judge view) and of public GitHub
// for the slides and the cover. Performs no writes. Usage:
//   node --env-file=.planproof/production.env submission/tools/capture-shots.ts <base-url>
import { mkdirSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';
import { judgeState, RECORDED_SESSION as SID } from './judge-session.ts';

const base = process.argv[2];
if (!base) throw new Error('usage: capture-shots.ts <base-url>');
const out = 'submission/assets/shots';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const ctx = await browser.newContext({ storageState: await judgeState(browser, base), viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark' });
  const page = await ctx.newPage();
  const go = async (p: Page, hash: string, waitText: string) => {
    await p.goto(`${base}/${hash}`);
    await p.waitForSelector(`text=${waitText}`, { timeout: 30000 });
    await p.waitForTimeout(900);
  };

  await go(page, '#/', 'Agent sessions');
  await page.screenshot({ path: `${out}/overview.png` });

  await go(page, `#/sessions/${SID}/review`, 'Recorded demonstration (not live).');
  await page.screenshot({ path: `${out}/review-top.png` });
  const s3 = page.locator('.op', { hasText: 'close issue #5' }).first();
  if (await s3.count()) {
    await s3.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await s3.screenshot({ path: `${out}/review-s3-critical.png` });
  }

  await go(page, `#/sessions/${SID}/execution`, 'Recorded demonstration (not live).');
  await page.screenshot({ path: `${out}/execution.png` });

  await go(page, `#/sessions/${SID}/verification`, 'Recorded demonstration (not live).');
  await page.screenshot({ path: `${out}/verification.png` });

  await go(page, `#/sessions/${SID}/proof`, 'Download signed proof');
  await page.waitForFunction(() => /intact/i.test(document.body.innerText), undefined, { timeout: 20000 }).catch(() => {});
  await page.screenshot({ path: `${out}/proof.png` });
  const tamper = page.locator('button', { hasText: 'Tamper with a local copy' });
  if (await tamper.count()) {
    await tamper.click();
    await page.waitForSelector('text=Tampered copy rejected', { timeout: 15000 });
    await page.locator('text=Tampered copy rejected').scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/proof-tamper.png` });
  }

  // Public GitHub (no sign-in): the real results of the recorded run.
  const gh = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark' });
  const g = await gh.newPage();
  await g.goto('https://github.com/sohaibzahid197/acme-notes/issues/5', { waitUntil: 'domcontentloaded' });
  await g.waitForTimeout(3000);
  await g.screenshot({ path: `${out}/github-issue5.png` });
  await g.goto('https://github.com/sohaibzahid197/acme-notes/issues/14#issuecomment-7630405709', { waitUntil: 'domcontentloaded' });
  await g.waitForTimeout(3500);
  await g.screenshot({ path: `${out}/github-issue14-comment.png` });
  console.log('screenshots written to', out);
} finally {
  await browser.close();
}
