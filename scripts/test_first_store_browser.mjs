import { chromium } from 'playwright';
import express from 'express';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
const out = resolve(process.env.ISC_LEVEL_OUTPUT || 'reports/first-store');
mkdirSync(out, { recursive: true });
const app = express();
app.use(express.static(resolve('dist/public')));
app.get('/api/trpc/auth.me', (_req, res) => res.json({ result: { data: { json: null } } }));
app.get('*', (_req, res) => res.sendFile(resolve('dist/public/index.html')));
const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const url = process.env.ISC_LEVEL_BASE_URL || `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
const LEVEL = 'ice-snow-city:first-store-level:v1';
const NORMAL = 'ice-snow-city:micropolis:autosave:v1';
const results = [];
const raw = page => page.evaluate(k => localStorage.getItem(k), LEVEL);
const save = async page => JSON.parse(await raw(page));
const funds = async page => JSON.parse((await save(page)).city).funds;
const map = async page => JSON.parse((await save(page)).city).mapData;
const stage = page => page.locator('[data-testid="first-store-objective"]').getAttribute('data-stage');
async function ready(page) {
  await page.locator('.first-store-actions button').first().waitFor({ state: 'visible', timeout: 60000 });
  assert.equal(await page.locator('[data-testid="micropolis-wasm-error"]').count(), 0);
}
async function pause(page) {
  const b = page.locator('.first-store-pause');
  if (await b.innerText() === '暂停') await b.click();
}
async function resume(page) {
  const b = page.locator('.first-store-pause');
  if (await b.innerText() === '继续') await b.click();
}
async function confirm(page) { await page.getByRole('button', { name: '确认施工', exact: true }).click(); }

try {
 for (const [name, width, height, road, expected] of [['direct-844', 844, 390, '短路直连', 870], ['bypass-667', 667, 375, '绕行铺路', 840]]) {
  console.log(`[FIRST_STORE_BROWSER] ${name}: loading real engine`);
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await cdp.send('Performance.enable');
  await page.addInitScript(() => {
    window.__firstPerf = { frames: [] }; let previous;
    const frame = now => { if (previous !== undefined) window.__firstPerf.frames.push(now - previous); previous = now; requestAnimationFrame(frame); }; requestAnimationFrame(frame);
  });
  // Establish a real existing city, then verify the level does not touch its save.
  await page.goto(`${url}/game`, { waitUntil: 'commit', timeout: 60000 });
  await page.getByRole('button', { name: '进入游戏', exact: true }).click();
  await page.waitForFunction(() => { const b = document.querySelector('.isc-micropolis-city__toolbar button'); return b && !b.disabled; }, null, { timeout: 60000 });
  await page.getByRole('button', { name: '暂停模拟', exact: true }).click();
  await page.waitForTimeout(1000);
  await page.getByRole('link', { name: '首关 · 第一家店开张' }).click();
  await ready(page);
  const original = await page.evaluate(k => localStorage.getItem(k), NORMAL);
  assert.ok(original, 'Existing city is a real saved map');
  assert.equal(await stage(page), 'power');
  await pause(page);
  assert.equal(await funds(page), 500);
  await page.screenshot({ path: resolve(out, `${name}-opening.png`) });
  // Plan + cancel is completely non-destructive.
  const beforeCancel = await raw(page);
  await page.getByRole('button', { name: /修复电网/ }).click();
  assert.equal(await page.locator('.first-store-cell.is-planned').count(), 2);
  await page.getByRole('button', { name: '取消施工', exact: true }).click();
  assert.equal(await raw(page), beforeCancel);
  await page.getByRole('button', { name: /修复电网/ }).click();
  await confirm(page);
  assert.equal(await stage(page), 'road');
  assert.equal(await funds(page), 490);
  // Snapshot native PWRBIT at the real commercial-zone centre.
  const powered = Buffer.from(await map(page), 'base64').readUInt16LE((60 * 100 + 48) * 2) & 0x8000;
  assert.ok(powered, 'Native commercial zone is powered');
  await page.getByRole('button', { name: new RegExp(road) }).click();
  await confirm(page);
  assert.equal(await stage(page), 'prepare');
  assert.equal(await funds(page), expected + 100 - 500);
  assert.ok(await page.getByRole('button', { name: /领取委托款/ }).isDisabled());
  const pausedProgress = (await save(page)).quest.prepareMs;
  await page.waitForTimeout(1600);
  assert.equal((await save(page)).quest.prepareMs, pausedProgress);
  await resume(page);
  // Simulated document hidden: timer must not accrue hidden seconds.
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
  const hiddenProgress = (await save(page)).quest.prepareMs;
  await page.waitForTimeout(1600);
  assert.equal((await save(page)).quest.prepareMs, hiddenProgress);
  await page.evaluate(() => { delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange')); });
  console.log(`[FIRST_STORE_BROWSER] ${name}: repairs complete, measuring 10 seconds CPU4`);
  await page.evaluate(() => { window.__firstPerf.frames = []; });
  const metricsBefore = await cdp.send('Performance.getMetrics');
  await page.waitForTimeout(10000);
  const metricsAfter = await cdp.send('Performance.getMetrics');
  const frames = await page.evaluate(() => window.__firstPerf.frames);
  frames.sort((a,b) => a-b);
  const metric = (m, n) => m.metrics.find(x => x.name === n)?.value ?? 0;
  const p95Ms = frames[Math.floor(frames.length * .95)];
  const busyPct = 100 * (metric(metricsAfter, 'TaskDuration') - metric(metricsBefore, 'TaskDuration')) / (metric(metricsAfter, 'Timestamp') - metric(metricsBefore, 'Timestamp'));
  await page.waitForFunction(() => document.querySelector('[data-testid="first-store-objective"]')?.dataset.stage === 'claim', null, { timeout: 25000 });
  await pause(page);
  if (name === 'direct-844') {
    const savedBeforeQuota = await raw(page);
    await page.evaluate(k => {
      const original = Storage.prototype.setItem;
      window.__restoreLevelStorage = () => { Storage.prototype.setItem = original; };
      Storage.prototype.setItem = function(key, value) { if (key === k) throw new DOMException('测试存储配额失败', 'QuotaExceededError'); return original.call(this, key, value); };
    }, LEVEL);
    await page.getByRole('button', { name: /领取委托款/ }).click();
    await page.getByRole('button', { name: '重试保存', exact: true }).waitFor();
    assert.equal(await raw(page), savedBeforeQuota, 'Failed claim did not alter persistent city or reward');
    assert.equal(await stage(page), 'claim', 'Failed claim rolled back quest');
    await page.evaluate(() => window.__restoreLevelStorage());
    await page.getByRole('button', { name: '重试保存', exact: true }).click();
    assert.equal(await funds(page), expected + 100 - 500, 'Failed claim rolled back native funds');
  }
  // Two clicks in one JS task, before React can replace the button.
  await page.getByRole('button', { name: /领取委托款/ }).evaluate(b => { b.click(); b.click(); });
  assert.equal(await stage(page), 'expand');
  assert.equal(await funds(page), expected + 100);
  assert.equal((await save(page)).quest.claimed, true);
  // Refresh after claim; no duplicate reward and no reset to template.
  await page.reload({ waitUntil: 'commit', timeout: 60000 }); await ready(page); await pause(page);
  assert.equal(await stage(page), 'expand');
  assert.equal(await funds(page), expected + 100);
  assert.equal(await page.getByRole('button', { name: /领取委托款/ }).count(), 0);
  // Residential footprint cancellation, then native zone placement.
  const beforeLot = await map(page);
  await page.getByRole('button', { name: /西侧住宅/ }).click();
  const footprint = await page.locator('.first-store-cell.is-planned').boundingBox();
  assert.ok(footprint.width >= 72, `3x3 footprint at least 72 CSS px: ${footprint.width}`);
  await page.getByRole('button', { name: '取消施工', exact: true }).click();
  assert.equal(await map(page), beforeLot);
  assert.equal(await funds(page), expected + 100);
  await page.getByRole('button', { name: /西侧住宅/ }).click(); await confirm(page);
  assert.equal(await stage(page), 'done');
  assert.equal(await funds(page), expected);
  assert.notEqual(await map(page), beforeLot);
  await page.screenshot({ path: resolve(out, `${name}-success.png`) });
  const mapBeforeContinue = await map(page);
  await page.getByRole('button', { name: '保存并继续经营', exact: true }).click();
  assert.equal((await save(page)).quest.continuing, true);
  assert.equal(await map(page), mapBeforeContinue);
  assert.ok(await page.locator('.isc-micropolis-city__toolbar').isVisible());
  assert.equal(await page.evaluate(k => localStorage.getItem(k), NORMAL), original);
  await page.reload({ waitUntil: 'commit', timeout: 60000 });
  await page.locator('.isc-micropolis-city__toolbar button').first().waitFor({ state: 'visible' }); await pause(page);
  assert.equal((await save(page)).quest.continuing, true);
  assert.equal(await funds(page), expected);
  assert.equal(await map(page), mapBeforeContinue);
  assert.equal(errors.length, 0, errors.join('\n'));
  results.push({ name, width, height, DPR: 2, CPU: 4, road, finalFunds: expected, p95Ms, mainThreadBusyPct: busyPct, budgetPassed: p95Ms <= 75 && busyPct <= 60, pageErrors: errors, flowPassed: true, originalCityPreserved: true, pausedTimerPassed: true, simulatedHiddenTimerPassed: true, restorePassed: true, claimOncePassed: true, doubleClickClaimPassed: true, quotaRollbackPassed: name === 'direct-844' ? true : 'not repeated', nativeZoneFootprintWidth: footprint.width });
  console.log(`[FIRST_STORE_BROWSER] ${name}: complete, p95=${p95Ms.toFixed(1)}ms busy=${busyPct.toFixed(1)}%`);
  await context.close();
 }
 // Corruption must explicitly block and not overwrite either save.
 const ctx = await browser.newContext({ viewport: {width: 844, height: 390} }); const p = await ctx.newPage();
 await p.addInitScript(k => localStorage.setItem(k, '{bad-json'), LEVEL);
 await p.goto(`${url}/game/first-store`, {waitUntil:"commit", timeout:60000}); await p.locator('[data-testid="micropolis-wasm-error"]').waitFor({ timeout: 60000 });
 assert.equal(await raw(p), '{bad-json');
 results.push({ corruptSaveBlocked: true, corruptSavePreserved: true });
 await ctx.close();
 writeFileSync(resolve(out, 'browser-acceptance.json'), JSON.stringify({ testedAt: new Date().toISOString(), environment: 'Production build Chromium emulation; NOT iPhone/Android real device', results }, null, 2));
 assert.ok(results.filter(x => x.flowPassed).every(x => x.budgetPassed), 'CPU4 performance budget');
 console.log('[FIRST_STORE_BROWSER] PASS');
} finally { await browser.close(); server.close(); }
