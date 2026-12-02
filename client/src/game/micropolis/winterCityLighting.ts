import {
  collectWinterBuildings,
  type WinterBounds,
  type WinterCitySession,
} from './winterCityRenderer';
import { getWinterArtImage } from './winterCityArtAssets';
import { winterBuildingArt, winterHouseArt, type WinterArtPlacement } from './winterArtLayout';

export type WinterWindowLight = { x: number; y: number; width: number; height: number };

const POWER_BIT = 0x8000;
const TILE_PIXELS = 16;
// buildingBox arguments in winterCityRenderer, excluding the palette/pitched roof.
type WindowBox = [x: number, y: number, width: number, depth: number, height: number, floors?: number];
type WindowClip = { bottom?: number; right?: number; skipFirst?: boolean };

/** Match buildingBox's front-wall glass panes, not the roof or tile corners. */
function appendWindows(lights: WinterWindowLight[], originX: number, originY: number, box: WindowBox, clip: WindowClip = {}): void {
  const [x, y, width, depth, height, floors = 1] = box;
  const front = y + depth;
  for (let row = 0; row < floors; row++) {
    const yy = front - height + 1.7 + row * Math.max(2.6, (height - 2.7) / floors);
    const paneHeight = Math.min(1.65, (clip.bottom ?? front) - yy);
    if (paneHeight <= 0) continue;
    for (let xx = x + 2.7 + 2.1 + (clip.skipFirst ? 4.3 : 0); xx < x + width + 2.7 - 2; xx += 4.3) {
      const paneWidth = Math.min(1.65, (clip.right ?? Infinity) - xx);
      if (paneWidth <= 0) continue;
      lights.push({
        x: originX + xx / TILE_PIXELS,
        y: originY + yy / TILE_PIXELS,
        width: paneWidth / TILE_PIXELS,
        height: paneHeight / TILE_PIXELS,
      });
    }
  }
}

/**
 * Pure read view of powered, intact native buildings. Bounds select centre tiles,
 * just like collectWinterBuildings; callers may pass winterVisibleBounds's halo.
 * At most 24 panes per developed building; no simulation, map writes or snapshots.
 */
export function collectWinterWindowLights(session: WinterCitySession, bounds?: WinterBounds): WinterWindowLight[] {
  if (session.fallback) return [];
  const lights: WinterWindowLight[] = [];
  const buildings = collectWinterBuildings(session.mapData, session.width, session.height, bounds);
  for (const building of buildings) {
    if (!building.custom || !(session.mapData[building.centerX * session.height + building.centerY] & POWER_BIT)) continue;
    if (building.stage === 0) {
      // Only actual HOUSE 249–260 inside an intact FREEZ. A house's own flags do
      // not indicate power; its ZONEBIT centre is the native power authority.
      for (const house of building.houses) {
        const art = winterHouseArt(house.tile);
        if (art && getWinterArtImage(art.asset)) continue;
        // houseSprite is blitted at (-3,-10); its door covers the first pane.
        appendWindows(lights, house.x - 3 / TILE_PIXELS, house.y - 10 / TILE_PIXELS,
          [4, 15, 9 + house.tile % 2, 7, 4.1], { skipFirst: true });
      }
      continue;
    }
    const art = winterBuildingArt(building);
    if (art.length && art.every(item => getWinterArtImage(item.asset))) continue;
    // buildingSprite's padding/translation cancel, so boxes are footprint-local.
    const add = (box: WindowBox, clip?: WindowClip) => appendWindows(lights, building.x, building.y, box, clip);
    const stage = building.stage;
    switch (building.kind) {
      case 'residential':
        if (stage <= 2) {
          add([6, 12, 13, 12, 5 + stage]);
          add([26, 22, 12, 13, 5 + stage]);
        } else {
          add([7, 11, 29, 11, stage === 3 ? 10 : 14, stage === 3 ? 2 : 3]);
          add([12, 32, 22, 7, 7]);
        }
        break;
      case 'commercial':
        // Awning/storefront are painted over the lowest standard panes at y=29.
        add([8, 13, 27, 20, 4.8 + stage * 3, Math.min(4, stage)], { bottom: 29 });
        break;
      case 'industrial':
        // The warehouse door obscures glass from x=28 onward.
        add([6, 14, 29, 22, 5.8 + stage * .6], { right: 28 });
        break;
      case 'coal':
        add([6, 24, 32, 24, 10, 2]);
        add([40, 31, 13, 18, 6]);
        break;
      case 'nuclear':
        add([6, 32, 24, 20, 7]);
        break;
      case 'fire':
      case 'police':
        // The facade stripe starts at y=27.5, below the visible upper glass.
        add([6, 14, 30, 20, 9], { bottom: 27.5 });
        break;
      // Unsupported native specials are atlas-backed, never invented lights.
      default:
        break;
    }
  }
  return lights;
}

export type WinterArtLight = WinterWindowLight & { image: HTMLImageElement };

/** Exact same-pixel glass masks, not old procedural rectangles over new roofs. */
export function collectWinterArtLights(session: WinterCitySession, bounds?: WinterBounds): WinterArtLight[] {
  if (session.fallback) return [];
  const lights: WinterArtLight[] = [];
  const append = (x: number, y: number, art: WinterArtPlacement) => {
    const image = getWinterArtImage(art.asset, 'lights');
    if (getWinterArtImage(art.asset) && image) lights.push({ image, x: x + art.left / 16, y: y + art.top / 16, width: art.width / 16, height: art.height / 16 });
  };
  for (const building of collectWinterBuildings(session.mapData, session.width, session.height, bounds)) {
    if (!building.custom || !(session.mapData[building.centerX * session.height + building.centerY] & POWER_BIT)) continue;
    if (building.stage === 0) {
      for (const house of building.houses) {
        const art = winterHouseArt(house.tile);
        if (art) append(house.x, house.y, art);
      }
    } else {
      const art = winterBuildingArt(building);
      if (art.every(item => getWinterArtImage(item.asset))) art.forEach(item => append(building.x, building.y, item));
    }
  }
  return lights;
}
