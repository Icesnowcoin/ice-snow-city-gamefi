import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const url = process.env.ISC_HTTP_RECOVERY_URL || 'http://127.0.0.1:3010';
// High-volume checks are strictly loopback; never point them at the public domain.
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname), 'Local production server only');
const out = resolve('reports/wasm-429'); mkdirSync(out, { recursive: true });
const LEVEL = 'ice-snow-city:first-store-level:v1';
const results = [];
const headers = { 'X-Forwarded-For': '192.0.2.210' };
const health = await fetch(`${url}/micropolis/manifest.json`, { headers });
assert.equal(health.status, 200, 'Full production server readiness');
for (let i = 0; i < 310; i += 1) {
  const response = await fetch(`${url}/micropolis/manifest.json`, { headers });
  await response.arrayBuffer();
  assert.equal(response.status, 200, `Game asset request ${i + 1} must not consume per-user/IP quota`);
}
const after = await fetch(`${url}/micropolis/manifest.json`, { headers });
assert.equal(after.status, 200);
results.push({ completeProductionServer: true, sequentialLocalAssetRequests: 312, finalStatus: after.status, assetRateLimit: after.headers.get('ratelimit-limit') });
console.log('[HTTP_RECOVERY] full production server: 312 static requests remain 200');

const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
const clearCache = page => page.evaluate(async () => { for (const k of await caches.keys()) await caches.delete(k); });
const raw = page => page.evaluate(k => localStorage.getItem(k), LEVEL);
const ready = page => page.locator('.first-store-actions button').first().waitFor({ state: 'visible', timeout: 60000 });
async function pause(page) { const b = page.locator('.first-store-pause'); if (await b.innerText() === '暂停') await b.click(); }
async function unobstructed(button) {
  await button.scrollIntoViewIfNeeded();
  return button.evaluate(b => { const r = b.getBoundingClientRect(); const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!el && b.contains(el) && r.height >= 44; });
}
try {
  for (const [width, height] of [[844, 390], [667, 375]]) {
    const name = `${width}x${height}`;
    console.log(`[HTTP_RECOVERY] ${name}: manifest 429 + native repairs`);
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(key => {
      window.__httpInitialSave = localStorage.getItem(key); window.__httpSaveWrites = 0;
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(k, v) { if (k === key) window.__httpSaveWrites += 1; return original.call(this, k, v); };
    }, LEVEL);
    await page.route('**/api/trpc/auth.me**', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ result: { data: { json: null } } }) }));
    await page.route('**/micropolis/manifest.json', route => route.fulfill({ status: 429, body: 'test rate limit', headers: { 'Retry-After': '60' } }));
    await page.goto(`${url}/game/first-store`, { waitUntil: 'domcontentloaded' }); await ready(page); await pause(page);
    assert.equal(await page.locator('[data-testid="micropolis-wasm-error"]').count(), 0);
    await page.getByRole('button', { name: /修复电网/ }).click();
    await page.getByRole('button', { name: '确认施工', exact: true }).click();
    assert.equal(await page.locator('[data-testid="first-store-objective"]').getAttribute('data-stage'), 'road');
    const saved = JSON.parse(await raw(page)); const city = JSON.parse(saved.city);
    assert.equal(city.funds, 490);
    assert.ok(Buffer.from(city.mapData, 'base64').readUInt16LE((60 * 100 + 48) * 2) & 0x8000, 'Real native PWRBIT after $10 wire repair');
    await page.screenshot({ path: resolve(out, `${name}-manifest429-native.png`) });
    const original = await raw(page); await clearCache(page);

    const times = [];
    await page.route('**/micropolis/micropolisengine.wasm', async route => {
      times.push(Date.now());
      if (times.length === 1) await route.fulfill({ status: 429, body: 'test rate limit', headers: { 'Retry-After': '2' } });
      else await route.continue();
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.isc-micropolis-city__loading').getByText(/秒后自动重试；没有重置城市/).waitFor();
    await page.screenshot({ path: resolve(out, `${name}-countdown.png`) });
    await ready(page); await pause(page);
    assert.equal(times.length, 2); assert.ok(times[1] - times[0] >= 2000);
    assert.equal(JSON.parse(JSON.parse(await raw(page)).city).funds, 490);
    await page.unroute('**/micropolis/micropolisengine.wasm'); await clearCache(page);
    const beforeFailure = await raw(page); let blockedRequests = 0;
    await page.route('**/micropolis/micropolisengine.wasm', route => { blockedRequests += 1; return route.fulfill({ status: 429, body: 'test long rate limit', headers: { 'Retry-After': '120' } }); });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('[data-testid="micropolis-wasm-error"]').waitFor();
    assert.ok((await page.locator('[data-testid="micropolis-wasm-error"]').innerText()).includes('已尝试 1 次'));
    assert.equal(blockedRequests, 1);
    const failureSave = await raw(page);
    assert.ok(failureSave === await page.evaluate(() => window.__httpInitialSave), 'Blocking document must not overwrite its initial save');
    assert.equal(await page.evaluate(() => window.__httpSaveWrites), 0);
    const failureCity = JSON.parse(JSON.parse(failureSave).city); const priorCity = JSON.parse(JSON.parse(beforeFailure).city);
    // v1 native year/month restore is explicitly unsupported; don't confuse its existing boundary with a network write.
    for (const field of ['mapData', 'mopData', 'funds', 'width', 'height']) assert.equal(failureCity[field], priorCity[field], `Normal pagehide must preserve ${field}`);
    assert.deepEqual(JSON.parse(failureSave).quest, JSON.parse(beforeFailure).quest);
    const retry = page.getByRole('button', { name: '重新加载真实 WASM', exact: true });
    const copy = page.getByRole('button', { name: '复制错误日志', exact: true });
    assert.ok(await unobstructed(retry), 'Retry is visible, 44px tall and hit-test unobstructed');
    assert.ok(await unobstructed(copy), 'Copy is visible, 44px tall and hit-test unobstructed');
    assert.equal(await page.locator('.isc-micropolis-city__toolbar').isVisible(), false);
    await copy.click(); await page.getByRole('button', { name: '错误日志已复制', exact: true }).waitFor();
    await page.screenshot({ path: resolve(out, `${name}-blocked-buttons.png`) });
    await page.unroute('**/micropolis/micropolisengine.wasm');
    await retry.click(); await ready(page); await pause(page);
    assert.equal(await page.locator('[data-testid="first-store-objective"]').getAttribute('data-stage'), 'road');
    assert.equal(JSON.parse(JSON.parse(await raw(page)).city).funds, 490);
    assert.equal(errors.length, 0, errors.join('\n'));
    results.push({ viewport: { width, height }, DPR: 2, manifest429NativeRepair: true, nativeFunds: 490, nativePowered: true, binary429DelayMs: times[1] - times[0], countdownVisible: true, long429Requests: blockedRequests, originalSaveNotOverwritten: true, buttons44pxUnobstructed: true, clipboardClickPassed: true, manualRetryRestoresSameCity: true, pageErrors: errors });
    await context.close();
  }
  writeFileSync(resolve(out, 'browser-http-recovery.json'), JSON.stringify({ testedAt: new Date().toISOString(), environment: 'Actual NODE_ENV=production dist/index.js server; Chromium mobile emulation, not real phones', results }, null, 2));
  console.log('[HTTP_RECOVERY] PASS');
} finally { await browser.close(); }
