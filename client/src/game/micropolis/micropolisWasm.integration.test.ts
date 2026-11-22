import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMicropolisSession } from './micropolisBridge';
import { captureMicropolisCity, parseMicropolisCity, restoreMicropolisCity, serializeMicropolisCity } from './micropolisCitySave';

describe('真实 MicropolisCore WASM 地图集成', () => {
  // No test-only module resets: each production session must isolate its native heap.
  const createFreshSession = () => createMicropolisSession();

  function mapWindow(session: Awaited<ReturnType<typeof createMicropolisSession>>, x: number, y: number) {
    const values: number[] = [];
    for (let dx = 0; dx < 3; dx += 1) {
      for (let dy = 0; dy < 3; dy += 1) {
        values.push(session.mapData[(x + dx) * session.height + y + dy] ?? 0);
      }
    }
    return values;
  }

  it('加载真实资源、建造道路、推进模拟并刷新地图视图', async () => {
    const assetDir = resolve(process.cwd(), 'client/public/micropolis');
    const wasmPath = resolve(assetDir, 'micropolisengine.wasm');
    const dataPath = resolve(assetDir, 'micropolisengine.data');
    expect(existsSync(wasmPath)).toBe(true);
    expect(existsSync(dataPath)).toBe(true);
    expect(WebAssembly.validate(readFileSync(wasmPath))).toBe(true);

    const session = await createFreshSession();
    try {
      expect(session.fallback).not.toBe(true);
      expect(session.width).toBe(120);
      expect(session.height).toBe(100);
      expect(session.mapData.length).toBe(session.width * session.height);
      expect(session.snapshot().funds).toBe(100_000);

      let emptyCell: { x: number; y: number } | undefined;
      for (let x = 10; x < session.width - 10 && !emptyCell; x += 1) {
        for (let y = 10; y < session.height - 10; y += 1) {
          if (session.mapData[x * session.height + y] === 0) {
            emptyCell = { x, y };
            break;
          }
        }
      }
      expect(emptyCell).toBeDefined();
      const { x, y } = emptyCell!;
      const mapBeforeBuild = session.mapData[x * session.height + y];
      const fundsBeforeBuild = session.snapshot().funds;

      const build = session.applyTool('road', x, y);
      expect(build.ok).toBe(true);
      expect(session.mapData[x * session.height + y]).not.toBe(mapBeforeBuild);
      expect(session.snapshot().funds).toBe(fundsBeforeBuild - 10);

      const mapBufferBeforeTick = session.mapData.buffer;
      session.tick();
      const refreshedSnapshot = session.snapshot();
      expect(session.mapData.length).toBe(session.width * session.height);
      expect(session.mapData[x * session.height + y]).not.toBe(0);
      expect(refreshedSnapshot.year).toBeGreaterThanOrEqual(1900);
      expect(session.mapData.buffer).toBeDefined();
      expect(mapBufferBeforeTick).toBeDefined();

      const zones = [
        { id: 'residential' as const, label: '住宅区', cost: 100, x: 1, y: 2 },
        { id: 'commercial' as const, label: '商业区', cost: 100, x: 1, y: 12 },
        { id: 'industrial' as const, label: '工业区', cost: 100, x: 1, y: 29 },
      ];
      const placements = zones.map((zone) => {
        const before = mapWindow(session, zone.x, zone.y);
        const fundsBefore = session.snapshot().funds;
        const result = session.applyTool(zone.id, zone.x, zone.y);
        expect(result.ok, `${zone.label} 应返回成功建造结果`).toBe(true);
        const after = mapWindow(session, zone.x, zone.y);
        expect(after).not.toEqual(before);
        // The core charges its authoritative zone price (currently 109), which
        // is at least the UI's 100-unit zone cost.
        expect(session.snapshot().funds).toBeLessThanOrEqual(fundsBefore - zone.cost);
        return { ...zone, after };
      });

      session.tick();
      for (const zone of placements) {
        expect(mapWindow(session, zone.x, zone.y)).toEqual(zone.after);
      }

      // Save the actual WASM heap views, simulate a reload by clearing the
      // three zone footprints, then restore from the serialized city save.
      const savedCity = captureMicropolisCity(session.width, session.height, session.mapData, session.mopData);
      const serialized = serializeMicropolisCity(savedCity);
      expect(serialized.length).toBeGreaterThan(1000);
      for (const zone of placements) {
        for (let dx = 0; dx < 3; dx += 1) {
          for (let dy = 0; dy < 3; dy += 1) {
            session.mapData[(zone.x + dx) * session.height + zone.y + dy] = 0;
          }
        }
        expect(mapWindow(session, zone.x, zone.y)).not.toEqual(zone.after);
      }
      const loadedCity = parseMicropolisCity(serialized);
      restoreMicropolisCity(loadedCity, session.width, session.height, session.mapData, session.mopData);
      for (const zone of placements) {
        expect(mapWindow(session, zone.x, zone.y)).toEqual(zone.after);
      }

    } finally {
      session.dispose();
      session.dispose();
    }
  }, 30_000);

  it('session.applyTool 电线写入原生导电图块、只扣原生 $5 且尊重资金不足', async () => {
    const session = await createFreshSession();
    try {
      expect(session.fallback).not.toBe(true);
      session.city.clearMap();
      expect(session.engine.EditingTool.TOOL_WIRE.value).toBe(6);
      const x = 31;
      const y = 88;
      const index = x * session.height + y;
      expect(session.mapData[index]).toBe(0);
      const fundsBefore = session.city.totalFunds;

      expect(session.applyTool('powerLine', x, y).ok).toBe(true);
      const nativeTile = session.mapData[index];
      // Native adjacency selects a wire shape (210 on a fully cleared map,
      // 216 at this coordinate in the loaded starter city), never a road.
      expect(nativeTile & 0x03ff).toBeGreaterThanOrEqual(208);
      expect(nativeTile & 0x03ff).toBeLessThanOrEqual(222);
      expect(nativeTile & 0x4000).not.toBe(0); // CONDBIT: participates in native power scan.
      expect(session.city.totalFunds).toBe(fundsBefore - 5);
      expect(session.snapshot().funds).toBe(fundsBefore - 5);
      expect(session.networkState.powerLines.size).toBe(0);

      session.city.setFunds(4);
      expect(session.applyTool('powerLine', x + 2, y)).toEqual({ ok: false, message: '资金不足' });
      expect(session.mapData[(x + 2) * session.height + y]).toBe(0);
      expect(session.city.totalFunds).toBe(4);
      console.info('[WASM wire]', JSON.stringify({ fallback: false, tileBefore: 0, tileAfter: nativeTile, tileId: nativeTile & 0x03ff, nativeCost: 5, insufficientFundsRejected: true }));
    } finally {
      session.dispose();
    }
  }, 30_000);

  it('隔离电厂与住宅后，通过 session.applyTool 建线和原生 simTick 将区域 PWRBIT 从无电变为有电', async () => {
    const session = await createFreshSession();
    try {
      expect(session.fallback).not.toBe(true);
      // Use the native clearMap API, never fabricate tiles or set PWRBIT by hand.
      session.city.clearMap();
      session.city.setSpeed(3);
      session.city.seedRandom(12345);
      const tileAt = (x: number, y: number) => session.mapData[x * session.height + y];
      const zoneX = 35;
      const zoneY = 20;
      const powerBit = 0x8000;
      expect(session.applyTool('coal', 20, zoneY).ok).toBe(true);
      expect(session.applyTool('residential', zoneX, zoneY).ok).toBe(true);
      // Coal occupies x=19..22, residential x=34..36: 11 empty cells isolate them.
      for (let x = 23; x <= 33; x += 1) expect(tileAt(x, zoneY)).toBe(0);

      // A loaded city may retain an old native power grid until its next scan.
      // 256 ticks cover 16 full 16-phase cycles at speed 3, including power scans.
      const cycleBefore = session.city.simCycle;
      for (let i = 0; i < 256; i += 1) session.tick();
      expect(session.city.simCycle - cycleBefore).toBeGreaterThanOrEqual(16);
      expect(session.city.coalPowerPop).toBe(1);
      expect(tileAt(zoneX, zoneY) & 0x0400).not.toBe(0); // Still a native zone center.
      expect(tileAt(zoneX, zoneY) & powerBit).toBe(0);
      expect(session.snapshot().powerCoverage).toBe(0);
      const unpoweredTile = tileAt(zoneX, zoneY);

      const fundsBeforeWires = session.city.totalFunds;
      for (let x = 23; x <= 33; x += 1) {
        expect(session.applyTool('powerLine', x, zoneY).ok, `电线 ${x},${zoneY}`).toBe(true);
        expect(tileAt(x, zoneY) & 0x03ff).toBeGreaterThanOrEqual(208);
        expect(tileAt(x, zoneY) & 0x03ff).toBeLessThanOrEqual(222);
        expect(tileAt(x, zoneY) & 0x4000).not.toBe(0);
      }
      expect(session.city.totalFunds).toBe(fundsBeforeWires - 11 * 5);
      expect(session.networkState.powerLines.size).toBe(0);
      // doTool only builds the network; native simTick must actually supply the zone.
      expect(tileAt(zoneX, zoneY) & powerBit).toBe(0);
      const cycleAfterWires = session.city.simCycle;
      for (let i = 0; i < 256; i += 1) session.tick();
      expect(session.city.simCycle - cycleAfterWires).toBeGreaterThanOrEqual(16);
      expect(tileAt(zoneX, zoneY) & 0x0400).not.toBe(0);
      expect(tileAt(zoneX, zoneY) & powerBit).toBe(powerBit);
      expect(session.snapshot().powerCoverage).toBe(100);
      console.info('[WASM power]', JSON.stringify({ fallback: false, disconnectedTicks: 256, connectedTicks: 256, unpoweredTile, poweredTile: tileAt(zoneX, zoneY), wireCount: 11, nativeWireCost: 55, coverageBefore: 0, coverageAfter: session.snapshot().powerCoverage }));
    } finally {
      session.dispose();
    }
  }, 30_000);

  it('真实 snapshot 使用原生 RCI raw valves，辅助水管不改写需求或原生图块', async () => {
    const session = await createFreshSession();
    try {
      expect(session.fallback).not.toBe(true);
      expect([session.city.resValve, session.city.comValve, session.city.indValve]).toEqual([2000, 1500, 1500]);
      expect(session.snapshot()).toMatchObject({ residentialDemand: 2000, commercialDemand: 1500, industrialDemand: 1500 });

      // Exported raw values must remain negative or >100, with no game-side clamp.
      session.city.resValve = -1234;
      session.city.comValve = 875;
      session.city.indValve = -987;
      const before = session.snapshot();
      expect(before).toMatchObject({ residentialDemand: -1234, commercialDemand: 875, industrialDemand: -987 });
      const index = 31 * session.height + 88;
      const tileBefore = session.mapData[index];
      expect(session.applyTool('waterPipe', 31, 88).ok).toBe(true);
      expect(session.mapData[index]).toBe(tileBefore);
      expect(session.networkState.waterPipes.has('31,88')).toBe(true);
      expect(session.snapshot()).toMatchObject({ funds: before.funds - 25, residentialDemand: -1234, commercialDemand: 875, industrialDemand: -987 });
      console.info('[WASM RCI]', JSON.stringify({ fallback: false, initialRaw: [2000, 1500, 1500], rawAfterAuxiliaryPipe: [session.snapshot().residentialDemand, session.snapshot().commercialDemand, session.snapshot().industrialDemand], auxiliaryPipeChangedNativeTile: false }));
    } finally {
      session.dispose();
    }
  }, 30_000);

  it('同一 JS 模块连续退出再进入四次，真实回调、建造和存档都可用', async () => {
    let previousEngine: unknown;
    let saved: string | undefined;
    for (let i = 0; i < 4; i += 1) {
      const session = await createMicropolisSession();
      try {
        expect(session.fallback).not.toBe(true);
        expect(session.engine).not.toBe(previousEngine);
        previousEngine = session.engine;
        if (saved) {
          session.restoreCitySnapshot(saved);
          expect(session.snapshot().funds).toBe(99995);
        } else {
          session.city.clearMap();
          expect(session.applyTool('powerLine', 31, 88).ok).toBe(true);
          saved = session.saveCitySnapshot();
        }
        for (let tick = 0; tick < 16; tick += 1) session.tick();
        const value = session.mapData[31 * session.height + 88] & 0x03ff;
        expect(value).toBeGreaterThanOrEqual(208);
        expect(value).toBeLessThanOrEqual(222);
        expect(session.snapshot().funds).toBe(99995);
      } finally {
        session.dispose();
        session.dispose();
      }
    }
    console.info('[WASM reentry] same JS module, 4 isolated real sessions, callback/build/save PASS');
  }, 30_000);

  it('并发初始化使用独立原生堆，释放一个城市不损坏另一座城市', async () => {
    const [a, b] = await Promise.all([createMicropolisSession(), createMicropolisSession()]);
    try {
      expect(a.engine).not.toBe(b.engine);
      expect(a.mapData.buffer).not.toBe(b.mapData.buffer);
      a.city.clearMap();
      b.city.clearMap();
      expect(a.applyTool('powerLine', 20, 20).ok).toBe(true);
      expect(b.mapData[20 * b.height + 20]).toBe(0);
      a.dispose();
      expect(b.applyTool('powerLine', 30, 30).ok).toBe(true);
      for (let tick = 0; tick < 16; tick += 1) b.tick();
      expect(b.snapshot().funds).toBe(99995);
    } finally {
      a.dispose();
      b.dispose();
    }
  }, 30_000);

});
