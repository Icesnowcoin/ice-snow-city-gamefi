import { describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { cleanupObsoleteMicropolisCaches, createFallbackSession, FALLBACK_TILE, MICROPOLIS_CACHE_NAME, MICROPOLIS_CACHE_VERSION, MICROPOLIS_HARD_TIMEOUTS, MICROPOLIS_TOOLS, MicropolisInitializationError, sha256Hex, validateMicropolisAssetManifest, validateMicropolisBrowserAssets, withMicropolisHardTimeout } from './micropolisBridge';

describe('MicropolisCore construction tools', () => {
  it('uses bounded hard-timeout budgets for every startup stage', () => {
    expect(MICROPOLIS_HARD_TIMEOUTS).toEqual({
      manifest: 10_000,
      asset: 10_000,
      module: 15_000,
      city: 8_000,
      restore: 8_000,
    });
  });

  it('rejects a stalled promise with a stage-specific blocking error', async () => {
    const stalled = new Promise<void>(() => undefined);
    await expect(withMicropolisHardTimeout(stalled, 10, 'test-stage')).rejects.toThrow(/test-stage.*10ms/);
  });

  it('clears the hard-timeout after a successful stage', async () => {
    await expect(withMicropolisHardTimeout(Promise.resolve('ready'), 100, 'test-success')).resolves.toBe('ready');
  });

  it('uses a versioned cache name so engine releases cannot reuse stale assets', () => {
    expect(MICROPOLIS_CACHE_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}-\d+$/);
    expect(MICROPOLIS_CACHE_NAME).toBe(`ice-snow-city-micropolis-${MICROPOLIS_CACHE_VERSION}`);
  });

  it('deletes obsolete Micropolis cache versions but preserves the active one', async () => {
    const originalCaches = (globalThis as any).caches;
    const deleted: string[] = [];
    (globalThis as any).caches = {
      keys: async () => [
        MICROPOLIS_CACHE_NAME,
        'ice-snow-city-micropolis-2026-10-15-1',
        'unrelated-cache',
      ],
      delete: async (name: string) => { deleted.push(name); return true; },
    };
    try {
      await expect(cleanupObsoleteMicropolisCaches()).resolves.toEqual(['ice-snow-city-micropolis-2026-10-15-1']);
      expect(deleted).toEqual(['ice-snow-city-micropolis-2026-10-15-1']);
    } finally {
      (globalThis as any).caches = originalCaches;
    }
  });

  it('represents initialization failures as explicit blocking errors', () => {
    const error = new MicropolisInitializationError('map-view', new Error('memory access out of bounds'));
    expect(error.name).toBe('MicropolisInitializationError');
    expect(error.stage).toBe('map-view');
    expect(error.message).toContain('memory access out of bounds');
  });

  it('rejects a manifest with a mismatched release version', () => {
    expect(() => validateMicropolisAssetManifest({
      schemaVersion: 1,
      releaseVersion: 'old-release',
      assets: {
        'micropolisengine.wasm': { bytes: 8, sha256: '93a44bbb96c751218e4c00d479e4c14358122a389acca16205b1e4d0dc5f9476' },
        'micropolisengine.data': { bytes: 3, sha256: '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81' },
      },
    })).toThrow(/版本不匹配/);
  });

  it('loads valid WASM and data bytes from Cache API without requiring network', async () => {
    const wasm = Uint8Array.from([0, 97, 115, 109, 1, 0, 0, 0]).buffer;
    const data = Uint8Array.from([1, 2, 3]).buffer;
    const assets = new Map<string, ArrayBuffer>([
      ['/micropolis/micropolisengine.wasm', wasm],
      ['/micropolis/micropolisengine.data', data],
    ]);
    const originalWindow = (globalThis as any).window;
    const originalCaches = (globalThis as any).caches;
    const originalFetch = globalThis.fetch;
    (globalThis as any).window = globalThis;
    vi.stubGlobal('crypto', webcrypto);
    expect(await sha256Hex(wasm)).toBe('93a44bbb96c751218e4c00d479e4c14358122a389acca16205b1e4d0dc5f9476');
    (globalThis as any).caches = {
      open: async (name: string) => {
        expect(name).toBe(MICROPOLIS_CACHE_NAME);
        return {
          match: async (url: string) => {
            const bytes = assets.get(url);
            return bytes ? { ok: true, arrayBuffer: async () => bytes } : undefined;
          },
          delete: async () => true,
          put: async () => undefined,
        };
      },
    };
    let networkCalls = 0;
    (globalThis as any).fetch = async (url: string) => {
      if (url === '/micropolis/manifest.json') return { ok: true, json: async () => ({
        schemaVersion: 1,
        releaseVersion: MICROPOLIS_CACHE_VERSION,
        assets: {
          'micropolisengine.wasm': { bytes: 8, sha256: '93a44bbb96c751218e4c00d479e4c14358122a389acca16205b1e4d0dc5f9476' },
          'micropolisengine.data': { bytes: 3, sha256: '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81' },
        },
      }) };
      networkCalls += 1;
      throw new Error('asset network should not be used');
    };
    try {
      await expect(validateMicropolisBrowserAssets()).resolves.toMatchObject({ wasmBytes: 8, dataBytes: 3, source: 'cache' });
      expect(networkCalls).toBe(0); // manifest is mocked; WASM/data must come from Cache API.
    } finally {
      (globalThis as any).window = originalWindow;
      (globalThis as any).caches = originalCaches;
      globalThis.fetch = originalFetch;
      vi.unstubAllGlobals();
    }
  });

  it('deletes corrupted cache entries and reloads verified bytes from the network', async () => {
    const wasm = Uint8Array.from([0, 97, 115, 109, 1, 0, 0, 0]).buffer;
    const data = Uint8Array.from([1, 2, 3]).buffer;
    const corrupted = Uint8Array.from([9, 8, 7]).buffer;
    const deleted: string[] = [];
    const originalWindow = (globalThis as any).window;
    const originalCaches = (globalThis as any).caches;
    const originalFetch = globalThis.fetch;
    (globalThis as any).window = globalThis;
    vi.stubGlobal('crypto', webcrypto);
    const cleared = new Set<string>();
    (globalThis as any).caches = {
      open: async () => ({
        match: async (url: string) => {
          if (cleared.has(url)) return undefined;
          return { ok: true, arrayBuffer: async () => corrupted };
        },
        delete: async (url: string) => { deleted.push(url); cleared.add(url); return true; },
        put: async () => undefined,
      }),
      keys: async () => [MICROPOLIS_CACHE_NAME],
      delete: async () => true,
    };
    const networkUrls: string[] = [];
    (globalThis as any).fetch = async (url: string) => {
      if (url === '/micropolis/manifest.json') return { ok: true, json: async () => ({
        schemaVersion: 1,
        releaseVersion: MICROPOLIS_CACHE_VERSION,
        assets: {
          'micropolisengine.wasm': { bytes: 8, sha256: '93a44bbb96c751218e4c00d479e4c14358122a389acca16205b1e4d0dc5f9476' },
          'micropolisengine.data': { bytes: 3, sha256: '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81' },
        },
      }) };
      networkUrls.push(url);
      const bytes = url.endsWith('.wasm') ? wasm : data;
      return { ok: true, arrayBuffer: async () => bytes };
    };
    try {
      await expect(validateMicropolisBrowserAssets()).resolves.toMatchObject({ source: 'network', wasmBytes: 8, dataBytes: 3 });
      expect(new Set(deleted)).toEqual(new Set(['/micropolis/micropolisengine.wasm', '/micropolis/micropolisengine.data']));
      expect(networkUrls).toHaveLength(2);
      expect(new Set(networkUrls)).toEqual(new Set(['/micropolis/micropolisengine.wasm', '/micropolis/micropolisengine.data']));
    } finally {
      (globalThis as any).window = originalWindow;
      (globalThis as any).caches = originalCaches;
      globalThis.fetch = originalFetch;
      vi.unstubAllGlobals();
    }
  });

  it('exposes the mobile construction set with stable costs', () => {
    expect(MICROPOLIS_TOOLS).toEqual([
      { id: 'road', label: '道路', cost: 10 },
      { id: 'residential', label: '住宅区', cost: 100 },
      { id: 'commercial', label: '商业区', cost: 100 },
      { id: 'industrial', label: '工业区', cost: 100 },
      { id: 'park', label: '公园', cost: 10 },
      { id: 'police', label: '警察局', cost: 500 },
      { id: 'fire', label: '消防局', cost: 500 },
      { id: 'coal', label: '燃煤电厂', cost: 3000 },
      { id: 'waterPump', label: '水源（辅助）', cost: 1200 },
      { id: 'powerLine', label: '电网', cost: 5 },
      { id: 'waterPipe', label: '水管（辅助）', cost: 25 },
      { id: 'bulldoze', label: '推土机', cost: 1 },
    ]);
  });

  it('keeps every tool selectable and priced as a non-negative integer', () => {
    expect(new Set(MICROPOLIS_TOOLS.map((tool) => tool.id)).size).toBe(MICROPOLIS_TOOLS.length);
    expect(MICROPOLIS_TOOLS.every((tool) => Number.isInteger(tool.cost) && tool.cost >= 0)).toBe(true);
  });

  it('keeps the city playable when the WASM runtime is unavailable', () => {
    const session = createFallbackSession('test: wasm unavailable');
    expect(session.fallback).toBe(true);
    expect(session.snapshot().population).toBeGreaterThan(0);
    const before = session.snapshot().funds;
    const result = session.applyTool('road', 60, 30);
    expect(result.ok).toBe(true);
    expect(session.mapData[60 * session.height + 30]).toBe(FALLBACK_TILE.road);
    expect(session.snapshot().funds).toBe(before - 10);
    const beforeTick = session.snapshot().funds;
    session.tick();
    expect(session.snapshot().funds).toBeGreaterThanOrEqual(beforeTick);
    session.dispose();
  });

  it('requires both connected networks before fallback buildings generate city income', () => {
    const session = createFallbackSession('test: utility networks');
    const before = session.snapshot().funds;
    session.tick();
    expect(session.snapshot().funds).toBe(before);
    session.applyTool('coal', 55, 49);
    session.applyTool('waterPump', 55, 48);
    session.applyTool('residential', 54, 49);
    const beforeLegacyWires = session.snapshot().funds;
    session.applyTool('powerLine', 55, 49);
    session.applyTool('powerLine', 55, 48);
    expect(session.snapshot().funds).toBe(beforeLegacyWires - 50);
    expect(session.mapData[55 * session.height + 49]).toBe(FALLBACK_TILE.coal);
    session.applyTool('waterPipe', 55, 49);
    session.applyTool('waterPipe', 55, 48);
    expect(session.snapshot().powerCoverage).toBeGreaterThan(0);
    expect(session.snapshot().waterCoverage).toBeGreaterThan(0);
    const connectedFunds = session.snapshot().funds;
    session.tick();
    expect(session.snapshot().funds).toBeGreaterThan(connectedFunds);
    session.dispose();
  });
});
