// Signs in to the public demo as the read-only judge in a throwaway browser context and
// returns its storage state, so screenshots and recordings never show the sign-in form.
// The judge key is read from PLANPROOF_VIEWERS (run with --env-file=.planproof/production.env) and is never printed.
import type { Browser } from 'playwright-core';

export const RECORDED_SESSION = '74e4102d-800b-412a-9597-78ca7e24cb26';

export async function judgeState(browser: Browser, base: string) {
  const [name, secret] = (process.env.PLANPROOF_VIEWERS ?? '').split(',')[0]!.split(':') as [string, string];
  if (!name || !secret) throw new Error('PLANPROOF_VIEWERS is not set (use --env-file=.planproof/production.env)');
  const ctx = await browser.newContext();
  const r = await ctx.request.post(`${base}/api/auth/login`, { data: { reviewer: name, secret }, headers: { origin: base } });
  if (!r.ok()) throw new Error(`judge sign-in failed: HTTP ${r.status()}`);
  const state = await ctx.storageState();
  await ctx.close();
  return state;
}
