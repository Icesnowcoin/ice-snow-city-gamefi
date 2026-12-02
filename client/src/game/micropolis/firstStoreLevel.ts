import type { MicropolisSession, MicropolisTool } from './micropolisBridge';
import { parseMicropolisCity, restoreMicropolisCity } from './micropolisCitySave';

/**
 * 首关《第一家店开张》：独立的新关卡原生地图模板与任务规则。
 * 方案 A：地图只用真实 session.applyTool 建造；商铺是真实商业区（不伪装成营业中的商店），
 * “开张”是系统委托任务的结果，委托款不是原生税收。通电和道路连通都从真实地图读取。
 * 严禁用于玩家已有城市存档。
 */
export type LevelPoint = Readonly<{ x: number; y: number }>;

export const LEVEL_FUNDS = 500;
export const BOUNTY = 500;
export const PREPARE_MS = 20_000;
export const SETTLE_PHASES = 256;

export const FIRST_STORE = Object.freeze({
  houses: [{ x: 52, y: 48 }, { x: 56, y: 48 }] as readonly LevelPoint[],
  shop: { x: 60, y: 48 } as LevelPoint,
  plant: { x: 46, y: 43 } as LevelPoint,
  powerGap: [{ x: 58, y: 46 }, { x: 59, y: 46 }] as readonly LevelPoint[],
  roadGap: [{ x: 57, y: 50 }, { x: 58, y: 50 }] as readonly LevelPoint[],
  /** 绕行：5 格普通道路，连接西侧既有道路与商铺下方道路。 */
  bypass: [{ x: 55, y: 51 }, { x: 56, y: 51 }, { x: 57, y: 51 }, { x: 58, y: 51 }, { x: 59, y: 51 }] as readonly LevelPoint[],
  lots: [{ x: 52, y: 52 }, { x: 63, y: 52 }] as readonly LevelPoint[],
  center: { x: 55, y: 49 } as LevelPoint,
  /** 镜头固定可见范围（格）。 */
  viewCols: 26,
  viewRows: 17,
});

const TILE_MASK = 0x03ff;
const POWER_BIT = 0x8000;
const ZONE_BIT = 0x0400;
const ROAD_MIN = 64;
const ROAD_MAX = 206;

export const tileValue = (s: MicropolisSession, x: number, y: number): number => s.mapData[x * s.height + y] ?? 0;
const isRoad = (v: number) => (v & TILE_MASK) >= ROAD_MIN && (v & TILE_MASK) <= ROAD_MAX;

export function settle(session: MicropolisSession, phases = SETTLE_PHASES): void {
  for (let i = 0; i < phases; i += 1) session.tick();
}

export interface LevelTemplateResult { templateCost: number; powered: boolean; roadConnected: boolean }

export function buildFirstStoreTemplate(session: MicropolisSession): LevelTemplateResult {
  if (session.fallback === true || typeof session.city?.init !== 'function' || typeof session.city?.clearMap !== 'function') {
    throw new Error('首关必须使用真实 MicropolisCore WASM，不支持 fallback');
  }
  if (session.width < 70 || session.height < 64) throw new Error('原生地图尺寸不足以放置首关街区');
  const { city } = session;
  city.init();
  city.clearMap();
  city.setEnableDisasters(false);
  city.setCityTax(7);
  city.setCityName('Ice Snow First Store');
  city.cityTime = 0;
  city.seedRandom(11);
  city.setFunds(30_000);
  const before = Number(city.totalFunds);
  const build = (tool: MicropolisTool, x: number, y: number) => {
    const r = session.applyTool(tool, x, y);
    if (!r.ok) throw new Error(`首关模板建造失败 ${tool} (${x},${y})：${r.message}`);
  };
  build('coal', FIRST_STORE.plant.x, FIRST_STORE.plant.y);
  for (let x = 48; x <= 66; x += 1) build('road', x, 50);
  for (const h of FIRST_STORE.houses) build('residential', h.x, h.y);
  build('commercial', FIRST_STORE.shop.x, FIRST_STORE.shop.y);
  for (let x = 47; x <= 62; x += 1) build('powerLine', x, 46);
  city.setSpeed(1);
  city.setPasses(5);
  city.simPaused = false;
  settle(session, 64);
  const poweredBefore = isShopPowered(session);
  const roadBefore = isRoadConnected(session);
  if (!poweredBefore || !roadBefore) throw new Error('首关模板自检失败：断开前街区必须真实通电且道路连通');
  for (const p of FIRST_STORE.powerGap) build('bulldoze', p.x, p.y);
  for (const p of FIRST_STORE.roadGap) build('bulldoze', p.x, p.y);
  settle(session, 64);
  city.setSpeed(3);
  city.setPasses(1);
  const templateCost = before - Number(city.totalFunds);
  city.setFunds(LEVEL_FUNDS);
  city.simUpdate();
  city.updateMaps();
  if (isShopPowered(session) || isRoadConnected(session)) throw new Error('首关模板自检失败：两处真实故障未形成');
  return { templateCost, powered: false, roadConnected: false };
}

/** 商铺中心格的原生 PWRBIT。 */
export function isShopPowered(s: MicropolisSession): boolean {
  const value = tileValue(s, FIRST_STORE.shop.x, FIRST_STORE.shop.y);
  return (value & (POWER_BIT | ZONE_BIT)) === (POWER_BIT | ZONE_BIT) && (value & TILE_MASK) >= 423 && (value & TILE_MASK) <= 609;
}

/** 西侧住宅下方道路与商铺下方道路是否由真实道路图块连通（4 邻域）。 */
export function isRoadConnected(s: MicropolisSession): boolean {
  const start = { x: FIRST_STORE.houses[0].x, y: 50 };
  const goal = { x: FIRST_STORE.shop.x, y: 50 };
  if (!isRoad(tileValue(s, start.x, start.y)) || !isRoad(tileValue(s, goal.x, goal.y))) return false;
  const seen = new Set<number>([start.x * s.height + start.y]);
  const queue = [start];
  while (queue.length) {
    const p = queue.shift()!;
    if (p.x === goal.x && p.y === goal.y) return true;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = p.x + dx; const ny = p.y + dy;
      if (nx < 0 || ny < 0 || nx >= s.width || ny >= s.height) continue;
      const key = nx * s.height + ny;
      if (seen.has(key) || !isRoad(tileValue(s, nx, ny))) continue;
      seen.add(key); queue.push({ x: nx, y: ny });
    }
  }
  return false;
}

/** 空地块中心是否已有真实住宅区（ZONEBIT + 住宅图块范围）。 */
export function expandedLots(s: MicropolisSession): number {
  return FIRST_STORE.lots.filter((lot) => {
    const v = tileValue(s, lot.x, lot.y);
    const base = v & TILE_MASK;
    return (v & ZONE_BIT) !== 0 && base >= 240 && base <= 404;
  }).length;
}

export type QuestStage = 'power' | 'road' | 'prepare' | 'claim' | 'expand' | 'done';
export interface QuestState {
  v: 1;
  powerDone: boolean;
  roadDone: boolean;
  /** 只在修电修路完成、页面可见且未暂停时累计，不依赖世界日历。 */
  prepareMs: number;
  claimed: boolean;
  expanded: boolean;
  continuing?: boolean;
}

export const initialQuest = (): QuestState => ({ v: 1, powerDone: false, roadDone: false, prepareMs: 0, claimed: false, expanded: false });

export function stageOf(q: QuestState): QuestStage {
  if (!q.powerDone) return 'power';
  if (!q.roadDone) return 'road';
  if (!q.claimed) return q.prepareMs >= PREPARE_MS ? 'claim' : 'prepare';
  if (!q.expanded) return 'expand';
  return 'done';
}

/** 从真实地图读取完成度；已完成的步骤只增不减。 */
export function evaluateQuest(s: MicropolisSession, q: QuestState): QuestState {
  const powerDone = q.powerDone || isShopPowered(s);
  const roadDone = q.roadDone || isRoadConnected(s);
  const expanded = q.expanded || (q.claimed && expandedLots(s) > 0);
  return powerDone === q.powerDone && roadDone === q.roadDone && expanded === q.expanded ? q : { ...q, powerDone, roadDone, expanded };
}

export function advancePrepare(q: QuestState, dtMs: number): QuestState {
  if (!q.powerDone || !q.roadDone || q.claimed || q.prepareMs >= PREPARE_MS) return q;
  const dt = Math.max(0, Math.min(dtMs, 250));
  return dt === 0 ? q : { ...q, prepareMs: Math.min(PREPARE_MS, q.prepareMs + dt) };
}

/** 一次性领取。已领取、未到时间或未修好都不会注资。 */
export function claimBounty(s: MicropolisSession, q: QuestState): { state: QuestState; claimed: boolean } {
  if (q.claimed || !q.powerDone || !q.roadDone || q.prepareMs < PREPARE_MS || !isShopPowered(s) || !isRoadConnected(s)) return { state: q, claimed: false };
  s.injectFunds(BOUNTY);
  return { state: { ...q, claimed: true }, claimed: true };
}

/** 关卡存档：地图、资金与任务状态放在同一个 JSON 中一次写入，保证一致。 */
export const FIRST_STORE_SAVE_KEY = 'ice-snow-city:first-store-level:v1';
export interface LevelSave { v: 1; city: string; quest: QuestState; savedAtMs: number; gameTime?: number }

export function serializeLevel(s: MicropolisSession, quest: QuestState, gameTime = 2160): string {
  return JSON.stringify({ v: 1, city: s.saveCitySnapshot(), quest, savedAtMs: Date.now(), gameTime } satisfies LevelSave);
}

export function parseLevel(raw: string): LevelSave {
  const data = JSON.parse(raw) as Partial<LevelSave>;
  if (data.v !== 1 || typeof data.city !== 'string' || !data.quest || data.quest.v !== 1) throw new Error('首关存档格式无效');
  const q = data.quest;
  if (['powerDone', 'roadDone', 'claimed', 'expanded'].some(k => typeof q[k as keyof QuestState] !== 'boolean')
    || !Number.isFinite(q.prepareMs) || q.prepareMs < 0 || q.prepareMs > PREPARE_MS
    || (q.claimed && (!q.powerDone || !q.roadDone || q.prepareMs !== PREPARE_MS))
    || (q.expanded && !q.claimed) || (q.continuing && !q.expanded)
    || (q.continuing !== undefined && typeof q.continuing !== 'boolean')
    || !Number.isFinite(data.savedAtMs)
    || (data.gameTime !== undefined && (!Number.isFinite(data.gameTime) || data.gameTime < 0))) throw new Error('首关任务存档无效');
  const city = parseMicropolisCity(data.city);
  if (!Number.isFinite(city.funds) || city.funds! < 0) throw new Error('首关资金存档无效');
  if (city.width !== 120 || city.height !== 100) throw new Error('首关地图尺寸无效');
  // Decode into temporary buffers BEFORE native init or localStorage writes.
  restoreMicropolisCity(city, city.width, city.height, new Uint16Array(city.width * city.height), new Uint16Array(city.width * city.height));
  return data as LevelSave;
}

/**
 * 原生电力扫描存在相位延迟。两格电线铺好后，仅有界推进到引擎自己的通电结果。
 * 不写地图/PWRBIT/需求；不修改游戏日历（4320×100ms），保留发生的原生收支。
 */
export function refreshFirstStorePower(s: MicropolisSession): number {
  if (!FIRST_STORE.powerGap.every(p => (tileValue(s, p.x, p.y) & 0x4000) !== 0)) return 0;
  let phases = 0;
  while (!isShopPowered(s) && phases < 128) { s.tick(); phases += 1; }
  if (!isShopPowered(s)) throw new Error('真实电网尚未通电，请检查线路');
  return phases;
}

/** 引导阶段只允许在任务施工位置建设；继续经营后解除限制。 */
export function levelAllowsTool(q: QuestState, tool: MicropolisTool, x: number, y: number): boolean {
  if (q.continuing || tool === 'query') return true;
  const contains = (ps: readonly LevelPoint[]) => ps.some(p => p.x === x && p.y === y);
  const stage = stageOf(q);
  if (stage === 'power') return tool === 'powerLine' && contains(FIRST_STORE.powerGap);
  if (stage === 'road') return tool === 'road' && contains([...FIRST_STORE.roadGap, ...FIRST_STORE.bypass]);
  if (stage === 'expand') return tool === 'residential' && contains(FIRST_STORE.lots);
  return false;
}
