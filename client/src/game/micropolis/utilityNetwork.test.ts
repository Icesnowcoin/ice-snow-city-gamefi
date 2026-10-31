import { describe, expect, it } from 'vitest';
import { FALLBACK_TILE } from './micropolisBridge';
import { getNetworkStatusLabel, isBuildingConnected, type NetworkState } from './utilityNetwork';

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
});
