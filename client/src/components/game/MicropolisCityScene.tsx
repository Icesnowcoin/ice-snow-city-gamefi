import { useCallback, useEffect, useRef, useState } from 'react';
import { Search, Route, House, Store, Factory, Trees, Shield, Flame, PlugZap, Waves, Cable, Pickaxe, Coins, X } from 'lucide-react';
import { inspectCityTile, needsConstructionConfirmation, previewCityConstruction, type ConstructionPreview } from '@/game/micropolis/cityConstruction';
import { buildFirstStoreTemplate, FIRST_STORE, FIRST_STORE_SAVE_KEY, initialQuest, evaluateQuest, stageOf, advancePrepare, claimBounty, parseLevel, serializeLevel, levelAllowsTool, refreshFirstStorePower, isShopPowered, isRoadConnected, type QuestState } from '@/game/micropolis/firstStoreLevel';
import { FirstStoreObjective, FirstStoreMapHints, FirstStoreActions, LEVEL_PLANS, type LevelPlan, type PlanId } from './FirstStoreOverlay';
import { initializeStarterTown } from '@/game/micropolis/micropolisStarterTown';
import { classifyWinterTile, drawWinterCity, winterVisibleBounds, clearWinterCityRendererCache } from '@/game/micropolis/winterCityRenderer';
import { collectWinterWindowLights, collectWinterArtLights } from '@/game/micropolis/winterCityLighting';
import { loadWinterCityArt, getWinterArtReadyCount } from '@/game/micropolis/winterCityArtAssets';
import { FALLBACK_TILE, MICROPOLIS_CACHE_NAME, MICROPOLIS_CACHE_VERSION, MICROPOLIS_HARD_TIMEOUTS, MICROPOLIS_TOOLS, ROAD_UPGRADE_COST, createMicropolisBrowserSession, type MicropolisBrowserPreflight, type MicropolisSession, type MicropolisSnapshot, type MicropolisTool, withMicropolisHardTimeout } from '@/game/micropolis/micropolisBridge';
import { isCoveredByUtility, isZoneTile, REAL_MICROPOLIS_TILES } from '@/game/micropolis/cityUtilityModel';
import { isBuildingConnected } from '@/game/micropolis/utilityNetwork';
import { getDayPhaseLabel, getNightOpacity } from './dayNight';
import { isRoadTile } from './nightLighting';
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
  firstStore?: boolean;
  gameTime: number;
  cityFunds: number;
  iscBalance: number;
  pendingIsc?: number;
  onCollectIsc?: () => void;
  paused?: boolean;
  onPauseChange?: (paused: boolean) => void;
  onInjectIsc: (amount: number) => number | false;
  onFundsSnapshot: (funds: number, newCityCapital?: boolean) => void;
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
    }
  }
  const bounds = winterVisibleBounds(viewport, rect.width, rect.height, session.width, session.height);
  ctx.fillStyle = `rgba(255, 218, 132, ${0.68 * intensity})`;
  for (const light of collectWinterWindowLights(session, bounds)) {
    const px = width / 2 + (light.x - viewport.x) * tilePixels;
    const py = height / 2 + (light.y - viewport.y) * tilePixels;
    ctx.fillRect(px, py, light.width * tilePixels, light.height * tilePixels);
  }
  ctx.globalAlpha = intensity;
  for (const light of collectWinterArtLights(session, bounds)) {
    const px = width / 2 + (light.x - viewport.x) * tilePixels;
    const py = height / 2 + (light.y - viewport.y) * tilePixels;
    ctx.drawImage(light.image, px, py, light.width * tilePixels, light.height * tilePixels);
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
    const road = classifyWinterTile(tile).road;
    const horizontal = road === (2 | 8) ? true : road === (1 | 4) ? false : getTrafficDirection(tileX, tileY) === 'horizontal';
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

export default function MicropolisCityScene({ firstStore = false, gameTime, cityFunds, iscBalance, pendingIsc = 0, onCollectIsc, paused: controlledPaused, onPauseChange, onInjectIsc, onFundsSnapshot }: MicropolisCitySceneProps) {
  const questRef = useRef<QuestState>(initialQuest());
  const levelTimeRef = useRef(2160);
  const [quest, setQuest] = useState<QuestState>(questRef.current);
  const [levelTime, setLevelTime] = useState(2160);
  const [levelPlan, setLevelPlan] = useState<LevelPlan | null>(null);
  const [levelSaveError, setLevelSaveError] = useState<string | null>(null);
  const levelSaveErrorRef = useRef(false);
  const lastStoredLevelRef = useRef<string | null>(null);
  const [levelConflict, setLevelConflict] = useState(false);
  const updateQuest = useCallback((next: QuestState) => { questRef.current = next; setQuest(next); }, []);
  const saveLevelNow = useCallback((active: MicropolisSession) => {
    try {
      if (window.localStorage.getItem(FIRST_STORE_SAVE_KEY) !== lastStoredLevelRef.current) {
        setLevelConflict(true);
        throw new Error('另一页面已更新这份首关。请重新加载最新存档，避免覆盖进度。');
      }
      const serialized = serializeLevel(active, questRef.current, levelTimeRef.current);
      window.localStorage.setItem(FIRST_STORE_SAVE_KEY, serialized);
      lastStoredLevelRef.current = serialized;
      levelSaveErrorRef.current = false;
      setLevelSaveError(null);
      setSaveStatus('关卡已保存 · 原城市未覆盖');
      return true;
    } catch (error) {
      levelSaveErrorRef.current = true;
      setLevelSaveError(error instanceof Error ? error.message : '浏览器存储不可用');
      setSaveStatus('保存失败，已暂停关卡');
      return false;
    }
  }, []);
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
  const pointerRef = useRef<{ id: number; start: Point; last: Point; moved: boolean; tapSlop: number } | null>(null);
  const fundsSnapshotRef = useRef(onFundsSnapshot);
  fundsSnapshotRef.current = onFundsSnapshot;
  const [session, setSession] = useState<MicropolisSession | null>(null);
  const [snapshot, setSnapshot] = useState<MicropolisSnapshot | null>(null);
  const [tool, setTool] = useState<MicropolisTool | 'roadUpgrade'>('query');
  const [construction, setConstruction] = useState<ConstructionPreview | null>(null);
  const [lastAction, setLastAction] = useState<{ x: number; y: number; ok: boolean; message: string } | null>(null);
  const [showEconomy, setShowEconomy] = useState(false);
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
  const nightOpacity = getNightOpacity(firstStore ? levelTime : gameTime);
  const dayPhase = getDayPhaseLabel(firstStore ? levelTime : gameTime);
  pausedRef.current = paused || levelSaveErrorRef.current;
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
    if (dirty && canvas && (atlas?.complete || active.fallback)) drawWinterCity(canvas, active, viewport, atlas);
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
      if (firstStore) { saveLevelNow(active); return; }
      void persistSerializedMicropolisCity(active.saveCitySnapshot()).then((backend) => {
        setSaveStatus(backend === 'indexeddb' ? '已自动保存' : '已保存到浏览器');
      }).catch(() => setSaveStatus('自动保存失败，将继续重试'));
    }, urgent ? 350 : 5000);
  }, [firstStore, saveLevelNow]);

  useEffect(() => {
    let disposed = false;
    const stopArt = loadWinterCityArt(() => {
      if (disposed) return;
      const canvas = canvasRef.current;
      if (canvas) {
        clearWinterCityRendererCache(canvas);
        canvas.dataset.winterArt = String(getWinterArtReadyCount());
      }
      repaintRef.current();
    });
    const atlas = new Image();
    atlas.src = '/micropolis/snow.png';
    atlasRef.current = atlas;
    setLoadStage('browser-preflight');
    createMicropolisBrowserSession((attempt, total, assets) => {
      if (disposed) return;
      setLoadStage(attempt === 1 ? 'browser-preflight' : `wasm-retry-${attempt - 1}`);
      setFeedback(`正在校验真实 WASM…第 ${attempt}/${total} 次尝试`);
      if (assets) setAssetLoadInfo({ source: assets.source, wasmBytes: assets.wasmBytes, dataBytes: assets.dataBytes });
    }, (remainingMs) => {
      if (disposed || remainingMs <= 0) return;
      setLoadStage('resource-rate-limit');
      setFeedback(`资源服务限流，${Math.ceil(remainingMs / 1000)} 秒后自动重试；没有重置城市。`);
    }).then(async (created) => {
      try {
        if (disposed) { created.dispose(); return; }
        setLoadStage('restore-save');
        let persisted = false;
        if (firstStore) {
          // Read failures and corrupt saves must block, never silently recreate a level.
          const raw = window.localStorage.getItem(FIRST_STORE_SAVE_KEY);
          lastStoredLevelRef.current = raw;
          if (raw !== null) {
            const saved = parseLevel(raw);
            await withMicropolisHardTimeout(Promise.resolve(created.restoreCitySnapshot(saved.city)), MICROPOLIS_HARD_TIMEOUTS.restore, 'restore-level');
            if (disposed) { created.dispose(); return; }
            updateQuest(evaluateQuest(created, saved.quest));
            levelTimeRef.current = saved.gameTime ?? 2160;
            setLevelTime(levelTimeRef.current);
            persisted = true;
            setFeedback('已恢复首关地图、资金与委托进度。原有城市存档未改动。');
          } else {
            setLoadStage('first-store-template');
            buildFirstStoreTemplate(created);
            updateQuest(initialQuest());
            if (!saveLevelNow(created)) throw new Error('首关无法写入存档，请允许浏览器本地存储后重试');
            setFeedback('点击描边的电网缺口或底部修复按钮，先预览、再确认施工。');
          }
          const bounds = canvasRef.current?.getBoundingClientRect();
          const zoom = bounds ? Math.max(1.5, Math.min(2, bounds.width / (16 * FIRST_STORE.viewCols), bounds.height / (16 * FIRST_STORE.viewRows))) : 1;
          setViewport({ ...FIRST_STORE.center, zoom });
        } else {
          const saved = await withMicropolisHardTimeout(loadPersistedMicropolisCity(), MICROPOLIS_HARD_TIMEOUTS.restore, 'restore-save');
          if (disposed) { created.dispose(); return; }
          persisted = Boolean(saved);
          if (saved) {
            try {
              await withMicropolisHardTimeout(Promise.resolve(created.restoreCitySnapshot(JSON.stringify(saved.save))), MICROPOLIS_HARD_TIMEOUTS.restore, 'restore-city');
              if (!disposed) setFeedback('已恢复上次城市进度：继续建设你的冰雪城市。');
            } catch { throw new Error('存档无法恢复，原存档已保留；未重置或覆盖你的城市。'); }
          } else {
            setLoadStage('starter-town');
            const starter = initializeStarterTown(created);
            const focus = starter.builtArea ? {
              x: (starter.builtArea.minX + starter.builtArea.maxX) / 2,
              y: (starter.builtArea.minY + starter.builtArea.maxY) / 2,
            } : starter.center;
            if (!disposed) setViewport(current => ({ ...current, ...focus }));
          }
        }
        if (disposed) { created.dispose(); return; }
        const initialSnapshot = created.snapshot();
        sessionRef.current = created;
        setSession(created);
        setSnapshot(initialSnapshot);
        fundsSnapshotRef.current(initialSnapshot.funds, !persisted);
        if (!persisted && !firstStore) {
          setFeedback('起步街区已就绪：扩建住宅，连接道路与电网。选择工具、点选空地，再确认建设。');
          schedulePersist(created);
        }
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
      stopArt();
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
        if (firstStore) updateQuest(evaluateQuest(active, questRef.current));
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
  }, [schedulePersist, firstStore, updateQuest]);

  useEffect(() => {
    const flush = () => {
      const active = sessionRef.current;
      if (!active) return;
      if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
      if (firstStore) { saveLevelNow(active); return; }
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
  }, [repaint, firstStore, saveLevelNow]);

  useEffect(() => {
    if (!firstStore) return;
    let last = performance.now();
    let lastClockPaint = last;
    let lastQuestPaint = last;
    const timer = window.setInterval(() => {
      const now = performance.now();
      const dt = Math.max(0, Math.min(250, now - last));
      last = now;
      const active = sessionRef.current;
      if (!active || document.visibilityState === 'hidden' || pausedRef.current) return;
      // Independent world clock: 100 ms per unit, 4320 units = 7.2 minutes per game day.
      levelTimeRef.current += dt / 100;
      if (now - lastClockPaint >= 500) { setLevelTime(levelTimeRef.current); lastClockPaint = now; }
      if (isShopPowered(active) && isRoadConnected(active)) {
        const next = advancePrepare(questRef.current, dt);
        if (next !== questRef.current) {
          questRef.current = next;
          if (now - lastQuestPaint >= 500 || stageOf(next) === 'claim') { setQuest(next); lastQuestPaint = now; }
        }
      }
    }, 100);
    const resetTime = () => { last = performance.now(); };
    document.addEventListener('visibilitychange', resetTime);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', resetTime); };
  }, [firstStore, updateQuest]);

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
    if (event.isPrimary === false || !sessionRef.current) { if (event.isPrimary === false) pointerRef.current = null; return; }
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    // Capture is an enhancement, never a prerequisite for taps on the canvas.
    pointerRef.current = { id: event.pointerId, start: { x: event.clientX, y: event.clientY }, last: { x: event.clientX, y: event.clientY }, moved: false, tapSlop: event.pointerType === 'touch' ? 12 : 8 };
    try { event.currentTarget.setPointerCapture?.(event.pointerId); } catch { /* WebKit may reject capture after a native browser gesture. */ }
  };
  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const gesture = pointerRef.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    const dx = event.clientX - gesture.last.x;
    const dy = event.clientY - gesture.last.y;
    if (Math.hypot(event.clientX - gesture.start.x, event.clientY - gesture.start.y) > gesture.tapSlop) gesture.moved = true;
    const active = sessionRef.current;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (gesture.moved && active && rect) { setViewport((current) => clampCityViewport({ ...current, x: current.x - dx / (TILE_SIZE * current.zoom), y: current.y - dy / (TILE_SIZE * current.zoom) }, active, rect)); gesture.last = { x: event.clientX, y: event.clientY }; }
  };
  const cancelPointer = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (pointerRef.current?.id === event.pointerId) pointerRef.current = null;
  };
  const onPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const gesture = pointerRef.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    pointerRef.current = null;
    try { if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* Already released by the browser. */ }
    if (!gesture.moved && Math.hypot(event.clientX - gesture.start.x, event.clientY - gesture.start.y) <= gesture.tapSlop) {
      const tile = tileAt(event.clientX, event.clientY);
      const active = sessionRef.current;
      if (tile && active) {
        if (firstStore && !questRef.current.continuing) {
          const st = stageOf(questRef.current);
          if (st === 'power' && FIRST_STORE.powerGap.some(p => Math.abs(p.x - tile.x) <= 1 && Math.abs(p.y - tile.y) <= 1)) chooseLevelPlan('power');
          else if (st === 'road' && tile.y >= 50 && tile.y <= 52 && tile.x >= 55 && tile.x <= 60) chooseLevelPlan(tile.y === 50 ? 'direct' : 'bypass');
          else if (st === 'expand') {
            const i = FIRST_STORE.lots.findIndex(p => Math.abs(p.x - tile.x) <= 1 && Math.abs(p.y - tile.y) <= 1);
            if (i >= 0) chooseLevelPlan(i === 0 ? 'west' : 'east');
            else setFeedback('请选择描边的住宅扩建空地。');
          } else setFeedback(inspectCityTile(active, tile.x, tile.y));
          pointerRef.current = null;
          return;
        }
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
        if (tool === 'query') { setConstruction(null); setFeedback(inspectCityTile(active, tile.x, tile.y)); }
        else if (needsConstructionConfirmation(tool)) {
          const preview = previewCityConstruction(active, tool, tile.x, tile.y);
          setConstruction(preview);
          setFeedback(preview.valid ? `已规划 ${preview.label}，确认后才会建设和扣款。` : preview.reason);
        } else buildAt(tool, tile.x, tile.y);
      }
    }
    pointerRef.current = null;
  };

  const buildAt = (selected: MicropolisTool, x: number, y: number) => {
    const active = sessionRef.current;
    if (!active) return;
    if (firstStore && !levelAllowsTool(questRef.current, selected, x, y)) { setFeedback('请先完成当前关卡步骤。'); return; }
    const beforeFunds = active.snapshot().funds;
    const result = active.applyTool(selected, x, y);
    if (firstStore) { updateQuest(evaluateQuest(active, questRef.current)); saveLevelNow(active); }
    const nextSnapshot = active.snapshot();
    const spent = Math.max(0, beforeFunds - nextSnapshot.funds);
    const message = `${result.message}${spent ? ` · 已扣 $${formatNumber(spent)}` : ''} · 地块 ${x}, ${y}`;
    setFeedback(message);
    setLastAction({ x, y, ok: result.ok, message });
    setSnapshot(nextSnapshot);
    fundsSnapshotRef.current(nextSnapshot.funds);
    schedulePersist(active);
    repaint();
  };
  const confirmConstruction = () => {
    const active = sessionRef.current;
    if (!active || !construction) return;
    // Revalidate against the live engine; simulation can change the site while planning.
    const current = previewCityConstruction(active, construction.tool, construction.x, construction.y);
    if (!current.valid) { setConstruction(current); setFeedback(current.reason); return; }
    setConstruction(null);
    buildAt(current.tool, current.x, current.y);
  };
  const selectTool = (selected: MicropolisTool) => {
    setConstruction(null);
    setLastAction(null);
    setTool(selected);
    const item = MICROPOLIS_TOOLS.find(item => item.id === selected);
    setFeedback(selected === 'query' ? '查看：点按地块查看真实设施；单指拖动移动地图。' : `${item?.label ?? '建设工具'}已选中：${needsConstructionConfirmation(selected) ? '点按空地预览占地，再点“确认建造”' : selected === 'bulldoze' ? '点按要拆除的地块' : '点按空地直接建设'}。拖动只移动地图。`);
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

  const chooseLevelPlan = (id: PlanId) => {
    const active = sessionRef.current;
    const plan = LEVEL_PLANS[id];
    if (!active || levelSaveErrorRef.current || !levelAllowsTool(questRef.current, plan.tool, plan.points[0].x, plan.points[0].y)) return;
    const points = plan.points.filter(p => {
      const base = active.mapData[p.x * active.height + p.y] & 0x03ff;
      return !(plan.tool === 'powerLine' && base >= 208 && base <= 222) && !(plan.tool === 'road' && base >= 64 && base <= 206);
    });
    if (!points.length) { updateQuest(evaluateQuest(active, questRef.current)); setFeedback('该处已完成施工。'); return; }
    setLevelPlan({ ...plan, points, cost: plan.tool === 'residential' ? 100 : points.length * (plan.tool === 'road' ? 10 : 5) });
    setFeedback(`${plan.label}已预览；确认后按原生造价施工，取消不扣款。`);
  };
  const confirmLevelPlan = () => {
    const active = sessionRef.current;
    if (!active || !levelPlan || levelSaveErrorRef.current) return;
    const plan = levelPlan;
    if (!plan.points.every(p => levelAllowsTool(questRef.current, plan.tool, p.x, p.y))) { setLevelPlan(null); return; }
    const previews = plan.points.map(p => previewCityConstruction(active, plan.tool, p.x, p.y));
    // Full footprint + total native cost check BEFORE any mutation. Do not bulldoze occupied cells.
    if (previews.some(p => !p.valid) || active.snapshot().funds < plan.cost) {
      setFeedback(previews.find(p => !p.valid)?.reason ?? '城市资金不足'); return;
    }
    try {
      for (const p of plan.points) {
        const result = active.applyTool(plan.tool, p.x, p.y);
        if (!result.ok) throw new Error(result.message);
      }
      if (plan.tool === 'powerLine') refreshFirstStorePower(active);
      updateQuest(evaluateQuest(active, questRef.current));
      saveLevelNow(active);
      setSnapshot(active.snapshot());
      setLevelPlan(null);
      setFeedback(plan.tool === 'powerLine' ? '电网已修复，商业区原生通电。下一步选择道路路线。' : plan.tool === 'road' ? '真实道路已连通，开始20秒系统开张准备。' : '住宅区已扩建；是否入住和发展仍由引擎决定。');
      repaint();
    } catch (error) {
      // Preserve and save actual mutations if a native operation fails halfway.
      updateQuest(evaluateQuest(active, questRef.current));
      saveLevelNow(active); setSnapshot(active.snapshot()); repaint();
      setFeedback(`施工停止：${error instanceof Error ? error.message : '未知错误'}，已发生的原生结果已保留。`);
    }
  };
  const claimLevel = () => {
    const active = sessionRef.current;
    if (!active || levelSaveErrorRef.current) return;
    const previous = questRef.current;
    const fundsBefore = active.snapshot().funds;
    const result = claimBounty(active, previous);
    if (!result.claimed) return;
    updateQuest(result.state); // Synchronous ref guards consecutive taps before React renders.
    if (!saveLevelNow(active)) {
      active.city.setFunds(fundsBefore);
      updateQuest(previous);
      setFeedback('委托款保存失败，领取已撤销；重试保存后可重新领取。');
    } else setFeedback('系统开张委托完成，+$500 城市资金已到账并保存。不会重复领取。');
    setSnapshot(active.snapshot());
  };
  const continueLevel = () => {
    const active = sessionRef.current;
    if (!active || stageOf(questRef.current) !== 'done') return;
    const previous = questRef.current;
    updateQuest({ ...previous, continuing: true });
    if (!saveLevelNow(active)) { updateQuest(previous); return; }
    setTool('query');
    setFeedback('已保存并解锁自由建设。仍是这座关卡城市；原有城市保留在另一份存档。');
  };

  const icons: Partial<Record<MicropolisTool, typeof Search>> = { query: Search, road: Route, residential: House, commercial: Store, industrial: Factory, park: Trees, police: Shield, fire: Flame, coal: PlugZap, powerLine: Cable, bulldoze: Pickaxe };
  const buildTools = [{ id: 'query' as MicropolisTool, label: '查看', cost: 0 }, ...MICROPOLIS_TOOLS.filter(item => item.id !== 'waterPump' && item.id !== 'waterPipe')];
  const previewPixels = TILE_SIZE * viewport.zoom;
  const freeBuild = Boolean(session) && (!firstStore || quest.continuing);
  const selectedLabel = tool === 'roadUpgrade' ? '道路升级' : buildTools.find(item => item.id === tool)?.label ?? '查看';
  const toolHint = tool === 'query' ? '点地块查看 · 拖动地图 · 先选下方建设工具' : `${selectedLabel}：${needsConstructionConfirmation(tool as MicropolisTool) ? '点空地 → 预览占地 → 确认建造' : tool === 'bulldoze' ? '点地块拆除' : '点空地建设'} · 拖动不会施工`;

  return <section className={`isc-micropolis-city notranslate${firstStore ? ' is-first-store' : ''}${isBlocked ? ' is-blocked' : ''}`} translate="no" aria-label="MicropolisCore 网格城市模拟" data-renderer="winter-city" data-engine-state={session ? 'ready' : isBlocked ? 'blocked' : 'loading'}>
    {firstStore && <FirstStoreObjective quest={quest} funds={snapshot?.funds ?? 500} paused={paused} onPause={togglePause} onExit={() => { const active = sessionRef.current; if (!active || saveLevelNow(active)) window.location.assign('/game'); }} />}
    <div className="isc-micropolis-city__topbar">
      <div><span className="isc-micropolis-city__eyebrow">城市经营</span><h1>冰雪城市</h1></div>
      <button type="button" disabled={!session} className="isc-micropolis-city__pause" onClick={togglePause}>{paused ? '继续模拟' : '暂停模拟'}</button>
    </div>
    <div className="isc-micropolis-city__stats" aria-live="polite">
      <span>城市资金 <b>${formatNumber(snapshot?.funds ?? cityFunds)}</b></span>
      <span>人口 <b>{formatNumber(snapshot?.population ?? 0)}</b></span>
      <span>道路 <b>{formatNumber(snapshot?.roads ?? 0)}</b></span>
    </div>
    <button type="button" className="isc-micropolis-city__finance-toggle" disabled={!session} aria-expanded={showEconomy} aria-controls="city-finance-panel" onClick={() => setShowEconomy(value => !value)}><Coins aria-hidden="true" />城市财政{pendingIsc > 0 && <b>{formatNumber(pendingIsc)} 待领</b>}</button>
    {showEconomy && <div id="city-finance-panel" className="isc-micropolis-city__economy" aria-label="ISC 与城市资金兑换">
      <div><strong>城市财政</strong><span>可用 {formatNumber(iscBalance)} ISC · 1 ISC = $1,000 城市资金</span></div>
      <div className="isc-micropolis-city__economy-actions">
        <button type="button" className="is-claim" disabled={!session || pendingIsc <= 0 || !onCollectIsc} onClick={onCollectIsc} aria-label={`领取 ${pendingIsc} ISC`}>领取 {formatNumber(pendingIsc)} ISC</button>
        {[1, 10, 100].map(amount => <button key={amount} type="button" className={injectAmount === amount ? 'is-active' : ''} onClick={() => setInjectAmount(amount)} disabled={iscBalance < amount}>{amount} ISC</button>)}
        <button type="button" className="is-inject" onClick={injectCityFunds} disabled={!session || iscBalance < injectAmount}>注入城市</button>
      </div>
    </div>}
    <div className="isc-micropolis-city__viewport-controls" role="group" aria-label="地图视角">
      <button type="button" aria-label="放大地图" disabled={!session || viewport.zoom >= MAX_CITY_ZOOM} onClick={() => updateViewport(v => ({ ...v, zoom: v.zoom + .25 }))}>＋</button>
      <button type="button" aria-label="恢复街区视角" disabled={!session} onClick={() => updateViewport(() => ({ ...(firstStore ? FIRST_STORE.center : { x: session!.width / 2, y: session!.height / 2 }), zoom: DEFAULT_CITY_ZOOM }))}>{viewport.zoom.toFixed(2)}×</button>
      <button type="button" aria-label="缩小地图" disabled={!session || viewport.zoom <= MIN_CITY_ZOOM} onClick={() => updateViewport(v => ({ ...v, zoom: v.zoom - .25 }))}>−</button>
    </div>
    <div className="isc-micropolis-city__map-wrap">
      <canvas ref={canvasRef} className="isc-micropolis-city__canvas" data-viewport-x={viewport.x} data-viewport-y={viewport.y} data-viewport-zoom={viewport.zoom} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={cancelPointer} onLostPointerCapture={cancelPointer} aria-label="可拖拽的城市网格地图" />
      <canvas ref={utilityCanvasRef} className="isc-micropolis-city__utility-canvas" aria-hidden="true" />
      <canvas ref={lightingCanvasRef} className="isc-micropolis-city__lighting-canvas" style={{ opacity: nightOpacity }} aria-hidden="true" />
      <canvas ref={trafficCanvasRef} data-testid="city-traffic-canvas" className="isc-micropolis-city__lighting-canvas" style={{ opacity: nightOpacity }} aria-hidden="true" />
      <div className="isc-micropolis-city__day-night" style={{ opacity: nightOpacity }} aria-hidden="true" />
      {freeBuild && tool !== 'query' && <div className="isc-micropolis-city__build-grid" aria-hidden="true" style={{ backgroundSize: `${previewPixels}px ${previewPixels}px`, backgroundPosition: `calc(50% - ${viewport.x * previewPixels}px) calc(50% - ${viewport.y * previewPixels}px)` }} />}
      {freeBuild && lastAction && <div className={`isc-micropolis-city__action-marker${lastAction.ok ? '' : ' is-invalid'}`} data-testid="city-action-marker" aria-hidden="true" style={{ left: `calc(50% + ${(lastAction.x - viewport.x) * previewPixels}px)`, top: `calc(50% + ${(lastAction.y - viewport.y) * previewPixels}px)`, width: previewPixels, height: previewPixels }} />}
      {firstStore && session && <FirstStoreMapHints quest={quest} viewport={viewport} plan={levelPlan} shopDeveloped={(session.mapData[FIRST_STORE.shop.x * session.height + FIRST_STORE.shop.y] & 0x03ff) !== 427} />}
      {construction && <>
        <div className={`isc-micropolis-city__placement${construction.valid ? '' : ' is-invalid'}`} aria-hidden="true" data-testid="city-placement-footprint" style={{ left: `calc(50% + ${(construction.left - viewport.x) * previewPixels}px)`, top: `calc(50% + ${(construction.top - viewport.y) * previewPixels}px)`, width: construction.size * previewPixels, height: construction.size * previewPixels }} />
        <div className="isc-micropolis-city__construction" role="group" aria-label="确认建造">
          <div><strong>{construction.label}</strong><span>{construction.size}×{construction.size} 占地 · ${formatNumber(construction.cost)}</span>{!construction.valid && <small>{construction.reason}</small>}</div>
          <button type="button" disabled={!construction.valid} onClick={confirmConstruction}>确认建造</button>
          <button type="button" className="is-cancel" onClick={() => setConstruction(null)} aria-label="取消建造"><X aria-hidden="true" /></button>
        </div>
      </>}
      {firstStore && levelSaveError && session && <div className="first-store-save-error isc-micropolis-city__blocked" role="alert"><strong>关卡保存失败，已暂停</strong><span>{levelSaveError}</span><small>未重开、未覆盖原城市。请释放浏览器存储空间后重试。</small><button onClick={() => levelConflict ? window.location.reload() : saveLevelNow(session)}>{levelConflict ? '读取最新存档' : '重试保存'}</button></div>}
      {isBlocked && <div className="isc-micropolis-city__blocked" role="alert">
        <strong>无法启动真实城市模拟</strong><span data-testid="micropolis-wasm-error">阶段：{loadStage} · {loadError}</span>
        <small>{firstStore ? '读取失败已阻断，原关卡和原城市存档均未重置或覆盖。' : '真实 WASM 未通过校验，已禁止任何静默回退和假建造。请检查资源加载后重试。'}</small>
        <div className="isc-micropolis-city__diagnostics" aria-label="WASM 排查信息"><span className={isOnline ? 'is-online' : 'is-offline'}><i aria-hidden="true" />网络：{networkLabel}</span><span>缓存版本：{MICROPOLIS_CACHE_VERSION}</span><span className="isc-micropolis-city__cache-name">缓存名：{MICROPOLIS_CACHE_NAME}</span></div>
        <div className="isc-micropolis-city__blocked-actions"><button type="button" onClick={() => window.location.reload()}>重新加载真实 WASM</button><button type="button" className="is-secondary" onClick={() => { void copyTextToClipboard(errorLog).then(() => setCopyStatus('copied')).catch(() => setCopyStatus('failed')); }}>{copyStatus === 'copied' ? '错误日志已复制' : copyStatus === 'failed' ? '复制失败，请手动复制' : '复制错误日志'}</button></div>
      </div>}
      <div className={`isc-micropolis-city__utility-hud${showCoverage ? ' is-expanded' : ''}`}>
        <button type="button" disabled={!session} onClick={() => setShowCoverage(value => !value)} aria-pressed={showCoverage} aria-label={showCoverage ? '收起覆盖说明' : '查看供电供水覆盖'}><PlugZap aria-hidden="true" />水电与需求</button>
        {showCoverage && <>
          <div className="isc-micropolis-city__utility-bars"><span className={(snapshot?.powerCoverage ?? 0) >= 80 ? 'is-good' : 'is-danger'}><i style={{ width: `${snapshot?.powerCoverage ?? 0}%` }} />电力 <b>{snapshot?.powerCoverage ?? 0}%</b></span><span>供水 <b>辅助指标</b></span></div>
          <div className="isc-micropolis-city__utility-legend" aria-label="供电供水覆盖图例"><strong>覆盖图例</strong><span><i className="is-covered" />电力与供水辅助覆盖</span><span><i className="is-power-only" />仅有电力</span><span><i className="is-uncovered" />需要连接电厂与电网</span><small>电力读取真实引擎通电状态。供水是辅助覆盖指标，原版引擎没有市政水网，目前不会因缺水停产。</small></div>
          <div className="isc-micropolis-city__demand"><b>原生需求</b><span>住宅 {snapshot?.residentialDemand ?? 0}</span><span>商业 {snapshot?.commercialDemand ?? 0}</span><span>工业 {snapshot?.industrialDemand ?? 0}</span></div>
        </>}
      </div>
      <span className="isc-micropolis-city__phase" aria-label={`当前时段：${dayPhase}`}>{dayPhase}</span>
      {isLoading && <div className="isc-micropolis-city__loading" role="status" aria-live="polite"><span className="isc-micropolis-city__loading-mark" aria-hidden="true"><House /></span><strong>正在铺开城市街区</strong><span>{loadStage === 'resource-rate-limit' ? feedback : '加载道路、住宅与公共设施…'}</span><div className="isc-micropolis-city__asset-progress" aria-label="WASM 资源加载信息"><span>来源：<b>{sourceLabel(assetLoadInfo.source)}</b></span><span>WASM：<b>{formatBytes(assetLoadInfo.wasmBytes)}</b></span><span>数据包：<b>{formatBytes(assetLoadInfo.dataBytes)}</b></span><span>合计：<b>{formatBytes((assetLoadInfo.wasmBytes ?? 0) + (assetLoadInfo.dataBytes ?? 0))}</b></span></div><i aria-hidden="true" /></div>}
      <div className="isc-micropolis-city__hint">单指拖拽 · 查看地块 · 规划后确认建设</div>
    </div>
    {firstStore && session && <FirstStoreActions quest={quest} plan={levelPlan} funds={snapshot?.funds ?? 0} paused={paused} onPlan={chooseLevelPlan} onConfirm={confirmLevelPlan} onCancel={() => { setLevelPlan(null); setFeedback('已取消施工，没有扣款或改变地图。'); }} onClaim={claimLevel} onContinue={continueLevel} />}
    {freeBuild && !construction && <div className="isc-micropolis-city__tool-hint" role="status"><span>{lastAction?.message ?? toolHint}</span></div>}
    <div style={firstStore && !quest.continuing ? { display: 'none' } : undefined} className="isc-micropolis-city__toolbar" role="toolbar" aria-label="城市建设工具">{buildTools.map(item => { const Icon = icons[item.id] ?? Waves; return <button key={item.id} type="button" data-tool={item.id} disabled={!session} className={tool === item.id ? 'is-active' : ''} onClick={() => selectTool(item.id)} aria-pressed={tool === item.id}><Icon aria-hidden="true" /><strong>{item.label}</strong><small>{item.id === 'query' ? '不扣款' : `$${item.cost}`}</small></button>; })}</div>
    <div className="isc-micropolis-city__feedback" role="status"><span className="isc-micropolis-city__feedback-message">{feedback}</span><span className="isc-micropolis-city__save-status">{saveStatus}</span></div>
  </section>;
}
