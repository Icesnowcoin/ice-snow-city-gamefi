import { describe, expect, it } from 'vitest';
import { createMicropolisSession, type MicropolisSession } from './micropolisBridge';
import {
  BOUNTY, FIRST_STORE, LEVEL_FUNDS, PREPARE_MS, advancePrepare, buildFirstStoreTemplate, claimBounty, evaluateQuest,
  initialQuest, isRoadConnected, isShopPowered, parseLevel, serializeLevel, settle, stageOf,
} from './firstStoreLevel';

async function fresh(): Promise<MicropolisSession> {
  const s = await createMicropolisSession();
  buildFirstStoreTemplate(s);
  return s;
}
const wire = (s: MicropolisSession) => { for (const p of FIRST_STORE.powerGap) expect(s.applyTool('powerLine', p.x, p.y).ok).toBe(true); settle(s); };
const direct = (s: MicropolisSession) => { for (const p of FIRST_STORE.roadGap) expect(s.applyTool('road', p.x, p.y).ok).toBe(true); };
const bypass = (s: MicropolisSession) => { for (const p of FIRST_STORE.bypass) expect(s.applyTool('road', p.x, p.y).ok).toBe(true); };

describe('首关《第一家店开张》（真实 WASM）', () => {
  it('新关卡起步：$500、断电、断路，两个问题都未解决', async () => {
    const s = await fresh();
    try {
      expect(s.snapshot().funds).toBe(LEVEL_FUNDS);
      expect(isShopPowered(s)).toBe(false);
      expect(isRoadConnected(s)).toBe(false);
      expect(stageOf(evaluateQuest(s, initialQuest()))).toBe('power');
    } finally { s.dispose(); }
  }, 120_000);

  it.each([['短路 $20', direct, 20], ['绕路 $50', bypass, 50]] as const)('完整通关（%s）：修电→修路→20秒→一次领款→扩建', async (_n, road, roadCost) => {
    const s = await fresh();
    try {
      let q = initialQuest();
      wire(s);
      expect(s.snapshot().funds).toBe(LEVEL_FUNDS - 10);
      q = evaluateQuest(s, q);
      expect(stageOf(q)).toBe('road');
      road(s);
      expect(s.snapshot().funds).toBe(LEVEL_FUNDS - 10 - roadCost);
      q = evaluateQuest(s, q);
      expect(stageOf(q)).toBe('prepare');
      // 未满 20 秒不能领取
      q = advancePrepare(q, 200);
      expect(claimBounty(s, q).claimed).toBe(false);
      for (let i = 0; i < 100; i += 1) q = advancePrepare(q, 250);
      expect(q.prepareMs).toBe(PREPARE_MS);
      const before = s.snapshot().funds;
      const first = claimBounty(s, q);
      expect(first.claimed).toBe(true);
      expect(s.snapshot().funds).toBe(before + BOUNTY);
      // 重复领取不再注资
      const second = claimBounty(s, first.state);
      expect(second.claimed).toBe(false);
      expect(s.snapshot().funds).toBe(before + BOUNTY);
      q = evaluateQuest(s, first.state);
      expect(stageOf(q)).toBe('expand');
      const lot = FIRST_STORE.lots[0];
      expect(s.applyTool('residential', lot.x, lot.y).ok).toBe(true);
      q = evaluateQuest(s, q);
      expect(stageOf(q)).toBe('done');
      expect(s.snapshot().funds).toBeGreaterThan(0);
    } finally { s.dispose(); }
  }, 120_000);

  it('不修电或不连路，不会进入准备阶段，也不会计时和领款', async () => {
    const s = await fresh();
    try {
      let q = evaluateQuest(s, initialQuest());
      q = advancePrepare(q, 250);
      expect(q.prepareMs).toBe(0);
      expect(claimBounty(s, { ...q, prepareMs: PREPARE_MS }).claimed).toBe(false);
      wire(s);
      q = advancePrepare(evaluateQuest(s, q), 250);
      expect(q.prepareMs).toBe(0); // 路没通
      expect(stageOf(q)).toBe('road');
      expect(s.snapshot().funds).toBe(LEVEL_FUNDS - 10);
    } finally { s.dispose(); }
  }, 120_000);

  it('资金不足时建造失败且不扣款', async () => {
    const s = await fresh();
    try {
      s.city.setFunds(3);
      const r = s.applyTool('powerLine', FIRST_STORE.powerGap[0].x, FIRST_STORE.powerGap[0].y);
      expect(r.ok).toBe(false);
      expect(s.snapshot().funds).toBe(3);
    } finally { s.dispose(); }
  }, 120_000);

  it('地图、资金、任务状态同一份存档：恢复后一致且不能再次领款', async () => {
    const a = await fresh();
    let raw = '';
    try {
      wire(a); direct(a);
      let q = evaluateQuest(a, initialQuest());
      for (let i = 0; i < 100; i += 1) q = advancePrepare(q, 250);
      q = claimBounty(a, q).state;
      raw = serializeLevel(a, q);
    } finally { a.dispose(); }
    const saved = parseLevel(raw);
    const b = await createMicropolisSession();
    try {
      b.restoreCitySnapshot(saved.city);
      const q = evaluateQuest(b, saved.quest);
      expect(q.claimed).toBe(true);
      expect(b.snapshot().funds).toBe(LEVEL_FUNDS - 10 - 20 + BOUNTY);
      expect(isShopPowered(b)).toBe(true);
      expect(isRoadConnected(b)).toBe(true);
      const before = b.snapshot().funds;
      expect(claimBounty(b, q).claimed).toBe(false);
      expect(b.snapshot().funds).toBe(before);
    } finally { b.dispose(); }
  }, 120_000);

  it('损坏的关卡存档被明确拒绝', () => {
    expect(() => parseLevel('{"v":2}')).toThrow();
    expect(() => parseLevel('not json')).toThrow();
  });
});
