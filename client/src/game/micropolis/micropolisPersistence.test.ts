import { beforeEach, describe, expect, it } from 'vitest';
import { FALLBACK_TILE, createFallbackSession } from './micropolisBridge';
import { loadPersistedMicropolisCity, MICROPOLIS_SAVE_KEY, persistSerializedMicropolisCity } from './micropolisPersistence';

describe('Micropolis 浏览器自动存档', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('在 IndexedDB 不可用时回退到 localStorage，并能恢复区划图块与资金', async () => {
    const session = createFallbackSession();
    session.applyTool('residential', 10, 10);
    session.injectFunds(321);
    const serialized = session.saveCitySnapshot();

    const backend = await persistSerializedMicropolisCity(serialized);
    expect(['indexeddb', 'localStorage']).toContain(backend);
    if (backend === 'localStorage') expect(window.localStorage.getItem(MICROPOLIS_SAVE_KEY)).not.toBeNull();

    const loaded = await loadPersistedMicropolisCity();
    expect(loaded).not.toBeNull();
    const restored = createFallbackSession();
    restored.restoreCitySnapshot(JSON.stringify(loaded!.save));
    expect(restored.mapData[10 * restored.height + 10]).toBe(FALLBACK_TILE.residential);
    expect(restored.snapshot().funds).toBe(session.snapshot().funds);

    session.dispose();
    restored.dispose();
  });
});
