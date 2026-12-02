import { describe, expect, it } from 'vitest';
import { CITY_TILE_SIZE, DEFAULT_CITY_ZOOM, clampCityViewport, cityTileAtPoint } from './cityViewport';

const map = { width: 120, height: 100 };
const bounds = { left: 10, top: 40, width: 844, height: 300 };

describe('mobile city viewport', () => {
  it('opens close enough to read winter facades while preserving a whole street block', () => {
    expect(DEFAULT_CITY_ZOOM).toBeLessThan(2.5);
    expect(DEFAULT_CITY_ZOOM * CITY_TILE_SIZE).toBe(32);
  });
  it('clamps zoom and prevents panning beyond the map at both edges', () => {
    const low = clampCityViewport({ x: -999, y: -999, zoom: .1 }, map, bounds);
    expect(low.zoom).toBe(.75);
    expect(low.x).toBeCloseTo(bounds.width / (2 * 16 * .75));
    expect(low.y).toBeCloseTo(bounds.height / (2 * 16 * .75));
    const high = clampCityViewport({ x: 999, y: 999, zoom: 100 }, map, bounds);
    expect(high.zoom).toBe(3);
    expect(high.x).toBeCloseTo(map.width - bounds.width / (2 * 16 * 3));
    expect(high.y).toBeCloseTo(map.height - bounds.height / (2 * 16 * 3));
  });
  it('centers maps smaller than a canvas instead of allowing endless empty-space dragging', () => {
    expect(clampCityViewport({ x: 99, y: 1, zoom: 1 }, { width: 10, height: 8 }, bounds)).toEqual({ x: 5, y: 4, zoom: 1 });
  });
  it('reclamps after orientation or viewport resize', () => {
    const view = { x: 5, y: 5, zoom: 1.25 };
    const landscape = clampCityViewport(view, map, bounds);
    const portrait = clampCityViewport(view, map, { width: 390, height: 700 });
    expect(landscape.x).toBeGreaterThan(portrait.x);
    expect(landscape.y).toBeLessThan(portrait.y);
  });
  it('maps rendered tile centers back to the same real tile after zoom and panning', () => {
    for (const zoom of [.75, 1.25, DEFAULT_CITY_ZOOM, 2.5, 3]) {
      const view = { x: 58.2, y: 47.7, zoom };
      const target = { x: 61, y: 48 };
      const x = bounds.left + bounds.width / 2 + (target.x + .5 - view.x) * CITY_TILE_SIZE * zoom;
      const y = bounds.top + bounds.height / 2 + (target.y + .5 - view.y) * CITY_TILE_SIZE * zoom;
      expect(cityTileAtPoint(view, bounds, map, x, y)).toEqual(target);
    }
  });
  it('does not build when a pointer is released outside the canvas or outside the real map', () => {
    const view = { x: 60, y: 50, zoom: 1.25 };
    expect(cityTileAtPoint(view, bounds, map, 9, 100)).toBeNull();
    expect(cityTileAtPoint(view, bounds, map, 854, 100)).toBeNull();
    expect(cityTileAtPoint({ x: 0, y: 0, zoom: 1 }, bounds, map, 11, 41)).toBeNull();
  });
  it('normalizes non-finite camera input safely', () => {
    expect(clampCityViewport({ x: NaN, y: Infinity, zoom: NaN }, map, bounds)).toEqual({ x: 60, y: 50, zoom: DEFAULT_CITY_ZOOM });
  });
});
