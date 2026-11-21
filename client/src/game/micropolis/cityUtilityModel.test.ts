import { beforeEach, describe, expect, it, vi } from 'vitest';
import { calculateCityUtilityStats, isCoveredByUtility, isZoneTile, REAL_MICROPOLIS_TILES, type UtilityTileSet } from './cityUtilityModel';
import { FALLBACK_TILE } from './micropolisBridge';
import { getNetworkCells, isBuildingConnected, type NetworkState } from './utilityNetwork';

vi.mock('./utilityNetwork', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./utilityNetwork')>();
  return { ...actual, getNetworkCells: vi.fn(actual.getNetworkCells) };
});

// Original per-zone statistics path, without any precomputed network argument.
function perItemStats(map: Uint16Array, width: number, height: number, tiles: UtilityTileSet, month: number, state?: NetworkState) {
  let zones = 0, powered = 0, watered = 0, residential = 0, commercial = 0, industrial = 0;
  for (let x = 0; x < width; x += 1) for (let y = 0; y < height; y += 1) {
    const value = map[x * height + y] ?? tiles.empty;
    const rz = isZoneTile(value, 'residential', tiles);
    const cz = isZoneTile(value, 'commercial', tiles);
    const iz = isZoneTile(value, 'industrial', tiles);
    if (!rz && !cz && !iz) continue;
    zones += 1;
    if (rz) residential += 1;
    if (cz) commercial += 1;
    if (iz) industrial += 1;
    if (tiles.micropolis ? (value & (tiles.powerBit ?? 0x8000)) !== 0 : state ? isBuildingConnected(map, width, height, x, y, 'power', tiles, state) : isCoveredByUtility(map, width, height, x, y, tiles.coal, 22, tiles)) powered += 1;
    if (state ? isBuildingConnected(map, width, height, x, y, 'water', tiles, state) : isCoveredByUtility(map, width, height, x, y, tiles.waterPump, 18, tiles)) watered += 1;
  }
  const powerCoverage = zones === 0 ? 0 : Math.round(powered / zones * 100);
  const waterCoverage = zones === 0 ? 0 : Math.round(watered / zones * 100);
  const seasonalGrowth = month % 12 * 1.5;
  const clamp = (v: number) => Math.max(-100, Math.min(100, Math.round(v)));
  return {
    powerCoverage, waterCoverage,
    residentialDemand: clamp(24 + powerCoverage * .34 + waterCoverage * .32 + seasonalGrowth - residential * .55),
    commercialDemand: clamp(18 + powerCoverage * .28 + waterCoverage * .2 + residential * .3 + seasonalGrowth - commercial * .7),
    industrialDemand: clamp(26 + powerCoverage * .4 + seasonalGrowth - industrial * .55 - industrial * .8),
  };
}

beforeEach(() => vi.clearAllMocks());

describe('city utility coverage and demand', () => {
  it('calculates separate power and water coverage for fallback zones', () => {
    const width = 12;
    const height = 12;
    const map = new Uint16Array(width * height);
    const put = (x: number, y: number, value: number) => { map[x * height + y] = value; };
    put(5, 5, FALLBACK_TILE.coal);
    put(5, 6, FALLBACK_TILE.waterPump);
    put(6, 5, FALLBACK_TILE.residential);
    put(8, 8, FALLBACK_TILE.commercial);
    const stats = calculateCityUtilityStats(map, width, height, { ...FALLBACK_TILE }, 0);
    expect(stats.powerCoverage).toBe(100);
    expect(stats.waterCoverage).toBe(100);
    expect(stats.residentialDemand).toBeGreaterThan(0);
  });

  it('uses Micropolis zone centers, PWRBIT, and water tile range for real maps', () => {
    const width = 50;
    const height = 50;
    const map = new Uint16Array(width * height);
    const put = (x: number, y: number, value: number) => { map[x * height + y] = value; };
    const zoneBit = REAL_MICROPOLIS_TILES.zoneBit ?? 0x0400;
    const powerBit = REAL_MICROPOLIS_TILES.powerBit ?? 0x8000;
    put(10, 10, 265 | zoneBit | powerBit); // RZB center, powered by MicropolisCore.
    put(40, 40, 436 | zoneBit); // CZB center, outside the water access radius.
    put(15, 10, 2); // RIVER tile, within water access radius of the residential zone.
    const stats = calculateCityUtilityStats(map, width, height, REAL_MICROPOLIS_TILES, 0);
    expect(stats.powerCoverage).toBe(50);
    expect(stats.waterCoverage).toBe(50);
  });

  it('raises demand over time while uncovered zones remain a growth constraint', () => {
    const width = 12;
    const height = 12;
    const map = new Uint16Array(width * height);
    map[6 * height + 6] = FALLBACK_TILE.residential;
    const early = calculateCityUtilityStats(map, width, height, FALLBACK_TILE, 0);
    const later = calculateCityUtilityStats(map, width, height, FALLBACK_TILE, 8);
    expect(later.residentialDemand).toBeGreaterThan(early.residentialDemand);
    expect(early.powerCoverage).toBe(0);
    expect(early.waterCoverage).toBe(0);
  });

  it.each([FALLBACK_TILE, REAL_MICROPOLIS_TILES])('matches per-item statistics and builds each required network only once ($micropolis)', (tiles) => {
    const width = 12;
    const height = 10;
    const map = new Uint16Array(width * height);
    map[1 * height + 1] = tiles.coal;
    map[2 * height + 1] = tiles.waterPump;
    for (let y = 2; y <= 6; y += 1) map[1 * height + y] = 64;
    const state: NetworkState = { powerLines: new Set(['2,2', '2,3']), waterPipes: new Set(['2,2', '2,3']) };
    const zoneValues = tiles.micropolis ? [265 | 0x0400 | 0x8000, 436 | 0x0400, 625 | 0x0400] : [tiles.residential, tiles.commercial, tiles.industrial];
    [[2, 4], [2, 6], [10, 8]].forEach(([x, y], i) => { map[x * height + y] = zoneValues[i]; });
    for (const month of [0, 8, 13]) {
      const expected = perItemStats(map, width, height, tiles, month, state);
      vi.mocked(getNetworkCells).mockClear();
      expect(calculateCityUtilityStats(map, width, height, tiles, month, state)).toEqual(expected);
      expect(getNetworkCells).toHaveBeenCalledTimes(tiles.micropolis ? 1 : 2);
      expect(vi.mocked(getNetworkCells).mock.calls.map((call) => call[3])).toEqual(tiles.micropolis ? ['water'] : ['power', 'water']);
    }
    vi.mocked(getNetworkCells).mockClear();
    expect(calculateCityUtilityStats(map, width, height, tiles, 8)).toEqual(perItemStats(map, width, height, tiles, 8));
    expect(getNetworkCells).not.toHaveBeenCalled();
  });

  it('does not construct networks for a map without zones', () => {
    const state: NetworkState = { powerLines: new Set(), waterPipes: new Set() };
    calculateCityUtilityStats(new Uint16Array(12 * 10), 12, 10, FALLBACK_TILE, 0, state);
    expect(getNetworkCells).not.toHaveBeenCalled();
  });

  it('recomputes statistics after in-place map and NetworkState mutations and for a different map', () => {
    const map = new Uint16Array(6 * 6);
    map[1 * 6 + 1] = 2;
    map[1 * 6 + 4] = 265 | 0x0400 | 0x8000;
    const state: NetworkState = { powerLines: new Set(), waterPipes: new Set(['1,2', '1,3']) };
    const stats = () => calculateCityUtilityStats(map, 6, 6, REAL_MICROPOLIS_TILES, 0, state);
    expect(stats().waterCoverage).toBe(100);
    state.waterPipes.delete('1,2');
    expect(stats().waterCoverage).toBe(0);
    state.waterPipes.add('1,2');
    expect(stats().waterCoverage).toBe(100);
    map[1 * 6 + 1] = 0;
    expect(stats().waterCoverage).toBe(0);
    map[1 * 6 + 1] = 2;
    expect(stats().waterCoverage).toBe(100);
    map[1 * 6 + 4] = 265 | 0x0400;
    expect(stats().powerCoverage).toBe(0);
    const otherMap = map.slice();
    otherMap[1 * 6 + 1] = 0;
    expect(calculateCityUtilityStats(otherMap, 6, 6, REAL_MICROPOLIS_TILES, 0, state).waterCoverage).toBe(0);
    expect(stats().waterCoverage).toBe(100);
  });

  it('preserves exact network water-source semantics instead of silently switching to masked radius coverage', () => {
    const map = new Uint16Array(8 * 8);
    map[2 * 8 + 2] = 265 | 0x0400 | 0x8000;
    map[2 * 8 + 3] = 2 | 0x1000;
    const state: NetworkState = { powerLines: new Set(), waterPipes: new Set() };
    expect(calculateCityUtilityStats(map, 8, 8, REAL_MICROPOLIS_TILES, 0, state).waterCoverage).toBe(0);
    expect(calculateCityUtilityStats(map, 8, 8, REAL_MICROPOLIS_TILES, 0).waterCoverage).toBe(100);
  });
});
