import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadPlaywright } from './playwright-loader.mjs';

const BASE = process.env.FLYPERSIST_URL || 'http://127.0.0.1:8123';
const { chromium } = await loadPlaywright();
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'flypersist-profile-'));
const args = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'];
const url = `${BASE}/fly-lab/projects/fly-academy/`;

async function openBrowser() {
  return chromium.launchPersistentContext(profile, { headless: true, args });
}

async function readState(page) {
  return page.evaluate(async () => ({
    status: window.__flypersist.status(),
    metrics: await window.__flypersist.metrics(),
    resumed: window.__flypersist.resumed,
    banner: document.querySelector('#flypersist-ui-flyacademy')?.shadowRoot?.querySelector('[data-testid="flypersist-banner"]')?.textContent || '',
  }));
}

async function waitReady(page) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!window.__flypersist, null, { timeout: 60000 });
  await page.waitForTimeout(3000);
}

let ctx = await openBrowser();
let page = ctx.pages()[0] || await ctx.newPage();
page.on('pageerror', (e) => console.log('  [pageerror]', e.message));
await waitReady(page);
const a = await readState(page);
console.log('first run:', JSON.stringify({ state: a.status.state, stage: a.metrics.stage, step: a.metrics.step, gen: a.metrics.generation }, null, 2));

await page.evaluate(() => window.__flypersist.save('test-before-close'));
const saved = await page.evaluate(async () => {
  const r = await window.__flypersist.handle.load({ apply: false });
  return { ok: r.ok, savedAt: r.savedAt, gen: r.payload?.gen, level: r.payload?.level };
});
console.log('saved:', saved);
if (!saved.ok) throw new Error('save did not produce a readable checkpoint');

// Close the whole browser (persistent profile survives) and reopen it.
await ctx.close();
console.log('browser closed');
ctx = await openBrowser();
page = ctx.pages()[0] || await ctx.newPage();
page.on('pageerror', (e) => console.log('  [pageerror 2]', e.message));
await waitReady(page);
const b = await readState(page);
console.log('after reopen:', JSON.stringify({
  state: b.status.state, resumed: b.resumed, banner: b.banner.slice(0, 140),
  stage: b.metrics.stage, step: b.metrics.step, gen: b.metrics.generation,
}, null, 2));

if (!b.resumed) throw new Error('did not resume a checkpoint');
if (!(Number(b.metrics.step) >= Number(saved.gen))) {
  throw new Error(`step regressed: ${b.metrics.step} < ${saved.gen}`);
}
if (!/Resumed/i.test(b.banner)) throw new Error('resume banner missing');
console.log('RESUME OK');

// Single-instance lock: a second tab for the same module must not double-train.
const page3 = await ctx.newPage();
page3.on('pageerror', (e) => console.log('  [pageerror 3]', e.message));
await page3.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page3.waitForFunction(() => !!window.__flypersist, null, { timeout: 60000 });
await page3.waitForTimeout(1500);
const locked = await page3.evaluate(() => window.__flypersist.status());
console.log('second tab:', locked.state, 'lockedElsewhere=', locked.lockedElsewhere);
if (!locked.lockedElsewhere) throw new Error('second tab acquired the training lock');
console.log('LOCK OK');

// Hub control channel: Pause all must reach the training tab.
const hub = await ctx.newPage();
await hub.goto(`${BASE}/flypersist/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await hub.waitForSelector('article.card', { timeout: 20000 });
await hub.click('#btn-pause-all');
await page.waitForTimeout(1200);
const paused = await page.evaluate(() => window.__flypersist.status());
console.log('pause-all status:', paused.state);
if (paused.state !== 'paused') throw new Error(`Pause all did not pause the module (${paused.state})`);
await hub.click('#btn-save-all');
await page.waitForTimeout(1200);
console.log('CONTROL OK');
await hub.close();

await ctx.close();
await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
