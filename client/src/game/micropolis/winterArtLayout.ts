import type { WinterBuilding } from './winterCityRenderer';

export type WinterArtId = 'cottage' | 'apartment' | 'store' | 'factory';
export type WinterArtPlacement = { asset: WinterArtId; left: number; top: number; width: number; height: number };

/** Coordinates in original 16px grid units, never a change to the map projection. */
export function winterHouseArt(tile: number): WinterArtPlacement | null {
  const native = tile & 0x03ff;
  if (native < 249 || native > 260) return null;
  return { asset: 'cottage', left: -2, top: -14, width: 20, height: 30 };
}

/** Only an intact developed zone can receive a complete building sprite. */
export function winterBuildingArt(building: WinterBuilding): WinterArtPlacement[] {
  if (!building.custom || building.stage <= 0) return [];
  if (building.kind === 'residential') {
    if (building.stage <= 2) return [
      { asset: 'cottage', left: 3, top: -5, width: 23, height: 35 },
      { asset: 'cottage', left: 23, top: 4, width: 23, height: 35 },
    ];
    return [{ asset: 'apartment', left: 2, top: building.stage === 3 ? -13 : -19, width: 44, height: building.stage === 3 ? 53 : 59 }];
  }
  if (building.kind === 'commercial') return [{
    asset: building.stage <= 2 ? 'store' : 'apartment', left: 2,
    top: building.stage <= 2 ? -7 : -13 - building.stage * 2,
    width: 44, height: building.stage <= 2 ? 47 : 53 + building.stage * 2,
  }];
  if (building.kind === 'industrial') return [{ asset: 'factory', left: -1, top: -2 - building.stage, width: 50, height: 43 + building.stage }];
  // A brick factory does not stand in for a power station, hospital or airport.
  return [];
}
