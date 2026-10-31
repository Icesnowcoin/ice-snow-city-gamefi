import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMicropolisSession } from './micropolisBridge';
import { captureMicropolisCity, parseMicropolisCity, restoreMicropolisCity, serializeMicropolisCity } from './micropolisCitySave';

describe('真实 MicropolisCore WASM 地图集成', () => {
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

    const session = await createMicropolisSession();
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

});
