import { describe, expect, it } from 'vitest';
import { inspectCityTile, needsConstructionConfirmation, previewCityConstruction } from './cityConstruction';
import type { MicropolisSession } from './micropolisBridge';
function fixture(funds = 20000) {
  return { width: 120, height: 100, mapData: new Uint16Array(12000), snapshot: () => ({ funds }) } as MicropolisSession;
}
describe('Native construction planning', () => {
  it('uses the native 3x3 anchor without changing map or funds', () => {
    const session = fixture();
    const before = new Uint16Array(session.mapData);
    expect(previewCityConstruction(session, 'residential', 60, 50)).toMatchObject({ left: 59, top: 49, size: 3, cost: 100, valid: true });
    expect(session.mapData).toEqual(before);
    expect(session.snapshot().funds).toBe(20000);
  });
  it('uses a 4x4 native footprint for a coal power plant', () => {
    expect(previewCityConstruction(fixture(), 'coal', 60, 50)).toMatchObject({ left: 59, top: 49, size: 4, cost: 3000, valid: true });
  });
  it('refuses overlap, map edges and insufficient funding before native submission', () => {
    const session = fixture();
    session.mapData[61 * 100 + 51] = 64;
    expect(previewCityConstruction(session, 'commercial', 60, 50).valid).toBe(false);
    expect(previewCityConstruction(fixture(), 'industrial', 0, 0).reason).toContain('边界');
    expect(previewCityConstruction(fixture(99), 'residential', 60, 50).reason).toContain('资金不足');
  });
  it('requires confirmation for zones/facilities but keeps quick roads and wires', () => {
    expect(needsConstructionConfirmation('residential')).toBe(true);
    expect(needsConstructionConfirmation('police')).toBe(true);
    expect(needsConstructionConfirmation('road')).toBe(false);
    expect(needsConstructionConfirmation('powerLine')).toBe(false);
    expect(needsConstructionConfirmation('query')).toBe(false);
  });
  it('queries any occupied subtile through the actual native center and power bit', () => {
    const session = fixture();
    session.mapData[60 * 100 + 50] = 244 | 0x0400 | 0x8000;
    session.mapData[61 * 100 + 51] = 248;
    expect(inspectCityTile(session, 61, 51)).toContain('住宅区 · 3×3 占地 · 已接通电力');
    session.mapData[60 * 100 + 50] &= ~0x8000;
    expect(inspectCityTile(session, 61, 51)).toContain('尚未通电');
  });
  it('does not invent occupancy, revenue or water production when inspecting empty terrain', () => {
    expect(inspectCityTile(fixture(), 60, 50)).toContain('空地');
  });
});
