import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const SAVE_KEY = 'ice-snow-city:micropolis:autosave:v1';
async function safetySnapshot(page) {
  // Exercise the teardown safety-copy handler synchronously, not a test-only engine API.
  return page.evaluate((key) => {
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    const save = JSON.parse(localStorage.getItem(key) || 'null');
    if (!save?.mapData) throw new Error('The real city safety copy was not written');
    return save;
  }, SAVE_KEY);
}
function tileAt(save, x, y) {
  return Buffer.from(save.mapData, 'base64').readUInt16LE((x * save.height + y) * 2) & 0x03ff;
}
async function tool(page, label) {
  await page.locator('.isc-micropolis-city__toolbar button').filter({ has: page.locator('strong', { hasText: new RegExp(`^${label}$`) }) }).click();
}
async function ready(page) {
  const enter = page.getByRole('button', { name: '进入游戏', exact: true });
  if (await enter.count()) await enter.click();
  await page.waitForFunction(() => {
    const button = document.querySelector('.isc-micropolis-city__toolbar button');
    return button && !button.disabled && !document.querySelector('.isc-micropolis-city__loading');
  }, null, { timeout: 60000 });
  assert.equal(await page.locator('[data-testid="micropolis-wasm-error"]').count(), 0);
}

export async function runGameplayAcceptance(page, cdp, scenario, outputDirectory) {
  await page.getByRole('button', { name: '暂停模拟', exact: true }).click();
  const canvas = page.locator('.isc-micropolis-city__canvas');
  const bounds = await canvas.boundingBox();
  assert.ok(bounds && bounds.width > 500 && bounds.height > 150, 'Playable landscape map area');
  const mapAccess = await canvas.evaluate(c => {
    const r = c.getBoundingClientRect(); let reachable = 0;
    for (let x = 0; x < 10; x++) for (let y = 0; y < 8; y++) {
      if (document.elementFromPoint(r.left + r.width * (x + .5) / 10, r.top + r.height * (y + .5) / 8) === c) reachable++;
    }
    return { touchableFraction: reachable / 80, viewportHeightFraction: r.height / innerHeight };
  });
  assert.ok(mapAccess.viewportHeightFraction >= .7, 'Legacy navigation padding must not shrink landscape map');
  assert.ok(mapAccess.touchableFraction >= .45, 'HUD must not obscure most of the interactive map');
  const first = await safetySnapshot(page);
  assert.equal(first.width * first.height * 2, Buffer.from(first.mapData, 'base64').length);
  const clockBeforePause = await page.locator('.isc-game-header__time').innerText();
  await page.waitForTimeout(1200);
  const paused = await safetySnapshot(page);
  assert.equal(paused.mapData, first.mapData, 'Paused simulation must not change real map');
  assert.equal(paused.funds, first.funds, 'Paused simulation must not change funds');
  assert.equal(await page.locator('.isc-game-header__time').innerText(), clockBeforePause, 'Pausing the real city must also pause its day/finance clock');

  const zoomBefore = Number(await canvas.getAttribute('data-viewport-zoom'));
  await page.getByRole('button', { name: '放大地图', exact: true }).click();
  assert.ok(Number(await canvas.getAttribute('data-viewport-zoom')) > zoomBefore, 'Zoom must change the actual viewport');
  const zoomed = await safetySnapshot(page);
  assert.equal(zoomed.mapData, first.mapData, 'Zoom must not build or alter real map data');
  assert.equal(zoomed.funds, first.funds, 'Zoom must not spend funds');
  await page.getByRole('button', { name: '恢复街区视角', exact: true }).click();
  assert.equal(Number(await canvas.getAttribute('data-viewport-zoom')), zoomBefore);
  const view = await canvas.evaluate(c => ({ x: Number(c.dataset.viewportX), y: Number(c.dataset.viewportY), zoom: Number(c.dataset.viewportZoom) }));
  const tilePixels = 16 * view.zoom;

  let target;
  const minX = Math.max(0, Math.floor(view.x - bounds.width / (2 * tilePixels)));
  const maxX = Math.min(first.width - 1, Math.ceil(view.x + bounds.width / (2 * tilePixels)));
  const minY = Math.max(0, Math.floor(view.y - bounds.height / (2 * tilePixels)));
  const maxY = Math.min(first.height - 1, Math.ceil(view.y + bounds.height / (2 * tilePixels)));
  for (let x = minX; x <= maxX && !target; x++) for (let y = minY; y <= maxY; y++) {
    const px = bounds.x + bounds.width / 2 + (x + .5 - view.x) * tilePixels;
    const py = bounds.y + bounds.height / 2 + (y + .5 - view.y) * tilePixels;
    if (px <= bounds.x || px >= bounds.x + bounds.width || py <= bounds.y || py >= bounds.y + bounds.height) continue;
    const accessible = await page.evaluate(({ px, py }) => document.elementFromPoint(px, py)?.matches('.isc-micropolis-city__canvas'), { px, py });
    const tile = tileAt(first, x, y);
    if (accessible && tile >= 64 && tile <= 206) { target = { x, y, px, py }; break; }
  }
  assert.ok(target, 'A map tile must be reachable without a HUD intercepting touch');
  await tool(page, '推土机');
  await page.touchscreen.tap(target.px, target.py);
  await page.waitForTimeout(150);
  console.log('[ISC_GAMEPLAY] bulldoze', target, await page.locator('.isc-micropolis-city__feedback').innerText());
  const cleared = await safetySnapshot(page);
  assert.ok(cleared.mapData !== first.mapData, 'Bulldozer must change actual WASM map data');
  await tool(page, '道路');
  await page.touchscreen.tap(target.px, target.py);
  await page.waitForTimeout(150);
  const built = await safetySnapshot(page);
  const road = tileAt(built, target.x, target.y);
  assert.ok(road >= 64 && road <= 206, `Road tool must build a real road tile, got ${road}`);
  assert.ok(built.mapData !== cleared.mapData, 'Road must change the real map');
  assert.ok(built.funds < cleared.funds, 'Real construction must consume city funds');

  const imageBeforeDrag = await canvas.evaluate(c => c.toDataURL());
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: target.px, y: target.py, id: 1 }] });
  for (let i = 1; i <= 6; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: target.px - i * 10, y: target.py, id: 1 }] });
    await page.waitForTimeout(20);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(150);
  const imageAfterDrag = await canvas.evaluate(c => c.toDataURL());
  assert.ok(imageAfterDrag !== imageBeforeDrag, 'Single-finger drag must repaint a different viewport');
  const afterDrag = await safetySnapshot(page);
  assert.equal(afterDrag.mapData, built.mapData, 'Drag must not accidentally build on pointer release');
  mkdirSync(outputDirectory, { recursive: true });
  const screenshot = resolve(outputDirectory, `${scenario}-gameplay.png`);
  await page.screenshot({ path: screenshot });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await ready(page);
  await page.getByRole('button', { name: '暂停模拟', exact: true }).click();
  assert.match(await page.locator('.isc-micropolis-city__feedback').innerText(), /已恢复上次城市进度/);
  const restored = await safetySnapshot(page);
  assert.equal(tileAt(restored, target.x, target.y), road, 'Road must survive actual page reload');
  assert.equal(restored.funds, afterDrag.funds, 'City funds must survive actual page reload');
  return { realMapSize: `${first.width}x${first.height}`, mapAccess, pausedStable: true, pausedClockStable: true, zoomChangesViewport: true, zoomDoesNotBuildOrSpend: true, touchBuild: true, touchDrag: true, dragDoesNotBuild: true, pagehideSafetyCopy: true, reloadRestoresRoadAndFunds: true, screenshot };
}
