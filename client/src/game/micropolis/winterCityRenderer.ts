import { CITY_TILE_SIZE, type CityViewport } from './cityViewport';
import type { MicropolisSession } from './micropolisBridge';
import { getWinterArtImage } from './winterCityArtAssets';
import { winterHouseArt, winterBuildingArt, type WinterArtPlacement } from './winterArtLayout';
import { paintWinterRoad, paintWinterSnowBackground } from './winterGroundArt';

/**
 * A software winter skin, NOT a simulation or a replacement map.
 * Verified against MicropolisCore packages/micropolis-engine/src/{micropolis.h,
 * connect.cpp, zone.cpp, tool.cpp, animate.cpp, simulate.cpp}:
 * https://github.com/SimHacker/MicropolisCore
 * The map is column-major; numbered building subtiles are row-major. All native
 * building centres are at footprint offset (1,1), INCLUDING 4x4 and 6x6 zones.
 * COALBASE=745 is NOT its centre: POWERPLANT=750 is the actual ZONEBIT tile.
 * Unsupported/broken buildings, disasters and drawbridge animations retain the
 * original atlas. This module never calls snapshot/tick/tools or writes mapData.
 */
export const WINTER_NATIVE = {
  tileMask: 0x03ff, zoneBit: 0x0400,
  dirt: 0, river: 2, lastWater: 20, firstTree: 21, lastTree: 39,
  firstPark: 40, lastPark: 43, roadBase: 64, lastRoad: 206,
  wireBase: 208, lastWire: 222, railBase: 224, lastRail: 238,
  residentialBase: 240, residentialClear: 244, house: 249, lastHouse: 260,
  residentialDeveloped: 265, hospital: 409, church: 418,
  commercialBase: 423, commercialClear: 427, commercialDeveloped: 436,
  industrialBase: 612, industrialClear: 616, industrialDeveloped: 625,
  seaport: 698, airport: 716, coalBase: 745, coal: 750,
  fire: 765, police: 774, stadium: 784, fullStadium: 800,
  nuclear: 816, fountain: 840,
} as const;

/** Connection bits match native connect.cpp: north=1 east=2 south=4 west=8. */
const N = 1, E = 2, S = 4, W = 8;
const CONNECTIONS = [E | W, N | S, N | E, E | S, S | W, N | W,
  N | E | W, N | E | S, E | S | W, N | S | W, N | E | S | W] as const;

/** generate.cpp treeTable: alternate edge palette is the same tile minus 8. */
export function winterForestConnections(value: number): number {
  const tile = value & WINTER_NATIVE.tileMask;
  if (tile === 37) return N | E | S | W;
  const edge = tile >= 21 && tile <= 28 ? tile + 8 : tile;
  const nativeEdges: Record<number, number> = {
    29: E | S | W, 30: S | W, 31: N | S | W, 32: N | W,
    33: N | E | W, 34: N | E, 35: N | E | S, 36: E | S,
  };
  return nativeEdges[edge] ?? 0;
}

export type WinterTileKind = 'snow' | 'water' | 'forest' | 'park' | 'road' | 'wire' | 'rail' | 'house' | 'zone' | 'atlas';
export type WinterTile = {
  tile: number; kind: WinterTileKind; road: number; rail: number; wire: number;
  bridge: boolean; traffic: 0 | 1 | 2;
};

/** Pure, flag-safe native classification. Traffic frames preserve the low nibble. */
export function classifyWinterTile(value: number): WinterTile {
  const tile = value & WINTER_NATIVE.tileMask;
  const result: WinterTile = { tile, kind: 'atlas', road: 0, rail: 0, wire: 0, bridge: false, traffic: 0 };
  if (tile === 0) result.kind = 'snow';
  else if (tile >= 2 && tile <= 20) result.kind = 'water';
  else if (tile >= 21 && tile <= 39) result.kind = 'forest';
  else if ((tile >= 40 && tile <= 43) || (tile >= 840 && tile <= 843)) result.kind = 'park';
  else if (tile >= 64 && tile <= 206) {
    const neutral = (tile & 15) + 64;
    // The low-nibble 15 slots are special drawbridge frames, not intersections.
    if (neutral === 79) return result;
    result.kind = 'road';
    result.traffic = tile >= 144 ? 2 : tile >= 80 ? 1 : 0;
    if (neutral <= 65) { result.road = neutral === 64 ? E | W : N | S; result.bridge = true; }
    else if (neutral <= 76) result.road = CONNECTIONS[neutral - 66];
    else if (neutral === 77) { result.road = E | W; result.wire = N | S; }
    else if (neutral === 78) { result.road = N | S; result.wire = E | W; }
  } else if (tile >= 208 && tile <= 222) {
    result.kind = 'wire';
    if (tile <= 209) { result.wire = tile === 208 ? E | W : N | S; result.bridge = true; }
    else if (tile <= 220) result.wire = CONNECTIONS[tile - 210];
    else { result.rail = tile === 221 ? E | W : N | S; result.wire = tile === 221 ? N | S : E | W; }
  } else if (tile >= 224 && tile <= 238) {
    result.kind = 'rail';
    if (tile <= 225) { result.rail = tile === 224 ? E | W : N | S; result.bridge = true; }
    else if (tile <= 236) result.rail = CONNECTIONS[tile - 226];
    else { result.rail = tile === 237 ? E | W : N | S; result.road = tile === 237 ? N | S : E | W; }
  } else if (tile === 239) {
    result.kind = 'road'; result.road = N | S; result.wire = E | W;
  } else if (tile >= 249 && tile <= 260) result.kind = 'house';
  else if (tile >= 240 && tile <= 826) result.kind = 'zone';
  return result;
}

export type WinterBuildingKind = 'residential' | 'commercial' | 'industrial' | 'coal' | 'nuclear' | 'fire' | 'police' | 'hospital' | 'church' | 'seaport' | 'airport' | 'stadium';
export type WinterHouse = { x: number; y: number; tile: number };
export type WinterBuilding = {
  kind: WinterBuildingKind; centerX: number; centerY: number; x: number; y: number;
  size: 3 | 4 | 6; tile: number; base: number;
  /** Actual encoded density class (0=undeveloped). Not population or age. */
  stage: number; variant: number; custom: boolean; houses: WinterHouse[];
};
export type WinterBounds = { left: number; top: number; right: number; bottom: number };
export type WinterCitySession = Pick<MicropolisSession, 'mapData' | 'width' | 'height' | 'fallback'>;

/** Only exact valid centre numbers WITH ZONEBIT count as a whole building. */
export function classifyWinterCenter(value: number): Omit<WinterBuilding, 'centerX' | 'centerY' | 'x' | 'y' | 'houses'> | null {
  if (!(value & WINTER_NATIVE.zoneBit)) return null;
  const tile = value & WINTER_NATIVE.tileMask;
  let kind: WinterBuildingKind, size: 3 | 4 | 6 = 3, stage = 0, variant = 0, base = tile - 4, custom = true;
  if (tile === 244) kind = 'residential';
  else if (tile >= 265 && tile <= 400 && (tile - 265) % 9 === 0) {
    kind = 'residential'; const group = (tile - 265) / 9; stage = group % 4 + 1; variant = Math.floor(group / 4);
  } else if (tile === 427) kind = 'commercial';
  else if (tile >= 436 && tile <= 607 && (tile - 436) % 9 === 0) {
    kind = 'commercial'; const group = (tile - 436) / 9; stage = group % 5 + 1; variant = Math.floor(group / 5);
  } else if (tile === 616) kind = 'industrial';
  else if (tile >= 625 && tile <= 688 && (tile - 625) % 9 === 0) {
    kind = 'industrial'; const group = (tile - 625) / 9; stage = group % 4 + 1; variant = Math.floor(group / 4);
  } else {
    const special: Record<number, [WinterBuildingKind, 3 | 4 | 6, boolean]> = {
      409: ['hospital', 3, false], 418: ['church', 3, false],
      698: ['seaport', 4, false], 716: ['airport', 6, false],
      750: ['coal', 4, true], 765: ['fire', 3, true], 774: ['police', 3, true],
      784: ['stadium', 4, false], 800: ['stadium', 4, false], 816: ['nuclear', 4, true],
    };
    const entry = special[tile];
    if (!entry) return null;
    [kind, size, custom] = entry; stage = 1; base = tile - size - 1;
  }
  return { kind, size, tile, base, stage, variant, custom };
}

function at(map: Uint16Array, width: number, height: number, x: number, y: number): number {
  return x >= 0 && y >= 0 && x < width && y < height ? (map[x * height + y] ?? 0) : -1;
}

/** Whitelist native animation replacements at their verified footprint offsets. */
function matchesSubtile(building: WinterBuilding, tile: number, dx: number, dy: number): boolean {
  const expected = building.base + dy * building.size + dx;
  if (tile === expected) return true;
  if (building.kind === 'residential' && building.stage === 0) return tile >= 249 && tile <= 260;
  if (building.kind === 'coal' && dx >= 2 && dy <= 1) {
    const smoke = 916 + (dy * 2 + dx - 2) * 4;
    return tile >= smoke && tile < smoke + 4;
  }
  if (building.kind === 'nuclear' && dx === 1 && dy === 2) return tile >= 952 && tile <= 955;
  if (building.kind === 'industrial' && building.stage > 0) {
    // animate.cpp starts a separate four-frame cycle for EACH actual chimney.
    // In mature zones both chimney tiles may be animated simultaneously.
    const smokeBySubtile: Record<number, number> = {
      621: 852, 641: 884, 644: 888, 649: 892, 650: 896,
      676: 900, 677: 904, 686: 908, 689: 912,
    };
    const smoke = smokeBySubtile[expected];
    if (smoke !== undefined && tile >= smoke && tile < smoke + 4) return true;
    // setSmoke uses ((centre-IZB)>>3)&7 (not /9); mirror that native rule.
    const index = ((building.tile - 625) >> 3) & 7;
    const slots = [
      [0, 0, 852, 621, 621], null, [2, 0, 888, 641, 644], [1, 0, 896, 649, 650],
      null, null, [1, 0, 904, 676, 677], [2, 0, 912, 686, 689],
    ];
    const slot = slots[index];
    if (slot && dx === slot[0] && dy === slot[1]) {
      return (tile >= slot[2] && tile < slot[2] + 4) || tile === slot[3] || tile === slot[4];
    }
  }
  return false;
}

/**
 * Centre-first interpretation: arbitrary zone subtiles never turn into separate
 * apartment blocks. A damaged footprint is entirely atlas-backed so rubble,
 * flooding, wires or newly constructed roads cannot be erased by a healthy roof.
 */
export function collectWinterBuildings(map: Uint16Array, width: number, height: number, bounds?: WinterBounds): WinterBuilding[] {
  const buildings: WinterBuilding[] = [];
  const left = Math.max(0, Math.floor(bounds?.left ?? 0));
  const top = Math.max(0, Math.floor(bounds?.top ?? 0));
  const right = Math.min(width, Math.ceil(bounds?.right ?? width));
  const bottom = Math.min(height, Math.ceil(bounds?.bottom ?? height));
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    const center = classifyWinterCenter(at(map, width, height, x, y));
    if (!center) continue;
    const building: WinterBuilding = { ...center, centerX: x, centerY: y, x: x - 1, y: y - 1, houses: [] };
    if (building.custom) {
      for (let dy = 0; dy < building.size; dy++) for (let dx = 0; dx < building.size; dx++) {
        const raw = at(map, width, height, building.x + dx, building.y + dy);
        const tile = raw & WINTER_NATIVE.tileMask;
        if (raw < 0 || !matchesSubtile(building, tile, dx, dy) || ((raw & WINTER_NATIVE.zoneBit) !== 0 && (dx !== 1 || dy !== 1))) building.custom = false;
        if (building.kind === 'residential' && building.stage === 0 && tile >= 249 && tile <= 260) {
          building.houses.push({ x: building.x + dx, y: building.y + dy, tile });
        }
      }
    }
    buildings.push(building);
  }
  return buildings;
}

/** Keep this projection identical to cityTileAtPoint; no isometric map transform. */
export function winterTileToScreen(x: number, y: number, viewport: CityViewport, width: number, height: number, dpr = 1) {
  const tilePixels = CITY_TILE_SIZE * viewport.zoom * dpr;
  return { x: width / 2 + (x - viewport.x) * tilePixels, y: height / 2 + (y - viewport.y) * tilePixels, tilePixels };
}

/** Six-tile halo catches footprint centres and raised roofs outside the viewport. */
export function winterVisibleBounds(viewport: CityViewport, width: number, height: number, mapWidth: number, mapHeight: number): WinterBounds {
  const size = CITY_TILE_SIZE * viewport.zoom;
  return {
    left: Math.max(0, Math.floor(viewport.x - width / (2 * size)) - 6),
    top: Math.max(0, Math.floor(viewport.y - height / (2 * size)) - 6),
    right: Math.min(mapWidth, Math.ceil(viewport.x + width / (2 * size)) + 6),
    bottom: Math.min(mapHeight, Math.ceil(viewport.y + height / (2 * size)) + 6),
  };
}

const SNOW = '#eff4f4';
const SPRITE_SCALE = 3;
const PAD = 10;
const CACHE_LIMIT = 240;
type Sprite = { canvas: HTMLCanvasElement; width: number; height: number; left: number; top: number };
type RendererCache = { sprites: Map<string, Sprite>; owners: Int16Array; hits: number; misses: number };
const caches = new WeakMap<HTMLCanvasElement, RendererCache>();

export function clearWinterCityRendererCache(canvas: HTMLCanvasElement): void { caches.delete(canvas); }

function makeSprite(cache: RendererCache, key: string, width: number, height: number, left: number, top: number, paint: (ctx: CanvasRenderingContext2D) => void): Sprite | null {
  const cached = cache.sprites.get(key);
  if (cached) { cache.hits++; return cached; }
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * SPRITE_SCALE); canvas.height = Math.ceil(height * SPRITE_SCALE);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(SPRITE_SCALE, SPRITE_SCALE); paint(ctx);
  const sprite = { canvas, width, height, left, top };
  // FIFO is enough: keys are bounded native type/density palettes, not camera or time.
  if (cache.sprites.size >= CACHE_LIMIT) cache.sprites.delete(cache.sprites.keys().next().value!);
  cache.sprites.set(key, sprite); cache.misses++;
  return sprite;
}

function polygon(ctx: CanvasRenderingContext2D, points: number[], fill: string): void {
  ctx.fillStyle = fill; ctx.beginPath(); ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.closePath(); ctx.fill();
}

function line(ctx: CanvasRenderingContext2D, points: number[], color: string, width = 1): void {
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath(); ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.stroke();
}

function connections(ctx: CanvasRenderingContext2D, mask: number, color: string, width: number): void {
  if (mask & N) line(ctx, [8, 8, 8, 0], color, width);
  if (mask & E) line(ctx, [8, 8, 16, 8], color, width);
  if (mask & S) line(ctx, [8, 8, 8, 16], color, width);
  if (mask & W) line(ctx, [8, 8, 0, 8], color, width);
}

function isNativeWater(value: number): boolean {
  if (value < 0) return false;
  const tile = classifyWinterTile(value);
  return tile.kind === 'water' || tile.bridge;
}

function waterNeighbors(session: WinterCitySession, x: number, y: number): number {
  let mask = 0;
  if (isNativeWater(at(session.mapData, session.width, session.height, x, y - 1))) mask |= N;
  if (isNativeWater(at(session.mapData, session.width, session.height, x + 1, y))) mask |= E;
  if (isNativeWater(at(session.mapData, session.width, session.height, x, y + 1))) mask |= S;
  if (isNativeWater(at(session.mapData, session.width, session.height, x - 1, y))) mask |= W;
  return mask;
}

function paintWater(ctx: CanvasRenderingContext2D, mask: number, variant: number): void {
  ctx.fillStyle = '#83b4c5'; ctx.fillRect(0, 0, 16, 16);
  ctx.fillStyle = 'rgba(228,245,248,.32)'; ctx.fillRect(variant ? 3 : 8, 7, 5, .45);
  // Actual water adjacency, never a rectangular blue overlay over land.
  for (const [bit, x, y, w, h] of [[N, 0, 0, 16, 1.6], [E, 14.4, 0, 1.6, 16], [S, 0, 14.4, 16, 1.6], [W, 0, 0, 1.6, 16]]) {
    if (!(mask & bit)) {
      ctx.fillStyle = '#d3e7ec'; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = SNOW;
      if (bit === N) ctx.fillRect(0, 0, 16, .65);
      if (bit === E) ctx.fillRect(15.35, 0, .65, 16);
      if (bit === S) ctx.fillRect(0, 15.35, 16, .65);
      if (bit === W) ctx.fillRect(0, 0, .65, 16);
    }
  }
}

function paintRail(ctx: CanvasRenderingContext2D, mask: number): void {
  connections(ctx, mask, '#a6b2b8', 5.0);
  connections(ctx, mask, '#586772', 3.5);
  for (const bit of [N, E, S, W]) if (mask & bit) {
    for (let i = 1; i < 9; i += 2.6) {
      if (bit === N) line(ctx, [5.8, i, 10.2, i], '#c3bdad', .65);
      if (bit === S) line(ctx, [5.8, i + 7, 10.2, i + 7], '#c3bdad', .65);
      if (bit === W) line(ctx, [i, 5.8, i, 10.2], '#c3bdad', .65);
      if (bit === E) line(ctx, [i + 7, 5.8, i + 7, 10.2], '#c3bdad', .65);
    }
  }
  connections(ctx, mask, '#cdd8dd', .7);
}

function paintWire(ctx: CanvasRenderingContext2D, mask: number): void {
  connections(ctx, mask, 'rgba(50,70,78,.22)', 1.8);
  connections(ctx, mask, '#606c74', .5);
  line(ctx, [7.4, 10, 7.4, 5.0], '#6f726b', .9);
  line(ctx, [5.4, 5.3, 9.4, 5.3], '#65737d', .65);
  ctx.fillStyle = '#e6eff1'; ctx.fillRect(5.1, 4.7, .6, .6); ctx.fillRect(9.0, 4.7, .6, .6);
}

function groundSprite(cache: RendererCache, tile: WinterTile, neighbors: number, variant: number): Sprite | null {
  // Ignore traffic animation frames: only actual topology changes ground geometry.
  const forestEdges = tile.kind === 'forest' ? winterForestConnections(tile.tile) : 0;
  const key = `g:${tile.kind}:${tile.road}:${tile.rail}:${tile.wire}:${+tile.bridge}:${tile.kind === 'water' ? neighbors : forestEdges}:${variant}`;
  return makeSprite(cache, key, 16, 16, 0, 0, (ctx) => {
    ctx.fillStyle = variant ? '#edf2f2' : SNOW; ctx.fillRect(0, 0, 16, 16);
    if (tile.kind === 'water' || tile.bridge) paintWater(ctx, tile.bridge ? 15 : neighbors, variant);
    if (tile.kind === 'forest') {
      const left = forestEdges & W ? 0 : 2.2, top = forestEdges & N ? 0 : 2.2;
      const right = forestEdges & E ? 16 : 13.8, bottom = forestEdges & S ? 16 : 13.8;
      ctx.fillStyle = '#e1ebe6'; ctx.fillRect(left, top, right - left, bottom - top);
    }
    if (tile.kind === 'park') {
      ctx.fillStyle = '#dde9e2'; ctx.fillRect(.5, .5, 15, 15);
      line(ctx, [0, 11.5, 16, 11.5], '#f9faf7', 2.0);
      line(ctx, [10.2, 0, 10.2, 16], '#f6f8f5', 1.6);
    }
    if (tile.road) paintWinterRoad(ctx, tile);
    if (tile.rail) paintRail(ctx, tile.rail);
    if (tile.wire) paintWire(ctx, tile.wire);
  });
}

function pine(ctx: CanvasRenderingContext2D, x: number, bottom: number, height: number, variant = 0): void {
  polygon(ctx, [x - 3, bottom, x + 5, bottom - 1.3, x + 7, bottom + 1.1, x - 1, bottom + 2], 'rgba(66,94,104,.13)');
  ctx.fillStyle = '#8a8475'; ctx.fillRect(x - .55, bottom - 3, 1.1, 3.5);
  const green = variant ? '#397866' : '#326c5d';
  for (let i = 0; i < 3; i++) {
    const top = bottom - height + i * height * .2;
    const half = height * (.18 + i * .055);
    polygon(ctx, [x, top, x + half, top + height * .49, x - half, top + height * .49], green);
    polygon(ctx, [x, top, x + half * .5, top + height * .21, x - half * .46, top + height * .24], '#f5faf7');
  }
}

function treeSprite(cache: RendererCache, tile: number, variant: number): Sprite | null {
  return makeSprite(cache, `tree:${tile >= 840 ? 'fountain' : tile >= 40 ? 'park' : 'forest'}:${variant}`, 24, 29, -4, -13, (ctx) => {
    if (tile >= 840) {
      ctx.fillStyle = 'rgba(72,104,117,.15)'; ctx.beginPath(); ctx.ellipse(13, 23, 5, 2.6, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#b0c4cb'; ctx.beginPath(); ctx.ellipse(12, 21, 4.1, 2.5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#d6eef3'; ctx.beginPath(); ctx.ellipse(12, 20.5, 3.2, 1.8, 0, 0, Math.PI * 2); ctx.fill();
      line(ctx, [12, 21, 12, 16], '#ecf8fa', 1.1);
    } else {
      pine(ctx, 10 + variant * 1.1, 24, tile >= 40 ? 13 : 17, variant);
      if (tile < 40) pine(ctx, 17 - variant, 18, 10, 1);
      else { ctx.fillStyle = '#ad8c6d'; ctx.fillRect(16, 24, 4, .9); ctx.fillRect(16.5, 24.5, .5, 1.1); ctx.fillRect(19, 24.5, .5, 1.1); }
    }
  });
}

type Palette = { wall: string; side: string; roof: string; glass: string; trim: string };
const HOME: Palette[] = [
  { wall: '#dab29a', side: '#b08875', roof: '#75818a', glass: '#698b9a', trim: '#f4e8db' },
  { wall: '#d8c2a6', side: '#b69d80', roof: '#697f8e', glass: '#6c8e9e', trim: '#fff1da' },
  { wall: '#cfa694', side: '#ae8677', roof: '#6b747f', glass: '#7b9ba7', trim: '#efe0ce' },
  { wall: '#e5d6bf', side: '#b8ac98', roof: '#7c898a', glass: '#708e9b', trim: '#fff4df' },
];
const COMMERCIAL: Palette = { wall: '#8faebd', side: '#617f91', roof: '#78909c', glass: '#c3dfe8', trim: '#e2eef1' };
const INDUSTRIAL: Palette = { wall: '#b49b8b', side: '#8d7c73', roof: '#899599', glass: '#6a8793', trim: '#d9dad2' };

/** Rectangular ground footprint; only the roof/walls have shallow pseudo-3D lift. */
function buildingBox(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, depth: number, height: number, palette: Palette, pitched = false, floors = 1): void {
  const skew = 2.7, front = y + depth, roofY = y - height;
  polygon(ctx, [x + 1, y + 1, x + w + 7, y + 2, x + w + 9, front + 3.7, x + 4, front + 4], 'rgba(55,79,98,.14)');
  polygon(ctx, [x + skew, front - height, x + w + skew, front - height, x + w + skew, front, x + skew, front], palette.wall);
  polygon(ctx, [x + w, roofY, x + w + skew, front - height, x + w + skew, front, x + w, y], palette.side);
  // Fine window frames; warm/cool panes are material details, not occupancy claims.
  for (let row = 0; row < floors; row++) {
    const yy = front - height + 1.7 + row * Math.max(2.6, (height - 2.7) / floors);
    for (let xx = x + skew + 2.1; xx < x + w + skew - 2; xx += 4.3) {
      ctx.fillStyle = palette.trim; ctx.fillRect(xx - .35, yy - .35, 2.35, 2.3);
      ctx.fillStyle = palette.glass; ctx.fillRect(xx, yy, 1.65, 1.65);
      line(ctx, [xx + .82, yy, xx + .82, yy + 1.65], palette.trim, .2);
    }
  }
  polygon(ctx, [x, roofY, x + w, roofY, x + w + skew, front - height, x + skew, front - height], palette.roof);
  if (pitched) {
    const ridgeX = x + w * .5;
    polygon(ctx, [x + .6, roofY + .5, ridgeX, roofY - 2.6, ridgeX + skew, front - height - 2.6, x + skew + .6, front - height - .6], '#f8faf6');
    polygon(ctx, [ridgeX, roofY - 2.6, x + w - .6, roofY + .5, x + w + skew - .5, front - height - .6, ridgeX + skew, front - height - 2.6], '#dce7e9');
    line(ctx, [ridgeX, roofY - 2.6, ridgeX + skew, front - height - 2.6], '#ffffff', .55);
    // Realistic brick chimney and snow cap, not a label or an R/C/I letter.
    ctx.fillStyle = '#9d8d83'; ctx.fillRect(x + w * .72, roofY + 1, 1.9, 3);
    ctx.fillStyle = '#fcfdfb'; ctx.fillRect(x + w * .72 - .2, roofY + .6, 2.3, .7);
  } else {
    polygon(ctx, [x + 1, roofY + 1, x + w - 1, roofY + 1, x + w + skew - 1, front - height - 1, x + skew + 1, front - height - 1], '#eaf2f1');
    line(ctx, [x + 1, roofY + 1, x + w - 1, roofY + 1], '#fbfdfb', .8);
    if (w > 18) { ctx.fillStyle = '#a4b6bc'; ctx.fillRect(x + 4, roofY + 3, 4, 2.3); ctx.fillStyle = '#f9fcfa'; ctx.fillRect(x + 4, roofY + 2.8, 4, .6); }
  }
  line(ctx, [x + skew, front, x + w + skew, front], palette.side, .7);
}

function paintLot(ctx: CanvasRenderingContext2D, kind: WinterBuildingKind, size: number, hasStructures: boolean): void {
  const colors = { residential: '#e0ebe3', commercial: '#dce8ed', industrial: '#e8e3d8' };
  if (!hasStructures) {
    ctx.fillStyle = colors[kind as keyof typeof colors] ?? '#e3e8e8';
    ctx.globalAlpha = .42; ctx.fillRect(.7, .7, size - 1.4, size - 1.4); ctx.globalAlpha = 1;
  }
  line(ctx, [1, size - 5.1, size - 1, size - 5.1], '#f8faf7', 3.6);
}

function lotSprite(cache: RendererCache, building: WinterBuilding): Sprite | null {
  const size = building.size * 16;
  return makeSprite(cache, `lot:${building.kind}:${building.size}:${building.stage === 0 && building.houses.length === 0}`, size, size, 0, 0, (ctx) => {
    paintLot(ctx, building.kind, size, building.stage > 0 || building.houses.length > 0);
    if (building.stage === 0 && building.houses.length === 0) {
      // Cleared native R/C/I zones: a survey site and modest foundation, no home.
      ctx.strokeStyle = '#bcc9c5'; ctx.lineWidth = .7; ctx.setLineDash([2.2, 1.8]);
      ctx.strokeRect(7, 7, size - 14, size - 17); ctx.setLineDash([]);
      ctx.fillStyle = '#cec8b8'; ctx.fillRect(14, 16, 12, 8);
      ctx.fillStyle = '#e6e3d8'; ctx.fillRect(15, 17, 10, 6);
      ctx.fillStyle = '#a9957b'; ctx.fillRect(29, 22, 4, 2); ctx.fillRect(28, 25, 5, 1.5);
      line(ctx, [9, 30, 9, 26], '#b48d65', .8); line(ctx, [8, 26, 11, 26], '#ead7aa', .8);
    }
  });
}

function houseSprite(cache: RendererCache, tile: number): Sprite | null {
  const variant = Math.floor((tile - 249) / 3) % 4;
  const art = winterHouseArt(tile);
  if (art && getWinterArtImage(art.asset)) {
    return makeSprite(cache, `house-art:${variant}:${tile % 3}`, 28, 44, -4, -20, ctx => {
      ctx.translate(4, 20); paintArt(ctx, [art]);
    });
  }
  return makeSprite(cache, `house:${variant}:${tile % 3}`, 27, 29, -3, -10, (ctx) => {
    buildingBox(ctx, 4, 15, 9 + tile % 2, 7, 4.1, HOME[variant], true);
    ctx.fillStyle = '#827c73'; ctx.fillRect(10, 19.2, 1.7, 2.8);
    line(ctx, [11, 22.5, 11, 25.5], '#fafbf6', 2);
  });
}

function paintArt(ctx: CanvasRenderingContext2D, placements: WinterArtPlacement[]): void {
  for (const art of placements) {
    const image = getWinterArtImage(art.asset);
    if (image) ctx.drawImage(image, art.left, art.top, art.width, art.height);
  }
}

function buildingSprite(cache: RendererCache, building: WinterBuilding): Sprite | null {
  const size = building.size * 16;
  const art = winterBuildingArt(building);
  if (art.length && art.every(item => getWinterArtImage(item.asset))) {
    return makeSprite(cache, `building-art:${building.kind}:${building.stage}:${building.variant}`, size + PAD * 2, size + PAD * 2 + 24, -PAD, -PAD - 24, ctx => {
      ctx.translate(PAD, PAD + 24); paintArt(ctx, art);
    });
  }
  return makeSprite(cache, `b:${building.kind}:${building.stage}:${building.variant}`, size + PAD * 2, size + PAD * 2 + 24, -PAD, -PAD - 24, (ctx) => {
    ctx.translate(PAD, PAD + 24);
    const stage = building.stage;
    if (building.kind === 'residential') {
      const palette = HOME[building.variant % 4];
      if (stage <= 2) {
        buildingBox(ctx, 6, 12, 13, 12, 5 + stage, palette, true, 1);
        buildingBox(ctx, 26, 22, 12, 13, 5 + stage, HOME[(building.variant + 1) % 4], true, 1);
        line(ctx, [16, 30, 16, 43], '#fafbf6', 2.8);
        pine(ctx, 7, 39, 9, 1);
      } else {
        buildingBox(ctx, 7, 11, 29, 11, stage === 3 ? 10 : 14, palette, true, stage === 3 ? 2 : 3);
        buildingBox(ctx, 12, 32, 22, 7, 7, palette, true, 1);
        pine(ctx, 5, 39, 8, 1);
      }
    } else if (building.kind === 'commercial') {
      const height = 4.8 + stage * 3.0;
      buildingBox(ctx, 8, 13, 27, 20, height, COMMERCIAL, false, Math.min(4, stage));
      // Ground-floor storefront glazing and fabric awning on the front facade.
      ctx.fillStyle = '#4f7183'; ctx.fillRect(13, 29.5, 21, 3.2);
      ctx.fillStyle = building.variant % 2 ? '#997d69' : '#718d9b'; ctx.fillRect(11, 29, 25, .9);
      line(ctx, [5, 40, 40, 40], '#f9fbfa', 1.2);
      pine(ctx, 41, 35, 8, 1);
    } else if (building.kind === 'industrial') {
      buildingBox(ctx, 6, 14, 29, 22, 5.8 + stage * .6, INDUSTRIAL, false, 1);
      for (let i = 0; i < Math.min(stage, 3); i++) {
        polygon(ctx, [9 + i * 8, 11, 15 + i * 8, 7.4, 18 + i * 8, 13, 12 + i * 8, 16.6], '#e7f0ee');
        line(ctx, [15 + i * 8, 8.4, 17 + i * 8, 12.3], '#7e969e', 1.1);
      }
      ctx.fillStyle = '#7c7972'; ctx.fillRect(28, 29, 6, 6.5);
      ctx.fillStyle = '#d8dfdd'; ctx.fillRect(29, 29.4, 4, .7);
      ctx.fillStyle = '#918577'; ctx.fillRect(6, 37.5, 5, 2); ctx.fillRect(13, 37.5, 6, 2);
    } else if (building.kind === 'coal') {
      buildingBox(ctx, 6, 24, 32, 24, 10, INDUSTRIAL, false, 2);
      buildingBox(ctx, 40, 31, 13, 18, 6, INDUSTRIAL, false);
      for (const x of [40, 49]) {
        polygon(ctx, [x - 2, 19, x + 2, 19, x + 1.5, -1, x - 1.5, -1], '#9b8d83');
        ctx.fillStyle = '#dce6e7'; ctx.fillRect(x - 1.5, 6, 3, 2); ctx.fillRect(x - 1.5, -1.5, 3, 1);
      }
      ctx.fillStyle = '#72767a'; ctx.fillRect(8, 52, 24, 4); ctx.fillStyle = '#f0f4f1'; ctx.fillRect(8, 52, 24, .7);
    } else if (building.kind === 'nuclear') {
      buildingBox(ctx, 6, 32, 24, 20, 7, COMMERCIAL, false, 1);
      for (const x of [37, 50]) {
        polygon(ctx, [x - 6, 32, x + 6, 32, x + 4, 21, x + 3, 10, x - 3, 10, x - 4, 21], '#becbd0');
        ctx.fillStyle = '#f4f8f8'; ctx.beginPath(); ctx.ellipse(x, 10, 3.6, 1.4, 0, 0, Math.PI * 2); ctx.fill();
        line(ctx, [x - 5, 30, x + 5, 30], '#91a8b3', .7);
      }
    } else if (building.kind === 'fire' || building.kind === 'police') {
      const fire = building.kind === 'fire';
      const palette: Palette = { wall: fire ? '#bf9986' : '#b2c2cc', side: fire ? '#9c7a69' : '#859cae', roof: '#738692', glass: '#638594', trim: '#edf0e9' };
      buildingBox(ctx, 6, 14, 30, 20, 9, palette, false, 1);
      // Bay doors and a restrained real-world facade stripe, no FD/PD text.
      ctx.fillStyle = fire ? '#9e6154' : '#4e718c'; ctx.fillRect(10, 27.5, 27, 1.1);
      for (const x of [12, 21, 30]) { ctx.fillStyle = fire ? '#796f69' : '#7892a4'; ctx.fillRect(x, 29.5, 5.1, 4.2); line(ctx, [x, 31, x + 5.1, 31], '#b4bec0', .3); }
      pine(ctx, 41, 37, 10, 1);
    }
  });
}

function blit(ctx: CanvasRenderingContext2D, sprite: Sprite | null, x: number, y: number, scale: number): void {
  if (sprite) ctx.drawImage(sprite.canvas, x + sprite.left * scale, y + sprite.top * scale, sprite.width * scale, sprite.height * scale);
}

function atlasTile(ctx: CanvasRenderingContext2D, atlas: HTMLImageElement | null, tile: number, x: number, y: number, pixels: number): boolean {
  if (!atlas || !atlas.complete || atlas.width < 16 || atlas.height < 16) {
    // No invented structure if the legacy sheet is still loading.
    ctx.fillStyle = '#dce5e7'; ctx.fillRect(x, y, pixels, pixels); return false;
  }
  const columns = Math.floor(atlas.width / 16), rows = Math.floor(atlas.height / 16);
  // Never modulo-wrap unsupported native IDs into unrelated buildings.
  if (tile < 0 || tile >= columns * rows) return false;
  ctx.drawImage(atlas, (tile % columns) * 16, Math.floor(tile / columns) * 16, 16, 16, x, y, pixels + .2, pixels + .2);
  return true;
}

export type WinterRenderStats = { visibleTiles: number; buildings: number; atlasFallbackTiles: number; cacheHits: number; cacheMisses: number; cachedSprites: number; dpr: number };

/**
 * Render on dirty map/camera frames; ground -> raised objects sorted by native y.
 * Vector paths only run on cache misses. No per-frame blur/gradient, no new
 * dependencies, DPR <= 2, culling with a six-tile halo and bounded sprite memory.
 * Performance acceptance remains a production-browser measurement, not a claim.
 */
export function drawWinterCity(canvas: HTMLCanvasElement, session: WinterCitySession, viewport: CityViewport, atlas: HTMLImageElement | null): WinterRenderStats {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, Math.max(1, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1));
  const width = Math.max(1, Math.floor(rect.width * dpr)), height = Math.max(1, Math.floor(rect.height * dpr));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const stats: WinterRenderStats = { visibleTiles: 0, buildings: 0, atlasFallbackTiles: 0, cacheHits: 0, cacheMisses: 0, cachedSprites: 0, dpr };
  const ctx = canvas.getContext('2d');
  if (!ctx) return stats;
  let cache = caches.get(canvas);
  if (!cache) { cache = { sprites: new Map(), owners: new Int16Array(session.width * session.height), hits: 0, misses: 0 }; caches.set(canvas, cache); }
  if (cache.owners.length !== session.width * session.height) cache.owners = new Int16Array(session.width * session.height);
  cache.owners.fill(0); cache.hits = 0; cache.misses = 0;
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.imageSmoothingEnabled = true; paintWinterSnowBackground(ctx, width, height);
  const bounds = winterVisibleBounds(viewport, rect.width, rect.height, session.width, session.height);
  const buildings = session.fallback ? [] : collectWinterBuildings(session.mapData, session.width, session.height, bounds);
  stats.buildings = buildings.filter((building) => building.custom).length;
  buildings.forEach((building, index) => {
    if (!building.custom) return;
    for (let dy = 0; dy < building.size; dy++) for (let dx = 0; dx < building.size; dx++) cache!.owners[(building.x + dx) * session.height + building.y + dy] = index + 1;
  });
  const scale = viewport.zoom * dpr, tilePixels = CITY_TILE_SIZE * scale;
  const origin = winterTileToScreen(0, 0, viewport, width, height, dpr);
  const objects: { x: number; y: number; bottom: number; sprite: () => Sprite | null }[] = [];
  for (let y = bounds.top; y < bounds.bottom; y++) for (let x = bounds.left; x < bounds.right; x++) {
    const px = origin.x + x * tilePixels, py = origin.y + y * tilePixels;
    const raw = at(session.mapData, session.width, session.height, x, y);
    const tile = classifyWinterTile(raw);
    const owner = cache.owners[x * session.height + y];
    const onScreen = px + tilePixels >= 0 && px < width && py + tilePixels >= 0 && py < height;
    if (owner) {
      const building = buildings[owner - 1];
      if (x === building.x && y === building.y) blit(ctx, lotSprite(cache, building), px, py, scale);
      if (onScreen) stats.visibleTiles++;
      continue;
    }
    if (!session.fallback && (tile.kind === 'forest' || tile.kind === 'park')) {
      const variant = (x * 17 + y * 7) & 1;
      objects.push({ x, y, bottom: y + .9, sprite: () => treeSprite(cache!, tile.tile, variant) });
    } else if (!session.fallback && tile.kind === 'house') {
      objects.push({ x, y, bottom: y + .9, sprite: () => houseSprite(cache!, tile.tile) });
    }
    if (!onScreen) continue;
    stats.visibleTiles++;
    if (session.fallback) {
      // Explicit engine fallback is not silently dressed as a native living city.
      atlasTile(ctx, atlas, raw, px, py, tilePixels); stats.atlasFallbackTiles++; continue;
    }
    // Native DIRT is already covered by the single snow background fill. Do not
    // submit hundreds of identical empty-tile blits on every simulation repaint.
    if (tile.kind === 'snow') continue;
    if (tile.kind === 'zone' || tile.kind === 'atlas') {
      ctx.imageSmoothingEnabled = false;
      atlasTile(ctx, atlas, tile.tile, px, py, tilePixels); stats.atlasFallbackTiles++;
      ctx.imageSmoothingEnabled = true;
    } else {
      const neighbors = tile.kind === 'water' ? waterNeighbors(session, x, y) : 0;
      const ground = groundSprite(cache, tile, neighbors, (x + y) & 1);
      if (ground) ctx.drawImage(ground.canvas, px, py, tilePixels + .2, tilePixels + .2);
    }
  }
  for (const building of buildings) if (building.custom) {
    if (building.stage === 0) {
      for (const house of building.houses) objects.push({ x: house.x, y: house.y, bottom: house.y + .9, sprite: () => houseSprite(cache!, house.tile) });
    } else {
      objects.push({ x: building.x, y: building.y, bottom: building.y + building.size - .35, sprite: () => buildingSprite(cache!, building) });
    }
  }
  objects.sort((a, b) => a.bottom - b.bottom || a.x - b.x);
  for (const object of objects) {
    const px = origin.x + object.x * tilePixels, py = origin.y + object.y * tilePixels;
    // Object-origin culling is intentionally generous for whole native footprints.
    if (px > width + tilePixels || px + tilePixels * 7 < 0 || py > height + tilePixels * 3 || py + tilePixels * 7 < 0) continue;
    blit(ctx, object.sprite(), px, py, scale);
  }
  ctx.restore();
  stats.cacheHits = cache.hits; stats.cacheMisses = cache.misses; stats.cachedSprites = cache.sprites.size;
  return stats;
}
