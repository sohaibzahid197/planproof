/// <reference lib="dom" />
// Real-browser end-to-end test of the review console (Chrome via playwright-core).
// Upstream GitHub here is the in-memory FakeGitHub (SIMULATED, clearly labelled);
// the real-GitHub acceptance run is scripts/acceptance.ts.
// Run: node test/e2e/console.e2e.ts   (screenshots -> test/e2e/artifacts/)

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { chromium, type Page } from 'playwright-core';
import { createApp } from '../../src/gateway/app.ts';
import { newSecret } from '../../src/gateway/auth.ts';
import { loadConfig } from '../../src/gateway/config.ts';
import { FakeGitHub } from '../fake-github.ts';

const out = 'test/e2e/artifacts';
mkdirSync(out, { recursive: true });
const results: { check: string; ok: boolean; detail?: string }[] = [];
const check = (name: string, ok: boolean, detail?: string) => {
  results.push({ check: name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const agentKey = newSecret('ppa_');
const reviewerKey = newSecret('ppr_');
const cfg = loadConfig({
  GITHUB_PAT: 'github_pat_SIMULATED_' + 'x'.repeat(40),
  GITHUB_READ_PAT: 'github_pat_SIMULATEDREAD_' + 'y'.repeat(40),
  PLANPROOF_ALLOWED_REPOS: 'o/r',
  PLANPROOF_AGENT_KEYS: `claude:${agentKey}`,
  PLANPROOF_REVIEWERS: `sohaib:${reviewerKey}`,
  PLANPROOF_DB: join(mkdtempSync(join(tmpdir(), 'pp-e2e-')), 'e2e.db'),
  CHAOS_ENABLED: '0',
  PORT: '0',
} as NodeJS.ProcessEnv);
const gh = new FakeGitHub();
const app = await createApp(cfg, { read: gh, write: gh, probeRetryMs: 1 });
const port = await app.http.listen(0, '127.0.0.1');
(app.mcp as unknown as { allowedHosts: string[] }).allowedHosts.push(`127.0.0.1:${port}`);
const base = `http://127.0.0.1:${port}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });

async function login(page: Page) {
  await page.goto(`${base}/#/login`);
  await page.fill('#rv-name', 'sohaib');
  await page.fill('#rv-secret', reviewerKey);
  await page.click('button[type=submit]');
  await page.waitForSelector('text=Agent sessions');
}

let page!: Page;
try {
  page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  const consoleErrors: string[] = [];
  // Expected 401s (probing /api/me before sign-in, and the deliberate agent-key sign-in attempt) are logged by
  // Chrome as resource errors; they are the security behaviour under test, not app errors.
  page.on('console', (m) => m.type() === 'error' && !/status of 401/.test(m.text()) && consoleErrors.push(m.text()));
  page.on('pageerror', (e) => consoleErrors.push(String(e)));

  // ---- auth
  await page.goto(base);
  await page.waitForSelector('#rv-secret');
  check('unauthenticated visitor is sent to reviewer sign-in', true);
  await page.fill('#rv-name', 'sohaib');
  await page.fill('#rv-secret', agentKey);
  await page.click('button[type=submit]');
  await page.waitForSelector('.alert.danger');
  check('agent key cannot sign in to the review console', (await page.textContent('.alert.danger'))!.includes('Invalid'));
  await login(page);

  // ---- empty state
  check('empty state shown before any agent connects', (await page.textContent('#content'))!.includes('No agent sessions yet'));
  await page.screenshot({ path: `${out}/01-overview-empty.png` });

  // ---- an agent proposes 3 operations over MCP (incl. a script-injection attempt in text)
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${agentKey}` } } });
  const agent = new Client({ name: 'e2e-agent', version: '1' });
  await agent.connect(transport);
  const R = { owner: 'o', repo: 'r' };
  await agent.callTool({ name: 'issue_read', arguments: { ...R, method: 'get', issue_number: 4 } });
  await agent.callTool({ name: 'add_issue_comment', arguments: { ...R, issue_number: 1, body: 'Fixed in v2.0 <img src=x onerror="window.__xss=1">' } });
  await agent.callTool({ name: 'add_issue_comment', arguments: { ...R, issue_number: 2, body: 'Fixed in v2.0' } });
  await agent.callTool({ name: 'issue_write', arguments: { ...R, method: 'update', issue_number: 4, state: 'closed', state_reason: 'completed' } });
  await agent.callTool({ name: 'planproof_submit_plan', arguments: { summary: 'Closed all three fixed issues <script>window.__xss=2</script>' } });
  const sid = transport.sessionId!;

  // ---- overview with real counts
  await page.waitForFunction(() => document.body.innerText.includes('Awaiting review'), null, { timeout: 8000 });
  check('overview shows the submitted plan (live data)', (await page.textContent('#content'))!.includes('Awaiting review'));
  await page.screenshot({ path: `${out}/02-overview.png` });

  // ---- plan review
  await page.goto(`${base}/#/sessions/${sid}/review`);
  await page.waitForSelector('article.op');
  const ops = await page.$$('article.op');
  check('plan review lists all 3 proposed operations', ops.length === 3, `${ops.length}`);
  const critical = await page.$$('article.op.critical');
  check('closing security issue #4 is marked critical / explicit approval', critical.length === 1 && (await critical[0]!.innerText()).includes('Explicit approval required'));
  const s3Checked = await page.isChecked('article[aria-label="Operation s3"] input[type=checkbox]');
  check('critical operation is NOT pre-selected', !s3Checked);
  const xss = await page.evaluate(() => (window as unknown as { __xss?: number }).__xss ?? 0);
  const imgs = await page.$$('article.op img');
  check('agent-supplied HTML is rendered as text (no script execution)', xss === 0 && imgs.length === 0);
  await page.screenshot({ path: `${out}/03-plan-review.png`, fullPage: true });

  // critical confirmation gate
  await page.check('article[aria-label="Operation s3"] input[type=checkbox]');
  await page.click('.actionbar .btn.primary');
  await page.waitForSelector('.modal');
  const signDisabled = await page.isDisabled('.modal .btn.primary');
  check('signing is disabled until the critical step is explicitly confirmed', signDisabled);
  await page.screenshot({ path: `${out}/04-critical-confirmation.png` });
  await page.click('.modal [aria-label=Close]');
  await page.uncheck('article[aria-label="Operation s3"] input[type=checkbox]');

  // ---- approve 2, withhold the critical one
  await page.click('.actionbar .btn.primary');
  await page.waitForSelector('.modal');
  await page.click('.modal .btn.primary');
  await page.waitForSelector('text=Signed approval');
  check('authenticated approval of 2 operations; navigates to execution', page.url().includes('/execution'));
  await page.screenshot({ path: `${out}/05-approved.png`, fullPage: true });

  // ---- apply + progress
  await page.click('.card-h .btn.primary');
  await page.waitForFunction(() => document.querySelectorAll('.pstep.verified').length === 2, null, { timeout: 15000 });
  check('execution shows both approved operations verified (from server records)', true);
  const doubleApply = await fetch(`${base}/api/sessions/${sid}/apply`, { method: 'POST', headers: { authorization: `Bearer ${reviewerKey}`, 'content-type': 'application/json' }, body: '{}' });
  check('repeated apply is refused (409)', doubleApply.status === 409);
  check('security issue #4 still open; comments on #1 and #2 exist (simulated GitHub)', gh.issues.get(4)!.state === 'open' && gh.issues.get(1)!.comments.length === 1 && gh.issues.get(2)!.comments.length === 1);
  await page.screenshot({ path: `${out}/06-execution.png`, fullPage: true });

  // ---- verification center
  await page.goto(`${base}/#/sessions/${sid}/verification`);
  await page.waitForSelector('text=Intended vs actual');
  const vtext = (await page.textContent('#content'))!;
  check('verification center: 2 of 2 verified; withheld step listed as not executed', vtext.includes('2 of 2 approved operation(s) verified') && vtext.includes('Not executed (by human decision)'));
  await page.screenshot({ path: `${out}/07-verification.png`, fullPage: true });

  // ---- proof explorer
  await page.goto(`${base}/#/sessions/${sid}/proof`);
  await page.waitForSelector('text=This proof is VALID', { timeout: 10000 });
  check('proof explorer: valid chain + signatures, pinned to published key (browser + server)', true);
  await page.click('text=Tamper with a local copy and re-verify');
  await page.waitForSelector('text=Tampered copy rejected as expected');
  check('tampered copy is rejected in the browser', true);
  await page.screenshot({ path: `${out}/08-proof.png`, fullPage: true });

  // ---- verify page with an invalid bundle
  await page.goto(`${base}/#/verify`);
  await page.fill('textarea', JSON.stringify({ format: 'planproof-bundle/1', sessionId: 'x', events: [], checkpoints: [], publicKeyPem: '' }));
  await page.click('text=Verify proof');
  await page.waitForSelector('text=INVALID');
  check('verify page reports an invalid proof clearly', true);

  // ---- activity
  await page.goto(`${base}/#/activity`);
  await page.waitForSelector('table.t');
  const kinds = await page.$$eval('.kind', (els) => els.map((e) => e.textContent));
  check('activity separates reads from proposed mutations', kinds.includes('Read') && kinds.includes('Proposed'));
  await page.screenshot({ path: `${out}/09-activity.png`, fullPage: true });

  check('no browser console errors during the whole review flow', consoleErrors.length === 0, consoleErrors.join(' | ').slice(0, 300));

  // ---- error state (deliberate 404 below)
  await page.goto(`${base}/#/sessions/does-not-exist/review`);
  await page.waitForSelector('.alert.danger');
  check('unknown plan shows a clear error', (await page.textContent('.alert.danger'))!.includes('not found'));

  // ---- mobile
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
  await login(mobile);
  await mobile.goto(`${base}/#/sessions/${sid}/review`);
  await mobile.waitForSelector('article.op');
  const overflow = await mobile.evaluate(() => document.scrollingElement!.scrollWidth - window.innerWidth);
  check('mobile layout has no horizontal overflow', overflow <= 1, `${overflow}px`);
  await mobile.screenshot({ path: `${out}/10-mobile-review.png`, fullPage: true });

} catch (err) {
  await page?.screenshot({ path: `${out}/zz-failure.png`, fullPage: true }).catch(() => {});
  const modalText = await page?.textContent('.modal').catch(() => null);
  check('e2e crashed', false, `${String((err as Error)?.message ?? err).slice(0, 200)} | modal: ${modalText ?? '-'}`);
} finally {
  await browser.close();
  await app.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} browser checks passed`);
  process.exit(failed.length ? 1 : 0);
}
