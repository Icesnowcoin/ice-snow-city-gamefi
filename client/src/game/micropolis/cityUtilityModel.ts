export type UtilityTileSet = {
  empty: number;
  residential: number;
  commercial: number;
  industrial: number;
  coal: number;
  waterPump: number;
  /** Micropolis uses high bits for state; fallback tiles use exact values. */
  tileMask?: number;
  powerBit?: number;
  zoneBit?: number;
  waterLow?: number;
  waterHigh?: number;
  micropolis?: boolean;
};

import type { NetworkState } from './utilityNetwork';
import { getNetworkCells, isBuildingConnected } from './utilityNetwork';

export type CityUtilityStats = {
  powerCoverage: number;
  waterCoverage: number;
  residentialDemand: number;
  commercialDemand: number;
  industrialDemand: number;
};

/** Official MicropolisCore tile constants. Water coverage is an explicit game-side
 * access metric because classic Micropolis has power simulation but no municipal
 * water network simulation. It is derived only from real water tiles. */
export const REAL_MICROPOLIS_TILES: UtilityTileSet = {
  empty: 0,
  residential: 240,
  commercial: 423,
  industrial: 612,
  coal: 745,
  waterPump: 2,
  tileMask: 0x03ff,
  powerBit: 0x8000,
  zoneBit: 0x0400,
  waterLow: 2,
  waterHigh: 20,
  micropolis: true,
};

const clamp = (value: number, min = -100, max = 100) => Math.max(min, Math.min(max, Math.round(value)));
const baseTile = (value: number, tiles: UtilityTileSet) => value & (tiles.tileMask ?? 0xffff);

function isWaterTile(value: number, tiles: UtilityTileSet) {
  const base = baseTile(value, tiles);
  return tiles.micropolis
    ? base >= (tiles.waterLow ?? 2) && base <= (tiles.waterHigh ?? 20)
    : base === tiles.waterPump;
}

export function isZoneTile(value: number, kind: 'residential' | 'commercial' | 'industrial', tiles: UtilityTileSet) {
  if (!tiles.micropolis) return value === tiles[kind];
  const base = baseTile(value, tiles);
  const ranges = {
    residential: [240, 404],
    commercial: [423, 609],
    industrial: [612, 692],
  } as const;
  const [low, high] = ranges[kind];
  return (value & (tiles.zoneBit ?? 0x0400)) !== 0 && base >= low && base <= high;
}

export function isCoveredByUtility(mapData: Uint16Array, width: number, height: number, x: number, y: number, tile: number, radius: number, tiles?: UtilityTileSet) {
  const utilityTiles = tiles ?? { empty: 0, residential: 0, commercial: 0, industrial: 0, coal: tile, waterPump: tile };
  for (let dx = -radius; dx <= radius; dx += 1) {
    for (let dy = -radius; dy <= radius; dy += 1) {
      if (Math.abs(dx) + Math.abs(dy) > radius) continue;
      const utilityX = x + dx;
      const utilityY = y + dy;
      if (utilityX < 0 || utilityY < 0 || utilityX >= width || utilityY >= height) continue;
      const value = mapData[utilityX * height + utilityY] ?? utilityTiles.empty;
      if (utilityTiles.micropolis ? isWaterTile(value, utilityTiles) : value === tile) return true;
    }
  }
  return false;
}

function isPoweredRealTile(value: number, tiles: UtilityTileSet) {
  return (value & (tiles.powerBit ?? 0x8000)) !== 0;
}

export function calculateCityUtilityStats(mapData: Uint16Array, width: number, height: number, tiles: UtilityTileSet, month = 0, networkState?: NetworkState): CityUtilityStats {
  let zones = 0;
  let powered = 0;
  let watered = 0;
  let residential = 0;
  let commercial = 0;
  let industrial = 0;
  let pollution = 0;
  // Snapshot-local only: WASM views and NetworkState sets can mutate in place.
  let powerNetworkCells: ReadonlySet<string> | undefined;
  let waterNetworkCells: ReadonlySet<string> | undefined;
  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) {
      const value = mapData[x * height + y] ?? tiles.empty;
      const residentialZone = isZoneTile(value, 'residential', tiles);
      const commercialZone = isZoneTile(value, 'commercial', tiles);
      const industrialZone = isZoneTile(value, 'industrial', tiles);
      if (!residentialZone && !commercialZone && !industrialZone) continue;
      zones += 1;
      if (residentialZone) residential += 1;
      if (commercialZone) commercial += 1;
      if (industrialZone) { industrial += 1; pollution += 1; }
      if (networkState) {
        if (!tiles.micropolis) powerNetworkCells ??= getNetworkCells(mapData, width, height, 'power', tiles, networkState);
        waterNetworkCells ??= getNetworkCells(mapData, width, height, 'water', tiles, networkState);
      }
      if (tiles.micropolis ? isPoweredRealTile(value, tiles) : networkState ? isBuildingConnected(mapData, width, height, x, y, 'power', tiles, networkState, powerNetworkCells) : isCoveredByUtility(mapData, width, height, x, y, tiles.coal, 22, tiles)) powered += 1;
      if (networkState ? isBuildingConnected(mapData, width, height, x, y, 'water', tiles, networkState, waterNetworkCells) : isCoveredByUtility(mapData, width, height, x, y, tiles.waterPump, 18, tiles)) watered += 1;
    }
  }
  const powerCoverage = zones === 0 ? 0 : Math.round((powered / zones) * 100);
  const waterCoverage = zones === 0 ? 0 : Math.round((watered / zones) * 100);
  const seasonalGrowth = (month % 12) * 1.5;
  return {
    powerCoverage,
    waterCoverage,
    residentialDemand: clamp(24 + powerCoverage * .34 + waterCoverage * .32 + seasonalGrowth - residential * .55),
    commercialDemand: clamp(18 + powerCoverage * .28 + waterCoverage * .2 + residential * .3 + seasonalGrowth - commercial * .7),
    industrialDemand: clamp(26 + powerCoverage * .4 + seasonalGrowth - pollution * .55 - industrial * .8),
  };
}
