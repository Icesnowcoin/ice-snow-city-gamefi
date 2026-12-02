import initModule from './micropolisengine.js';
import { MICROPOLIS_EMBEDDED_MANIFEST } from './micropolisEmbeddedManifest';
import { calculateCityUtilityStats, REAL_MICROPOLIS_TILES } from './cityUtilityModel';
import { isBuildingConnected, type NetworkState } from './utilityNetwork';
import { captureMicropolisCity, parseMicropolisCity, restoreMicropolisCity } from './micropolisCitySave';

type EngineModule = any;
type EngineCity = any;
type EngineCallback = any;

let modulePromise: Promise<EngineModule> | null = null;
const MICROPOLIS_CACHE_NAMESPACE = 'ice-snow-city-micropolis';
const configuredCacheVersion = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env?.VITE_MICROPOLIS_CACHE_VERSION;
/** Bump this value for every engine/data release; Vite env can override it in CI. */
export const MICROPOLIS_CACHE_VERSION = configuredCacheVersion || '2026-10-18-1';
export const MICROPOLIS_CACHE_NAME = `${MICROPOLIS_CACHE_NAMESPACE}-${MICROPOLIS_CACHE_VERSION}`;
type AssetSource = 'cache' | 'network' | 'mixed';
type CachedMicropolisAssets = { wasm: ArrayBuffer; data: ArrayBuffer; source: AssetSource };
export type MicropolisAssetManifest = {
  schemaVersion: 1;
  releaseVersion: string;
  assets: Record<string, { bytes: number; sha256: string }>;
};
const MICROPOLIS_MANIFEST_URL = '/micropolis/manifest.json';

/** Hard limits: a failed stage must become a visible blocking error, never an infinite blank map. */
export const MICROPOLIS_HARD_TIMEOUTS = {
  manifest: 10_000,
  asset: 10_000,
  module: 15_000,
  city: 8_000,
  restore: 8_000,
} as const;

export function withMicropolisHardTimeout<T>(promise: Promise<T>, timeoutMs: number, stage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = globalThis.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`MicropolisCore 阶段“${stage}”超过 ${timeoutMs}ms，已阻断启动`));
    }, timeoutMs);
    promise.then((value) => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      resolve(value);
    }, (error: unknown) => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      reject(error);
    });
  });
}

async function fetchMicropolisWithTimeout(url: string, init: RequestInit, stage: string): Promise<Response> {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const signal = controller ? { signal: controller.signal } : {};
  try {
    const request = fetch(url, { ...init, ...signal });
    return await withMicropolisHardTimeout(request, stage === 'manifest' ? MICROPOLIS_HARD_TIMEOUTS.manifest : MICROPOLIS_HARD_TIMEOUTS.asset, stage);
  } catch (error) {
    controller?.abort();
    throw error;
  }
}

function bytesToHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (value) => value.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('当前浏览器不支持 Web Crypto SHA-256 校验');
  // Normalize cross-realm ArrayBuffers returned by Cache API, jsdom, or Emscripten.
  return bytesToHex(await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes)));
}

export function validateMicropolisAssetManifest(value: unknown): MicropolisAssetManifest {
  if (!value || typeof value !== 'object') throw new Error('Micropolis 资源 manifest 不是对象');
  const manifest = value as Partial<MicropolisAssetManifest>;
  if (manifest.schemaVersion !== 1 || typeof manifest.releaseVersion !== 'string' || !manifest.assets || typeof manifest.assets !== 'object') {
    throw new Error('Micropolis 资源 manifest 格式无效');
  }
  for (const name of ['micropolisengine.wasm', 'micropolisengine.data']) {
    const entry = manifest.assets[name];
    if (!entry || !Number.isInteger(entry.bytes) || entry.bytes <= 0 || !/^[a-f0-9]{64}$/.test(entry.sha256)) {
      throw new Error(`Micropolis 资源 manifest 缺少有效的 ${name} 校验项`);
    }
  }
  if (manifest.releaseVersion !== MICROPOLIS_CACHE_VERSION) {
    throw new Error(`Micropolis 资源版本不匹配：代码 ${MICROPOLIS_CACHE_VERSION}，manifest ${manifest.releaseVersion}`);
  }
  return manifest as MicropolisAssetManifest;
}

async function loadMicropolisAssetManifest(): Promise<MicropolisAssetManifest> {
  const response = await fetchMicropolisWithTimeout(MICROPOLIS_MANIFEST_URL, { cache: 'no-store' }, 'manifest');
  if (response.status === 429) {
    // Trusted metadata from the SAME JS release, never unvalidated/old cache metadata.
    // WASM/data still MUST match its pinned bytes/hash and pass native initialization.
    return validateMicropolisAssetManifest(MICROPOLIS_EMBEDDED_MANIFEST);
  }
  if (!response.ok) throw new MicropolisResourceHttpError('manifest.json', response);
  return validateMicropolisAssetManifest(await withMicropolisHardTimeout(response.json(), MICROPOLIS_HARD_TIMEOUTS.manifest, 'manifest:json'));
}

export async function cleanupObsoleteMicropolisCaches(): Promise<string[]> {
  if (typeof caches === 'undefined') return [];
  try {
    const keys = await caches.keys();
    const obsolete = keys.filter((key) => key.startsWith(`${MICROPOLIS_CACHE_NAMESPACE}-`) && key !== MICROPOLIS_CACHE_NAME);
    await Promise.all(obsolete.map((key) => caches.delete(key)));
    return obsolete;
  } catch {
    return [];
  }
}

async function openMicropolisCache(): Promise<Cache | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(MICROPOLIS_CACHE_NAME);
    // Cleanup is best-effort and never delays or blocks engine startup.
    void cleanupObsoleteMicropolisCaches();
    return cache;
  } catch { return null; }
}

async function readMicropolisAsset(name: string, expected: { bytes: number; sha256: string }, skipCache = false): Promise<{ bytes: ArrayBuffer; source: 'cache' | 'network' }> {
  const url = `/micropolis/${name}`;
  const cache = await withMicropolisHardTimeout(openMicropolisCache(), MICROPOLIS_HARD_TIMEOUTS.asset, `${name}:cache-open`);
  if (cache && !skipCache) {
    try {
      const cached = await withMicropolisHardTimeout(cache.match(url), MICROPOLIS_HARD_TIMEOUTS.asset, `${name}:cache-read`);
      if (cached?.ok) {
        const bytes = await withMicropolisHardTimeout(cached.arrayBuffer(), MICROPOLIS_HARD_TIMEOUTS.asset, `${name}:cache-bytes`);
        const digest = await withMicropolisHardTimeout(sha256Hex(bytes), MICROPOLIS_HARD_TIMEOUTS.asset, `${name}:cache-hash`);
        if (bytes.byteLength === expected.bytes && digest === expected.sha256) return { bytes, source: 'cache' };
        await withMicropolisHardTimeout(cache.delete(url), MICROPOLIS_HARD_TIMEOUTS.asset, `${name}:cache-delete`);
      }
    } catch { /* 缓存读取失败时继续回源 */ }
  }
  const response = await fetchMicropolisWithTimeout(url, { cache: 'no-store' }, `${name}:network`);
  if (!response.ok) throw new MicropolisResourceHttpError(name, response);
  const bytes = await withMicropolisHardTimeout(response.arrayBuffer(), MICROPOLIS_HARD_TIMEOUTS.asset, `${name}:network-bytes`);
  if (bytes.byteLength === 0) throw new Error(`${name} 为空文件`);
  const digest = await withMicropolisHardTimeout(sha256Hex(bytes), MICROPOLIS_HARD_TIMEOUTS.asset, `${name}:network-hash`);
  if (bytes.byteLength !== expected.bytes || digest !== expected.sha256) {
    throw new Error(`${name} 与 manifest 校验不一致（版本 ${MICROPOLIS_CACHE_VERSION}）`);
  }
  if (cache) {
    try { await withMicropolisHardTimeout(cache.put(url, new Response(bytes, { headers: { 'Content-Type': name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream' } })), MICROPOLIS_HARD_TIMEOUTS.asset, `${name}:cache-write`); } catch { /* 缓存失败不阻断在线启动 */ }
  }
  return { bytes, source: 'network' };
}

async function loadCachedMicropolisAssets(): Promise<CachedMicropolisAssets> {
  const manifest = await loadMicropolisAssetManifest();
  let [wasmAsset, dataAsset] = await Promise.all([
    readMicropolisAsset('micropolisengine.wasm', manifest.assets['micropolisengine.wasm']),
    readMicropolisAsset('micropolisengine.data', manifest.assets['micropolisengine.data']),
  ]);
  if (!WebAssembly.validate(wasmAsset.bytes)) {
    wasmAsset = await readMicropolisAsset('micropolisengine.wasm', manifest.assets['micropolisengine.wasm'], true);
  }
  if (!WebAssembly.validate(wasmAsset.bytes)) throw new Error('micropolisengine.wasm 不是有效的 WebAssembly 模块');
  const source = wasmAsset.source === dataAsset.source ? wasmAsset.source : 'mixed';
  return { wasm: wasmAsset.bytes, data: dataAsset.bytes, source };
}

export function loadMicropolisModule(assets?: CachedMicropolisAssets, isolated = false): Promise<EngineModule> {
  const instantiate = () => (initModule as any)({
      ...(assets ? {
        wasmBinary: assets.wasm,
        getPreloadedPackage: (name: string) => name.endsWith('micropolisengine.data') ? assets.data : undefined,
      } : {}),
      locateFile: (file: string) => {
        if (typeof process !== 'undefined' && process.versions?.node) {
          return `${process.cwd()}/client/public/micropolis/${file}`;
        }
        return `/micropolis/${file}`;
      },
      print: () => undefined,
      printErr: (message: string) => console.warn('[MicropolisCore]', message),
    }) as Promise<EngineModule>;
  // The native callback table is not safe to reuse after deleting a city.
  // Cache verified asset bytes, not the mutable native heap/table, across sessions.
  if (isolated) return instantiate();
  if (!modulePromise) {
    modulePromise = instantiate().catch((error: unknown) => {
      modulePromise = null;
      throw error;
    });
  }
  return modulePromise!;
}

export class MicropolisInitializationError extends Error {
  readonly stage: string;
  readonly cause: unknown;

  constructor(stage: string, cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(`MicropolisCore 初始化失败（${stage}）：${detail}`);
    this.name = 'MicropolisInitializationError';
    this.stage = stage;
    this.cause = cause;
  }
}

export type MicropolisBrowserPreflight = { wasmBytes: number; dataBytes: number; source: AssetSource };
export const MICROPOLIS_WASM_MAX_RETRIES = 3;
const MICROPOLIS_WASM_MAX_ATTEMPTS = MICROPOLIS_WASM_MAX_RETRIES + 1;
/** Retry-After accepts seconds or an HTTP date. Invalid/missing 429 hints wait one minute. */
export function parseMicropolisRetryAfter(value: string | null | undefined, nowMs = Date.now()): number {
  if (!value?.trim()) return 60_000;
  const hint = value.trim();
  if (/^\d+(?:\.\d+)?$/.test(hint)) {
    const seconds = Number(hint);
    return Number.isFinite(seconds) ? Math.max(1000, Math.ceil(seconds * 1000)) : 60_000;
  }
  const date = /[a-z]{3}/i.test(hint) ? Date.parse(hint) : NaN;
  return Number.isFinite(date) ? Math.max(1000, date - nowMs) : 60_000;
}
export class MicropolisResourceHttpError extends Error {
  readonly status: number;
  readonly retryAfterMs: number;
  constructor(name: string, response: Response) {
    const retryAfterMs = response.status === 429 ? parseMicropolisRetryAfter(response.headers?.get?.('retry-after')) : 0;
    super(`${name} 请求失败（HTTP ${response.status}）${retryAfterMs ? `；资源服务限流，需等待 ${Math.ceil(retryAfterMs / 1000)} 秒` : ''}`);
    this.name = 'MicropolisResourceHttpError';
    this.status = response.status;
    this.retryAfterMs = retryAfterMs;
  }
}
const waitForWasmRetry = (attempt: number, error: unknown, onCooldown?: (remainingMs: number) => void) => new Promise<void>((resolve) => {
  const delay = error instanceof MicropolisResourceHttpError && error.status === 429
    ? error.retryAfterMs : Math.min(1600, 250 * 2 ** (attempt - 1));
  if (onCooldown && delay >= 1000) {
    const deadline = Date.now() + delay;
    onCooldown(delay);
    const interval = window.setInterval(() => onCooldown(Math.max(0, deadline - Date.now())), 1000);
    window.setTimeout(() => { window.clearInterval(interval); onCooldown(0); resolve(); }, delay);
  } else window.setTimeout(resolve, delay);
});

/** Browser hard gate: invalid assets must reach the UI, never fallback. */
export async function validateMicropolisBrowserAssets(): Promise<MicropolisBrowserPreflight> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    throw new MicropolisInitializationError('browser-preflight', '当前环境没有浏览器 fetch 能力');
  }
  try {
    const assets = await withMicropolisHardTimeout(
      loadCachedMicropolisAssets(),
      MICROPOLIS_HARD_TIMEOUTS.asset + MICROPOLIS_HARD_TIMEOUTS.manifest,
      'browser-preflight',
    );
    return { wasmBytes: assets.wasm.byteLength, dataBytes: assets.data.byteLength, source: assets.source };
  } catch (error) {
    throw new MicropolisInitializationError('browser-preflight', error);
  }
}

export async function createMicropolisBrowserSession(onAttempt?: (attempt: number, total: number, assets?: MicropolisBrowserPreflight) => void, onCooldown?: (remainingMs: number) => void): Promise<MicropolisSession> {
  let lastError: unknown;
  let attempts = 0;
  for (let attempt = 1; attempt <= MICROPOLIS_WASM_MAX_ATTEMPTS; attempt += 1) {
    attempts = attempt;
    onAttempt?.(attempt, MICROPOLIS_WASM_MAX_ATTEMPTS);
    try {
      const assets = await withMicropolisHardTimeout(
        loadCachedMicropolisAssets(),
        MICROPOLIS_HARD_TIMEOUTS.asset + MICROPOLIS_HARD_TIMEOUTS.manifest,
        'browser-asset-load',
      );
      onAttempt?.(attempt, MICROPOLIS_WASM_MAX_ATTEMPTS, { wasmBytes: assets.wasm.byteLength, dataBytes: assets.data.byteLength, source: assets.source });
      return await createMicropolisSession(assets);
    } catch (error) {
      lastError = error;
      if (attempt === MICROPOLIS_WASM_MAX_ATTEMPTS) break;
      // Never hammer a server asking for a cooldown longer than our one-minute automatic window.
      if (error instanceof MicropolisResourceHttpError && error.status === 429 && error.retryAfterMs > 60_000) break;
      await waitForWasmRetry(attempt, error, error instanceof MicropolisResourceHttpError && error.status === 429 ? onCooldown : undefined);
    }
  }
  const detail = lastError instanceof Error ? lastError.message : String(lastError);
  throw new MicropolisInitializationError('wasm-retry-exhausted', `已尝试 ${attempts} 次仍无法加载：${detail}`);
}

export type MicropolisTool = 'query' | 'bulldoze' | 'road' | 'rail' | 'residential' | 'commercial' | 'industrial' | 'park' | 'police' | 'fire' | 'coal' | 'waterPump' | 'powerLine' | 'waterPipe';
export const ROAD_UPGRADE_COST = 1500;

export const MICROPOLIS_TOOLS: Array<{ id: MicropolisTool; label: string; cost: number }> = [
  { id: 'road', label: '道路', cost: 10 }, { id: 'residential', label: '住宅区', cost: 100 },
  { id: 'commercial', label: '商业区', cost: 100 }, { id: 'industrial', label: '工业区', cost: 100 },
  { id: 'park', label: '公园', cost: 10 }, { id: 'police', label: '警察局', cost: 500 },
  { id: 'fire', label: '消防局', cost: 500 }, { id: 'coal', label: '燃煤电厂', cost: 3000 },
  { id: 'waterPump', label: '水源（辅助）', cost: 1200 },
  { id: 'powerLine', label: '电网', cost: 5 }, { id: 'waterPipe', label: '水管（辅助）', cost: 25 },
  { id: 'bulldoze', label: '推土机', cost: 1 },
];

const TOOL_ENUM: Record<MicropolisTool, string> = {
  query: 'TOOL_QUERY', bulldoze: 'TOOL_BULLDOZER', road: 'TOOL_ROAD', rail: 'TOOL_RAILROAD',
  residential: 'TOOL_RESIDENTIAL', commercial: 'TOOL_COMMERCIAL', industrial: 'TOOL_INDUSTRIAL',
  park: 'TOOL_PARK', police: 'TOOL_POLICESTATION', fire: 'TOOL_FIRESTATION', coal: 'TOOL_COALPOWER', waterPump: 'TOOL_WATER', powerLine: 'TOOL_WIRE', waterPipe: 'TOOL_ROAD',
};

/** Custom values are only used by the emergency JS runtime when the official WASM cannot initialize. */
export const FALLBACK_TILE = {
  empty: 0,
  road: 64,
  residential: 1001,
  commercial: 1002,
  industrial: 1003,
  park: 1004,
  police: 1005,
  fire: 1006,
  coal: 1007,
  waterPump: 1008,
  powerLine: 1009, waterPipe: 1010,
} as const;

export interface MicropolisSnapshot { funds: number; population: number; year: number; month: number; roads: number; residential: number; commercial: number; industrial: number; pollution: number; score: number; powerCoverage: number; waterCoverage: number; residentialDemand: number; commercialDemand: number; industrialDemand: number; }
export interface MicropolisSession {
  engine: EngineModule; city: EngineCity; callback?: EngineCallback; mapData: Uint16Array; mopData: Uint16Array; width: number; height: number;
  /** True only when the official WASM runtime was unavailable; gameplay remains local and deterministic. */
  fallback?: boolean;
  fallbackReason?: string;
  networkState: NetworkState;
  snapshot(): MicropolisSnapshot; injectFunds(amount: number): MicropolisSnapshot; spendFunds(amount: number): MicropolisSnapshot | false; applyTool(tool: MicropolisTool, x: number, y: number): { ok: boolean; message: string }; tick(): void; saveCitySnapshot(): string; restoreCitySnapshot(serialized: string): void; dispose(): void;
}

// MicropolisCore calls its Callback interface during init/loadCity/simTick.
// A null callback is unsafe in the C++ engine; keep a complete no-op bridge
// when the React scene only needs polling snapshots.
const CALLBACK_METHODS = [
  'autoGoto', 'didGenerateMap', 'didLoadCity', 'didLoadScenario', 'didLoseGame', 'didSaveCity', 'didTool',
  'didWinGame', 'didntLoadCity', 'didntSaveCity', 'makeSound', 'newGame', 'saveCityAs', 'sendMessage',
  'showBudgetAndWait', 'showZoneStatus', 'simulateRobots', 'simulateChurch', 'startEarthquake', 'startGame',
  'startScenario', 'updateBudget', 'updateCityName', 'updateDate', 'updateDemand', 'updateEvaluation',
  'updateFunds', 'updateGameLevel', 'updateHistory', 'updateMap', 'updateOptions', 'updatePasses',
  'updatePaused', 'updateSpeed', 'updateTaxRate',
] as const;

function createNoopCallback(engine: EngineModule, onNewGame?: () => void): EngineCallback {
  if (typeof engine.JSCallback !== 'function') throw new Error('WASM JSCallback export is unavailable');
  return new engine.JSCallback(Object.fromEntries(CALLBACK_METHODS.map((name) => [name,
    name === 'newGame' ? () => onNewGame?.() : () => undefined,
  ])));
}

function mapViews(engine: EngineModule, city: EngineCity): { mapData: Uint16Array; mopData: Uint16Array } {
  let heap: Uint16Array | undefined;
  try { heap = engine.HEAPU16; } catch { /* Emscripten getter may not be ready */ }
  if (!heap && engine.wasmMemory?.buffer) heap = new Uint16Array(engine.wasmMemory.buffer);
  if (!heap) throw new Error('WASM heap is unavailable');
  const mapAddress = Number(city.getMapAddress());
  const mopAddress = Number(city.getMopAddress());
  const mapBytes = Number(city.getMapSize());
  const mopBytes = Number(city.getMopSize());
  if (![mapAddress, mopAddress, mapBytes, mopBytes].every(Number.isFinite) || mapAddress < 0 || mopAddress < 0 || mapBytes <= 0 || mopBytes <= 0 || mapAddress % 2 !== 0 || mopAddress % 2 !== 0) {
    throw new Error(`WASM 地图地址无效 map=${mapAddress}/${mapBytes}, mop=${mopAddress}/${mopBytes}`);
  }
  const mapStart = mapAddress / 2;
  const mopStart = mopAddress / 2;
  if (mapStart + mapBytes / 2 > heap.length || mopStart + mopBytes / 2 > heap.length) {
    throw new Error(`WASM 地图视图越过堆边界 heap=${heap.length}, mapEnd=${mapStart + mapBytes / 2}, mopEnd=${mopStart + mopBytes / 2}`);
  }
  return {
    mapData: heap.subarray(mapStart, mapStart + mapBytes / 2),
    mopData: heap.subarray(mopStart, mopStart + mopBytes / 2),
  };
}

export function createFallbackSession(reason = 'WASM 不可用'): MicropolisSession {
  const width = 120;
  const height = 100;
  const mapData = new Uint16Array(width * height);
  const mopData = new Uint16Array(width * height);
  const index = (x: number, y: number) => x * height + y;
  const put = (x: number, y: number, value: number) => { if (x >= 0 && y >= 0 && x < width && y < height) mapData[index(x, y)] = value; };

  // A compact starter town gives the player an immediately readable, playable scene.
  for (let x = 36; x <= 84; x += 1) put(x, 50, FALLBACK_TILE.road);
  for (let y = 34; y <= 66; y += 1) put(60, y, FALLBACK_TILE.road);
  for (let x = 43; x <= 53; x += 1) for (let y = 42; y <= 47; y += 1) put(x, y, FALLBACK_TILE.residential);
  for (let x = 67; x <= 76; x += 1) for (let y = 42; y <= 47; y += 1) put(x, y, FALLBACK_TILE.commercial);
  for (let x = 44; x <= 53; x += 1) for (let y = 55; y <= 61; y += 1) put(x, y, FALLBACK_TILE.industrial);
  put(66, 54, FALLBACK_TILE.park);
  put(73, 54, FALLBACK_TILE.police);
  put(79, 54, FALLBACK_TILE.fire);

  let funds = 100000;
  const networkState: NetworkState = { powerLines: new Set<string>(), waterPipes: new Set<string>() };
  let year = 1900;
  let month = 0;
  let disposed = false;
  const count = (value: number) => mapData.reduce((total, tile) => total + (tile === value ? 1 : 0), 0);
  const snapshot = (): MicropolisSnapshot => {
    const residential = count(FALLBACK_TILE.residential);
    const commercial = count(FALLBACK_TILE.commercial);
    const industrial = count(FALLBACK_TILE.industrial);
    const roads = count(FALLBACK_TILE.road);
    const population = residential * 12;
    const pollution = Math.min(100, Math.round(industrial * 0.7));
    const utility = calculateCityUtilityStats(mapData, width, height, { ...FALLBACK_TILE, waterPump: FALLBACK_TILE.waterPump }, month, networkState);
    return { funds, population, year, month, roads, residential, commercial, industrial, pollution, score: Math.max(0, population + commercial * 4 - pollution * 2), ...utility };
  };
  const toolValue = (tool: MicropolisTool) => ({
    road: FALLBACK_TILE.road, residential: FALLBACK_TILE.residential, commercial: FALLBACK_TILE.commercial,
    industrial: FALLBACK_TILE.industrial, park: FALLBACK_TILE.park, police: FALLBACK_TILE.police,
    fire: FALLBACK_TILE.fire, coal: FALLBACK_TILE.coal, waterPump: FALLBACK_TILE.waterPump, powerLine: FALLBACK_TILE.powerLine, waterPipe: FALLBACK_TILE.waterPipe,
  } as Partial<Record<MicropolisTool, number>>)[tool];

  return {
    engine: {}, city: { fallbackReason: reason }, mapData, mopData, width, height, fallback: true, fallbackReason: reason, networkState,
    snapshot,
    injectFunds(amount) { funds += Math.max(0, Math.floor(amount)); return snapshot(); },
    spendFunds(amount) { const cost = Math.max(0, Math.floor(amount)); if (!cost || funds < cost) return false; funds -= cost; return snapshot(); },
    applyTool(tool, x, y) {
      if (disposed) return { ok: false, message: '城市模拟已关闭' };
      if (x < 0 || y < 0 || x >= width || y >= height) return { ok: false, message: '请在城市网格范围内建设' };
      if (tool === 'query') return { ok: true, message: `网格 ${x},${y}：${mapData[index(x, y)] ? '已有设施' : '空地'}` };
      const item = MICROPOLIS_TOOLS.find((entry) => entry.id === tool);
      const value = toolValue(tool);
      if (!item || value === undefined) return { ok: false, message: '该工具暂不可用' };
      // Preserve the legacy auxiliary fallback cost; the real WASM wire costs $5.
      const cost = tool === 'powerLine' ? 25 : item.cost;
      if (funds < cost) return { ok: false, message: '城市资金不足' };
      const infrastructureTool = tool === 'powerLine' || tool === 'waterPipe';
      if (!infrastructureTool && tool !== 'bulldoze' && mapData[index(x, y)] !== FALLBACK_TILE.empty) return { ok: false, message: '这里已有设施，请先推土' };
      funds -= cost;
      const cell = `${x},${y}`;
      if (tool === 'powerLine') networkState.powerLines.add(cell);
      if (tool === 'waterPipe') networkState.waterPipes.add(cell);
      if (tool === 'bulldoze') { networkState.powerLines.delete(cell); networkState.waterPipes.delete(cell); }
      if (!infrastructureTool) mapData[index(x, y)] = tool === 'bulldoze' ? FALLBACK_TILE.empty : value;
      return { ok: true, message: `${item.label}已放置，消耗 $${cost}` };
    },
    tick() {
      if (disposed) return;
      month += 1;
      if (month >= 12) { month = 0; year += 1; }
      let active = 0;
      for (let x = 0; x < width; x += 1) for (let y = 0; y < height; y += 1) {
        const value = mapData[index(x, y)];
        if (value !== FALLBACK_TILE.residential && value !== FALLBACK_TILE.commercial && value !== FALLBACK_TILE.industrial) continue;
        if (isBuildingConnected(mapData, width, height, x, y, 'power', { ...FALLBACK_TILE }, networkState) && isBuildingConnected(mapData, width, height, x, y, 'water', { ...FALLBACK_TILE }, networkState)) active += 1;
      }
      funds += Math.max(0, Math.floor(active * 2));
    },
    saveCitySnapshot() {
      const current = snapshot();
      return JSON.stringify({ ...captureMicropolisCity(width, height, mapData, mopData), funds: current.funds, year: current.year, month: current.month });
    },
    restoreCitySnapshot(serialized) {
      const save = parseMicropolisCity(serialized);
      restoreMicropolisCity(save, width, height, mapData, mopData);
      if (Number.isFinite(save.funds)) funds = Math.max(0, Math.round(save.funds!));
      if (Number.isFinite(save.year)) year = Math.round(save.year!);
      if (Number.isFinite(save.month)) month = Math.max(0, Math.min(11, Math.round(save.month!)));
    },
    dispose() { disposed = true; },
  };
}

export async function createMicropolisSession(assets?: CachedMicropolisAssets): Promise<MicropolisSession> {
  let stage = 'load-module';
  let engine: EngineModule | undefined;
  let city: EngineCity | undefined;
  let callback: EngineCallback | undefined;
  // Keep ONE native callback for the city's lifetime. setCallback deletes the
  // previous callback in this runtime; replacing it during restore is unsafe.
  let restoreDuringInit: (() => void) | undefined;
  try {
    engine = await withMicropolisHardTimeout(loadMicropolisModule(assets, true), MICROPOLIS_HARD_TIMEOUTS.module, 'load-module');
    stage = 'construct';
    city = await withMicropolisHardTimeout(Promise.resolve(new engine.Micropolis()), MICROPOLIS_HARD_TIMEOUTS.city, 'construct');
    stage = 'callback-create';
    callback = createNoopCallback(engine, () => restoreDuringInit?.());
    stage = 'callback-bind';
    city.setCallback(callback, {});
    stage = 'views-before-init';
    mapViews(engine, city);
    stage = 'init';
    await withMicropolisHardTimeout(Promise.resolve(city.init()), MICROPOLIS_HARD_TIMEOUTS.city, 'init');
    stage = 'load-city';
    await withMicropolisHardTimeout(Promise.resolve(city.loadCity('/cities/haight.cty')), MICROPOLIS_HARD_TIMEOUTS.city, 'load-city');
    stage = 'refresh-views';
    let views = mapViews(engine, city);
    stage = 'set-funds';
    city.setFunds(100000);
    city.setPasses(1);
    city.simPaused = false;
    city.enableDisasters = false;

    let released = false;
    const session: MicropolisSession = {
      engine, city, callback, mapData: views.mapData, mopData: views.mopData, networkState: { powerLines: new Set<string>(), waterPipes: new Set<string>() },
      width: engine.WORLD_W ?? 120, height: engine.WORLD_H ?? 100,
      snapshot() {
        const utility = calculateCityUtilityStats(session.mapData, session.width, session.height, REAL_MICROPOLIS_TILES, Math.round(city.cityMonth ?? 0), session.networkState);
        return {
          funds: Math.max(0, Math.round(city.totalFunds ?? 0)), population: Math.max(0, Math.round(city.cityPop ?? city.totalPop ?? 0)),
          year: Math.round(city.cityYear ?? 1900), month: Math.round(city.cityMonth ?? 0), roads: Math.max(0, Math.round(city.roadTotal ?? 0)),
          residential: Math.max(0, Math.round(city.resPop ?? 0)), commercial: Math.max(0, Math.round(city.comPop ?? 0)), industrial: Math.max(0, Math.round(city.indPop ?? 0)),
          pollution: Math.max(0, Math.round(city.pollutionAverage ?? 0)), score: Math.round(city.cityScore ?? 0),
          powerCoverage: utility.powerCoverage, waterCoverage: utility.waterCoverage,
          // Native RCI valves are raw engine values, not auxiliary water/growth rules.
          residentialDemand: city.resValve ?? 0, commercialDemand: city.comValve ?? 0, industrialDemand: city.indValve ?? 0,
        };
      },
      injectFunds(amount) { const safeAmount = Math.max(0, Math.floor(amount)); if (safeAmount > 0) city.setFunds(Math.max(0, Math.round(city.totalFunds ?? 0)) + safeAmount); return this.snapshot(); },
      spendFunds(amount) { const safeAmount = Math.max(0, Math.floor(amount)); const currentFunds = Math.max(0, Math.round(city.totalFunds ?? 0)); if (safeAmount <= 0 || currentFunds < safeAmount) return false; city.setFunds(currentFunds - safeAmount); return this.snapshot(); },
      applyTool(tool, x, y) {
        // Classic Micropolis has no municipal water simulation; pipes stay auxiliary.
        // Power lines instead go through doTool below, including native costs/flags.
        if (tool === 'waterPipe') {
          const cost = MICROPOLIS_TOOLS.find((item) => item.id === tool)?.cost ?? 25;
          const current = Math.max(0, Math.round(city.totalFunds ?? 0));
          if (current < cost) return { ok: false, message: '资金不足' };
          city.setFunds(current - cost);
          session.networkState.waterPipes.add(`${Math.floor(x)},${Math.floor(y)}`);
          return { ok: true, message: '水管（辅助）已铺设' };
        }
        const enumValue = engine.EditingTool?.[TOOL_ENUM[tool]];
        if (!enumValue) return { ok: false, message: '建造工具暂不可用' };
        const result = city.doTool(enumValue, Math.floor(x), Math.floor(y));
        const value = typeof result === 'number' ? result : result?.value;
        const noMoney = value === engine.ToolResult?.TOOLRESULT_NO_MONEY?.value;
        const failed = noMoney || value === engine.ToolResult?.TOOLRESULT_FAILED?.value || value === engine.ToolResult?.TOOLRESULT_NEED_BULLDOZE?.value;
        if (failed) return { ok: false, message: noMoney ? '资金不足' : '这里暂时无法建造' };
        return { ok: true, message: `${MICROPOLIS_TOOLS.find((item) => item.id === tool)?.label ?? '建筑'}已放置` };
      },
      tick() { city.simTick(); city.animateTiles(); views = mapViews(engine, city); session.mapData = views.mapData; session.mopData = views.mopData; },
      saveCitySnapshot() {
        const current = session.snapshot();
        return JSON.stringify({ ...captureMicropolisCity(session.width, session.height, session.mapData, session.mopData), funds: current.funds, year: current.year, month: current.month });
      },
      restoreCitySnapshot(serialized) {
        const save = parseMicropolisCity(serialized);
        // Fully decode/validate BEFORE native init can clear the current city.
        // Never replace a bad/old save with a starter town or write back to storage.
        const savedMap = new Uint16Array(session.mapData.length);
        const savedMop = new Uint16Array(session.mopData.length);
        restoreMicropolisCity(save, session.width, session.height, savedMap, savedMop);
        const funds = Number.isFinite(save.funds) ? Math.max(0, Math.round(save.funds!)) : Number(city.totalFunds);
        const copySavedPayload = () => {
          views = mapViews(engine, city);
          session.mapData = views.mapData;
          session.mopData = views.mopData;
          session.mapData.set(savedMap);
          session.mopData.set(savedMop);
        };
        // Shipped init: simInit -> clearMap -> newGame callback -> initSimMemory
        // -> clearCensus -> mapScan -> doPowerScan. Load the user's exact saved
        // bytes in that stable callback so native scans the saved city, not Haight.
        // doSimInit/mapScan/getPopulation are not exported by this WASM.
        restoreDuringInit = copySavedPayload;
        try { city.init(); } finally { restoreDuringInit = undefined; }
        copySavedPayload(); // Loading scans may grow zones; do not overwrite a save.
        city.setFunds(funds);
        city.setEnableDisasters(false);
        city.setSpeed(3);
        city.setPasses(1);
        city.simPaused = false;
        // Exactly ONE real 16-phase cycle: phase0 evaluates the restored census,
        // remaining phases rebuild it/power. No fake counters, clock rewind, taxes,
        // or hidden operating loss (native init time50 ->51 cannot hit annual48).
        // v1 saves still lack full native clock/history state: year/month restoration
        // remains unsupported; this is not a full native .cty load.
        for (let phase = 0; phase < 16; phase += 1) session.tick();
        copySavedPayload(); // Preserve player map/mop byte-for-byte at handoff.
        city.simUpdate();
        city.updateMaps();
        views = mapViews(engine, city);
        session.mapData = views.mapData;
        session.mopData = views.mopData;
      },
      // Micropolis keeps the callback pointer for the lifetime of the native city.
      // Deleting JSCallback after city.delete() triggers an Embind table abort in
      // the shipped runtime. The isolated module owns it; after unmount neither
      // the module nor callback is retained in the shared modulePromise cache.
      dispose() { if (released) return; released = true; try { city.delete?.(); } catch { /* embind cleanup */ } },
    };
    return session;
  } catch (error) {
    try { city?.delete?.(); } catch { /* release partially constructed embind object */ }
    throw new MicropolisInitializationError(stage, error);
  }
}
