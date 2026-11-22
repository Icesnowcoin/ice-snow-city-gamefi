import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import express from 'express';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runGameplayAcceptance } from './micropolis_browser_acceptance.mjs';

const root = process.cwd();
const output = resolve(process.env.ISC_PLAYABLE_OUTPUT || '/tmp/isc-playable-loop.json');
const assets = resolve(root, 'dist/public');
assert.ok(existsSync(resolve(assets, 'index.html')), 'Run pnpm build before the production browser check');
const app = express();
app.use(express.static(assets));
app.get('/api/trpc/auth.me', (_request, response) => response.json({ result: { data: { json: null } } }));
app.get('*', (_request, response) => response.sendFile(resolve(assets, 'index.html')));
const server = await new Promise(done => { const handle = app.listen(0, '127.0.0.1', () => done(handle)); });
const url = `http://127.0.0.1:${server.address().port}`;
const cityKey = 'ice-snow-city:micropolis:autosave:v1';
const gameplayKey = 'ice-snow-city-gameplay-v1';
const results = [];
const screenshotDir = resolve(output, '..', 'isc-playable-screenshots');
mkdirSync(screenshotDir, { recursive: true });
let browser;

async function save(page) {
  return page.evaluate(key => { window.dispatchEvent(new PageTransitionEvent('pagehide')); return JSON.parse(localStorage.getItem(key)); }, cityKey);
}
const tileAt = (snapshot, x, y) => Buffer.from(snapshot.mapData, 'base64').readUInt16LE((x * snapshot.height + y) * 2) & 0x03ff;
async function selectTool(page, label) {
  await page.locator('.isc-micropolis-city__toolbar button').filter({ has: page.locator('strong', { hasText: new RegExp(`^${label}$`) }) }).click();
}
async function openFinance(page) {
  const button = page.getByRole('button', { name: /城市财政/ });
  if (await button.getAttribute('aria-expanded') !== 'true') await button.click();
}
async function closeFinance(page) {
  const button = page.getByRole('button', { name: /城市财政/ });
  if (await button.getAttribute('aria-expanded') === 'true') await button.click();
}
async function buildZoneWithPreview(page, label) {
  const base = await save(page);
  const canvas = page.locator('.isc-micropolis-city__canvas');
  const bounds = await canvas.boundingBox();
  const view = await canvas.evaluate(c => ({ x: Number(c.dataset.viewportX), y: Number(c.dataset.viewportY), zoom: Number(c.dataset.viewportZoom) }));
  let target;
  for (let y = 48; y <= 58 && !target; y++) for (let x = 46; x <= 78; x++) {
    let empty = true;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (tileAt(base, x + dx, y + dy) !== 0) empty = false;
    if (!empty) continue;
    const px = bounds.x + bounds.width / 2 + (x + .5 - view.x) * 16 * view.zoom;
    const py = bounds.y + bounds.height / 2 + (y + .5 - view.y) * 16 * view.zoom;
    if (px < bounds.x || py < bounds.y || px >= bounds.x + bounds.width || py >= bounds.y + bounds.height) continue;
    if (await page.evaluate(({ px, py }) => document.elementFromPoint(px, py)?.matches('.isc-micropolis-city__canvas'), { px, py })) { target = { x, y, px, py }; break; }
  }
  assert.ok(target, `Reachable vacant 3x3 lot for ${label}`);
  await selectTool(page, label);
  await page.touchscreen.tap(target.px, target.py);
  assert.equal(await page.locator('[data-testid="city-placement-footprint"]').count(), 1);
  assert.equal((await save(page)).funds, base.funds, 'Planning must not charge city funds');
  await page.getByRole('button', { name: '取消建造', exact: true }).click();
  assert.equal((await save(page)).funds, base.funds, 'Cancelling must not charge city funds');
  await page.touchscreen.tap(target.px, target.py);
  await page.getByRole('button', { name: '确认建造', exact: true }).click();
  const built = await save(page);
  assert.equal(built.funds, base.funds - 100, 'Confirmed native zone must cost exactly $100');
  const native = Buffer.from(built.mapData, 'base64').readUInt16LE((target.x * built.height + target.y) * 2);
  assert.ok(native & 0x0400, 'Confirmed zone must use the real native ZONEBIT');
  return { label, x: target.x, y: target.y, previewNoCharge: true, cancelNoCharge: true, nativeZoneBuilt: true };
}
async function ready(page) {
  const enter = page.getByRole('button', { name: '进入游戏', exact: true });
  if (await enter.count()) await enter.click();
  await page.waitForFunction(() => { const button = document.querySelector('.isc-micropolis-city__toolbar button'); return button && !button.disabled && !document.querySelector('.isc-micropolis-city__loading'); }, null, { timeout: 60000 });
  assert.equal(await page.locator('[data-testid="micropolis-wasm-error"]').count(), 0);
}

try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
  for (const viewport of [{ width: 844, height: 390 }, { width: 667, height: 375 }]) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Restore already-earned pending ISC as a save fixture; do not add fake income APIs to the game.
    await page.addInitScript(key => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ version: 1, districtId: 'commercial', gameTime: 2160, virtualAssets: 2, resources: { cycle: 0, water: 100, energy: 100, workforce: 100, goods: 100, pendingIsc: 3, collectedIsc: 0, wellbeing: 80 }, levels: {}, operating: {}, visits: [] }));
    }, gameplayKey);
    await page.goto(`${url}/game`, { waitUntil: 'domcontentloaded' });
    await ready(page);
    await page.getByRole('button', { name: '暂停模拟', exact: true }).click();
    const before = await save(page);
    assert.equal(before.funds, 20000, 'New town must use $20,000 seed capital, not a $100,000 sample-city grant');
    const readStat = async index => Number((await page.locator('.isc-micropolis-city__stats b').nth(index).innerText()).replace(/[^0-9.-]/g, ''));
    assert.ok(await readStat(1) > 0, 'Initial population must come from the real starter-town census');
    assert.ok(await readStat(2) < 200, 'Small starter town must not inherit dense Haight road statistics');
    await page.waitForTimeout(400);
    const starterScreenshot = resolve(screenshotDir, `${viewport.width}x${viewport.height}-starter.png`);
    await page.screenshot({ path: starterScreenshot });
    assert.equal(await page.locator('.isc-micropolis-city__economy').count(), 0, 'Finance must start collapsed');
    await openFinance(page);
    const claim = page.getByRole('button', { name: '领取 3 ISC', exact: true });
    await claim.click();
    await page.waitForFunction(() => document.querySelector('[data-testid="isc-balance"]')?.textContent.includes('ISC 5'));
    assert.ok(await page.getByRole('button', { name: '领取 0 ISC', exact: true }).isDisabled());
    assert.equal((await save(page)).funds, before.funds, 'Claim must not fabricate city revenue');
    await page.getByRole('button', { name: '注入城市', exact: true }).click();
    const injected = await save(page);
    assert.equal(injected.funds, before.funds + 1000, 'One existing ISC must inject exactly $1000');
    assert.match(await page.locator('[data-testid="isc-balance"]').innerText(), /ISC 4/);
    assert.ok(await page.getByRole('button', { name: '领取 0 ISC', exact: true }).isDisabled(), 'Injected funds must not become pending income');
    const economy = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), gameplayKey);
    assert.equal(economy.resources.collectedIsc, 3);
    assert.equal(economy.financeLedger.iscClaimed, 3);
    assert.equal(economy.financeLedger.iscSpent, 1);
    assert.equal(economy.financeLedger.openingCityFunds, 20000, 'Seed capital must be the opening balance, not operating loss');
    await closeFinance(page);
    const zones = [];
    for (const label of ['住宅区', '商业区', '工业区']) zones.push(await buildZoneWithPreview(page, label));
    await page.getByRole('button', { name: '继续模拟', exact: true }).click();
    const cdp = await context.newCDPSession(page);
    const gameplay = await runGameplayAcceptance(page, cdp, `${viewport.width}x${viewport.height}`, resolve(output, '..', 'isc-playable-screenshots'));
    assert.match(await page.locator('[data-testid="isc-balance"]').innerText(), /ISC 4/, 'Claimed balance must survive reload');
    await openFinance(page);
    assert.ok(await page.getByRole('button', { name: '领取 0 ISC', exact: true }).isDisabled(), 'Claim must remain consumed after reload');
    await closeFinance(page);

    const canvas = page.locator('.isc-micropolis-city__canvas');
    const bounds = await canvas.boundingBox();
    const view = await canvas.evaluate(c => ({ x: Number(c.dataset.viewportX), y: Number(c.dataset.viewportY), zoom: Number(c.dataset.viewportZoom) }));
    let base = await save(page);
    let target;
    for (let x = 0; x < base.width && !target; x++) for (let y = 0; y < base.height; y++) {
      const value = tileAt(base, x, y);
      if (value !== 0 && (value < 64 || value > 206)) continue;
      const px = bounds.x + bounds.width / 2 + (x + .5 - view.x) * 16 * view.zoom;
      const py = bounds.y + bounds.height / 2 + (y + .5 - view.y) * 16 * view.zoom;
      if (px < bounds.x || py < bounds.y || px >= bounds.x + bounds.width || py >= bounds.y + bounds.height) continue;
      if (await page.evaluate(({ px, py }) => document.elementFromPoint(px, py)?.matches('.isc-micropolis-city__canvas'), { px, py })) { target = { x, y, px, py }; break; }
    }
    assert.ok(target, 'There must be a reachable empty or removable road tile for native electrical construction');
    if (tileAt(base, target.x, target.y) !== 0) {
      await selectTool(page, '推土机');
      await page.touchscreen.tap(target.px, target.py);
      await page.waitForTimeout(150);
      base = await save(page);
      assert.equal(tileAt(base, target.x, target.y), 0, 'Native bulldozer must clear the road before electrical construction');
    }
    await selectTool(page, '电网');
    await page.touchscreen.tap(target.px, target.py);
    await page.waitForTimeout(150);
    const wired = await save(page);
    assert.ok(tileAt(wired, target.x, target.y) >= 208 && tileAt(wired, target.x, target.y) <= 222, 'Touch must create a native electrical tile, not a JS-only Set');
    assert.equal(wired.funds, base.funds - 5, 'Native empty-tile wire cost must be $5, not a second manual deduction');
    await page.screenshot({ path: gameplay.screenshot });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready(page);
    await page.getByRole('button', { name: '暂停模拟', exact: true }).click();
    assert.ok(tileAt(await save(page), target.x, target.y) >= 208 && tileAt(await save(page), target.x, target.y) <= 222, 'Native wire must survive actual reload');
    const documentSentinel = await page.evaluate(() => (window.__iscReentrySentinel = Math.random()));
    for (let reentry = 0; reentry < 2; reentry++) {
      await save(page);
      // This existing outer route really unmounts GameHub; legacy wildcard URLs
      // are city aliases and cannot prove that the native session was disposed.
      await page.evaluate(() => { history.pushState({}, '', '/asset-readiness'); dispatchEvent(new PopStateEvent('popstate')); });
      await page.waitForFunction(() => !document.querySelector('.isc-micropolis-city__canvas'));
      await page.evaluate(() => { history.pushState({}, '', '/game'); dispatchEvent(new PopStateEvent('popstate')); });
      await ready(page);
      await page.getByRole('button', { name: '暂停模拟', exact: true }).click();
      assert.equal(await page.evaluate(() => window.__iscReentrySentinel), documentSentinel, 'Reentry must use the same document, not reload its JS module');
      const reentered = await save(page);
      assert.ok(tileAt(reentered, target.x, target.y) >= 208 && tileAt(reentered, target.x, target.y) <= 222, 'Native map must restore after same-page city reentry');
      assert.equal(reentered.funds, wired.funds);
      assert.ok(await readStat(2) < 200, 'Restoring a small city must not retain Haight road statistics');
    }
    assert.deepEqual(errors, []);
    const nightCity = await save(page);
    const nightGameplay = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), gameplayKey);
    const nightContext = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const nightPage = await nightContext.newPage();
    nightPage.on('pageerror', error => errors.push(error.message));
    // Only the game calendar is a night visual fixture. Buildings/funds are the
    // actual saved native city from the touch test, not a fabricated night map.
    await nightPage.addInitScript(({ cityKey, gameplayKey, city, gameplay }) => {
      localStorage.setItem(cityKey, JSON.stringify(city));
      localStorage.setItem(gameplayKey, JSON.stringify({ ...gameplay, gameTime: 0 }));
    }, { cityKey, gameplayKey, city: nightCity, gameplay: nightGameplay });
    await nightPage.goto(`${url}/game`, { waitUntil: 'domcontentloaded' });
    await ready(nightPage);
    await nightPage.getByRole('button', { name: '暂停模拟', exact: true }).click();
    await nightPage.waitForTimeout(500);
    const nightScreenshot = resolve(screenshotDir, `${viewport.width}x${viewport.height}-night.png`);
    await nightPage.screenshot({ path: nightScreenshot });
    await nightContext.close();
    assert.deepEqual(errors, []);
    results.push({ viewport, zones, starterCapital: 20000, starterScreenshot, nightScreenshot, nativeCensusRestored: true, fixture: 'Restore 2 ISC balance and 3 already-earned pending ISC; not a live tax-income benchmark. Night screenshot uses only a calendar fixture with the actually saved native map.', claimOnce: true, injectionDoesNotEarn: true, nativeWireTouch: true, nativeWireReload: true, sameDocumentReentries: 2, ...gameplay, errors });
    console.log(`[ISC_PLAYABLE] ${viewport.width}x${viewport.height}: claim/inject/native wire/pause/zoom/drag/reload PASS`);
    await context.close();
  }
  mkdirSync(resolve(output, '..'), { recursive: true });
  writeFileSync(output, JSON.stringify({ method: 'Local production Chromium, touch emulation, DPR2; NOT physical iPhone or Android', results }, null, 2) + '\n');
  console.log(`[ISC_PLAYABLE] written ${output}`);
} finally {
  await browser?.close();
  await new Promise(done => server.close(done));
}
