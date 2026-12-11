/// <reference lib="dom" />
// Browser walkthrough of the JUDGE experience against a running deployment (local container or public URL).
// Logs in with the read-only judge credential from the env file (never printed), checks that no
// action controls are offered, that the recorded demo is labelled, and that the proof verifies in the
// browser. Saves screenshots for docs. Performs no writes.
//
//   node --env-file=.planproof/production.env scripts/judge-walkthrough.ts <base-url> <recorded-session-id> [out-dir]

import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const [base, sid, out = 'docs/screenshots/judge'] = process.argv.slice(2);
if (!base || !sid) throw new Error('usage: judge-walkthrough.ts <base-url> <recorded-session-id> [out-dir]');
const [judgeName, judgeKey] = (process.env.PLANPROOF_VIEWERS ?? '').split(',')[0]!.split(':') as [string, string];
mkdirSync(out, { recursive: true });

const results: [string, boolean, string?][] = [];
const check = (name: string, ok: boolean, detail?: string) => {
  results.push([name, ok, detail]);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const vp of [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.name === 'mobile' ? 2 : 1, isMobile: vp.name === 'mobile' });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && !/401/.test(m.text()) && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(e.message));
    const apiLog: string[] = [];
    page.on('response', (r) => r.url().includes('/api/') && apiLog.push(`${r.status()} ${new URL(r.url()).pathname}`));
    page.on('requestfailed', (r) => apiLog.push(`FAILED ${new URL(r.url()).pathname} ${r.failure()?.errorText}`));
    await page.goto(`${base}/#/login`);
    await page.waitForSelector('#rv-name');
    if (vp.name === 'desktop') await page.screenshot({ path: `${out}/0-login.png` });
    check(`[${vp.name}] login page explains the product`, (await page.textContent('body'))!.includes('Planproof sits between an AI agent and GitHub'));
    await page.fill('#rv-name', judgeName);
    await page.fill('#rv-secret', judgeKey);
    await page.click('button[type=submit]');
    try {
      await page.waitForSelector('text=Agent sessions', { timeout: 30000 });
    } catch (e) {
      console.log(`[${vp.name}] sign-in did not complete; page says: ${(await page.locator('.alert').allTextContents()).join(' | ') || '(no message)'}; api: ${apiLog.join(', ')}; url: ${page.url()}`);
      throw e;
    }
    check(`[${vp.name}] judge signs in; read-only badge shown`, (await page.locator('text=Read-only judge account').count()) > 0);
    check(`[${vp.name}] recorded demo is listed and labelled`, (await page.locator('text=Recorded demo · real GitHub').count()) > 0);
    if (vp.name === 'desktop') await page.screenshot({ path: `${out}/1-overview.png` });

    await page.goto(`${base}/#/sessions/${sid}/review`);
    await page.waitForSelector('text=Recorded demonstration (not live).');
    check(`[${vp.name}] session page shows the recorded-demonstration banner`, true);
    const actionButtons = await page.locator('button', { hasText: /Approve|Reject entire plan|Send back|Apply|Re-check against live GitHub|Explain in plain language|Compare claims|Reconcile/ }).count();
    check(`[${vp.name}] no approve/reject/execute/AI controls offered`, actionButtons === 0, `${actionButtons} found`);
    if (vp.name === 'desktop') await page.screenshot({ path: `${out}/2-review.png` });
    if (vp.name === 'mobile') {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      check('[mobile] no horizontal overflow', overflow <= 1, `${overflow}px`);
      await page.screenshot({ path: `${out}/5-mobile.png` });
    }
    for (const [tab, file] of [
      ['execution', '3-execution'],
      ['verification', '4-verification'],
    ] as const) {
      await page.goto(`${base}/#/sessions/${sid}/${tab}`);
      await page.waitForTimeout(800);
      if (vp.name === 'desktop') await page.screenshot({ path: `${out}/${file}.png` });
    }
    const vText = (await page.textContent('body')) ?? '';
    check(`[${vp.name}] verification shows the real outcome`, /2 of 2 approved operation\(s\) verified/.test(vText) && /Not executed/.test(vText));
    await page.goto(`${base}/#/sessions/${sid}/proof`);
    await page.waitForSelector('text=Download signed proof');
    await page.waitForFunction(() => /Verified in your browser|valid|intact/i.test(document.body.innerText), undefined, { timeout: 15000 }).catch(() => {});
    const pText = (await page.textContent('body')) ?? '';
    check(`[${vp.name}] proof verifies in the browser and on the server`, /intact/i.test(pText) && !/INVALID/.test(pText));
    if (vp.name === 'desktop') await page.screenshot({ path: `${out}/6-proof.png` });
    check(`[${vp.name}] no unexpected console errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
    await ctx.close();
  }
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r[1]).length;
console.log(`\n${results.length - failed}/${results.length} judge walkthrough checks passed against ${base}`);
process.exit(failed ? 1 : 0);
