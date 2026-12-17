#!/usr/bin/env node
/**
 * Website speed gate (toolkit point 10): runs Lighthouse on the public pages and fails when any score is below the
 * minimum. Used by CI after the production build; run it locally against `yarn workspace @ubos/web run start`.
 *
 *   node scripts/lighthouse-check.mjs                       # http://localhost:3030, minimum 90
 *   LH_BASE=https://ubos.in LH_MIN=90 node scripts/lighthouse-check.mjs
 *
 * Each page runs LH_RUNS times (default 3) and the median score counts, so one slow run on a busy CI machine does not
 * fail the build. Scores: performance, accessibility, best practices, SEO (mobile, Lighthouse's default throttling).
 * Chrome: CHROME_PATH, or the Chrome that GitHub's Ubuntu runners have installed.
 */
import { writeFileSync } from 'node:fs';
import * as chromeLauncher from 'chrome-launcher';
import lighthouse from 'lighthouse';

const BASE = (process.env.LH_BASE || 'http://localhost:3030').replace(/\/+$/, '');
const MIN = Number(process.env.LH_MIN || 90);
const RUNS = Number(process.env.LH_RUNS || 3);
const PAGES = (process.env.LH_PAGES || '/,/pricing,/features,/login').split(',');
const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo'];

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

const chrome = await chromeLauncher.launch({ chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu'] });
const rows = [];
let failed = false;
try {
  for (const path of PAGES) {
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
      const r = await lighthouse(`${BASE}${path}`, { port: chrome.port, output: 'json', logLevel: 'error', onlyCategories: CATEGORIES });
      runs.push(r.lhr);
    }
    const score = Object.fromEntries(CATEGORIES.map((c) => [c, median(runs.map((l) => Math.round((l.categories[c].score ?? 0) * 100)))]));
    const lcp = median(runs.map((l) => l.audits['largest-contentful-paint'].numericValue));
    const low = CATEGORIES.filter((c) => score[c] < MIN);
    if (low.length) failed = true;
    rows.push({ path, ...score, lcpMs: Math.round(lcp), low });
    // What to fix first on a failing page: its failing audits, worst first.
    if (low.length) {
      const last = runs[runs.length - 1];
      const hints = low.flatMap((c) => last.categories[c].auditRefs
        .map((a) => last.audits[a.id])
        .filter((a) => a && a.score !== null && a.score < 0.9 && a.scoreDisplayMode !== 'informative')
        .slice(0, 5).map((a) => `    ${c}: ${a.title}${a.displayValue ? ` (${a.displayValue})` : ''}`));
      rows[rows.length - 1].hints = hints;
    }
  }
} finally {
  await chrome.kill();
}

console.log(`Lighthouse on ${BASE} (median of ${RUNS}, minimum ${MIN})`);
for (const r of rows) {
  console.log(`${r.low.length ? 'FAIL' : 'ok  '} ${r.path.padEnd(12)} perf ${r.performance}  a11y ${r.accessibility}  best ${r['best-practices']}  seo ${r.seo}  LCP ${(r.lcpMs / 1000).toFixed(1)} s`);
  for (const h of r.hints ?? []) console.log(h);
}
if (process.env.LH_REPORT) writeFileSync(process.env.LH_REPORT, JSON.stringify(rows, null, 2));
process.exit(failed ? 1 : 0);
