import { afterEach, describe, expect, it, vi } from 'vitest';
import * as assets from './winterCityArtAssets';
import { WinterArtRegistry, WINTER_ART_URLS } from './winterCityArtAssets';
import { winterBuildingArt, winterHouseArt } from './winterArtLayout';
import { collectWinterBuildings, type WinterCitySession } from './winterCityRenderer';
import { collectWinterArtLights, collectWinterWindowLights } from './winterCityLighting';

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
function city(tile = 265, powered = true): WinterCitySession {
  const mapData = new Uint16Array(20 * 16);
  const base = tile - 4;
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) mapData[(3 + x) * 16 + 3 + y] = base + y * 3 + x + (x === 1 && y === 1 ? 0x400 | (powered ? 0x8000 : 0) : 0);
  return { mapData, width: 20, height: 16, fallback: false };
}
function factory() {
  const images: HTMLImageElement[] = [];
  const create = () => { const image = { onload: null, onerror: null, src: '', naturalWidth: 512 } as unknown as HTMLImageElement; images.push(image); return image; };
  const loaded = (image: HTMLImageElement) => image.onload?.call(image, new Event('load'));
  return { create, images, loaded };
}
describe('winter art loads without becoming an engine or persistence dependency', () => {
  it('uses eight small same-origin Managed Storage assets, never scene backgrounds', () => {
    expect(Object.keys(WINTER_ART_URLS)).toHaveLength(4);
    for (const source of Object.values(WINTER_ART_URLS)) for (const url of Object.values(source)) expect(url).toMatch(/^\/manus-storage\/public\/.+\.webp$/);
  });
  it('shares one request per asset/layer and reads only successfully loaded images', () => {
    const f = factory(); const registry = new WinterArtRegistry(f.create); const first = vi.fn(); const second = vi.fn();
    const stopFirst = registry.subscribe(first); const stopSecond = registry.subscribe(second);
    expect(f.images).toHaveLength(8); expect(registry.image('cottage')).toBeNull();
    f.loaded(f.images[0]); expect(registry.image('cottage')).toBe(f.images[0]); expect(registry.readyCount()).toBe(1);
    stopFirst(); stopSecond(); f.images.forEach(f.loaded);
  });
  it('unsubscribes before late completions and leaves other scenes subscribed', () => {
    const f = factory(); const registry = new WinterArtRegistry(f.create); const removed = vi.fn(); const active = vi.fn();
    const stop = registry.subscribe(removed); registry.subscribe(active); stop(); removed.mockClear(); active.mockClear();
    f.images.forEach(f.loaded); expect(removed).not.toHaveBeenCalled(); expect(active).toHaveBeenCalledTimes(8); expect(registry.readyCount()).toBe(4);
  });
  it('fails closed for broken images, has a bounded timeout, and never retries forever', () => {
    vi.useFakeTimers(); const f = factory(); const registry = new WinterArtRegistry(f.create, 100);
    registry.subscribe(vi.fn()); f.images[0].onerror?.call(f.images[0], new Event('error'));
    expect(registry.image('cottage')).toBeNull(); vi.advanceTimersByTime(101);
    expect(registry.readyCount()).toBe(0); expect(vi.getTimerCount()).toBe(0); registry.subscribe(vi.fn()); expect(f.images).toHaveLength(8);
  });
});
describe('art layouts are native-state owned', () => {
  it('does not turn cleared zones, broken buildings or specials into occupied buildings', () => {
    for (const tile of [244, 427, 616, 409, 418, 765, 774]) {
      const c = city(tile); const building = collectWinterBuildings(c.mapData, c.width, c.height)[0];
      expect(winterBuildingArt(building)).toEqual([]);
    }
    const c = city(); c.mapData[3 * 16 + 3] = 44;
    expect(winterBuildingArt(collectWinterBuildings(c.mapData, c.width, c.height)[0])).toEqual([]);
    for (const tile of [0, 244, 248, 261, 436]) expect(winterHouseArt(tile)).toBeNull();
    expect(winterHouseArt(249 | 0x8000)?.asset).toBe('cottage');
  });
  it('selects developed homes, apartments, retail and factories from encoded stages only', () => {
    for (const [tile, id] of [[265, 'cottage'], [292, 'apartment'], [436, 'store'], [625, 'factory']] as const) {
      const c = city(tile); const before = c.mapData.slice();
      const art = winterBuildingArt(collectWinterBuildings(c.mapData, c.width, c.height)[0]);
      expect(art.length).toBeGreaterThan(0); expect(art[0].asset).toBe(id); expect(c.mapData).toEqual(before);
      for (const item of art) { expect(item.top).toBeGreaterThanOrEqual(-34); expect(item.left + item.width).toBeLessThanOrEqual(58); }
    }
  });
  it('uses identical sprite geometry for day and night and suppresses the old tiny windows', () => {
    const image = {} as HTMLImageElement; vi.spyOn(assets, 'getWinterArtImage').mockReturnValue(image);
    const c = city(436); const building = collectWinterBuildings(c.mapData, c.width, c.height)[0]; const art = winterBuildingArt(building)[0];
    const before = c.mapData.slice(); const lights = collectWinterArtLights(c);
    expect(lights).toEqual([{ image, x: building.x + art.left / 16, y: building.y + art.top / 16, width: art.width / 16, height: art.height / 16 }]);
    expect(collectWinterWindowLights(c)).toEqual([]); expect(c.mapData).toEqual(before);
  });
  it('never creates art lights for unpowered, orphan, damaged, empty or fallback data', () => {
    vi.spyOn(assets, 'getWinterArtImage').mockReturnValue({} as HTMLImageElement);
    const c = city(436, false); expect(collectWinterArtLights(c)).toEqual([]);
    c.mapData[3 * 16 + 3] |= 0x8000; expect(collectWinterArtLights(c)).toEqual([]);
    c.mapData[4 * 16 + 4] |= 0x8000; expect(collectWinterArtLights(c)).toHaveLength(1);
    c.mapData[3 * 16 + 3] = 66; expect(collectWinterArtLights(c)).toEqual([]);
    for (const tile of [244,427,616]) expect(collectWinterArtLights(city(tile))).toEqual([]);
    const fallback = city(436); fallback.fallback = true; expect(collectWinterArtLights(fallback)).toEqual([]);
  });
  it('lights only actual houses inside an intact powered FREEZ', () => {
    vi.spyOn(assets, 'getWinterArtImage').mockReturnValue({} as HTMLImageElement);
    const c = city(244); c.mapData[3 * 16 + 3] = 249; c.mapData[10 * 16 + 10] = 250 | 0x8000;
    expect(collectWinterArtLights(c)).toHaveLength(1); expect(collectWinterWindowLights(c)).toEqual([]);
    c.mapData[4 * 16 + 4] &= ~0x8000; expect(collectWinterArtLights(c)).toEqual([]);
  });
  it('never falls back to wrong-size procedural lights when a glass mask is unavailable', () => {
    vi.spyOn(assets, 'getWinterArtImage').mockImplementation((_id, layer) => layer === 'lights' ? null : {} as HTMLImageElement);
    expect(collectWinterArtLights(city(436))).toEqual([]); expect(collectWinterWindowLights(city(436))).toEqual([]);
  });
});
