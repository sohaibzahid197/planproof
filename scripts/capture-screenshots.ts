/// <reference lib="dom" />
// Re-open a REAL session (from an acceptance-run database) in the console and capture
// README screenshots at fixed viewport sizes. Performs no GitHub writes; the only server
// action is the claim audit (AI extraction + deterministic verdicts), if not done yet.
// Usage: node --env-file=.env scripts/capture-screenshots.ts <db-path> <session-id>

import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const [db, sid] = process.argv.slice(2);
if (!db || !sid) throw new Error('usage: capture-screenshots.ts <db> <session-id>');
const port = 8791;
const base = `http://localhost:${port}`;
const reviewerKey = /:(\S+?)(?:,|$)/.exec(process.env.PLANPROOF_REVIEWERS ?? '')![1]!;
const server = spawn(process.execPath, ['src/cli/main.ts', 'serve'], {
  env: { ...process.env, PORT: String(port), PLANPROOF_DB: db, PLANPROOF_PUBLIC_ORIGIN: base, CHAOS_ENABLED: '0' },
  stdio: 'ignore',
});
for (let i = 0; i < 60; i++) {
  try {
    if ((await fetch(`${base}/healthz`)).ok) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 1000));
}
const out = 'docs/screenshots';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await page.goto(`${base}/#/login`);
  await page.fill('#rv-name', 'sohaib');
  await page.fill('#rv-secret', reviewerKey);
  await page.click('button[type=submit]');
  await page.waitForSelector('text=Agent sessions');
  await page.screenshot({ path: `${out}/1-overview.png` });

  // Claim audit on the agent's final report (real Claude extraction, deterministic verdicts).
  await page.setViewportSize({ width: 1440, height: 1900 });
  await page.goto(`${base}/#/sessions/${sid}/verification`);
  await page.waitForSelector('text=Agent claims vs evidence');
  // Audit every report that has not been audited yet; wait until its verdict table appears.
  for (let guard = 0; guard < 4; guard++) {
    const pending = page.locator('button:has-text("Compare claims with evidence")');
    if ((await pending.count()) === 0) break;
    const before = await page.locator('th:has-text("Verdict")').count();
    await pending.first().click();
    for (let t = 0; t < 90 && (await page.locator('th:has-text("Verdict")').count()) <= before; t++) await page.waitForTimeout(1000);
  }
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/5-verification.png` });

  for (const [tab, file, h] of [
    ['review', '2-plan-review', 2300],
    ['execution', '4-execution', 1300],
    ['proof', '6-proof', 2400],
  ] as const) {
    await page.setViewportSize({ width: 1440, height: h });
    await page.goto(`${base}/#/sessions/${sid}/${tab}`);
    await page.waitForSelector(tab === 'proof' ? 'text=This proof is VALID' : '.tabs a.active', { timeout: 30000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${file}.png` });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/#/activity`);
  await page.waitForSelector('table.t');
  await page.screenshot({ path: `${out}/7-activity.png` });

  const mobile = await browser.newPage({ viewport: { width: 390, height: 2200 }, isMobile: true });
  await mobile.goto(`${base}/#/login`);
  await mobile.fill('#rv-name', 'sohaib');
  await mobile.fill('#rv-secret', reviewerKey);
  await mobile.click('button[type=submit]');
  await mobile.waitForSelector('text=Agent sessions');
  await mobile.goto(`${base}/#/sessions/${sid}/review`);
  await mobile.waitForSelector('article.op');
  await mobile.screenshot({ path: `${out}/8-mobile.png` });
  const audit = await (await fetch(`${base}/api/sessions/${sid}`, { headers: { authorization: `Bearer ${reviewerKey}` } })).json();
  console.log(JSON.stringify((audit as any).reports.map((r: any) => ({ source: r.source, verdicts: (r.verdicts ?? []).map((v: any) => [v.claim.text.slice(0, 70), v.verdict, v.explanation]) })), null, 1));
} finally {
  await browser.close();
  server.kill();
}
