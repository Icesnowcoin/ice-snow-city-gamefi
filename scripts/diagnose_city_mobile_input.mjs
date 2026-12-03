import { chromium, webkit } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const base = process.env.ISC_INPUT_BASE_URL || 'http://127.0.0.1:3011';
const output = resolve(process.env.ISC_INPUT_OUTPUT || 'reports/mobile-input/before');
const key = 'ice-snow-city:micropolis:autosave:v1';
mkdirSync(output, { recursive: true });
const results = [];
async function tap(page, locator) {
  await locator.waitFor({ state: 'visible' });
  await locator.evaluate(e => e.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' }));
  await page.waitForTimeout(80);
  const r = await locator.boundingBox();
  if (!r) throw new Error('Touchable control has no rectangle');
  const point = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  const reachable = await locator.evaluate((e, p) => e.contains(document.elementFromPoint(p.x, p.y)), point);
  if (!reachable) throw new Error('Touchable control is obscured by another element');
  // WebKit's automation stability wait can stall although native touch works.
  // Keep real hit testing and real touch input; do not use force or DOM click.
  await page.touchscreen.tap(point.x, point.y);
}
async function save(page) {
  return page.evaluate(k => {
    dispatchEvent(new PageTransitionEvent('pagehide'));
    return JSON.parse(localStorage.getItem(k));
  }, key);
}
function tile(data, x, y) { return Buffer.from(data.mapData, 'base64').readUInt16LE((x * data.height + y) * 2) & 1023; }
async function ready(page) {
  await page.waitForFunction(() => !!document.querySelector('.isc-opening-enter') || !!document.querySelector('[data-tool]'), null, { timeout: 60000 });
  const enter = page.getByRole('button', { name: '进入游戏', exact: true });
  if (await enter.count()) {
    await enter.waitFor({ state: 'visible' });
    const r = await enter.boundingBox();
    await page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2);
  }
  await page.waitForFunction(() => {
    const b = document.querySelector('[data-tool]');
    return b && !b.disabled && !document.querySelector('.isc-micropolis-city__loading');
  }, null, { timeout: 60000 });
  await page.waitForTimeout(400);
}
async function pointFor(page, data, size = 1) {
  const v = await page.locator('.isc-micropolis-city__canvas').evaluate(c => ({ x: +c.dataset.viewportX, y: +c.dataset.viewportY, z: +c.dataset.viewportZoom, r: c.getBoundingClientRect().toJSON() }));
  const candidates = [];
  for (let x = 1; x < data.width - size; x++) for (let y = 1; y < data.height - size; y++) {
    let empty = true;
    for (let dx = size > 1 ? -1 : 0; dx < size - (size > 1 ? 1 : 0); dx++) for (let dy = size > 1 ? -1 : 0; dy < size - (size > 1 ? 1 : 0); dy++) if (tile(data, x + dx, y + dy) !== 0) empty = false;
    if (!empty) continue;
    const px = v.r.x + v.r.width / 2 + (x + .5 - v.x) * 16 * v.z;
    const py = v.r.y + v.r.height / 2 + (y + .5 - v.y) * 16 * v.z;
    if (px > v.r.x + 25 && px < v.r.right - 25 && py > v.r.y + 100 && py < v.r.bottom - 160) candidates.push({ x, y, px, py });
  }
  return page.evaluate(items => items.find(p => document.elementFromPoint(p.px, p.py)?.matches('.isc-micropolis-city__canvas')), candidates);
}
for (const name of (process.env.ISC_INPUT_ENGINES || 'chromium,webkit').split(',')) {
  const browser = await (name === 'webkit' ? webkit.launch({ headless: true }) : chromium.launch({ headless: true, executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] }));
  for (const [width, height] of JSON.parse(process.env.ISC_INPUT_SIZES || '[[844,390],[667,375]]')) {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const result = { engine: name, width, height, captureFault: process.env.ISC_INPUT_CAPTURE || null, translationMutation: !!process.env.ISC_INPUT_TRANSLATION, errors: [] };
    page.on('pageerror', e => result.errors.push(e.message));
    try {
      console.log(`[INPUT] ${name} ${width} loading ${base}`);
      await page.goto(`${base}/game`, { waitUntil: 'commit', timeout: 60000 });
      await ready(page);
      await tap(page, page.getByRole('button', { name: '暂停模拟', exact: true }));
      await page.evaluate(() => {
        window.__inputEvents = [];
        const c = document.querySelector('.isc-micropolis-city__canvas');
        for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'gotpointercapture', 'lostpointercapture', 'touchstart', 'touchend', 'click']) c.addEventListener(type, e => window.__inputEvents.push({ type, pointer: e.pointerType, id: e.pointerId, primary: e.isPrimary, x: e.clientX, y: e.clientY }));
      });
      const first = await save(page);
      result.initialFunds = first.funds;
      result.initialFeedback = await page.locator('.isc-micropolis-city__feedback').innerText();
      if (process.env.ISC_INPUT_CAPTURE) await page.evaluate(mode => {
        const c = document.querySelector('.isc-micropolis-city__canvas');
        Object.defineProperty(c, 'setPointerCapture', { configurable: true, value: mode === 'missing' ? undefined : () => { throw new DOMException('Injected native capture failure', 'NotFoundError'); } });
      }, process.env.ISC_INPUT_CAPTURE);
      if (process.env.ISC_INPUT_TRANSLATION) await page.evaluate(() => {
        const message = document.querySelector('.isc-micropolis-city__feedback-message') || document.querySelector('.isc-micropolis-city__feedback');
        const node = [...message.childNodes].find(n => n.nodeType === Node.TEXT_NODE);
        const font = document.createElement('font');
        font.textContent = '正在加载真实城市模拟核心…';
        node.replaceWith(font);
      });
      const target = await pointFor(page, first);
      if (!target) throw new Error('No visible empty map tile available');
      await tap(page, page.locator('[data-tool="park"]'));
      result.selectedTool = await page.locator('[data-tool].is-active').getAttribute('data-tool');
      await page.touchscreen.tap(target.px, target.py);
      await page.waitForTimeout(150);
      const after = await save(page);
      result.park = { target, before: tile(first, target.x, target.y), after: tile(after, target.x, target.y), fundsBefore: first.funds, fundsAfter: after.funds, mapChanged: first.mapData !== after.mapData, feedback: await page.locator('.isc-micropolis-city__feedback').innerText() };
      let current = after;
      if (process.env.ISC_INPUT_EXPECT_FIX) {
        result.feedbackProtection = await page.locator('.isc-micropolis-city').getAttribute('translate');
        result.gridClickThrough = await page.locator('.isc-micropolis-city__build-grid').evaluate(e => getComputedStyle(e).pointerEvents === 'none');
        result.actualActionMarker = await page.locator('[data-testid="city-action-marker"]').isVisible();
        result.visibleActionHint = await page.locator('.isc-micropolis-city__tool-hint').innerText();
        result.extraTools = [];
        for (const [tool, expectedCost, expectedBase] of [['road', 10, 'road'], ['powerLine', 5, 'wire']]) {
          const point = await pointFor(page, current);
          await tap(page, page.locator(`[data-tool="${tool}"]`));
          const beforeTool = current;
          await page.touchscreen.tap(point.px, point.py);
          current = await save(page);
          const value = tile(current, point.x, point.y);
          const passed = beforeTool.funds - current.funds === expectedCost && (expectedBase === 'road' ? value >= 64 && value <= 206 : value >= 208 && value <= 222);
          result.extraTools.push({ tool, point, cost: beforeTool.funds - current.funds, nativeTile: value, passed });
        }
        const road = result.extraTools[0].point;
        await tap(page, page.locator('[data-tool="bulldoze"]'));
        await page.touchscreen.tap(road.px, road.py);
        current = await save(page);
        result.bulldozePassed = tile(current, road.x, road.y) === 0;
      }
      const beforeZone = current;
      const lot = await pointFor(page, current, 3);
      if (!lot) throw new Error('No visible empty 3x3 lot');
      await tap(page, page.locator('[data-tool="residential"]'));
      await page.touchscreen.tap(lot.px, lot.py);
      result.previewVisible = await page.getByRole('button', { name: '确认建造', exact: true }).isVisible();
      if (result.previewVisible) {
        if (process.env.ISC_INPUT_EXPECT_FIX) {
          await tap(page, page.getByRole('button', { name: '取消建造', exact: true }));
          const cancelled = await save(page);
          result.cancelNoCost = cancelled.funds === beforeZone.funds && cancelled.mapData === beforeZone.mapData;
          await page.touchscreen.tap(lot.px, lot.py);
          await page.screenshot({ path: resolve(output, `${name}-${width}-zone-preview.png`) });
        }
        await tap(page, page.getByRole('button', { name: '确认建造', exact: true }));
        const built = await save(page);
        result.residential = { lot, after: tile(built, lot.x, lot.y), cost: beforeZone.funds - built.funds, mapChanged: built.mapData !== beforeZone.mapData };
        current = built;
      }
      result.events = await page.evaluate(() => window.__inputEvents);
      await page.screenshot({ path: resolve(output, `${name}-${width}.png`) });
      result.visibleFeedbackPassed = /公园已放置/.test(result.park.feedback);
      result.passed = result.park.mapChanged && after.funds < first.funds && result.residential?.cost === 100 && result.visibleFeedbackPassed && result.errors.length === 0;
      if (process.env.ISC_INPUT_EXPECT_FIX) {
        await page.reload({ waitUntil: 'commit', timeout: 60000 });
        await ready(page);
        await tap(page, page.getByRole('button', { name: '暂停模拟', exact: true }));
        const restored = await save(page);
        result.refreshRestored = restored.funds === current.funds && tile(restored, target.x, target.y) === tile(current, target.x, target.y) && tile(restored, lot.x, lot.y) === 244;
        result.restoredFunds = restored.funds;
        result.passed = result.passed && result.refreshRestored && result.cancelNoCost && result.bulldozePassed && result.extraTools.every(t => t.passed) && result.actualActionMarker && result.gridClickThrough && result.feedbackProtection === 'no';
      }
      console.log(`[INPUT] ${name} ${width} ${JSON.stringify(result)}`);
    } catch (error) {
      result.failure = String(error.stack || error);
      console.error(`[INPUT] FAIL ${name} ${width}: ${error.message}`);
      await page.screenshot({ path: resolve(output, `${name}-${width}-failure.png`) }).catch(() => {});
    } finally {
      results.push(result);
      writeFileSync(resolve(output, 'input-diagnosis.json'), JSON.stringify({ testedAt: new Date().toISOString(), environment: 'Playwright real Chromium/WebKit engines, mobile touch emulation; NOT real phones', base, results }, null, 2));
      await context.close();
    }
  }
  await browser.close();
}
if (results.some(r => !r.passed)) process.exitCode = 1;
