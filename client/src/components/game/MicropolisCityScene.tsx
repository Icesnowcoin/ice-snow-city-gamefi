import { useCallback, useEffect, useRef, useState } from 'react';
import { FALLBACK_TILE, MICROPOLIS_CACHE_NAME, MICROPOLIS_CACHE_VERSION, MICROPOLIS_HARD_TIMEOUTS, MICROPOLIS_TOOLS, ROAD_UPGRADE_COST, createMicropolisBrowserSession, type MicropolisBrowserPreflight, type MicropolisSession, type MicropolisSnapshot, type MicropolisTool, withMicropolisHardTimeout } from '@/game/micropolis/micropolisBridge';
import { isCoveredByUtility, isZoneTile, REAL_MICROPOLIS_TILES } from '@/game/micropolis/cityUtilityModel';
import { isBuildingConnected } from '@/game/micropolis/utilityNetwork';
import { getDayPhaseLabel, getNightOpacity } from './dayNight';
import { isBuildingTile, isRoadTile, shouldLightWindow } from './nightLighting';
import { getCongestionPulse, getTrafficDirection, getTrafficProgress, isCongestedRoad, shouldRenderTraffic } from './trafficLighting';
import { loadPersistedMicropolisCity, persistSerializedMicropolisCity, saveMicropolisSafetyCopy } from '@/game/micropolis/micropolisPersistence';
import { getLightSprite } from './lightSpriteCache';
import { createCityFrameLoop } from '@/game/micropolis/cityFrameLoop';
import { CITY_TILE_SIZE, DEFAULT_CITY_ZOOM, MIN_CITY_ZOOM, MAX_CITY_ZOOM, clampCityViewport, cityTileAtPoint, type CityViewport } from '@/game/micropolis/cityViewport';

const TILE_SIZE = CITY_TILE_SIZE;
const TILE_MASK = 0x03ff;

type Viewport = CityViewport;
type Point = { x: number; y: number };
type MicropolisCitySceneProps = {
  gameTime: number;
  cityFunds: number;
  iscBalance: number;
  pendingIsc?: number;
  onCollectIsc?: () => void;
  paused?: boolean;
  onPauseChange?: (paused: boolean) => void;
  onInjectIsc: (amount: number) => number | false;
  onFundsSnapshot: (funds: number) => void;
};

export function buildMicropolisErrorLog(stage: string, message: string, isOnline = true, cacheVersion = MICROPOLIS_CACHE_VERSION): string {
  return [
    'Ice Snow City · MicropolisCore WASM 加载失败',
    `时间：${new Date().toISOString()}`,
    `阶段：${stage}`,
    `错误：${message}`,
    `网络：${isOnline ? '在线' : '离线'}`,
    `WASM 缓存版本：${cacheVersion}`,
    '重试策略：最多 4 次（含首次尝试）',
    `页面：${typeof window !== 'undefined' ? window.location.href : 'unknown'}`,
    `浏览器：${typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown'}`,
  ].join('\n');
}

async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  if (typeof document === 'undefined') throw new Error('当前环境不支持复制');
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand('copy');
  textarea.remove();
  if (!copied) throw new Error('当前浏览器拒绝复制');
}

function drawCity(canvas: HTMLCanvasElement, session: MicropolisSession, viewport: Viewport, atlas: HTMLImageElement | null) {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.floor(rect.width * dpr));
  const height = Math.max(1, Math.floor(rect.height * dpr));
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#b9d8df';
  ctx.fillRect(0, 0, width, height);
  const zoom = viewport.zoom * dpr;
  const cols = Math.ceil(width / (TILE_SIZE * zoom)) + 2;
  const rows = Math.ceil(height / (TILE_SIZE * zoom)) + 2;
  const startX = Math.floor(viewport.x - cols / 2);
  const startY = Math.floor(viewport.y - rows / 2);
  const atlasCols = atlas ? Math.floor(atlas.width / TILE_SIZE) : 1;
  const maxTile = atlas ? atlasCols * Math.floor(atlas.height / TILE_SIZE) : 1;
  for (let dx = 0; dx < cols; dx += 1) for (let dy = 0; dy < rows; dy += 1) {
    const tileX = startX + dx;
    const tileY = startY + dy;
    if (tileX < 0 || tileY < 0 || tileX >= session.width || tileY >= session.height) continue;
    const value = session.mapData[tileX * session.height + tileY] ?? 0;
    const px = width / 2 + (tileX - viewport.x) * TILE_SIZE * zoom;
    const py = height / 2 + (tileY - viewport.y) * TILE_SIZE * zoom;
    if (session.fallback) {
      const colors: Record<number, string> = { 64: '#8b9ba3', 1001: '#8fc7a8', 1002: '#d9a4bd', 1003: '#d79a72', 1004: '#77b9a4', 1005: '#7896bd', 1006: '#d98b73', 1007: '#9b8f88' };
      ctx.fillStyle = colors[value] ?? '#c8e0e2';
      ctx.fillRect(px, py, TILE_SIZE * zoom + 1, TILE_SIZE * zoom + 1);
      ctx.strokeStyle = value === 64 ? 'rgba(235, 247, 249, .35)' : 'rgba(35, 72, 84, .18)';
      ctx.lineWidth = Math.max(1, zoom * .08);
      ctx.strokeRect(px, py, TILE_SIZE * zoom, TILE_SIZE * zoom);
      if (value >= 1001) { ctx.fillStyle = 'rgba(255,255,255,.52)'; ctx.fillRect(px + TILE_SIZE * zoom * .25, py + TILE_SIZE * zoom * .24, TILE_SIZE * zoom * .16, TILE_SIZE * zoom * .16); }
    } else if (atlas) {
      const tile = (value & TILE_MASK) % Math.max(1, maxTile);
      const sx = (tile % atlasCols) * TILE_SIZE;
      const sy = Math.floor(tile / atlasCols) * TILE_SIZE;
      ctx.drawImage(atlas, sx, sy, TILE_SIZE, TILE_SIZE, px, py, TILE_SIZE * zoom + 1, TILE_SIZE * zoom + 1);
    }
  }
}

function drawNightLighting(canvas: HTMLCanvasElement, session: MicropolisSession, viewport: Viewport, intensity: number) {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.floor(rect.width * dpr));
  const height = Math.max(1, Math.floor(rect.height * dpr));
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);
  if (intensity < 0.02) return;
  const zoom = viewport.zoom * dpr;
  const tilePixels = TILE_SIZE * zoom;
  const cols = Math.ceil(width / tilePixels) + 2;
  const rows = Math.ceil(height / tilePixels) + 2;
  const startX = Math.floor(viewport.x - cols / 2);
  const startY = Math.floor(viewport.y - rows / 2);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let dx = 0; dx < cols; dx += 1) for (let dy = 0; dy < rows; dy += 1) {
    const tileX = startX + dx;
    const tileY = startY + dy;
    if (tileX < 0 || tileY < 0 || tileX >= session.width || tileY >= session.height) continue;
    const tile = (session.mapData[tileX * session.height + tileY] ?? 0) & TILE_MASK;
    const px = width / 2 + (tileX - viewport.x) * tilePixels;
    const py = height / 2 + (tileY - viewport.y) * tilePixels;
    if (isRoadTile(tile)) {
      ctx.globalAlpha = intensity;
      ctx.drawImage(getLightSprite('lamp', tilePixels, 'warm'), px, py);
      ctx.globalAlpha = 1;
    } else if (isBuildingTile(tile) && shouldLightWindow(tileX, tileY)) {
      ctx.fillStyle = `rgba(255, 218, 132, ${0.68 * intensity})`;
      const windowSize = Math.max(1, tilePixels * .12);
      ctx.fillRect(px + tilePixels * .28, py + tilePixels * .28, windowSize, windowSize);
      ctx.fillRect(px + tilePixels * .62, py + tilePixels * .55, windowSize, windowSize);
    }
  }
  ctx.restore();
}

function drawTrafficTrails(canvas: HTMLCanvasElement, session: MicropolisSession, viewport: Viewport, intensity: number, timeMs: number, upgradedRoads: ReadonlySet<string>) {
  const rect = canvas.getBoundingClientRect();
  // Soft moving light trails do not need the map's DPR2 detail.
  const dpr = 1;
  const width = Math.max(1, Math.floor(rect.width * dpr));
  const height = Math.max(1, Math.floor(rect.height * dpr));
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const ctx = canvas.getContext('2d', { desynchronized: true });
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);
  if (intensity < 0.05) return;
  const zoom = viewport.zoom * dpr;
  const tilePixels = TILE_SIZE * zoom;
  const cols = Math.ceil(width / tilePixels) + 2;
  const rows = Math.ceil(height / tilePixels) + 2;
  const startX = Math.floor(viewport.x - cols / 2);
  const startY = Math.floor(viewport.y - rows / 2);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let dx = 0; dx < cols; dx += 1) for (let dy = 0; dy < rows; dy += 1) {
    const tileX = startX + dx;
    const tileY = startY + dy;
    if (tileX < 0 || tileY < 0 || tileX >= session.width || tileY >= session.height) continue;
    const tile = (session.mapData[tileX * session.height + tileY] ?? 0) & TILE_MASK;
    if (!isRoadTile(tile) || !shouldRenderTraffic(tileX, tileY)) continue;
    const px = width / 2 + (tileX - viewport.x) * tilePixels;
    const py = height / 2 + (tileY - viewport.y) * tilePixels;
    const progress = getTrafficProgress(timeMs, tileX, tileY);
    const horizontal = getTrafficDirection(tileX, tileY) === 'horizontal';
    const congested = isCongestedRoad(session.mapData, session.height, tileX, tileY, upgradedRoads);
    const congestionPulse = congested ? getCongestionPulse(timeMs) : 1;
    const along = progress * tilePixels;
    const centerX = px + (horizontal ? along : tilePixels / 2);
    const centerY = py + (horizontal ? tilePixels / 2 : along);
    const color = congested ? '255, 45, 45' : ((tileX + tileY) % 4 === 0 ? '255, 93, 76' : '255, 239, 182');
    const sprite = getLightSprite('trail', tilePixels, color);
    ctx.globalAlpha = intensity * congestionPulse;
    if (horizontal) ctx.drawImage(sprite, centerX - tilePixels * .62, centerY - sprite.height / 2);
    else {
      ctx.save(); ctx.translate(centerX, centerY); ctx.rotate(Math.PI / 2);
      ctx.drawImage(sprite, -tilePixels * .62, -sprite.height / 2); ctx.restore();
    }
  }
  ctx.restore();
}

function drawUtilityOverlay(canvas: HTMLCanvasElement, session: MicropolisSession, viewport: Viewport, visible: boolean) {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.floor(rect.width * dpr));
  const height = Math.max(1, Math.floor(rect.height * dpr));
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);
  if (!visible) return;
  const tilePixels = TILE_SIZE * viewport.zoom * dpr;
  const cols = Math.ceil(width / tilePixels) + 2;
  const rows = Math.ceil(height / tilePixels) + 2;
  const startX = Math.floor(viewport.x - cols / 2);
  const startY = Math.floor(viewport.y - rows / 2);
  for (let dx = 0; dx < cols; dx += 1) for (let dy = 0; dy < rows; dy += 1) {
    const tileX = startX + dx;
    const tileY = startY + dy;
    if (tileX < 0 || tileY < 0 || tileX >= session.width || tileY >= session.height) continue;
    const value = session.mapData[tileX * session.height + tileY] ?? FALLBACK_TILE.empty;
    const tiles = session.fallback ? FALLBACK_TILE : REAL_MICROPOLIS_TILES;
    const isResidential = session.fallback ? value === FALLBACK_TILE.residential : isZoneTile(value, 'residential', REAL_MICROPOLIS_TILES);
    const isCommercial = session.fallback ? value === FALLBACK_TILE.commercial : isZoneTile(value, 'commercial', REAL_MICROPOLIS_TILES);
    const isIndustrial = session.fallback ? value === FALLBACK_TILE.industrial : isZoneTile(value, 'industrial', REAL_MICROPOLIS_TILES);
    if (!isResidential && !isCommercial && !isIndustrial) continue;
    const px = width / 2 + (tileX - viewport.x) * tilePixels;
    const py = height / 2 + (tileY - viewport.y) * tilePixels;
    const powered = session.fallback
      ? isBuildingConnected(session.mapData, session.width, session.height, tileX, tileY, 'power', tiles, session.networkState)
      : (value & (REAL_MICROPOLIS_TILES.powerBit ?? 0x8000)) !== 0;
    const watered = session.fallback
      ? isBuildingConnected(session.mapData, session.width, session.height, tileX, tileY, 'water', tiles, session.networkState)
      : isCoveredByUtility(session.mapData, session.width, session.height, tileX, tileY, tiles.waterPump, 18, tiles);
    ctx.fillStyle = powered && watered ? 'rgba(107, 232, 191, .2)' : powered ? 'rgba(91, 171, 255, .24)' : 'rgba(255, 96, 96, .24)';
    ctx.fillRect(px, py, tilePixels, tilePixels);
    ctx.strokeStyle = watered ? 'rgba(86, 218, 229, .75)' : 'rgba(255, 112, 112, .8)';
    ctx.lineWidth = Math.max(1, dpr);
    ctx.strokeRect(px + 1, py + 1, tilePixels - 2, tilePixels - 2);
  }
}

const numberFormatter = new Intl.NumberFormat('zh-CN');
function formatNumber(value: number) { return numberFormatter.format(value); }
function formatBytes(value: number | null) {
  if (value === null) return '读取中';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(2)} MB`;
}
function sourceLabel(source: MicropolisBrowserPreflight['source'] | 'loading') {
  if (source === 'cache') return '本地缓存';
  if (source === 'network') return '网络';
  if (source === 'mixed') return '网络 + 本地缓存';
  return '检测中';
}

export default function MicropolisCityScene({ gameTime, cityFunds, iscBalance, pendingIsc = 0, onCollectIsc, paused: controlledPaused, onPauseChange, onInjectIsc, onFundsSnapshot }: MicropolisCitySceneProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lightingCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const trafficCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const utilityCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sessionRef = useRef<MicropolisSession | null>(null);
  const atlasRef = useRef<HTMLImageElement | null>(null);
  const loopRef = useRef<ReturnType<typeof createCityFrameLoop> | null>(null);
  const lightingVisibleRef = useRef(false);
  const pausedRef = useRef(false);
  const persistTimerRef = useRef<number | null>(null);
  const pointerRef = useRef<{ id: number; start: Point; last: Point; moved: boolean } | null>(null);
  const fundsSnapshotRef = useRef(onFundsSnapshot);
  fundsSnapshotRef.current = onFundsSnapshot;
  const [session, setSession] = useState<MicropolisSession | null>(null);
  const [snapshot, setSnapshot] = useState<MicropolisSnapshot | null>(null);
  const [tool, setTool] = useState<MicropolisTool | 'roadUpgrade'>('road');
  const [upgradedRoads, setUpgradedRoads] = useState<Set<string>>(() => new Set());
  const [viewport, setViewport] = useState<Viewport>({ x: 60, y: 50, zoom: DEFAULT_CITY_ZOOM });
  const [feedback, setFeedback] = useState('正在加载真实城市模拟核心…');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadStage, setLoadStage] = useState('browser-preflight');
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [isOnline, setIsOnline] = useState(() => typeof navigator === 'undefined' ? true : navigator.onLine);
  const [assetLoadInfo, setAssetLoadInfo] = useState<{ source: MicropolisBrowserPreflight['source'] | 'loading'; wasmBytes: number | null; dataBytes: number | null }>({ source: 'loading', wasmBytes: null, dataBytes: null });
  const [localPaused, setLocalPaused] = useState(false);
  const paused = controlledPaused ?? localPaused;
  const togglePause = () => { const next = !paused; pausedRef.current = next; setLocalPaused(next); onPauseChange?.(next); };
  const [injectAmount, setInjectAmount] = useState(1);
  const [showCoverage, setShowCoverage] = useState(false);
  const [saveStatus, setSaveStatus] = useState('自动保存已开启');
  const isLoading = !session && !loadError;
  const isBlocked = !session && Boolean(loadError);
  const errorLog = loadError ? buildMicropolisErrorLog(loadStage, loadError, isOnline) : '';
  const networkLabel = isOnline ? '在线' : '离线';
  const nightOpacity = getNightOpacity(gameTime);
  const dayPhase = getDayPhaseLabel(gameTime);
  pausedRef.current = paused;
  const animationRef = useRef(false);
  animationRef.current = nightOpacity >= .05 && !paused;

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const renderFrame = useCallback((dirty: boolean) => {
    const canvas = canvasRef.current;
    const lightingCanvas = lightingCanvasRef.current;
    const trafficCanvas = trafficCanvasRef.current;
    const utilityCanvas = utilityCanvasRef.current;
    const active = sessionRef.current;
    const atlas = atlasRef.current;
    if (!active) return;
    if (dirty && canvas && (atlas?.complete || active.fallback)) drawCity(canvas, active, viewport, atlas);
    const night = nightOpacity >= .05;
    if (lightingCanvas && (dirty || night !== lightingVisibleRef.current)) {
      drawNightLighting(lightingCanvas, active, viewport, night ? 1 : 0);
    }
    if (trafficCanvas && (night || lightingVisibleRef.current)) drawTrafficTrails(trafficCanvas, active, viewport, night ? 1 : 0, performance.now(), upgradedRoads);
    lightingVisibleRef.current = night;
    if (dirty && utilityCanvas) drawUtilityOverlay(utilityCanvas, active, viewport, showCoverage);
  }, [nightOpacity, showCoverage, upgradedRoads, viewport]);
  const renderFrameRef = useRef(renderFrame);
  renderFrameRef.current = renderFrame;
  const repaint = useCallback(() => loopRef.current?.invalidate(), []);
  const repaintRef = useRef<() => void>(() => {});
  repaintRef.current = repaint;
  useEffect(() => repaint(), [viewport, showCoverage, upgradedRoads, repaint]);

  const schedulePersist = useCallback((active: MicropolisSession, urgent = true) => {
    if (persistTimerRef.current && !urgent) return;
    if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      void persistSerializedMicropolisCity(active.saveCitySnapshot()).then((backend) => {
        setSaveStatus(backend === 'indexeddb' ? '已自动保存' : '已保存到浏览器');
      }).catch(() => setSaveStatus('自动保存失败，将继续重试'));
    }, urgent ? 350 : 5000);
  }, []);

  useEffect(() => {
    let disposed = false;
    const atlas = new Image();
    atlas.src = '/micropolis/snow.png';
    atlasRef.current = atlas;
    setLoadStage('browser-preflight');
    createMicropolisBrowserSession((attempt, total, assets) => {
      if (disposed) return;
      setLoadStage(attempt === 1 ? 'browser-preflight' : `wasm-retry-${attempt - 1}`);
      setFeedback(`正在校验真实 WASM…第 ${attempt}/${total} 次尝试`);
      if (assets) setAssetLoadInfo({ source: assets.source, wasmBytes: assets.wasmBytes, dataBytes: assets.dataBytes });
    }).then(async (created) => {
      try {
        if (disposed) { created.dispose(); return; }
        setLoadStage('restore-save');
        const persisted = await withMicropolisHardTimeout(loadPersistedMicropolisCity(), MICROPOLIS_HARD_TIMEOUTS.restore, 'restore-save');
        if (disposed) { created.dispose(); return; }
        if (persisted) {
          try {
            await withMicropolisHardTimeout(Promise.resolve(created.restoreCitySnapshot(JSON.stringify(persisted.save))), MICROPOLIS_HARD_TIMEOUTS.restore, 'restore-city');
            if (!disposed) setFeedback('已恢复上次城市进度：继续建设你的冰雪城市。');
          } catch {
            if (!disposed) setFeedback('存档无法恢复，已载入新的城市。');
          }
        }
        if (disposed) { created.dispose(); return; }
        const initialSnapshot = created.snapshot();
        sessionRef.current = created;
        setSession(created);
        setSnapshot(initialSnapshot);
        fundsSnapshotRef.current(initialSnapshot.funds);
        if (!persisted) setFeedback('真实 MicropolisCore 已启动：选择工具，在网格上点击建设。');
        atlas.onload = () => { if (!disposed) repaintRef.current(); };
        repaintRef.current();
      } catch (error) {
        if (sessionRef.current === created) sessionRef.current = null;
        created.dispose();
        throw error;
      }
    }).catch((error) => {
      if (disposed) return;
      const message = error instanceof Error ? error.message : '未知错误';
      setSession(null);
      setLoadStage(error instanceof Error && error.name === 'MicropolisInitializationError' ? message.match(/（([^）]+)）/)?.[1] ?? 'wasm-initialize' : 'browser-preflight');
      setLoadError(message);
      setFeedback(`真实 WASM 已阻断，未启用任何回退模拟：${message}`);
    });
    return () => {
      disposed = true;
      atlas.onload = null;
      if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
      const active = sessionRef.current;
      sessionRef.current = null;
      active?.dispose();
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    const loop = createCityFrameLoop({
      requestFrame: (callback) => requestAnimationFrame(callback),
      cancelFrame: (handle) => cancelAnimationFrame(handle),
      isVisible: () => document.visibilityState !== 'hidden',
      isPaused: () => pausedRef.current,
      wantsAnimation: () => animationRef.current,
      simulate: () => {
        const active = sessionRef.current;
        if (!active) return;
        active.tick();
        const nextSnapshot = active.snapshot();
        setSnapshot(nextSnapshot);
        fundsSnapshotRef.current(nextSnapshot.funds);
        schedulePersist(active, false);
      },
      render: (dirty) => renderFrameRef.current(dirty),
      onError: (error) => {
        if (disposed) return;
        if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
        const active = sessionRef.current;
        sessionRef.current = null;
        active?.dispose();
        setLoadStage('simulation-runtime');
        setLoadError(error instanceof Error ? error.message : '城市模拟运行失败');
        setFeedback('真实城市模拟已停止，未启用回退模拟。');
        setSession(null);
      },
    });
    loopRef.current = loop;
    return () => { disposed = true; loop.stop(); loopRef.current = null; };
  }, [schedulePersist]);

  useEffect(() => {
    const flush = () => {
      const active = sessionRef.current;
      if (!active) return;
      if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
      try {
        const serialized = active.saveCitySnapshot();
        // IndexedDB can be cancelled at teardown; this synchronous copy protects the final action.
        try { saveMicropolisSafetyCopy(serialized); } catch { /* quota; still try IndexedDB */ }
        void persistSerializedMicropolisCity(serialized).catch(() => setSaveStatus('自动保存失败，将继续重试'));
      } catch { setSaveStatus('自动保存失败，将继续重试'); }
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); else repaint(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => { window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', onVisibility); };
  }, [repaint]);

  const updateViewport = (transform: (current: Viewport) => Viewport) => {
    pointerRef.current = null;
    const active = sessionRef.current;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (active && rect) setViewport(current => clampCityViewport(transform(current), active, rect));
  };
  useEffect(() => {
    const onResize = () => {
      const active = sessionRef.current;
      const rect = canvasRef.current?.getBoundingClientRect();
      if (active && rect) setViewport(current => clampCityViewport(current, active, rect));
      repaint();
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [repaint]);

  const tileAt = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    const active = sessionRef.current;
    if (!canvas || !active) return null;
    return cityTileAtPoint(viewport, canvas.getBoundingClientRect(), active, clientX, clientY);
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!event.isPrimary || !sessionRef.current) { if (!event.isPrimary) pointerRef.current = null; return; }
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerRef.current = { id: event.pointerId, start: { x: event.clientX, y: event.clientY }, last: { x: event.clientX, y: event.clientY }, moved: false };
  };
  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const gesture = pointerRef.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    const dx = event.clientX - gesture.last.x;
    const dy = event.clientY - gesture.last.y;
    if (Math.hypot(event.clientX - gesture.start.x, event.clientY - gesture.start.y) > 8) gesture.moved = true;
    const active = sessionRef.current;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (gesture.moved && active && rect) { setViewport((current) => clampCityViewport({ ...current, x: current.x - dx / (TILE_SIZE * current.zoom), y: current.y - dy / (TILE_SIZE * current.zoom) }, active, rect)); gesture.last = { x: event.clientX, y: event.clientY }; }
  };
  const onPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const gesture = pointerRef.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    if (!gesture.moved) {
      const tile = tileAt(event.clientX, event.clientY);
      const active = sessionRef.current;
      if (tile && active) {
        if (tool === 'roadUpgrade') {
          const key = `${tile.x}:${tile.y}`;
          const tileValue = (active.mapData[tile.x * active.height + tile.y] ?? 0) & TILE_MASK;
          if (!isRoadTile(tileValue)) setFeedback('道路升级只能用于道路路段。');
          else if (upgradedRoads.has(key)) setFeedback('该路段已经升级完成。');
          else if (!isCongestedRoad(active.mapData, active.height, tile.x, tile.y, upgradedRoads)) setFeedback('该路段当前没有拥堵，无需升级。');
          else {
            const nextSnapshot = active.spendFunds(ROAD_UPGRADE_COST);
            if (nextSnapshot === false) setFeedback(`升级需要 $${formatNumber(ROAD_UPGRADE_COST)} 城市资金。`);
            else {
              setUpgradedRoads((current) => new Set(current).add(key));
              setSnapshot(nextSnapshot);
              fundsSnapshotRef.current(nextSnapshot.funds);
              schedulePersist(active);
              setFeedback('道路已拓宽：交通拥堵正在缓解。');
            }
          }
          repaint();
          pointerRef.current = null;
          return;
        }
        const result = active.applyTool(tool, tile.x, tile.y);
        setFeedback(result.message);
        const nextSnapshot = active.snapshot();
        setSnapshot(nextSnapshot);
        fundsSnapshotRef.current(nextSnapshot.funds);
        schedulePersist(active);
        repaint();
      }
    }
    pointerRef.current = null;
  };

  const injectCityFunds = () => {
    const funds = onInjectIsc(injectAmount);
    const active = sessionRef.current;
    if (funds !== false && active) {
      const nextSnapshot = active.injectFunds(funds);
      setSnapshot(nextSnapshot);
      fundsSnapshotRef.current(nextSnapshot.funds);
      schedulePersist(active);
      repaint();
      setFeedback(`已将 ${injectAmount} ISC 注入城市财政。`);
    }
  };

  return <section className="isc-micropolis-city" aria-label="MicropolisCore 网格城市模拟">
    <div className="isc-micropolis-city__topbar"><div><span className="isc-micropolis-city__eyebrow">真实网格模拟 · MicropolisCore</span><h1>冰雪城市建设局</h1></div><button type="button" disabled={!session} className="isc-micropolis-city__pause" onClick={togglePause}>{paused ? '继续模拟' : '暂停模拟'}</button></div>
    <div className="isc-micropolis-city__stats" aria-live="polite"><span>城市资金 <b>${formatNumber(snapshot?.funds ?? cityFunds)}</b></span><span>人口 <b>{formatNumber(snapshot?.population ?? 0)}</b></span><span>道路 <b>{formatNumber(snapshot?.roads ?? 0)}</b></span><span>年份 <b>{snapshot?.year ?? '—'}</b></span><span>污染 <b>{snapshot?.pollution ?? 0}</b></span></div>
    <div className="isc-micropolis-city__economy" aria-label="ISC 与城市资金兑换"><div><strong>ISC 经济桥</strong><span>可用 {formatNumber(iscBalance)} ISC · 1 ISC = $1,000 城市资金</span></div><div className="isc-micropolis-city__economy-actions"><button type="button" className="is-claim" disabled={!session || pendingIsc <= 0 || !onCollectIsc} onClick={onCollectIsc} aria-label={`领取 ${pendingIsc} ISC`}>领取 {formatNumber(pendingIsc)} ISC</button>{[1, 10, 100].map((amount) => <button key={amount} type="button" className={injectAmount === amount ? 'is-active' : ''} onClick={() => setInjectAmount(amount)} disabled={iscBalance < amount}>{amount} ISC</button>)}<button type="button" className="is-inject" onClick={injectCityFunds} disabled={!session || iscBalance < injectAmount}>注入城市</button></div></div>
    <div className="isc-micropolis-city__viewport-controls" role="group" aria-label="地图视角"><button type="button" aria-label="缩小地图" disabled={!session || viewport.zoom <= MIN_CITY_ZOOM} onClick={() => updateViewport(v => ({ ...v, zoom: v.zoom - .25 }))}>−</button><button type="button" aria-label="恢复街区视角" disabled={!session} onClick={() => updateViewport(() => ({ x: session!.width / 2, y: session!.height / 2, zoom: DEFAULT_CITY_ZOOM }))}>{viewport.zoom.toFixed(2)}×</button><button type="button" aria-label="放大地图" disabled={!session || viewport.zoom >= MAX_CITY_ZOOM} onClick={() => updateViewport(v => ({ ...v, zoom: v.zoom + .25 }))}>＋</button></div>
    <div className="isc-micropolis-city__map-wrap"><canvas ref={canvasRef} className="isc-micropolis-city__canvas" data-viewport-x={viewport.x} data-viewport-y={viewport.y} data-viewport-zoom={viewport.zoom} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => { pointerRef.current = null; }} onLostPointerCapture={() => { pointerRef.current = null; }} aria-label="可拖拽的城市网格地图" /><canvas ref={utilityCanvasRef} className="isc-micropolis-city__utility-canvas" aria-hidden="true" /><canvas ref={lightingCanvasRef} className="isc-micropolis-city__lighting-canvas" style={{ opacity: nightOpacity }} aria-hidden="true" /><canvas ref={trafficCanvasRef} data-testid="city-traffic-canvas" className="isc-micropolis-city__lighting-canvas" style={{ opacity: nightOpacity }} aria-hidden="true" /><div className="isc-micropolis-city__day-night" style={{ opacity: nightOpacity }} aria-hidden="true" />{isBlocked && <div className="isc-micropolis-city__blocked" role="alert"><strong>无法启动真实城市模拟</strong><span data-testid="micropolis-wasm-error">阶段：{loadStage} · {loadError}</span><small>真实 WASM 未通过校验，已禁止任何静默回退和假建造。请检查 micropolisengine.wasm、micropolisengine.data 及浏览器资源加载后重试。</small><div className="isc-micropolis-city__diagnostics" aria-label="WASM 排查信息"><span className={isOnline ? 'is-online' : 'is-offline'}><i aria-hidden="true" />网络：{networkLabel}</span><span>缓存版本：{MICROPOLIS_CACHE_VERSION}</span><span className="isc-micropolis-city__cache-name">缓存名：{MICROPOLIS_CACHE_NAME}</span></div><div className="isc-micropolis-city__blocked-actions"><button type="button" onClick={() => window.location.reload()}>重新加载真实 WASM</button><button type="button" className="is-secondary" onClick={() => { void copyTextToClipboard(errorLog).then(() => setCopyStatus('copied')).catch(() => setCopyStatus('failed')); }}>{copyStatus === 'copied' ? '错误日志已复制' : copyStatus === 'failed' ? '复制失败，请手动复制' : '复制错误日志'}</button></div></div>}<div className={`isc-micropolis-city__utility-hud${showCoverage ? ' is-expanded' : ''}`}><button type="button" onClick={() => setShowCoverage((value) => !value)} aria-pressed={showCoverage}>{showCoverage ? '收起覆盖说明' : '查看供电供水覆盖'}</button><div className="isc-micropolis-city__utility-bars"><span className={(snapshot?.powerCoverage ?? 0) >= 80 ? 'is-good' : (snapshot?.powerCoverage ?? 0) >= 40 ? 'is-warning' : 'is-danger'}><i style={{ width: `${snapshot?.powerCoverage ?? 0}%` }} />电力 <b>{snapshot?.powerCoverage ?? 0}%</b></span><span className={(snapshot?.waterCoverage ?? 0) >= 80 ? 'is-good' : (snapshot?.waterCoverage ?? 0) >= 40 ? 'is-warning' : 'is-danger'}><i style={{ width: `${snapshot?.waterCoverage ?? 0}%` }} />供水 <b>{snapshot?.waterCoverage ?? 0}%</b></span></div>{showCoverage && <div className="isc-micropolis-city__utility-legend" aria-label="供电供水覆盖图例"><strong>覆盖图例</strong><span><i className="is-covered" />电力与供水正常</span><span><i className="is-power-only" />仅有电力，缺少供水</span><span><i className="is-uncovered" />电力不足，需要建设电厂或电网</span><small>电力读取真实引擎通电状态。供水是辅助覆盖指标，原版引擎没有市政水网，目前不会因缺水停产。</small></div>}<div className="isc-micropolis-city__demand"><b>原生需求</b><span className={(snapshot?.residentialDemand ?? 0) >= 0 ? 'is-positive' : 'is-negative'}>住宅 {snapshot?.residentialDemand ?? 0}</span><span className={(snapshot?.commercialDemand ?? 0) >= 0 ? 'is-positive' : 'is-negative'}>商业 {snapshot?.commercialDemand ?? 0}</span><span className={(snapshot?.industrialDemand ?? 0) >= 0 ? 'is-positive' : 'is-negative'}>工业 {snapshot?.industrialDemand ?? 0}</span></div></div><span className="isc-micropolis-city__phase" aria-label={`当前时段：${dayPhase}`}>{dayPhase}</span>{isLoading && <div className="isc-micropolis-city__loading" role="status" aria-live="polite"><span className="isc-micropolis-city__loading-mark" aria-hidden="true">✦</span><strong>正在铺开城市街区</strong><span>加载道路、住宅与公共设施…</span><div className="isc-micropolis-city__asset-progress" aria-label="WASM 资源加载信息"><span>来源：<b>{sourceLabel(assetLoadInfo.source)}</b></span><span>WASM：<b>{formatBytes(assetLoadInfo.wasmBytes)}</b></span><span>数据包：<b>{formatBytes(assetLoadInfo.dataBytes)}</b></span><span>合计：<b>{formatBytes((assetLoadInfo.wasmBytes ?? 0) + (assetLoadInfo.dataBytes ?? 0))}</b></span></div><i aria-hidden="true" /></div>}<div className="isc-micropolis-city__hint">单指拖拽移动地图 · 点按建设 · 右侧按钮缩放</div></div>
    <div className="isc-micropolis-city__toolbar" role="toolbar" aria-label="城市建设工具">{MICROPOLIS_TOOLS.map((item) => <button key={item.id} type="button" disabled={!session} className={tool === item.id ? 'is-active' : ''} onClick={() => setTool(item.id)} aria-pressed={tool === item.id}><strong>{item.label}</strong><small>${item.cost}</small></button>)}<button type="button" disabled={!session} className={tool === 'roadUpgrade' ? 'is-active isc-micropolis-city__road-upgrade' : 'isc-micropolis-city__road-upgrade'} onClick={() => setTool('roadUpgrade')} aria-pressed={tool === 'roadUpgrade'}><strong>道路升级</strong><small>${ROAD_UPGRADE_COST}</small></button></div>
    <div className="isc-micropolis-city__feedback" role="status">{feedback}<span className="isc-micropolis-city__save-status">{saveStatus}</span></div>
  </section>;
}
