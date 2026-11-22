import { describe, expect, it, vi } from 'vitest';
import { createMicropolisSession, type MicropolisSession } from './micropolisBridge';
import { initializeStarterTown, STARTER_TOWN_FUNDS, type StarterTownArea } from './micropolisStarterTown';

const TILE_MASK = 0x03ff;
const ZONE_BIT = 0x0400;
const CONDUCTIVE_BIT = 0x4000;
const POWER_BIT = 0x8000;
const tileAt = (session: MicropolisSession, x: number, y: number) => session.mapData[x * session.height + y];
const baseAt = (session: MicropolisSession, x: number, y: number) => tileAt(session, x, y) & TILE_MASK;
const nativePopulation = (session: MicropolisSession) => (session.city.resPop + (session.city.comPop + session.city.indPop) * 8) * 20;
const mapRoads = (session: MicropolisSession) => session.mapData.filter((tile) => (tile & TILE_MASK) >= 64 && (tile & TILE_MASK) < 208).length;
const mapHouses = (session: MicropolisSession) => session.mapData.filter((tile) => (tile & TILE_MASK) >= 249 && (tile & TILE_MASK) <= 260).length;
function nativeDiagnostics(session: MicropolisSession) {
  return { ...session.snapshot(), cityTime: session.city.cityTime, phaseCycle: session.city.phaseCycle,
    totalPop: session.city.totalPop, censusPopulation: nativePopulation(session), mapRoads: mapRoads(session),
    mapHouses: mapHouses(session), cashFlow: session.city.cashFlow };
}
function expectClear(session: MicropolisSession, area: StarterTownArea) {
  for (let x = area.minX; x <= area.maxX; x += 1) {
    for (let y = area.minY; y <= area.maxY; y += 1) expect(tileAt(session, x, y), `空地 ${x},${y}`).toBe(0);
  }
}
function conductiveNetwork(session: MicropolisSession, start: { x: number; y: number }) {
  const queue = [start];
  const visited = new Set<string>([`${start.x},${start.y}`]);
  for (let i = 0; i < queue.length; i += 1) {
    const { x, y } = queue[i];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      const key = `${nx},${ny}`;
      if (nx < 0 || ny < 0 || nx >= session.width || ny >= session.height || visited.has(key)) continue;
      if ((tileAt(session, nx, ny) & CONDUCTIVE_BIT) === 0) continue;
      visited.add(key);
      queue.push({ x: nx, y: ny });
    }
  }
  return visited;
}

// Every session uses the production bridge and shipped .wasm/.data. No fallback,
// mock engine, manual map/PWRBIT writes, vi.resetModules or test-only session loader.
describe('真实 MicropolisCore WASM 新手起步城', () => {
  it('用原生新城init清除haight统计，有限预热真实人口、电力和清晰的可扩张街区', async () => {
    const session = await createMicropolisSession();
    try {
      expect(Boolean(session.fallback)).toBe(false);
      const oldStats = session.snapshot();
      expect(oldStats.roads).toBeGreaterThan(100);
      session.city.clearMap();
      // Regression proof: clearMap alone does NOT reset the loaded census.
      expect(session.snapshot().roads).toBe(oldStats.roads);
      expect(session.snapshot().population).toBe(oldStats.population);
      const applyTool = vi.spyOn(session, 'applyTool');
      const result = initializeStarterTown(session);
      expect(result.initialized).toBe(true);
      expect(result.center).toEqual({ x: 60, y: 50 });
      expect(result.snapshot.funds).toBe(STARTER_TOWN_FUNDS);
      expect(result.snapshot.population).toBeGreaterThan(0);
      expect(result.snapshot.population).toBeLessThan(2000);
      expect(result.snapshot.residential).toBeGreaterThanOrEqual(6);
      expect(result.snapshot.industrial).toBeGreaterThan(0);
      expect(result.zones.some((zone) => zone.tool === 'industrial' && baseAt(session, zone.x, zone.y) !== 616)).toBe(true);
      expect(result.snapshot.roads).toBe(57);
      expect(result.snapshot.powerCoverage).toBe(100);
      expect(session.city.coalPowerPop).toBe(1);
      expect(session.city.nuclearPowerPop).toBe(0);
      expect(session.city.policeStationPop).toBe(0);
      expect(session.city.fireStationPop).toBe(0);
      expect(session.city.cashFlow).toBe(0); // No annual collection/profit fabricated by warmup.
      expect(session.city.initSimLoad).toBe(0);
      expect(session.city.phaseCycle).toBe(0); // Census is complete, not midway through mapScan.
      expect(session.city.resPop).toBe(result.snapshot.residential);
      expect(session.city.cityPop).toBe((session.city.resPop + (session.city.comPop + session.city.indPop) * 8) * 20);
      expect(result.warmupTicks).toBeGreaterThan(0);
      expect(result.warmupTicks).toBeLessThanOrEqual(40 * 16);
      expect(result.warmupCityTimes).toBeLessThanOrEqual(40);
      expect(result.warmupTicks).toBe(result.warmupCityTimes * 16);
      expect(result.snapshot.year).toBe(1900);
      expect(result.snapshot.month).toBeLessThanOrEqual(10);
      expect(session.city.simPasses).toBe(1);
      expect(session.city.simSpeed).toBe(3);
      expect(result.constructionCost).toBeGreaterThan(3000);
      expect(result.constructionCost).toBeLessThan(5000);
      expect(result.initializationGrant).toBe(result.constructionCost + STARTER_TOWN_FUNDS);
      expect(applyTool.mock.calls.every(([tool]) => ['road', 'residential', 'commercial', 'industrial', 'coal', 'powerLine', 'park'].includes(tool))).toBe(true);
      expect(session.networkState.powerLines.size).toBe(0);
      expect(session.networkState.waterPipes.size).toBe(0);

      for (let x = 46; x <= 80; x += 1) expect(baseAt(session, x, 50)).toBeGreaterThanOrEqual(64);
      for (let x = 46; x <= 80; x += 1) expect(baseAt(session, x, 50)).toBeLessThan(208);
      for (let y = 40; y <= 62; y += 1) {
        expect(baseAt(session, 60, y)).toBeGreaterThanOrEqual(64);
        expect(baseAt(session, 60, y)).toBeLessThan(208);
      }
      expect(baseAt(session, 60, 50)).toBe(76); // Native 4-way intersection.
      expect(baseAt(session, 48, 50)).toBe(77); // Native horizontal road / vertical wire crossing.
      expect(tileAt(session, 48, 50) & CONDUCTIVE_BIT).toBe(CONDUCTIVE_BIT);
      expect(baseAt(session, 52, 46)).toBeGreaterThanOrEqual(208);
      expect(baseAt(session, 52, 46)).toBeLessThanOrEqual(222);
      expect(tileAt(session, 52, 46) & CONDUCTIVE_BIT).toBe(CONDUCTIVE_BIT);
      const connected = conductiveNetwork(session, result.powerPlant);
      for (const zone of result.zones) {
        const nativeTile = tileAt(session, zone.x, zone.y);
        expect(nativeTile & ZONE_BIT).toBe(ZONE_BIT);
        expect(nativeTile & CONDUCTIVE_BIT).toBe(CONDUCTIVE_BIT);
        expect(nativeTile & POWER_BIT).toBe(POWER_BIT);
        expect(connected.has(`${zone.x},${zone.y}`)).toBe(true);
        const ranges = { residential: [240, 404], commercial: [423, 609], industrial: [612, 692] };
        expect(nativeTile & TILE_MASK).toBeGreaterThanOrEqual(ranges[zone.tool][0]);
        expect(nativeTile & TILE_MASK).toBeLessThanOrEqual(ranges[zone.tool][1]);
      }
      const houses = session.mapData.filter((tile) => (tile & TILE_MASK) >= 249 && (tile & TILE_MASK) <= 260);
      expect(houses.length).toBe(result.snapshot.residential); // Native single-house census, not fake population.
      const occupied = session.mapData.filter((tile) => tile !== 0).length;
      expect(occupied).toBeLessThan(300);
      expect(occupied / session.mapData.length).toBeLessThan(0.025);
      for (const area of result.buildableAreas) expectClear(session, area);
      expectClear(session, { minX: 0, minY: 0, maxX: 25, maxY: 99 });
      console.info('[WASM starter]', JSON.stringify({ fallback: false, ...result, occupiedTiles: occupied }));
    } finally { session.dispose(); }
  }, 30_000);

  it('起步后继续真实模拟768tick：逐阶段道路合理，年度评估不混入haight人口且保留原生经营亏损', async () => {
    const session = await createMicropolisSession();
    try {
      initializeStarterTown(session);
      const records = [nativeDiagnostics(session)];
      const startTime = session.city.cityTime;
      let annualCashFlow: number | undefined;
      for (let tick = 1; tick <= 768; tick += 1) {
        session.tick();
        // Native census is intentionally partial between phases 0..8; do not
        // "fix" it with hand-written counters or assert a complete count mid-scan.
        expect(session.city.roadTotal).toBeGreaterThanOrEqual(0);
        expect(session.city.roadTotal).toBeLessThanOrEqual(57);
        expect(session.snapshot().population).toBeLessThan(2000);
        if (session.city.phaseCycle === 0) {
          expect(session.city.roadTotal).toBe(mapRoads(session));
          expect(session.city.coalPowerPop).toBe(1);
          expect(session.snapshot().powerCoverage).toBe(100);
        }
        if (session.city.cityTime % 48 === 0 && session.city.phaseCycle === 10) {
          annualCashFlow = session.city.cashFlow;
          expect(session.snapshot().population).toBe(nativePopulation(session));
          expect(annualCashFlow).toBeLessThan(0);
          expect(session.snapshot().funds).toBe(STARTER_TOWN_FUNDS + annualCashFlow!);
        }
        if (tick % 128 === 0) records.push(nativeDiagnostics(session));
      }
      expect(session.city.cityTime - startTime).toBe(48);
      expect(annualCashFlow).toBeDefined();
      expect(session.snapshot().funds).toBeLessThan(STARTER_TOWN_FUNDS);
      console.info('[WASM starter subsequent 768 ticks]', JSON.stringify(records));
    } finally { session.dispose(); }
  }, 30_000);

  it('预留空地可建三区，原生扣费并通电；同session重复调用不重置现有城市资金/地图/日期', async () => {
    const session = await createMicropolisSession();
    try {
      expect(Boolean(session.fallback)).toBe(false);
      const result = initializeStarterTown(session);
      for (const lot of result.expansionLots) {
        expectClear(session, { minX: lot.x - 1, minY: lot.y - 1, maxX: lot.x + 1, maxY: lot.y + 1 });
        const before = session.city.totalFunds;
        expect(session.applyTool(lot.tool, lot.x, lot.y).ok).toBe(true);
        expect(session.city.totalFunds).toBe(before - 100); // Clean DIRT lots: native $100, no auto-bulldoze surcharge.
        expect(tileAt(session, lot.x, lot.y) & ZONE_BIT).toBe(ZONE_BIT);
        expect(tileAt(session, lot.x, lot.y) & CONDUCTIVE_BIT).toBe(CONDUCTIVE_BIT);
      }
      const fundsAfterBuild = STARTER_TOWN_FUNDS - 300;
      expect(session.snapshot().funds).toBe(fundsAfterBuild);
      for (let phase = 0; phase < 16 * 6; phase += 1) session.tick();
      for (const lot of result.expansionLots) expect(tileAt(session, lot.x, lot.y) & POWER_BIT).toBe(POWER_BIT);
      expect(session.snapshot().powerCoverage).toBe(100);
      expect(session.snapshot().funds).toBe(fundsAfterBuild);
      const before = session.saveCitySnapshot();
      const nativeTime = session.city.cityTime;
      const applyTool = vi.spyOn(session, 'applyTool');
      const repeated = initializeStarterTown(session);
      expect(repeated.initialized).toBe(false);
      expect(repeated.snapshot.funds).toBe(fundsAfterBuild);
      expect(applyTool).not.toHaveBeenCalled();
      expect(session.saveCitySnapshot()).toBe(before);
      expect(session.city.cityTime).toBe(nativeTime);
      console.info('[WASM starter expansion]', JSON.stringify({ fallback: false, nativeZoneCost: 100, fundsAfterBuild, poweredLots: 3, repeatedInitializationChangedCity: false }));
    } finally { session.dispose(); }
  }, 30_000);

  it('起步电网真实断线后原生扫描失电，重接原生电线后扫描恢复供电', async () => {
    const session = await createMicropolisSession();
    try {
      expect(Boolean(session.fallback)).toBe(false);
      const result = initializeStarterTown(session);
      expect(session.snapshot().powerCoverage).toBe(100);
      const before = session.snapshot().funds;
      // One unambiguous wire tile separates the plant from both rear wire buses.
      expect(baseAt(session, 78, 56)).toBeGreaterThanOrEqual(208);
      expect(baseAt(session, 78, 56)).toBeLessThanOrEqual(222);
      expect(session.applyTool('bulldoze', 78, 56).ok).toBe(true);
      expect(tileAt(session, 78, 56)).toBe(0);
      expect(session.snapshot().funds).toBe(before - 1);
      expect(session.snapshot().powerCoverage).toBe(100); // doTool does not spoof a scan.
      for (let phase = 0; phase < 16 * 6; phase += 1) session.tick();
      expect(session.city.coalPowerPop).toBe(1);
      expect(session.snapshot().powerCoverage).toBe(0);
      for (const zone of result.zones) expect(tileAt(session, zone.x, zone.y) & POWER_BIT).toBe(0);
      expect(session.applyTool('powerLine', 78, 56).ok).toBe(true);
      expect(session.snapshot().funds).toBe(before - 6);
      expect(tileAt(session, 78, 56) & CONDUCTIVE_BIT).toBe(CONDUCTIVE_BIT);
      expect(session.snapshot().powerCoverage).toBe(0);
      for (let phase = 0; phase < 16 * 6; phase += 1) session.tick();
      expect(session.snapshot().powerCoverage).toBe(100);
      for (const zone of result.zones) expect(tileAt(session, zone.x, zone.y) & POWER_BIT).toBe(POWER_BIT);
      expect(session.networkState.powerLines.size).toBe(0);
      console.info('[WASM starter power scan]', JSON.stringify({ fallback: false, coverageBefore: 100, disconnectedCoverage: 0, reconnectedCoverage: 100, nativeReconnectCost: 5 }));
    } finally { session.dispose(); }
  }, 30_000);

  it('新会话仅恢复已有存档而不初始化：真实堆地图、电线、建设和资金完整保留', async () => {
    const original = await createMicropolisSession();
    let saved: string;
    let expectedMap: number[];
    let expectedMop: number[];
    let expectedPopulation: number;
    let expectedHouses: number;
    let expectedPowerCoverage: number;
    try {
      const starter = initializeStarterTown(original);
      const lot = starter.expansionLots[0];
      expect(original.applyTool(lot.tool, lot.x, lot.y).ok).toBe(true);
      expect(original.applyTool('road', 40, 50).ok).toBe(true);
      saved = original.saveCitySnapshot();
      expectedMap = Array.from(original.mapData);
      expectedMop = Array.from(original.mopData);
      expectedHouses = mapHouses(original);
      expectedPopulation = nativePopulation(original);
      expectedPowerCoverage = original.snapshot().powerCoverage;
    } finally { original.dispose(); }
    const restored = await createMicropolisSession();
    try {
      expect(Boolean(restored.fallback)).toBe(false);
      expect(restored.city.roadTotal).toBeGreaterThan(2000); // Real Haight, not a mock empty heap.
      // Mirrors the required production branch: saved city => restore, NEVER initializeStarterTown.
      restored.restoreCitySnapshot(saved);
      expect(Array.from(restored.mapData)).toEqual(expectedMap);
      expect(Array.from(restored.mopData)).toEqual(expectedMop);
      expect(restored.snapshot().funds).toBe(STARTER_TOWN_FUNDS - 110);
      expect(restored.city.roadTotal).toBe(58);
      expect(restored.snapshot().roads).toBe(mapRoads(restored));
      expect(restored.city.resPop).toBe(expectedHouses);
      expect(restored.snapshot().population).toBe(expectedPopulation);
      expect(restored.snapshot().population).toBe(nativePopulation(restored));
      expect(restored.city.coalPowerPop).toBe(1);
      expect(restored.city.nuclearPowerPop).toBe(0);
      expect(restored.city.phaseCycle).toBe(0);
      expect(restored.city.initSimLoad).toBe(0);
      expect(restored.snapshot().powerCoverage).toBe(expectedPowerCoverage); // Preserve saved PWRBIT, including an as-yet unscanned expansion.
      expect(baseAt(restored, 40, 50)).toBeGreaterThanOrEqual(64);
      expect(tileAt(restored, 50, 52) & ZONE_BIT).toBe(ZONE_BIT);
      expect(tileAt(restored, 52, 46) & CONDUCTIVE_BIT).toBe(CONDUCTIVE_BIT);
      const before = restored.snapshot().funds;
      expect(restored.applyTool('powerLine', 40, 45).ok).toBe(true);
      expect(restored.snapshot().funds).toBe(before - 5);
      const records = [nativeDiagnostics(restored)];
      for (let tick = 1; tick <= 512; tick += 1) {
        restored.tick();
        expect(restored.city.roadTotal).toBeGreaterThanOrEqual(0);
        expect(restored.city.roadTotal).toBeLessThanOrEqual(58);
        expect(restored.snapshot().population).toBeGreaterThan(0);
        expect(restored.snapshot().population).toBeLessThan(2000);
        if (restored.city.phaseCycle === 0) {
          expect(restored.city.roadTotal).toBe(mapRoads(restored));
          expect(restored.snapshot().powerCoverage).toBe(100);
          expect(restored.city.coalPowerPop).toBe(1);
        }
        if (tick % 128 === 0) records.push(nativeDiagnostics(restored));
      }
      expect(restored.snapshot().funds).toBe(before - 5); // No annual tax boundary in restore rebuild + 32 cityTimes.
      // Restore is not permission to regenerate a player's town or top up cash.
      // Repeat on the same heap to catch stable callback/table lifetime failures.
      restored.restoreCitySnapshot(saved);
      expect(Array.from(restored.mapData)).toEqual(expectedMap);
      expect(Array.from(restored.mopData)).toEqual(expectedMop);
      expect(restored.snapshot().funds).toBe(STARTER_TOWN_FUNDS - 110);
      expect(restored.snapshot().roads).toBe(58);
      expect(restored.snapshot().population).toBe(expectedPopulation);
      restored.tick(); // A disposed/replaced native callback would abort here.
      console.info('[WASM starter restore]', JSON.stringify({ fallback: false, mapRestored: true, fundsRestored: before, nativeBuildAfterRestore: true, records }));
    } finally { restored.dispose(); }
  }, 30_000);

  it('原生恢复在初始化前验证完整存档；坏档不能清空现有城市或重置资金', async () => {
    const session = await createMicropolisSession();
    try {
      initializeStarterTown(session);
      const before = session.saveCitySnapshot();
      const beforeTime = session.city.cityTime;
      const broken = { ...JSON.parse(before), mopData: 'AA==' };
      expect(() => session.restoreCitySnapshot(JSON.stringify(broken))).toThrow(/数据长度/);
      expect(session.saveCitySnapshot()).toBe(before);
      expect(session.city.cityTime).toBe(beforeTime);
      expect(session.snapshot().roads).toBe(57);
      expect(session.snapshot().funds).toBe(STARTER_TOWN_FUNDS);
    } finally { session.dispose(); }
  }, 30_000);
});
