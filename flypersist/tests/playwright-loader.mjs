import { pathToFileURL } from 'node:url';
import path from 'node:path';

export async function loadPlaywright() {
  const candidates = [
    'playwright',
    path.join(process.env.APPDATA || '', 'npm', 'node_modules', 'playwright', 'index.mjs'),
    path.join(process.env.LOCALAPPDATA || '', 'npm-cache', 'playwright', 'index.mjs'),
  ];
  for (const c of candidates) {
    try {
      const url = c === 'playwright' ? c : pathToFileURL(c).href;
      return await import(url);
    } catch {}
  }
  throw new Error('playwright is not installed (npm i -g playwright && npx playwright install chromium)');
}
