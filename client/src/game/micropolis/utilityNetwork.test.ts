import { describe, expect, it } from 'vitest';
import { FALLBACK_TILE } from './micropolisBridge';
import { REAL_MICROPOLIS_TILES, type UtilityTileSet } from './cityUtilityModel';
import { getNetworkCells, getNetworkStatusLabel, isBuildingConnected, type NetworkKind, type NetworkState } from './utilityNetwork';

// Keep the pre-optimization algorithm as an independent semantic oracle.
function originalNetworkCells(map: Uint16Array, width: number, height: number, network: NetworkKind, tiles: UtilityTileSet, state: NetworkState) {
  const key = (x: number, y: number) => `${x},${y}`;
  const neighbors = (x: number, y: number) => [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
  const sources = new Set<string>();
  const roads = new Set<string>();
  const lines = network === 'power' ? state.powerLines : state.waterPipes;
  for (let x = 0; x < width; x += 1) for (let y = 0; y < height; y += 1) {
    const value = map[x * height + y] ?? tiles.empty;
    const cell = key(x, y);
    if (value === tiles.coal && network === 'power') sources.add(cell);
    if (value === tiles.waterPump && network === 'water') sources.add(cell);
    if (value === 64 || value === 1009 || value === 1010) roads.add(cell);
  }
  const reached = new Set<string>();
  const queue = Array.from(sources);
  while (queue.length) {
    const current = queue.shift()!;
    if (reached.has(current)) continue;
    const [x, y] = current.split(',').map(Number);
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    if (!sources.has(current) && !roads.has(current) && !lines.has(current)) continue;
    reached.add(current);
    for (const [nx, ny] of neighbors(x, y)) {
      const next = key(nx, ny);
      if (!reached.has(next)) queue.push(next);
    }
  }
  return reached;
}

function originalConnected(map: Uint16Array, width: number, height: number, x: number, y: number, network: NetworkKind, tiles: UtilityTileSet, state: NetworkState) {
  const cells = originalNetworkCells(map, width, height, network, tiles, state);
  return [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].some(([nx, ny]) => cells.has(`${nx},${ny}`)) || cells.has(`${x},${y}`);
}

describe('utility network connectivity', () => {
  it('connects a building only through a continuous road and matching line network', () => {
    const width = 8;
    const height = 8;
    const map = new Uint16Array(width * height);
    const put = (x: number, y: number, value: number) => { map[x * height + y] = value; };
    put(1, 1, FALLBACK_TILE.coal);
    put(1, 2, FALLBACK_TILE.road);
    put(1, 3, FALLBACK_TILE.residential);
    const state: NetworkState = { powerLines: new Set(['1,2']), waterPipes: new Set(['1,2']) };
    expect(isBuildingConnected(map, width, height, 1, 3, 'power', FALLBACK_TILE, state)).toBe(true);
    expect(isBuildingConnected(map, width, height, 1, 3, 'water', FALLBACK_TILE, state)).toBe(false);
    expect(getNetworkStatusLabel(true, false)).toContain('缺水');
  });

  it.each([FALLBACK_TILE, REAL_MICROPOLIS_TILES])('matches original per-item queries for a batch, including loops, boundaries and disconnected cells ($micropolis)', (tiles) => {
    const width = 12;
    const height = 10;
    const map = new Uint16Array(width * height);
    const state: NetworkState = { powerLines: new Set(), waterPipes: new Set() };
    // Deterministic mixed roads/overlaid conduits; two networks share some cells.
    for (let x = 0; x < width; x += 1) for (let y = 0; y < height; y += 1) {
      const n = (x * 17 + y * 13) % 11;
      if (n < 3) map[x * height + y] = [64, 1009, 1010][n];
      if (n % 2 === 0) state.powerLines.add(`${x},${y}`);
      if (n % 3 === 0) state.waterPipes.add(`${x},${y}`);
    }
    map[0] = tiles.coal;
    map[height + 1] = tiles.waterPump;
    map[(width - 1) * height + height - 1] = tiles.coal;
    map[(width - 2) * height + height - 2] = tiles.waterPump;
    for (let x = 2; x <= 5; x += 1) for (let y = 2; y <= 5; y += 1) map[x * height + y] = 64;
    state.powerLines.add('-1,0');
    state.waterPipes.add(`${width},${height - 1}`);
    for (const network of ['power', 'water'] as const) {
      const batch: ReadonlySet<string> = getNetworkCells(map, width, height, network, tiles, state);
      expect(batch).toEqual(originalNetworkCells(map, width, height, network, tiles, state));
      for (let x = -1; x <= width; x += 1) for (let y = -1; y <= height; y += 1) {
        const original = originalConnected(map, width, height, x, y, network, tiles, state);
        expect(isBuildingConnected(map, width, height, x, y, network, tiles, state, batch)).toBe(original);
        expect(isBuildingConnected(map, width, height, x, y, network, tiles, state)).toBe(original);
      }
    }
  });

  it('honors an explicitly supplied empty network instead of recomputing it', () => {
    const map = new Uint16Array(4 * 4);
    map[1 * 4 + 1] = FALLBACK_TILE.coal;
    const state: NetworkState = { powerLines: new Set(), waterPipes: new Set() };
    expect(isBuildingConnected(map, 4, 4, 1, 2, 'power', FALLBACK_TILE, state)).toBe(true);
    expect(isBuildingConnected(map, 4, 4, 1, 2, 'power', FALLBACK_TILE, state, new Set())).toBe(false);
  });

  it('recomputes after in-place map and conduit changes, without sharing across maps', () => {
    const map = new Uint16Array(6 * 6);
    map[1 * 6 + 1] = FALLBACK_TILE.waterPump;
    const state: NetworkState = { powerLines: new Set(), waterPipes: new Set(['1,2', '1,3']) };
    const cells = getNetworkCells(map, 6, 6, 'water', FALLBACK_TILE, state);
    expect(isBuildingConnected(map, 6, 6, 1, 4, 'water', FALLBACK_TILE, state, cells)).toBe(true);
    state.waterPipes.delete('1,2');
    expect(isBuildingConnected(map, 6, 6, 1, 4, 'water', FALLBACK_TILE, state)).toBe(false);
    state.waterPipes.add('1,2');
    map[1 * 6 + 1] = 0;
    expect(getNetworkCells(map, 6, 6, 'water', FALLBACK_TILE, state).size).toBe(0);
    map[1 * 6 + 1] = FALLBACK_TILE.waterPump;
    expect(isBuildingConnected(map, 6, 6, 1, 4, 'water', FALLBACK_TILE, state)).toBe(true);
    expect(getNetworkCells(new Uint16Array(6 * 6), 6, 6, 'water', FALLBACK_TILE, state).size).toBe(0);
  });
});
