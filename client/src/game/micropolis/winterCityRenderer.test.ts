import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WINTER_NATIVE, classifyWinterTile, classifyWinterCenter, collectWinterBuildings,
  winterTileToScreen, winterVisibleBounds, winterForestConnections, drawWinterCity, clearWinterCityRendererCache,
  type WinterCitySession,
} from './winterCityRenderer';
import { cityTileAtPoint } from './cityViewport';
import { createMicropolisSession } from './micropolisBridge';

const ZONEBIT = 0x0400, N = 1, E = 2, S = 4, W = 8;

function nativeFootprint(map: Uint16Array, mapHeight: number, centerX: number, centerY: number, base: number, size: number) {
  // Reproduce the VERIFIED row-major numeric subtile order in native putBuilding.
  // The map storage itself remains x * mapHeight + y.
  for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) {
    map[(centerX - 1 + dx) * mapHeight + centerY - 1 + dy] = base + dy * size + dx + ((dx === 1 && dy === 1) ? ZONEBIT : 0);
  }
}

afterEach(() => { vi.restoreAllMocks(); });

describe('winter native tile classification', () => {
  it('uses the official centre, not the inaccurate coal top-left utility constant', () => {
    expect(WINTER_NATIVE.coalBase).toBe(745);
    expect(WINTER_NATIVE.coal).toBe(750);
    expect(classifyWinterCenter(745 | ZONEBIT)).toBeNull();
    expect(classifyWinterCenter(750 | ZONEBIT)).toMatchObject({ kind: 'coal', size: 4, base: 745 });
    for (const [tile, size] of [[244, 3], [427, 3], [616, 3], [765, 3], [774, 3], [716, 6], [816, 4]]) {
      expect(classifyWinterCenter(tile)).toBeNull();
      expect(classifyWinterCenter(tile | ZONEBIT | 0x8000 | 0x4000)).toMatchObject({ tile, size });
    }
  });

  it('decodes actual density groups, not elapsed time or land-value groups as growth', () => {
    for (let i = 0; i < 16; i++) expect(classifyWinterCenter((265 + i * 9) | ZONEBIT)).toMatchObject({ stage: i % 4 + 1, variant: Math.floor(i / 4) });
    for (let i = 0; i < 20; i++) expect(classifyWinterCenter((436 + i * 9) | ZONEBIT)).toMatchObject({ stage: i % 5 + 1, variant: Math.floor(i / 5) });
    for (let i = 0; i < 8; i++) expect(classifyWinterCenter((625 + i * 9) | ZONEBIT)).toMatchObject({ stage: i % 4 + 1, variant: Math.floor(i / 4) });
    for (const tile of [244, 427, 616]) expect(classifyWinterCenter(tile | ZONEBIT)?.stage).toBe(0);
    for (const invalid of [240, 266, 404, 423, 609, 612, 692]) expect(classifyWinterCenter(invalid | ZONEBIT)).toBeNull();
  });

  it.each([[66, E | W], [67, N | S], [68, N | E], [69, E | S], [70, S | W], [71, N | W], [72, N | E | W], [73, N | E | S], [74, E | S | W], [75, N | S | W], [76, 15]])('preserves native road %i topology through every traffic frame', (base, road) => {
    for (let frame = 0; frame < 9; frame++) {
      const tile = base + frame * 16;
      if (tile > 206) continue;
      expect(classifyWinterTile(tile | 0x8000 | 0x1000)).toMatchObject({ kind: 'road', road, traffic: tile >= 144 ? 2 : tile >= 80 ? 1 : 0 });
    }
  });

  it('preserves road/wire/rail crossings and underwater bridges rather than treating all IDs as a road', () => {
    expect(classifyWinterTile(77)).toMatchObject({ road: E | W, wire: N | S });
    expect(classifyWinterTile(78 + 16 * 8)).toMatchObject({ road: N | S, wire: E | W });
    expect(classifyWinterTile(239)).toMatchObject({ road: N | S, wire: E | W });
    expect(classifyWinterTile(221)).toMatchObject({ rail: E | W, wire: N | S });
    expect(classifyWinterTile(222)).toMatchObject({ rail: N | S, wire: E | W });
    expect(classifyWinterTile(237)).toMatchObject({ rail: E | W, road: N | S });
    expect(classifyWinterTile(238)).toMatchObject({ rail: N | S, road: E | W });
    for (const tile of [64, 65, 208, 209, 224, 225]) expect(classifyWinterTile(tile).bridge).toBe(true);
    expect(classifyWinterTile(210)).toMatchObject({ kind: 'wire', wire: E | W, bridge: false });
    expect(classifyWinterTile(220)).toMatchObject({ wire: 15 });
    expect(classifyWinterTile(236)).toMatchObject({ rail: 15 });
  });

  it('keeps disaster and special drawbridge frames in the original atlas', () => {
    for (const tile of [44, 47, 48, 51, 52, 56, 63, 79, 95, 111, 207, 223, 827, 828, 831, 948, 951, 956, 1023]) {
      expect(classifyWinterTile(tile).kind).toBe('atlas');
    }
    for (const tile of [2, 3, 4, 5, 20]) expect(classifyWinterTile(tile).kind).toBe('water');
    for (const tile of [21, 29, 36, 37, 39]) expect(classifyWinterTile(tile).kind).toBe('forest');
    for (const tile of [40, 43, 840, 843]) expect(classifyWinterTile(tile).kind).toBe('park');
  });

  it('matches generate.cpp forest edge numbering, including alternate tiles minus eight', () => {
    const expected = [E | S | W, S | W, N | S | W, N | W, N | E | W, N | E, N | E | S, E | S];
    expected.forEach((mask, i) => {
      expect(winterForestConnections(29 + i)).toBe(mask);
      expect(winterForestConnections((21 + i) | 0x1000)).toBe(mask);
    });
    expect(winterForestConnections(37)).toBe(15);
  });
});

describe('winter native footprints are read-only and centre-owned', () => {
  it('merges 3x3, 4x4 and 6x6 footprints at native (1,1), never mathematical centroid', () => {
    const map = new Uint16Array(40 * 25);
    nativeFootprint(map, 25, 4, 4, 240, 3);
    nativeFootprint(map, 25, 10, 4, 745, 4);
    nativeFootprint(map, 25, 17, 4, 709, 6);
    nativeFootprint(map, 25, 25, 4, 811, 4);
    const before = map.slice();
    const buildings = collectWinterBuildings(map, 40, 25);
    expect(buildings).toHaveLength(4);
    expect(buildings[0]).toMatchObject({ kind: 'residential', x: 3, y: 3, size: 3, stage: 0, custom: true });
    expect(buildings[1]).toMatchObject({ kind: 'coal', x: 9, y: 3, size: 4, custom: true });
    expect(buildings[2]).toMatchObject({ kind: 'airport', x: 16, y: 3, size: 6, custom: false });
    expect(buildings[3]).toMatchObject({ kind: 'nuclear', x: 24, y: 3, size: 4, custom: true });
    expect(map).toEqual(before);
  });

  it('renders single homes only for actual HOUSE subtiles inside a free residential zone', () => {
    const map = new Uint16Array(12 * 12);
    nativeFootprint(map, 12, 4, 4, 240, 3);
    expect(collectWinterBuildings(map, 12, 12)[0]).toMatchObject({ stage: 0, houses: [] });
    map[3 * 12 + 3] = 249 | 0x8000;
    map[5 * 12 + 5] = 260;
    expect(collectWinterBuildings(map, 12, 12)[0]).toMatchObject({ custom: true, stage: 0, houses: [{ x: 3, y: 3, tile: 249 }, { x: 5, y: 5, tile: 260 }] });
    map[4 * 12 + 4] &= ~ZONEBIT;
    expect(collectWinterBuildings(map, 12, 12)).toEqual([]);
  });

  it('does not fill in a native broken zone, road or disaster with an intact winter roof', () => {
    for (const replacement of [0, 66, 44, 48, 56, 208, 625 | ZONEBIT]) {
      const map = new Uint16Array(12 * 12);
      nativeFootprint(map, 12, 4, 4, 261, 3);
      map[3 * 12 + 3] = replacement;
      const before = map.slice();
      expect(collectWinterBuildings(map, 12, 12)[0].custom).toBe(false);
      expect(map).toEqual(before);
    }
  });

  it('supports verified coal, nuclear and industrial animation replacements without erasing damage', () => {
    const map = new Uint16Array(25 * 12);
    nativeFootprint(map, 12, 4, 4, 745, 4);
    for (let dy = 0; dy < 2; dy++) for (let dx = 2; dx < 4; dx++) map[(3 + dx) * 12 + 3 + dy] = 916 + (dy * 2 + dx - 2) * 4 + 3;
    nativeFootprint(map, 12, 11, 4, 811, 4);
    map[11 * 12 + 5] = 954;
    nativeFootprint(map, 12, 19, 4, 621, 3);
    map[18 * 12 + 3] = 855;
    expect(collectWinterBuildings(map, 25, 12).every((building) => building.custom)).toBe(true);
    map[5 * 12 + 3] = 856; // wrong smoke animation at coal chimney is not accepted
    expect(collectWinterBuildings(map, 25, 12)[0].custom).toBe(false);
  });

  it('recognises both industrial chimney animations using animate.cpp exact source tile cycles', () => {
    const cycles: Record<number, number> = { 621: 852, 641: 884, 644: 888, 649: 892, 650: 896, 676: 900, 677: 904, 686: 908, 689: 912 };
    for (const base of [621, 639, 648, 675, 684]) {
      const map = new Uint16Array(12 * 12);
      nativeFootprint(map, 12, 4, 4, base, 3);
      for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) {
        const nativeTile = base + dy * 3 + dx;
        if (cycles[nativeTile]) map[(3 + dx) * 12 + 3 + dy] = cycles[nativeTile] + 2;
      }
      expect(collectWinterBuildings(map, 12, 12)[0].custom).toBe(true);
    }
  });

  it('retains original atlas styling for stadiums, seaports, airports, hospital and church', () => {
    for (const tile of [409, 418, 698, 716, 784, 800]) expect(classifyWinterCenter(tile | ZONEBIT)?.custom).toBe(false);
  });
});

describe('winter renderer projection and culling', () => {
  it('round-trips native tile coordinates at every camera zoom and capped DPR', () => {
    const bounds = { left: 10, top: 40, width: 844, height: 300 };
    for (const zoom of [.75, 1.25, 2.5, 3]) for (const dpr of [1, 1.5, 2]) {
      const viewport = { x: 58.2, y: 47.7, zoom };
      const projected = winterTileToScreen(61.5, 48.5, viewport, bounds.width * dpr, bounds.height * dpr, dpr);
      expect(cityTileAtPoint(viewport, bounds, { width: 120, height: 100 }, bounds.left + projected.x / dpr, bounds.top + projected.y / dpr)).toEqual({ x: 61, y: 48 });
    }
  });

  it('includes centre tiles beyond the edge for 6x6 footprints and raised roofs', () => {
    const bounds = winterVisibleBounds({ x: 60, y: 50, zoom: 1 }, 320, 160, 120, 100);
    expect(bounds).toEqual({ left: 44, top: 39, right: 76, bottom: 61 });
    expect(winterVisibleBounds({ x: 0, y: 0, zoom: 1 }, 320, 160, 120, 100).left).toBe(0);
    const map = new Uint16Array(120 * 100);
    nativeFootprint(map, 100, 72, 50, 709, 6);
    expect(collectWinterBuildings(map, 120, 100, bounds)).toHaveLength(1);
  });
});

function mockCanvas() {
  const ctx = {
    save: vi.fn(), restore: vi.fn(), setTransform: vi.fn(), scale: vi.fn(), translate: vi.fn(),
    fillRect: vi.fn(), strokeRect: vi.fn(), clearRect: vi.fn(), drawImage: vi.fn(),
    beginPath: vi.fn(), closePath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
    fill: vi.fn(), stroke: vi.fn(), ellipse: vi.fn(), setLineDash: vi.fn(),
    rect: vi.fn(), clip: vi.fn(), quadraticCurveTo: vi.fn(),
    fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', globalAlpha: 1,
    globalCompositeOperation: 'source-over', imageSmoothingEnabled: true,
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx as unknown as CanvasRenderingContext2D);
  const canvas = document.createElement('canvas');
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ width: 320, height: 160, x: 0, y: 0, left: 0, top: 0, right: 320, bottom: 160, toJSON: () => ({}) });
  return { canvas, ctx };
}

describe('winter software rendering cache', () => {
  it('covers native empty snow in one fill, while still drawing actual roads', () => {
    const { canvas, ctx } = mockCanvas();
    const session: WinterCitySession = { mapData: new Uint16Array(20 * 12), width: 20, height: 12 };
    const viewport = { x: 10, y: 6, zoom: 1 };
    const empty = drawWinterCity(canvas, session, viewport, null);
    expect(empty.visibleTiles).toBeGreaterThan(0);
    expect(ctx.fillRect).toHaveBeenCalledTimes(1);
    expect(ctx.drawImage).not.toHaveBeenCalled();
    expect(empty.cacheMisses).toBe(0);
    session.mapData[10 * 12 + 6] = 66;
    drawWinterCity(canvas, session, viewport, null);
    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
  });

  it('caps DPR at 2 and does not resize or build vector paths again on a warm dirty frame', () => {
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(4);
    const { canvas, ctx } = mockCanvas();
    const map = new Uint16Array(20 * 12);
    nativeFootprint(map, 12, 7, 5, 261, 3);
    map[11 * 12 + 5] = 37;
    map[12 * 12 + 5] = 66;
    map[13 * 12 + 5] = 77;
    const session = { mapData: map, width: 20, height: 12, fallback: false, tick: vi.fn(), snapshot: vi.fn(), applyTool: vi.fn() };
    const before = map.slice();
    const viewport = { x: 10, y: 6, zoom: 1 };
    const first = drawWinterCity(canvas, session, viewport, null);
    expect(first.dpr).toBe(2); expect(canvas.width).toBe(640); expect(canvas.height).toBe(320);
    expect(first.cacheMisses).toBeGreaterThan(0); expect(first.buildings).toBe(1);
    ctx.beginPath.mockClear();
    const second = drawWinterCity(canvas, session, viewport, null);
    expect(second.cacheMisses).toBe(0); expect(second.cacheHits).toBeGreaterThan(0);
    expect(ctx.beginPath).not.toHaveBeenCalled();
    expect(map).toEqual(before); expect(session.tick).not.toHaveBeenCalled(); expect(session.snapshot).not.toHaveBeenCalled(); expect(session.applyTool).not.toHaveBeenCalled();
    clearWinterCityRendererCache(canvas);
    expect(drawWinterCity(canvas, session, viewport, null).cacheMisses).toBeGreaterThan(0);
  });

  it('uses the exact native atlas source rectangle for unsupported specials and orphan zone subtiles', () => {
    const { canvas, ctx } = mockCanvas();
    const map = new Uint16Array(20 * 12);
    map[10 * 12 + 6] = 716 | ZONEBIT;
    map[11 * 12 + 6] = 266;
    const atlas = { width: 256, height: 1024, complete: true } as HTMLImageElement;
    const result = drawWinterCity(canvas, { mapData: map, width: 20, height: 12 }, { x: 10, y: 6, zoom: 1 }, atlas);
    expect(result.atlasFallbackTiles).toBe(2);
    const calls = ctx.drawImage.mock.calls.filter((call) => call[0] === atlas);
    expect(calls[0].slice(1, 5)).toEqual([(716 % 16) * 16, Math.floor(716 / 16) * 16, 16, 16]);
    expect(calls[1].slice(1, 5)).toEqual([(266 % 16) * 16, Math.floor(266 / 16) * 16, 16, 16]);
  });

  it('reads in-place WASM-like map changes each frame rather than caching fake occupancy', () => {
    const { canvas } = mockCanvas();
    const session: WinterCitySession = { mapData: new Uint16Array(20 * 12), width: 20, height: 12 };
    nativeFootprint(session.mapData, 12, 7, 5, 423, 3);
    expect(drawWinterCity(canvas, session, { x: 10, y: 6, zoom: 1 }, null).buildings).toBe(1);
    session.mapData[7 * 12 + 5] &= ~ZONEBIT;
    const result = drawWinterCity(canvas, session, { x: 10, y: 6, zoom: 1 }, null);
    expect(result.buildings).toBe(0); expect(result.atlasFallbackTiles).toBe(9);
  });
});

// Exercise shipped WASM, not just hand-crafted fixtures. Tool success and numeric
// footprints here are authoritative; the renderer only consumes their read view.
describe('winter renderer actual shipped MicropolisCore', () => {
  it('recognises native tool footprints and wire/road crossings without mutating the engine', async () => {
    const session = await createMicropolisSession();
    try {
      expect(session.fallback).not.toBe(true);
      // Native test setup, as in the existing WASM suite; never write fake tiles.
      session.city.clearMap();
      const emptySite = (size: number) => {
        for (let y = 5; y < session.height - size - 2; y++) for (let x = 5; x < session.width - size - 2; x++) {
          let clear = true;
          for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) {
            if ((session.mapData[(x + dx) * session.height + y + dy] & 0x03ff) !== 0) clear = false;
          }
          if (clear) return { x: x + 1, y: y + 1 };
        }
        throw new Error('真实原生地图没有足够空地供测试建造');
      };
      // Only native tools change the city; tolerate a real initial town or terrain.
      for (const tool of [
        { id: 'residential' as const, center: 244, size: 3 },
        { id: 'commercial' as const, center: 427, size: 3 },
        { id: 'industrial' as const, center: 616, size: 3 },
        { id: 'coal' as const, center: 750, size: 4 },
        { id: 'fire' as const, center: 765, size: 3 },
        { id: 'police' as const, center: 774, size: 3 },
      ]) {
        const site = emptySite(tool.size);
        expect(session.applyTool(tool.id, site.x, site.y).ok, tool.id).toBe(true);
        const raw = session.mapData[site.x * session.height + site.y];
        expect(raw & 0x03ff).toBe(tool.center); expect(raw & ZONEBIT).toBe(ZONEBIT);
        const before = session.mapData.slice();
        const building = collectWinterBuildings(session.mapData, session.width, session.height).find((item) => item.centerX === site.x && item.centerY === site.y);
        expect(building).toMatchObject({ tile: tool.center, x: site.x - 1, y: site.y - 1, size: tool.size, custom: true });
        expect(session.mapData).toEqual(before);
      }
      const site = emptySite(3);
      expect(session.applyTool('road', site.x - 1, site.y).ok).toBe(true);
      expect(session.applyTool('road', site.x, site.y).ok).toBe(true);
      expect(session.applyTool('road', site.x + 1, site.y).ok).toBe(true);
      expect(session.applyTool('powerLine', site.x, site.y - 1).ok).toBe(true);
      expect(session.applyTool('powerLine', site.x, site.y).ok).toBe(true);
      expect(session.applyTool('powerLine', site.x, site.y + 1).ok).toBe(true);
      expect(classifyWinterTile(session.mapData[site.x * session.height + site.y])).toMatchObject({ kind: 'road', road: E | W, wire: N | S });
    } finally { session.dispose(); }
  }, 60_000);
});
