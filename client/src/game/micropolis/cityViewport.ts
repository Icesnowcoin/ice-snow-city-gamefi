export const CITY_TILE_SIZE = 16;
export const DEFAULT_CITY_ZOOM = 1.25;
export const MIN_CITY_ZOOM = 0.75;
export const MAX_CITY_ZOOM = 3;
export type CityViewport = { x: number; y: number; zoom: number };
export type CityMapSize = { width: number; height: number };
export type CityCanvasBounds = CityMapSize & { left: number; top: number };

export function clampCityViewport(view: CityViewport, map: CityMapSize, canvas: CityMapSize): CityViewport {
  const zoom = Math.max(MIN_CITY_ZOOM, Math.min(MAX_CITY_ZOOM, Number.isFinite(view.zoom) ? view.zoom : DEFAULT_CITY_ZOOM));
  const clampAxis = (center: number, size: number, pixels: number) => {
    const halfVisible = Math.min(size / 2, Math.max(0, pixels) / (2 * CITY_TILE_SIZE * zoom));
    return Math.max(halfVisible, Math.min(size - halfVisible, Number.isFinite(center) ? center : size / 2));
  };
  return { x: clampAxis(view.x, map.width, canvas.width), y: clampAxis(view.y, map.height, canvas.height), zoom };
}

export function cityTileAtPoint(view: CityViewport, bounds: CityCanvasBounds, map: CityMapSize, clientX: number, clientY: number) {
  if (clientX < bounds.left || clientY < bounds.top || clientX >= bounds.left + bounds.width || clientY >= bounds.top + bounds.height) return null;
  const x = Math.floor(view.x + (clientX - bounds.left - bounds.width / 2) / (CITY_TILE_SIZE * view.zoom));
  const y = Math.floor(view.y + (clientY - bounds.top - bounds.height / 2) / (CITY_TILE_SIZE * view.zoom));
  return x >= 0 && y >= 0 && x < map.width && y < map.height ? { x, y } : null;
}
