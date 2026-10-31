import { describe, expect, it } from 'vitest';
import { calculateCityUtilityStats, REAL_MICROPOLIS_TILES } from './cityUtilityModel';
import { FALLBACK_TILE } from './micropolisBridge';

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
});
