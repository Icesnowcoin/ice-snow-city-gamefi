import type { UtilityTileSet } from './cityUtilityModel';

export type NetworkKind = 'power' | 'water';
export type NetworkState = { powerLines: Set<string>; waterPipes: Set<string> };

const key = (x: number, y: number) => `${x},${y}`;
const neighbors = (x: number, y: number) => [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const;

function floodNetwork(
  mapData: Uint16Array,
  width: number,
  height: number,
  sources: ReadonlySet<string>,
  conduits: ReadonlySet<string>,
  extraConduits: ReadonlySet<string>,
) {
  const reached = new Set<string>();
  const queue = Array.from(sources);
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head]!;
    if (reached.has(current)) continue;
    const [x, y] = current.split(',').map(Number);
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    if (!sources.has(current) && !conduits.has(current) && !extraConduits.has(current)) continue;
    reached.add(current);
    for (const [nx, ny] of neighbors(x, y)) {
      const next = key(nx, ny);
      if (!reached.has(next)) queue.push(next);
    }
  }
  return reached;
}

export function getNetworkCells(
  mapData: Uint16Array,
  width: number,
  height: number,
  network: NetworkKind,
  tiles: UtilityTileSet,
  state: NetworkState,
) {
  const sources = new Set<string>();
  const roads = new Set<string>();
  const lines = network === 'power' ? state.powerLines : state.waterPipes;
  for (let x = 0; x < width; x += 1) for (let y = 0; y < height; y += 1) {
    const value = mapData[x * height + y] ?? tiles.empty;
    const cell = key(x, y);
    if (value === tiles.coal && network === 'power') sources.add(cell);
    if (value === tiles.waterPump && network === 'water') sources.add(cell);
    if (value === 64 || value === 1009 || value === 1010) roads.add(cell);
  }
  return floodNetwork(mapData, width, height, sources, roads, lines);
}

export function isBuildingConnected(
  mapData: Uint16Array,
  width: number,
  height: number,
  x: number,
  y: number,
  network: NetworkKind,
  tiles: UtilityTileSet,
  state: NetworkState,
  precomputedNetworkCells?: ReadonlySet<string>,
) {
  const networkCells = precomputedNetworkCells ?? getNetworkCells(mapData, width, height, network, tiles, state);
  return neighbors(x, y).some(([nx, ny]) => networkCells.has(key(nx, ny))) || networkCells.has(key(x, y));
}

export function getNetworkStatusLabel(powered: boolean, watered: boolean) {
  if (powered && watered) return '水电已接通 · 正常运行';
  if (powered) return '缺水 · 等待水管接通';
  if (watered) return '缺电 · 等待电网接通';
  return '未接入水电 · 暂停运行';
}
