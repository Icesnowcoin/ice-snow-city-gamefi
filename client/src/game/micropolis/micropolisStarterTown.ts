import type { MicropolisSession, MicropolisSnapshot, MicropolisTool } from './micropolisBridge';

export type StarterTownPoint = Readonly<{ x: number; y: number }>;
export type StarterTownArea = Readonly<{ minX: number; minY: number; maxX: number; maxY: number }>;
export type StarterTownZone = StarterTownPoint & Readonly<{ tool: 'residential' | 'commercial' | 'industrial' }>;
export interface StarterTownResult {
  /** False on a repeated call: no map, money, date, or simulation mutation occurred. */
  initialized: boolean;
  center: StarterTownPoint;
  builtArea: StarterTownArea;
  /** Inclusive bounds, all initially clear native DIRT; these are hints, not reservations. */
  buildableAreas: readonly StarterTownArea[];
  expansionLots: readonly StarterTownZone[];
  zones: readonly StarterTownZone[];
  powerPlant: StarterTownPoint;
  startingFunds: number;
  /** One-time new-city grant = net starting cash + authoritative native tool costs. Never revenue. */
  initializationGrant: number;
  constructionCost: number;
  warmupTicks: number;
  warmupCityTimes: number;
  snapshot: MicropolisSnapshot;
}

export const STARTER_TOWN_FUNDS = 20_000;
const CONSTRUCTION_ALLOWANCE = 10_000;
// 16 real phases / cityTime, 4 cityTimes / month. Never cross the first
// annual budget at cityTime 48, so no operating losses are erased by the grant.
const MAX_WARMUP_CYCLES = 40;
const MIN_RESIDENTIAL_HOUSES = 6;
const CENTER = Object.freeze({ x: 60, y: 50 });
const BUILT_AREA = Object.freeze({ minX: 46, minY: 40, maxX: 82, maxY: 62 });
const POWER_PLANT = Object.freeze({ x: 80, y: 58 });
const ZONES: readonly StarterTownZone[] = Object.freeze([
  Object.freeze({ tool: 'residential', x: 50, y: 48 } as const),
  Object.freeze({ tool: 'residential', x: 54, y: 48 } as const),
  Object.freeze({ tool: 'residential', x: 58, y: 48 } as const),
  Object.freeze({ tool: 'commercial', x: 64, y: 48 } as const),
  Object.freeze({ tool: 'industrial', x: 72, y: 52 } as const),
  Object.freeze({ tool: 'industrial', x: 76, y: 52 } as const),
]);
const EXPANSION_LOTS: readonly StarterTownZone[] = Object.freeze([
  Object.freeze({ tool: 'residential', x: 50, y: 52 } as const),
  Object.freeze({ tool: 'commercial', x: 64, y: 52 } as const),
  Object.freeze({ tool: 'industrial', x: 80, y: 48 } as const),
]);
const BUILDABLE_AREAS: readonly StarterTownArea[] = Object.freeze([
  Object.freeze({ minX: 49, minY: 51, maxX: 58, maxY: 53 }),
  Object.freeze({ minX: 62, minY: 51, maxX: 67, maxY: 53 }),
  Object.freeze({ minX: 79, minY: 47, maxX: 83, maxY: 49 }),
  Object.freeze({ minX: 35, minY: 30, maxX: 85, maxY: 39 }),
  Object.freeze({ minX: 35, minY: 64, maxX: 85, maxY: 75 }),
]);
// Weak keys do not retain a disposed native heap. Mark before mutation so a failed
// initialization cannot silently reset cash/overwrite a partially built city on retry.
const attempted = new WeakSet<MicropolisSession>();
const completed = new WeakMap<MicropolisSession, Omit<StarterTownResult, 'initialized' | 'snapshot'>>();

/**
 * Destructive NEW-CITY setup only. The caller must restore an existing save instead
 * of calling this function. It cannot identify saves across new Session objects.
 *
 * clearMap() alone leaves haight's census, valves, histories and power grid alive.
 * The shipped native init() runs simInit + initSimMemory + doSimInit, clearing those
 * through the real engine. We keep the callback bound and do not replace the heap.
 * All subsequent map changes are authoritative doTool calls via session.applyTool;
 * no direct map writes, PWRBIT injection, auxiliary water rules or fake population.
 */
export function initializeStarterTown(session: MicropolisSession): StarterTownResult {
  const previous = completed.get(session);
  if (previous) return { ...previous, initialized: false, snapshot: session.snapshot() };
  if (attempted.has(session)) throw new Error('起步城初始化曾失败；请关闭此 session 并重新创建原生城市');
  if (session.fallback === true || typeof session.city?.init !== 'function' || typeof session.city?.clearMap !== 'function') {
    throw new Error('起步城必须使用真实 MicropolisCore WASM，不支持 fallback');
  }
  if (session.width < 86 || session.height < 76) throw new Error('原生地图尺寸不足以放置起步街区');
  attempted.add(session);
  const { city } = session;
  city.init();
  city.clearMap();
  city.setEnableDisasters(false);
  city.setCityTax(7);
  city.setCityName('Ice Snow Starter Town');
  // Native init starts at cityTime=50 (1901); a new town begins in Jan 1900.
  // This is set BEFORE warmup, never rewound to hide simulation/tax outcomes.
  city.cityTime = 0;
  city.seedRandom(5);
  city.setFunds(STARTER_TOWN_FUNDS + CONSTRUCTION_ALLOWANCE);
  let constructionCost = 0;
  const build = (tool: MicropolisTool, x: number, y: number) => {
    const before = Number(city.totalFunds);
    const result = session.applyTool(tool, x, y);
    if (!result.ok) throw new Error(`原生起步城建造失败 ${tool} (${x},${y})：${result.message}`);
    constructionCost += before - Number(city.totalFunds);
  };

  // Cross-shaped main streets with vacant roadside lots, not a dense example city.
  for (let x = 46; x <= 80; x += 1) build('road', x, 50);
  for (let y = 40; y <= 62; y += 1) if (y !== 50) build('road', 60, y);
  for (const zone of ZONES) build(zone.tool, zone.x, zone.y);
  build('coal', POWER_PLANT.x, POWER_PLANT.y);
  // Wires behind the lots; real road/wire crossings are produced by TOOL_WIRE.
  for (let x = 49; x <= 78; x += 1) build('powerLine', x, 46);
  for (let x = 48; x <= 78; x += 1) build('powerLine', x, 54);
  for (let y = 46; y <= 53; y += 1) build('powerLine', 48, y);
  for (let y = 47; y <= 58; y += 1) if (y !== 54) build('powerLine', 78, y);
  for (const x of [50, 54, 58, 64]) build('park', x, 45);
  build('park', 62, 56);

  // Speed 1 performs native power/land scans every two city cycles. Five passes
  // compensate its frame throttle: each session.tick advances one native phase.
  // Disclosed, bounded NEW-CITY warmup: at most ten native months, ending on a
  // full census boundary with several actual houses and a developed industry.
  // Vacant residential centers remain FREEZ while individual houses grow around
  // them; do not force dense buildings or treat an undeveloped zone as a building.
  city.setSpeed(1);
  city.setPasses(5);
  city.simPaused = false;
  const startTime = Number(city.cityTime);
  let warmupTicks = 0;
  let ready = false;
  try {
    for (let cycle = 0; cycle < MAX_WARMUP_CYCLES; cycle += 1) {
      for (let phase = 0; phase < 16; phase += 1) { session.tick(); warmupTicks += 1; }
      const snapshot = session.snapshot();
      // Native getPopulation() uses this classic RCI scaling. Check evaluation
      // freshness, but never assign population/census fields from the game layer.
      const censusPopulation = (Number(city.resPop) + (Number(city.comPop) + Number(city.indPop)) * 8) * 20;
      const houses = session.mapData.filter((tile) => (tile & 0x03ff) >= 249 && (tile & 0x03ff) <= 260).length;
      const developedIndustry = ZONES.some((zone) => zone.tool === 'industrial'
        && (session.mapData[zone.x * session.height + zone.y] & 0x03ff) !== 616);
      const developed = houses >= MIN_RESIDENTIAL_HOUSES && Number(city.resPop) === houses
        && Number(city.indPop) > 0 && developedIndustry && snapshot.powerCoverage === 100;
      if (developed && snapshot.population > 0 && snapshot.population === censusPopulation) {
        ready = true;
        break;
      }
      if (developed && Number(city.totalPop) > 0) {
        // Ask the engine to evaluate its own census on the next phase 0. Its normal
        // evaluation otherwise waits until the annual tax boundary (48 cityTimes).
        city.doInitialEval = true;
      }
    }
    if (!ready) throw new Error('原生起步城在十个月有界预热内未形成多户通电住宅和真实工业');
  } finally {
    city.setSpeed(3);
    city.setPasses(1);
  }
  // Discard unused construction allowance. Actual seed cost is disclosed below;
  // setFunds is NEW-CITY capital, not tax/profit and never runs again for this session.
  city.setFunds(STARTER_TOWN_FUNDS);
  city.simUpdate();
  city.updateMaps();
  const result = {
    center: CENTER, builtArea: BUILT_AREA, buildableAreas: BUILDABLE_AREAS,
    expansionLots: EXPANSION_LOTS, zones: ZONES, powerPlant: POWER_PLANT,
    startingFunds: STARTER_TOWN_FUNDS, initializationGrant: STARTER_TOWN_FUNDS + constructionCost,
    constructionCost, warmupTicks, warmupCityTimes: Number(city.cityTime) - startTime,
  };
  completed.set(session, result);
  return { ...result, initialized: true, snapshot: session.snapshot() };
}
