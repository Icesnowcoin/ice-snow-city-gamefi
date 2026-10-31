import type { MicropolisCitySave } from './micropolisCitySave';

export const MICROPOLIS_SAVE_KEY = 'ice-snow-city:micropolis:autosave:v1';
const DB_NAME = 'ice-snow-city';
const STORE_NAME = 'city-saves';

function localStorageAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function saveToLocalStorage(serialized: string): void {
  if (!localStorageAvailable()) throw new Error('浏览器本地存储不可用');
  window.localStorage.setItem(MICROPOLIS_SAVE_KEY, serialized);
}

function loadFromLocalStorage(): string | null {
  if (!localStorageAvailable()) return null;
  return window.localStorage.getItem(MICROPOLIS_SAVE_KEY);
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB 不可用'));
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB 打开失败'));
  });
}

async function putIndexedDb(serialized: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).put(serialized, MICROPOLIS_SAVE_KEY);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB 写入失败'));
  });
  db.close();
}

async function getIndexedDb(): Promise<string | null> {
  const db = await openDatabase();
  const value = await new Promise<string | null>((resolve, reject) => {
    const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(MICROPOLIS_SAVE_KEY);
    request.onsuccess = () => resolve(typeof request.result === 'string' ? request.result : null);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB 读取失败'));
  });
  db.close();
  return value;
}

export type PersistenceBackend = 'indexeddb' | 'localStorage';

export async function persistSerializedMicropolisCity(serialized: string): Promise<PersistenceBackend> {
  const save = JSON.parse(serialized) as MicropolisCitySave;
  if (save.version !== 1 || !Number.isInteger(save.width) || !Number.isInteger(save.height) || typeof save.mapData !== 'string' || typeof save.mopData !== 'string') throw new Error('无效的 Micropolis 城市存档');
  return persistMicropolisCity(save);
}

export async function persistMicropolisCity(save: MicropolisCitySave): Promise<PersistenceBackend> {
  const serialized = JSON.stringify(save);
  try {
    await putIndexedDb(serialized);
    return 'indexeddb';
  } catch {
    saveToLocalStorage(serialized);
    return 'localStorage';
  }
}

export async function loadPersistedMicropolisCity(): Promise<{ save: MicropolisCitySave; backend: PersistenceBackend } | null> {
  let serialized: string | null = null;
  try { serialized = await getIndexedDb(); } catch { serialized = loadFromLocalStorage(); }
  if (!serialized) return null;
  try {
    const save = JSON.parse(serialized) as MicropolisCitySave;
    if (save.version !== 1 || !Number.isInteger(save.width) || !Number.isInteger(save.height) || typeof save.mapData !== 'string' || typeof save.mopData !== 'string') return null;
    return { save, backend: typeof indexedDB !== 'undefined' ? 'indexeddb' : 'localStorage' };
  } catch {
    return null;
  }
}

export async function clearPersistedMicropolisCity(): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).delete(MICROPOLIS_SAVE_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB 删除失败'));
    });
    db.close();
  } catch { /* IndexedDB 不可用时继续清理 localStorage */ }
  if (localStorageAvailable()) window.localStorage.removeItem(MICROPOLIS_SAVE_KEY);
}
