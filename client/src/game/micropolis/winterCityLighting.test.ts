import { describe, expect, it, vi } from 'vitest';
import { collectWinterWindowLights } from './winterCityLighting';
import { collectWinterBuildings, type WinterCitySession } from './winterCityRenderer';

const ZONE_BIT = 0x0400;
const POWER_BIT = 0x8000;

function session(): WinterCitySession {
  return { mapData: new Uint16Array(20 * 16), width: 20, height: 16, fallback: false };
}

function nativeFootprint(city: WinterCitySession, tile: number, size = 3, centerX = 4, centerY = 4, powered = true): void {
  const base = tile - size - 1;
  for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) {
    city.mapData[(centerX - 1 + dx) * city.height + centerY - 1 + dy] =
      base + dy * size + dx + (dx === 1 && dy === 1 ? ZONE_BIT | (powered ? POWER_BIT : 0) : 0);
  }
}

function put(city: WinterCitySession, x: number, y: number, value: number): void {
  city.mapData[x * city.height + y] = value;
}

// The actual front-wall rectangles from winterCityRenderer's buildingBox calls,
// in 16px sprite units (x includes its 2.7px skew). Not entire zone footprints.
type Wall = [x: number, y: number, width: number, height: number];
const supported: { tile: number; size: number; walls: Wall[] }[] = [
  { tile: 265, size: 3, walls: [[8.7, 18, 13, 6], [28.7, 29, 12, 6]] },
  { tile: 292, size: 3, walls: [[9.7, 8, 29, 14], [14.7, 32, 22, 7]] },
  { tile: 436, size: 3, walls: [[10.7, 25.2, 27, 7.8]] },
  { tile: 472, size: 3, walls: [[10.7, 13.2, 27, 19.8]] },
  { tile: 625, size: 3, walls: [[8.7, 29.6, 29, 6.4]] },
  { tile: 765, size: 3, walls: [[8.7, 25, 30, 9]] },
  { tile: 774, size: 3, walls: [[8.7, 25, 30, 9]] },
  { tile: 750, size: 4, walls: [[8.7, 38, 32, 10], [42.7, 43, 13, 6]] },
  { tile: 816, size: 4, walls: [[8.7, 45, 24, 7]] },
];

function withinWall(x: number, y: number, width: number, height: number, wall: Wall): boolean {
  const epsilon = 1e-9;
  return x >= wall[0] - epsilon && y > wall[1] &&
    x + width <= wall[0] + wall[2] + epsilon &&
    y + height <= wall[1] + wall[3] + epsilon;
}

describe('winter window lights are native-centre owned', () => {
  it.each([244, 427, 616])('does not light an empty powered cleared zone %i', (tile) => {
    const city = session();
    nativeFootprint(city, tile);
    expect(collectWinterBuildings(city.mapData, city.width, city.height)[0]).toMatchObject({ stage: 0, custom: true, houses: [] });
    expect(collectWinterWindowLights(city)).toEqual([]);
  });

  it('lights only actual HOUSE 249–260 using its FREEZ centre power, not house flags', () => {
    const city = session();
    nativeFootprint(city, 244, 3, 4, 4, false);
    put(city, 3, 3, 249 | POWER_BIT);
    put(city, 5, 5, 260);
    put(city, 10, 10, 250 | POWER_BIT); // orphan HOUSE cannot claim another zone
    expect(collectWinterWindowLights(city)).toEqual([]);
    city.mapData[4 * city.height + 4] |= POWER_BIT;
    const lights = collectWinterWindowLights(city);
    expect(lights).toHaveLength(2);
    // houseSprite's (-3,-10) offset and buildingBox glass at (13.1,19.6).
    expect(lights[0].x).toBeCloseTo(3 + 10.1 / 16);
    expect(lights[0].y).toBeCloseTo(3 + 9.6 / 16);
    expect(lights[1].x).toBeCloseTo(5 + 10.1 / 16);
    expect(lights[1].y).toBeCloseTo(5 + 9.6 / 16);
    for (const light of lights) {
      expect(light.width).toBeCloseTo(1.65 / 16);
      expect(light.height).toBeCloseTo(1.65 / 16);
    }
    city.mapData[4 * city.height + 4] &= ~ZONE_BIT;
    expect(collectWinterWindowLights(city)).toEqual([]);
  });

  it.each(supported)('requires the powered centre for developed tile $tile', ({ tile, size }) => {
    const city = session();
    nativeFootprint(city, tile, size, 4, 4, false);
    // Power on every subtile except the centre still must not produce light.
    for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) {
      if (dx !== 1 || dy !== 1) city.mapData[(3 + dx) * city.height + 3 + dy] |= POWER_BIT;
    }
    expect(collectWinterWindowLights(city)).toEqual([]);
    city.mapData[4 * city.height + 4] |= POWER_BIT;
    expect(collectWinterWindowLights(city).length).toBeGreaterThan(0);
    city.mapData[4 * city.height + 4] &= ~ZONE_BIT;
    expect(collectWinterWindowLights(city)).toEqual([]);
  });

  it.each([0, 44, 48, 56, 66, 208, 625 | ZONE_BIT])('does not light damaged custom=false footprints (replacement %i)', (replacement) => {
    for (const tile of [244, 265, 436, 625, 765, 774, 750, 816]) {
      const city = session();
      nativeFootprint(city, tile, tile === 750 || tile === 816 ? 4 : 3);
      if (tile === 244) put(city, 5, 5, 249 | POWER_BIT);
      put(city, 3, 3, replacement);
      expect(collectWinterBuildings(city.mapData, city.width, city.height)[0].custom).toBe(false);
      expect(collectWinterWindowLights(city)).toEqual([]);
    }
  });

  it.each([[409, 3], [418, 3], [698, 4], [716, 6], [784, 4], [800, 4]])('never invents light for unsupported special %i', (tile, size) => {
    const city = session();
    nativeFootprint(city, tile, size);
    expect(collectWinterWindowLights(city)).toEqual([]);
  });

  it('does not invent a zone for powered orphan subtiles or invalid centres', () => {
    const city = session();
    for (const [i, tile] of [240, 266, 404, 423, 609, 612, 692, 745].entries()) {
      put(city, i + 2, 3, tile | ZONE_BIT | POWER_BIT);
    }
    expect(collectWinterWindowLights(city)).toEqual([]);
  });
});

describe('winter window coordinates match visible front-wall panes', () => {
  it.each(supported)('puts bounded, modest pane rectangles on tile $tile walls rather than roofs', ({ tile, size, walls }) => {
    const city = session();
    nativeFootprint(city, tile, size);
    const lights = collectWinterWindowLights(city);
    expect(lights.length).toBeGreaterThan(0);
    expect(lights.length).toBeLessThanOrEqual(24);
    for (const light of lights) {
      const x = (light.x - 3) * 16;
      const y = (light.y - 3) * 16;
      expect(walls.some((wall) => withinWall(x, y, light.width * 16, light.height * 16, wall))).toBe(true);
      expect(light.width).toBeGreaterThan(0);
      expect(light.width).toBeLessThanOrEqual(1.65 / 16);
      expect(light.height).toBeGreaterThan(0);
      expect(light.height).toBeLessThanOrEqual(1.65 / 16);
      expect(Number.isInteger(light.x)).toBe(false);
      expect(Number.isInteger(light.y)).toBe(false);
      if (tile === 436 || tile === 472) expect(y + light.height * 16).toBeLessThanOrEqual(29 + 1e-9);
      if (tile === 625) expect(x + light.width * 16).toBeLessThanOrEqual(28 + 1e-9);
      if (tile === 765 || tile === 774) expect(y + light.height * 16).toBeLessThanOrEqual(27.5 + 1e-9);
    }
  });

  it('uses exact glass offsets and native footprint origin, not per-tile two-point lights', () => {
    const city = session();
    nativeFootprint(city, 265);
    const lights = collectWinterWindowLights(city);
    expect(lights).toHaveLength(5);
    expect(lights[0].x).toBeCloseTo(3 + 10.8 / 16);
    expect(lights[0].y).toBeCloseTo(3 + 19.7 / 16);
    nativeFootprint(city, 265, 3, 10, 9);
    const translated = collectWinterWindowLights(city, { left: 10, top: 9, right: 11, bottom: 10 });
    expect(translated).toHaveLength(lights.length);
    translated.forEach((light, i) => {
      expect(light.x - lights[i].x).toBeCloseTo(6);
      expect(light.y - lights[i].y).toBeCloseTo(5);
    });
  });

  it('accepts all native developed R/C/I density classes with at most 24 panes', () => {
    for (const [first, groups] of [[265, 16], [436, 20], [625, 8]]) {
      for (let group = 0; group < groups; group++) {
        const city = session();
        nativeFootprint(city, first + group * 9);
        const count = collectWinterWindowLights(city).length;
        expect(count).toBeGreaterThan(0);
        expect(count).toBeLessThanOrEqual(24);
      }
    }
  });
});

describe('winter light collection is a pure bounded read', () => {
  it('uses centre bounds just like the renderer and does not lose houses at the footprint edge', () => {
    const city = session();
    nativeFootprint(city, 244);
    put(city, 3, 3, 249);
    nativeFootprint(city, 265, 3, 12, 4);
    const lights = collectWinterWindowLights(city, { left: 4, top: 4, right: 5, bottom: 5 });
    expect(lights).toHaveLength(1);
    expect(lights[0].x).toBeLessThan(4);
    expect(collectWinterWindowLights(city, { left: 0, top: 0, right: 3, bottom: 3 })).toEqual([]);
  });

  it('reads in-place updates without map writes, ticks, snapshots or tools', () => {
    const city = { ...session(), tick: vi.fn(), snapshot: vi.fn(), applyTool: vi.fn() };
    nativeFootprint(city, 265);
    const before = city.mapData.slice();
    const lights = collectWinterWindowLights(city);
    expect(collectWinterWindowLights(city)).toEqual(lights);
    expect(city.mapData).toEqual(before);
    city.mapData[4 * city.height + 4] &= ~POWER_BIT;
    expect(collectWinterWindowLights(city)).toEqual([]);
    expect(city.tick).not.toHaveBeenCalled();
    expect(city.snapshot).not.toHaveBeenCalled();
    expect(city.applyTool).not.toHaveBeenCalled();
  });

  it('does not light explicit engine fallback', () => {
    const city = session();
    nativeFootprint(city, 265);
    city.fallback = true;
    expect(collectWinterWindowLights(city)).toEqual([]);
  });
});
