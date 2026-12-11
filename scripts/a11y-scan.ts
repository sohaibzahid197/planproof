// Accessibility scan (axe-core, WCAG 2.0/2.1/2.2 A + AA) of every console screen, desktop and mobile,
// signed in as the read-only judge account.
//   node --env-file=.planproof/production.env scripts/a11y-scan.ts <base-url> <recorded-session-id>
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const [base, sid] = process.argv.slice(2) as [string, string];
if (!base || !sid) throw new Error('usage: a11y-scan.ts <base-url> <session-id>');
const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const [name, key] = (process.env.PLANPROOF_VIEWERS ?? '').split(',')[0]!.split(':') as [string, string];

const pages = ['login', 'overview', 'activity', 'verify', ...['review', 'execution', 'verification', 'proof'].map((t) => `sessions/${sid}/${t}`)];
const viewports = [
  { name: 'desktop', viewport: { width: 1440, height: 900 } },
  { name: 'mobile', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
let total = 0;
const seen = new Map<string, { impact: string; help: string; pages: Set<string>; nodes: Set<string> }>();
for (const vp of viewports) {
  const ctx = await browser.newContext({ viewport: vp.viewport, isMobile: vp.isMobile, hasTouch: vp.hasTouch });
  const page = await ctx.newPage();
  for (const p of pages) {
    if (p === 'overview') {
      // sign in once, through the real form
      await page.goto(`${base}/#/login`);
      await page.waitForSelector('#rv-name');
      await page.fill('#rv-name', name);
      await page.fill('#rv-secret', key);
      await page.click('button[type=submit]');
      await page.waitForSelector('text=Agent sessions', { timeout: 30000 });
    } else {
      await page.goto(`${base}/#/${p}`);
    }
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(800);
    await page.evaluate(axeSource); // via DevTools evaluation: the site's CSP (no inline scripts) stays untouched
    const res: any = await page.evaluate(async () => (window as any).axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }));
    for (const v of res.violations) {
      total += v.nodes.length;
      const e = seen.get(v.id) ?? { impact: v.impact, help: v.help, pages: new Set(), nodes: new Set() };
      e.pages.add(`${vp.name}:${p.replace(sid, '<id>')}`);
      v.nodes.forEach((n: any) => e.nodes.add(n.target.join(' ') + (v.id === 'color-contrast' ? ` [${n.any[0]?.data?.fgColor} on ${n.any[0]?.data?.bgColor} = ${n.any[0]?.data?.contrastRatio}, need ${n.any[0]?.data?.expectedContrastRatio}]` : '')));
      seen.set(v.id, e);
    }
    console.log(`${vp.name.padEnd(7)} ${p.replace(sid, '<id>').padEnd(26)} ${res.violations.length ? res.violations.map((v: any) => `${v.id}(${v.nodes.length})`).join(' ') : 'no violations'}`);
  }
  await ctx.close();
}
await browser.close();
console.log('');
for (const [id, e] of seen) console.log(`[${e.impact}] ${id}: ${e.help}\n   pages: ${[...e.pages].join(', ')}\n   e.g. ${[...e.nodes].slice(0, process.env.A11Y_ALL ? 999 : 4).join('\n        ')}`);
console.log(`\n${seen.size} rule(s) violated, ${total} element(s) in total`);
process.exit(seen.size ? 1 : 0);
