import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FALLBACK_TILE, createFallbackSession } from './micropolisBridge';
import { captureMicropolisCity, restoreMicropolisCity, type MicropolisCitySave } from './micropolisCitySave';
import {
  clearPersistedMicropolisCity,
  loadPersistedMicropolisCity,
  MICROPOLIS_SAVE_KEY,
  persistSerializedMicropolisCity,
  saveMicropolisSafetyCopy,
} from './micropolisPersistence';

type TransactionOutcome = 'complete' | 'error' | 'abort' | 'throw';

interface StubRequest<T> {
  result: T;
  error: Error | null;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
}

// Run callbacks after handlers are attached, as real IndexedDB requests do.
function stubIndexedDb(options: {
  value?: unknown;
  readOutcome?: 'success' | 'error' | 'throw';
  writeOutcome?: TransactionOutcome;
  deleteOutcome?: TransactionOutcome;
  transactionThrows?: boolean;
} = {}) {
  const readRequest: StubRequest<unknown> = {
    result: options.value ?? null,
    error: options.readOutcome === 'error' ? new Error('read failed') : null,
    onsuccess: null,
    onerror: null,
  };
  const transaction = {
    error: new Error('transaction failed'),
    oncomplete: null as (() => void) | null,
    onerror: null as (() => void) | null,
    onabort: null as (() => void) | null,
    objectStore: vi.fn(),
  };
  const finishTransaction = (outcome: TransactionOutcome = 'complete') => {
    if (outcome === 'throw') throw new Error('object store operation failed');
    queueMicrotask(() => {
      if (outcome === 'complete') transaction.oncomplete?.();
      else if (outcome === 'error') transaction.onerror?.();
      else transaction.onabort?.();
    });
  };
  const store = {
    get: vi.fn(() => {
      if (options.readOutcome === 'throw') throw new Error('get failed');
      queueMicrotask(() => {
        if (options.readOutcome === 'error') readRequest.onerror?.();
        else readRequest.onsuccess?.();
      });
      return readRequest;
    }),
    put: vi.fn(() => finishTransaction(options.writeOutcome)),
    delete: vi.fn(() => finishTransaction(options.deleteOutcome)),
  };
  transaction.objectStore.mockReturnValue(store);
  const db = {
    transaction: vi.fn(() => {
      if (options.transactionThrows) throw new Error('transaction unavailable');
      return transaction;
    }),
    close: vi.fn(),
  };
  const open = vi.fn(() => {
    const request: StubRequest<typeof db> = {
      result: db,
      error: null,
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => request.onsuccess?.());
    return request;
  });
  vi.stubGlobal('indexedDB', { open } as unknown as IDBFactory);
  return { db, store, open };
}

function createSave(funds: number, savedAtMs?: number): MicropolisCitySave {
  return {
    ...captureMicropolisCity(
      2,
      2,
      new Uint16Array([FALLBACK_TILE.residential, 0, 0, 0]),
      new Uint16Array([0, 1, 0, 0]),
    ),
    funds,
    ...(savedAtMs === undefined ? {} : { savedAtMs }),
  };
}

describe('Micropolis 浏览器自动存档', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal('indexedDB', undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('在 IndexedDB 不可用时回退到 localStorage，并能恢复区划图块与资金', async () => {
    const session = createFallbackSession();
    session.applyTool('residential', 10, 10);
    session.injectFunds(321);
    const serialized = session.saveCitySnapshot();

    const backend = await persistSerializedMicropolisCity(serialized);
    expect(backend).toBe('localStorage');
    expect(window.localStorage.getItem(MICROPOLIS_SAVE_KEY)).not.toBeNull();

    const loaded = await loadPersistedMicropolisCity();
    expect(loaded?.backend).toBe('localStorage');
    const restored = createFallbackSession();
    restored.restoreCitySnapshot(JSON.stringify(loaded!.save));
    expect(restored.mapData[10 * restored.height + 10]).toBe(FALLBACK_TILE.residential);
    expect(restored.snapshot().funds).toBe(session.snapshot().funds);

    session.dispose();
    restored.dispose();
  });

  it.each([
    { idbTime: 100, localTime: 200, backend: 'localStorage', funds: 222 },
    { idbTime: 200, localTime: 100, backend: 'indexeddb', funds: 111 },
    { idbTime: 200, localTime: 200, backend: 'indexeddb', funds: 111 },
  ])('IDB=$idbTime、local=$localTime 时选择 $backend', async ({ idbTime, localTime, backend, funds }) => {
    const primary = createSave(111, idbTime);
    const safety = createSave(222, localTime);
    const { db, store } = stubIndexedDb({ value: JSON.stringify(primary) });
    window.localStorage.setItem(MICROPOLIS_SAVE_KEY, JSON.stringify(safety));

    const loaded = await loadPersistedMicropolisCity();

    expect(loaded).toEqual({ save: backend === 'indexeddb' ? primary : safety, backend });
    expect(loaded?.save.funds).toBe(funds);
    expect(db.transaction).toHaveBeenCalledWith('city-saves', 'readonly');
    expect(store.get).toHaveBeenCalledWith(MICROPOLIS_SAVE_KEY);
    expect(db.close).toHaveBeenCalledTimes(1);
  });

  it.each([
    '{broken JSON',
    'null',
    JSON.stringify({ version: 2, width: 2, height: 2, mapData: 'AAA=', mopData: 'AAA=' }),
    JSON.stringify({ version: 1, width: 2, height: 2, mapData: 'AAA=' }),
  ])('忽略损坏或格式无效的安全副本：%s', async serialized => {
    const primary = createSave(111, 100);
    const { db } = stubIndexedDb({ value: JSON.stringify(primary) });
    window.localStorage.setItem(MICROPOLIS_SAVE_KEY, serialized);

    await expect(loadPersistedMicropolisCity()).resolves.toEqual({ save: primary, backend: 'indexeddb' });
    expect(db.close).toHaveBeenCalledTimes(1);
  });

  it.each(['indexeddb', 'localStorage'] as const)('兼容仅存于 %s 的无时间戳 v1 旧存档', async backend => {
    const legacy = createSave(333);
    if (backend === 'indexeddb') stubIndexedDb({ value: JSON.stringify(legacy) });
    else window.localStorage.setItem(MICROPOLIS_SAVE_KEY, JSON.stringify(legacy));

    await expect(loadPersistedMicropolisCity()).resolves.toEqual({ save: legacy, backend });
    expect(legacy).not.toHaveProperty('savedAtMs');
  });

  it.each([
    { primary: createSave(111), safety: createSave(222, 200), backend: 'localStorage' },
    { primary: createSave(111, 200), safety: createSave(222), backend: 'indexeddb' },
    { primary: createSave(111), safety: createSave(222), backend: 'indexeddb' },
  ])('无时间戳存档按时间 0 比较，双源选择 $backend', async ({ primary, safety, backend }) => {
    stubIndexedDb({ value: JSON.stringify(primary) });
    window.localStorage.setItem(MICROPOLIS_SAVE_KEY, JSON.stringify(safety));

    await expect(loadPersistedMicropolisCity()).resolves.toEqual({
      save: backend === 'indexeddb' ? primary : safety,
      backend,
    });
  });

  it('同步安全副本加上当前时间，覆盖旧时间并可恢复真实地图', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(123456);
    const save = createSave(444, 10);
    const serialized = JSON.stringify(save);

    expect(saveMicropolisSafetyCopy(serialized)).toBeUndefined();
    const stored = JSON.parse(window.localStorage.getItem(MICROPOLIS_SAVE_KEY)!);
    expect(stored).toEqual({ ...save, savedAtMs: 123456 });
    expect(save.savedAtMs).toBe(10);
    const loaded = await loadPersistedMicropolisCity();
    expect(loaded).toEqual({ save: stored, backend: 'localStorage' });

    const mapData = new Uint16Array(4);
    const mopData = new Uint16Array(4);
    restoreMicropolisCity(loaded!.save, 2, 2, mapData, mopData);
    expect(Array.from(mapData)).toEqual([FALLBACK_TILE.residential, 0, 0, 0]);
    expect(Array.from(mopData)).toEqual([0, 1, 0, 0]);
  });

  it('安全副本拒绝无效存档而不覆盖已有副本', () => {
    const previous = JSON.stringify(createSave(111, 100));
    window.localStorage.setItem(MICROPOLIS_SAVE_KEY, previous);

    expect(() => saveMicropolisSafetyCopy('{broken')).toThrow('无效的 Micropolis 城市存档');
    expect(window.localStorage.getItem(MICROPOLIS_SAVE_KEY)).toBe(previous);
  });

  it.each([
    { timestamp: undefined, expected: 123456 },
    { timestamp: 100, expected: 100 },
  ])('IDB 成功写入时补齐而不覆盖时间戳：$timestamp', async ({ timestamp, expected }) => {
    vi.spyOn(Date, 'now').mockReturnValue(123456);
    const save = createSave(111, timestamp);
    const { db, store } = stubIndexedDb();

    await expect(persistSerializedMicropolisCity(JSON.stringify(save))).resolves.toBe('indexeddb');
    expect(store.put).toHaveBeenCalledWith(JSON.stringify({ ...save, savedAtMs: expected }), MICROPOLIS_SAVE_KEY);
    expect(db.close).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(MICROPOLIS_SAVE_KEY)).toBeNull();
  });

  it.each(['abort', 'error', 'throw'] as const)('IDB 写入 %s 后关闭数据库并回退到可恢复的 localStorage', async writeOutcome => {
    vi.spyOn(Date, 'now').mockReturnValue(123456);
    const save = createSave(555);
    const { db } = stubIndexedDb({ writeOutcome });

    await expect(persistSerializedMicropolisCity(JSON.stringify(save))).resolves.toBe('localStorage');
    expect(db.close).toHaveBeenCalledTimes(1);
    expect(JSON.parse(window.localStorage.getItem(MICROPOLIS_SAVE_KEY)!)).toEqual({ ...save, savedAtMs: 123456 });
    await expect(loadPersistedMicropolisCity()).resolves.toEqual({
      save: { ...save, savedAtMs: 123456 },
      backend: 'localStorage',
    });
    expect(db.close).toHaveBeenCalledTimes(2);
  });

  it.each(['error', 'throw'] as const)('IDB 读取 %s 后关闭数据库并恢复安全副本', async readOutcome => {
    const safety = createSave(666, 100);
    const { db } = stubIndexedDb({ readOutcome });
    window.localStorage.setItem(MICROPOLIS_SAVE_KEY, JSON.stringify(safety));

    await expect(loadPersistedMicropolisCity()).resolves.toEqual({ save: safety, backend: 'localStorage' });
    expect(db.close).toHaveBeenCalledTimes(1);
  });

  it.each(['complete', 'error', 'abort', 'throw'] as const)('IDB 删除 %s 后均关闭数据库并清理安全副本', async deleteOutcome => {
    const { db, store } = stubIndexedDb({ deleteOutcome });
    window.localStorage.setItem(MICROPOLIS_SAVE_KEY, JSON.stringify(createSave(111, 100)));

    await expect(clearPersistedMicropolisCity()).resolves.toBeUndefined();
    expect(store.delete).toHaveBeenCalledWith(MICROPOLIS_SAVE_KEY);
    expect(db.close).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(MICROPOLIS_SAVE_KEY)).toBeNull();
  });

  it.each(['read', 'write', 'clear'] as const)('IDB %s 创建事务抛异常后也关闭数据库', async operation => {
    const { db } = stubIndexedDb({ transactionThrows: true });
    if (operation === 'read') await expect(loadPersistedMicropolisCity()).resolves.toBeNull();
    else if (operation === 'write') {
      await expect(persistSerializedMicropolisCity(JSON.stringify(createSave(111)))).resolves.toBe('localStorage');
    } else await expect(clearPersistedMicropolisCity()).resolves.toBeUndefined();

    expect(db.close).toHaveBeenCalledTimes(1);
  });

  it.each(['getter', 'getItem'] as const)('localStorage %s 抛异常不可阻断有效 IDB 恢复', async failure => {
    const primary = createSave(777, 100);
    const { db } = stubIndexedDb({ value: JSON.stringify(primary) });
    const fail = () => { throw new Error('localStorage access denied'); };
    if (failure === 'getter') vi.spyOn(window, 'localStorage', 'get').mockImplementation(fail);
    else vi.spyOn(Storage.prototype, 'getItem').mockImplementation(fail);

    await expect(loadPersistedMicropolisCity()).resolves.toEqual({ save: primary, backend: 'indexeddb' });
    expect(db.close).toHaveBeenCalledTimes(1);
  });

  it('两个存储都无有效存档时返回 null', async () => {
    stubIndexedDb({ value: '{broken' });
    window.localStorage.setItem(MICROPOLIS_SAVE_KEY, '{broken');

    await expect(loadPersistedMicropolisCity()).resolves.toBeNull();
  });
});
