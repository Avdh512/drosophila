import { loadPlaywright } from './playwright-loader.mjs';

const BASE = process.env.FLYPERSIST_URL || 'http://127.0.0.1:8123';
const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const context = await browser.newContext();
const pages = [
  ['hub', '/flypersist/'],
  ['flycademy', '/flycademy/'],
  ['flyhunt', '/flyhunt/'],
  ['flymaze', '/flymaze/'],
  ['flymusic', '/flymusic/'],
  ['flypaint', '/flypaint/'],
  ['flycolony', '/flycolony/'],
];
let failed = 0;
for (const [name, url] of pages) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/i.test(m.text())) errors.push(m.text()); });
  try {
    await page.goto(BASE + url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    if (name === 'hub') {
      await page.waitForSelector('article.card', { timeout: 20000 });
      await page.waitForTimeout(2500);
      const info = await page.evaluate(() => ({
        cards: document.querySelectorAll('article.card').length,
        names: [...document.querySelectorAll('article.card h3')].map((h) => h.textContent),
        registry: document.querySelector('#stat-modules').textContent,
      }));
      console.log(name, JSON.stringify(info));
      if (info.cards < 8) { console.log('  FAIL: expected 8+ cards'); failed++; }
    } else {
      if (name === 'flymusic') {
        await page.click('#startBtn').catch(() => {});
      }
      await page.waitForFunction(() => !!window.__flypersist, null, { timeout: 45000 }).catch(() => {});
      await page.waitForTimeout(3500);
      const info = await page.evaluate(async () => {
        if (!window.__flypersist) return { mounted: false };
        const st = window.__flypersist.status();
        const m = await window.__flypersist.metrics();
        return { mounted: true, state: st.state, lockedElsewhere: st.lockedElsewhere, stage: m.stage, step: m.step, error: st.lastError };
      });
      console.log(name, JSON.stringify(info));
      if (!info.mounted) { console.log(`  FAIL: ${name} did not mount`); failed++; }
      if (info.error) { console.log(`  FAIL: save error ${info.error}`); failed++; }
    }
  } catch (e) {
    console.log(name, 'ERROR', e.message);
    failed++;
  }
  if (errors.length) {
    console.log(`  page errors (${name}):`, errors.slice(0, 4).join(' | '));
    if (errors.some((x) => /ReferenceError|TypeError|SyntaxError/.test(x))) failed++;
  }
  await page.close();
}
await browser.close();
console.log(failed ? `SMOKE FAILED (${failed})` : 'SMOKE OK');
process.exit(failed ? 1 : 0);
