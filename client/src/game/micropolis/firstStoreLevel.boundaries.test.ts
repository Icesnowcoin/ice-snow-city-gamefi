import { beforeAll, describe, expect, it } from 'vitest';
import { previewCityConstruction } from './cityConstruction';
import { createMicropolisSession, type MicropolisSession, type MicropolisTool } from './micropolisBridge';
import {
  FIRST_STORE, LEVEL_FUNDS, PREPARE_MS, advancePrepare, buildFirstStoreTemplate, claimBounty,
  evaluateQuest, expandedLots, initialQuest, isRoadConnected, isShopPowered, levelAllowsTool,
  parseLevel, refreshFirstStorePower, serializeLevel, settle, stageOf, tileValue,
  type LevelPoint, type LevelSave, type QuestState,
} from './firstStoreLevel';

const POWER_BIT = 0x8000;
const CONDUCT_BIT = 0x4000;
const TILE_MASK = 0x03ff;

// Every integration case owns a real isolated native session, including cleanup on failure.
async function withSession(run: (session: MicropolisSession) => void, template = true): Promise<void> {
  const session = await createMicropolisSession();
  try {
    expect(session.fallback).not.toBe(true);
    if (template) buildFirstStoreTemplate(session);
    run(session);
  } finally {
    session.dispose();
  }
}

function build(session: MicropolisSession, tool: MicropolisTool, points: readonly LevelPoint[]): void {
  for (const point of points) {
    const result = session.applyTool(tool, point.x, point.y);
    expect(result.ok, `${tool} (${point.x},${point.y}): ${result.message}`).toBe(true);
  }
}

function repairPower(session: MicropolisSession): void {
  build(session, 'powerLine', FIRST_STORE.powerGap);
  const phases = refreshFirstStorePower(session);
  expect(phases).toBeGreaterThan(0);
  expect(phases).toBeLessThanOrEqual(128);
  expect(tileValue(session, FIRST_STORE.shop.x, FIRST_STORE.shop.y) & POWER_BIT).toBe(POWER_BIT);
}

function readyToClaim(session: MicropolisSession): QuestState {
  repairPower(session);
  build(session, 'road', FIRST_STORE.roadGap);
  let quest = evaluateQuest(session, initialQuest());
  expect(stageOf(quest)).toBe('prepare');
  for (let elapsed = 0; elapsed < PREPARE_MS; elapsed += 250) quest = advancePrepare(quest, 250);
  expect(stageOf(quest)).toBe('claim');
  return quest;
}

describe('首关 A 边界（真实 MicropolisCore WASM，无 mock/fallback）', () => {
  it('模板断开前：真实电厂、电线和道路使商铺 PWRBIT 通电且道路连通；推土后两处故障成立', async () => {
    await withSession(session => {
      const { city } = session;
      city.init();
      city.clearMap();
      city.setEnableDisasters(false);
      city.setCityTax(7);
      city.setCityName('Ice Snow First Store');
      city.cityTime = 0;
      city.seedRandom(11);
      city.setFunds(30_000);
      build(session, 'coal', [FIRST_STORE.plant]);
      for (let x = 48; x <= 66; x += 1) build(session, 'road', [{ x, y: 50 }]);
      build(session, 'residential', FIRST_STORE.houses);
      build(session, 'commercial', [FIRST_STORE.shop]);
      for (let x = 47; x <= 62; x += 1) build(session, 'powerLine', [{ x, y: 46 }]);
      city.setSpeed(1);
      city.setPasses(5);
      city.simPaused = false;
      settle(session, 64);

      expect(tileValue(session, FIRST_STORE.shop.x, FIRST_STORE.shop.y) & POWER_BIT).toBe(POWER_BIT);
      expect(isShopPowered(session)).toBe(true);
      expect(isRoadConnected(session)).toBe(true);
      build(session, 'bulldoze', FIRST_STORE.powerGap);
      build(session, 'bulldoze', FIRST_STORE.roadGap);
      settle(session, 64);
      expect(tileValue(session, FIRST_STORE.shop.x, FIRST_STORE.shop.y) & POWER_BIT).toBe(0);
      expect(isShopPowered(session)).toBe(false);
      expect(isRoadConnected(session)).toBe(false);
    }, false);
  }, 120_000);

  it('refreshFirstStorePower 缺线时不推进；补齐两格原生导电电线后在 128 phase 内真实通电', async () => {
    await withSession(session => {
      expect(session.snapshot().funds).toBe(LEVEL_FUNDS);
      expect(isShopPowered(session)).toBe(false);
      const mapBefore = new Uint16Array(session.mapData);
      const timeBefore = Number(session.city.cityTime);
      expect(refreshFirstStorePower(session)).toBe(0);
      expect(session.mapData).toEqual(mapBefore);
      expect(session.snapshot().funds).toBe(LEVEL_FUNDS);
      expect(Number(session.city.cityTime)).toBe(timeBefore);

      build(session, 'powerLine', [FIRST_STORE.powerGap[0]]);
      const partialMap = new Uint16Array(session.mapData);
      expect(refreshFirstStorePower(session)).toBe(0);
      expect(session.mapData).toEqual(partialMap);
      expect(session.snapshot().funds).toBe(LEVEL_FUNDS - 5);
      expect(Number(session.city.cityTime)).toBe(timeBefore);
      expect(isShopPowered(session)).toBe(false);

      build(session, 'powerLine', [FIRST_STORE.powerGap[1]]);
      expect(session.snapshot().funds).toBe(LEVEL_FUNDS - 10);
      for (const point of FIRST_STORE.powerGap) {
        const value = tileValue(session, point.x, point.y);
        expect(value & CONDUCT_BIT).toBe(CONDUCT_BIT);
        expect(value & TILE_MASK).toBeGreaterThanOrEqual(208);
        expect(value & TILE_MASK).toBeLessThanOrEqual(222);
      }
      expect(session.networkState.powerLines.size).toBe(0); // No auxiliary power substitute.
      expect(tileValue(session, FIRST_STORE.shop.x, FIRST_STORE.shop.y) & POWER_BIT).toBe(0);
      const phases = refreshFirstStorePower(session);
      expect(Number.isInteger(phases)).toBe(true);
      expect(phases).toBeGreaterThan(0);
      expect(phases).toBeLessThanOrEqual(128);
      expect(tileValue(session, FIRST_STORE.shop.x, FIRST_STORE.shop.y) & POWER_BIT).toBe(POWER_BIT);
      expect(isShopPowered(session)).toBe(true);
      expect(isRoadConnected(session)).toBe(false);
      const poweredMap = new Uint16Array(session.mapData);
      const poweredFunds = session.snapshot().funds;
      const poweredTime = Number(session.city.cityTime);
      expect(refreshFirstStorePower(session)).toBe(0);
      expect(session.mapData).toEqual(poweredMap);
      expect(session.snapshot().funds).toBe(poweredFunds);
      expect(Number(session.city.cityTime)).toBe(poweredTime);
    });
  }, 120_000);

  const tools: readonly MicropolisTool[] = [
    'query', 'bulldoze', 'road', 'rail', 'residential', 'commercial', 'industrial', 'park',
    'police', 'fire', 'coal', 'waterPump', 'powerLine', 'waterPipe',
  ];
  const stages: ReadonlyArray<{ name: string; quest: QuestState; tool?: MicropolisTool; points: readonly LevelPoint[] }> = [
    { name: 'power', quest: initialQuest(), tool: 'powerLine', points: FIRST_STORE.powerGap },
    { name: 'road', quest: { ...initialQuest(), powerDone: true }, tool: 'road', points: [...FIRST_STORE.roadGap, ...FIRST_STORE.bypass] },
    { name: 'prepare', quest: { ...initialQuest(), powerDone: true, roadDone: true }, points: [] },
    { name: 'claim', quest: { ...initialQuest(), powerDone: true, roadDone: true, prepareMs: PREPARE_MS }, points: [] },
    { name: 'expand', quest: { ...initialQuest(), powerDone: true, roadDone: true, prepareMs: PREPARE_MS, claimed: true }, tool: 'residential', points: FIRST_STORE.lots },
    { name: 'done', quest: { ...initialQuest(), powerDone: true, roadDone: true, prepareMs: PREPARE_MS, claimed: true, expanded: true }, points: [] },
  ];
  const candidates: readonly LevelPoint[] = [
    ...FIRST_STORE.powerGap, ...FIRST_STORE.roadGap, ...FIRST_STORE.bypass, ...FIRST_STORE.lots,
    FIRST_STORE.shop, FIRST_STORE.plant, { x: 10, y: 10 },
    { x: FIRST_STORE.powerGap[0].x + 0.5, y: FIRST_STORE.powerGap[0].y },
    { x: FIRST_STORE.lots[0].x, y: FIRST_STORE.lots[0].y + 1 },
  ];

  it.each(stages)('levelAllowsTool 在 $name 阶段只开放对应工具和精确施工位置，query 始终开放', ({ name, quest, tool: allowedTool, points }) => {
    expect(stageOf(quest)).toBe(name);
    const before = { ...quest };
    for (const tool of tools) for (const point of candidates) {
      const expected = tool === 'query' || (tool === allowedTool && points.some(p => p.x === point.x && p.y === point.y));
      expect(levelAllowsTool(quest, tool, point.x, point.y), `${name}: ${tool} (${point.x},${point.y})`).toBe(expected);
    }
    expect(quest).toEqual(before);
  });

  it('继续经营后解除关卡工具与施工位置限制', () => {
    const done = stages[stages.length - 1].quest;
    const continuing = { ...done, continuing: true };
    for (const tool of tools) for (const point of candidates) {
      expect(levelAllowsTool(continuing, tool, point.x, point.y)).toBe(true);
    }
    expect(done.continuing).toBeUndefined();
  });

  it.each([
    { powerDone: false, roadDone: false },
    { powerDone: true, roadDone: false },
    { powerDone: false, roadDone: true },
  ])('advancePrepare 前置 power=$powerDone / road=$roadDone 未满足时不计时、不变更原状态', prerequisites => {
    const quest = { ...initialQuest(), ...prerequisites, prepareMs: 123 };
    for (const dt of [1, 250, 1_000_000]) {
      expect(advancePrepare(quest, dt)).toBe(quest);
      expect(quest.prepareMs).toBe(123);
    }
  });

  it('advancePrepare 单次 dt 过大最多计 250ms，总时长封顶；负数/零、已领取、已满不再计时', () => {
    const quest = { ...initialQuest(), powerDone: true, roadDone: true, prepareMs: 100 };
    expect(advancePrepare(quest, 1_000_000).prepareMs).toBe(350);
    expect(advancePrepare(quest, 250).prepareMs).toBe(350);
    expect(advancePrepare(quest, 249).prepareMs).toBe(349);
    expect(advancePrepare(quest, 1).prepareMs).toBe(101);
    expect(quest.prepareMs).toBe(100);
    expect(advancePrepare(quest, 0)).toBe(quest);
    expect(advancePrepare(quest, -250)).toBe(quest);
    const nearLimit = { ...quest, prepareMs: PREPARE_MS - 1 };
    expect(advancePrepare(nearLimit, 1_000_000).prepareMs).toBe(PREPARE_MS);
    expect(nearLimit.prepareMs).toBe(PREPARE_MS - 1);
    const complete = { ...quest, prepareMs: PREPARE_MS };
    expect(advancePrepare(complete, 250)).toBe(complete);
    const claimed = { ...complete, claimed: true };
    expect(advancePrepare(claimed, 250)).toBe(claimed);
  });

  it('任务历史完成并已准备满时，真实道路被推土断开仍不能 claimBounty；资金和状态不变', async () => {
    await withSession(session => {
      const quest = readyToClaim(session);
      expect(isShopPowered(session)).toBe(true);
      expect(isRoadConnected(session)).toBe(true);
      const point = FIRST_STORE.roadGap[0];
      build(session, 'bulldoze', [point]);
      expect(tileValue(session, point.x, point.y) & TILE_MASK).toBe(0);
      expect(isRoadConnected(session)).toBe(false);
      expect(isShopPowered(session)).toBe(true);
      const historical = evaluateQuest(session, quest);
      expect(historical).toMatchObject({ powerDone: true, roadDone: true, prepareMs: PREPARE_MS, claimed: false });
      expect(stageOf(historical)).toBe('claim');
      const fundsBeforeClaim = session.snapshot().funds;
      const mapBeforeClaim = new Uint16Array(session.mapData);
      const result = claimBounty(session, historical);
      expect(result.claimed).toBe(false);
      expect(result.state).toBe(historical);
      expect(session.snapshot().funds).toBe(fundsBeforeClaim);
      expect(session.mapData).toEqual(mapBeforeClaim);
    });
  }, 120_000);

  it('住宅预览后取消（只 preview、不建造）：两处合法空地的全图、mop、资金、任务与扩建数均不变', async () => {
    await withSession(session => {
      const ready = readyToClaim(session);
      const result = claimBounty(session, ready);
      expect(result.claimed).toBe(true);
      const quest = evaluateQuest(session, result.state);
      expect(stageOf(quest)).toBe('expand');
      expect(expandedLots(session)).toBe(0);
      const mapBefore = new Uint16Array(session.mapData);
      const mopBefore = new Uint16Array(session.mopData);
      const fundsBefore = session.snapshot().funds;
      const questBefore = { ...quest };
      for (const lot of FIRST_STORE.lots) {
        expect(levelAllowsTool(quest, 'residential', lot.x, lot.y)).toBe(true);
        const preview = previewCityConstruction(session, 'residential', lot.x, lot.y);
        expect(preview).toMatchObject({ tool: 'residential', x: lot.x, y: lot.y, left: lot.x - 1, top: lot.y - 1, size: 3, cost: 100, valid: true });
        // Cancel by discarding the preview. There is no applyTool/confirmation call.
        expect(session.mapData).toEqual(mapBefore);
        expect(session.mopData).toEqual(mopBefore);
        expect(session.snapshot().funds).toBe(fundsBefore);
        expect(expandedLots(session)).toBe(0);
        expect(evaluateQuest(session, quest)).toBe(quest);
      }
      expect(quest).toEqual(questBefore);
    });
  }, 120_000);
});

describe('parseLevel 损坏存档边界（有效基线来自真实 session.saveCitySnapshot）', () => {
  let validRaw: string;
  beforeAll(async () => {
    await withSession(session => { validRaw = serializeLevel(session, initialQuest()); });
  }, 120_000);
  const validSave = (): LevelSave => JSON.parse(validRaw) as LevelSave;

  it('接受真实城市与合法初始/已领取/继续经营状态，作为拒绝测试的正向对照', () => {
    expect(parseLevel(validRaw)).toEqual(validSave());
    for (const quest of [
      { ...initialQuest(), powerDone: true, roadDone: true, prepareMs: PREPARE_MS, claimed: true },
      { ...initialQuest(), powerDone: true, roadDone: true, prepareMs: PREPARE_MS, claimed: true, expanded: true, continuing: true },
    ]) {
      expect(parseLevel(JSON.stringify({ ...validSave(), quest })).quest).toEqual(quest);
    }
  });

  it.each(['powerDone', 'roadDone', 'claimed', 'expanded', 'continuing'] as const)('拒绝非 boolean 的 quest.%s', field => {
    for (const value of [0, 'false', null, {}, []]) {
      const save = validSave();
      const raw = JSON.stringify({ ...save, quest: { ...save.quest, [field]: value } });
      expect(() => parseLevel(raw), `${field}=${JSON.stringify(value)}`).toThrow();
    }
    if (field !== 'continuing') {
      const save = validSave();
      const quest: Partial<QuestState> = { ...save.quest };
      delete quest[field];
      expect(() => parseLevel(JSON.stringify({ ...save, quest }))).toThrow();
    }
  });

  it.each([
    ['负准备时长', 'prepareMs', -1],
    ['超过 PREPARE_MS', 'prepareMs', PREPARE_MS + 1],
    ['NaN 准备时长', 'prepareMs', Number.NaN],
    ['Infinity 准备时长', 'prepareMs', Number.POSITIVE_INFINITY],
    ['字符串准备时长', 'prepareMs', '20000'],
    ['NaN 保存时间', 'savedAtMs', Number.NaN],
    ['Infinity 保存时间', 'savedAtMs', Number.POSITIVE_INFINITY],
    ['NaN 游戏时间', 'gameTime', Number.NaN],
    ['Infinity 游戏时间', 'gameTime', Number.POSITIVE_INFINITY],
    ['负游戏时间', 'gameTime', -1],
  ] as const)('拒绝 %s', (_name, field, value) => {
    const save = validSave();
    const invalid = field === 'prepareMs' ? { ...save, quest: { ...save.quest, prepareMs: value } } : { ...save, [field]: value };
    // JSON cannot encode NaN/Infinity: JSON.stringify writes null, which must also be rejected.
    expect(() => parseLevel(JSON.stringify(invalid))).toThrow();
  });

  it('拒绝 JSON 数值溢出为 Infinity 和非法 NaN 字面量', () => {
    expect(() => parseLevel(validRaw.replace('"prepareMs":0', '"prepareMs":1e309'))).toThrow();
    expect(() => parseLevel(validRaw.replace('"prepareMs":0', '"prepareMs":NaN'))).toThrow();
  });

  it.each([
    ['未修电却已领取', { powerDone: false, roadDone: true, prepareMs: PREPARE_MS, claimed: true }],
    ['未修路却已领取', { powerDone: true, roadDone: false, prepareMs: PREPARE_MS, claimed: true }],
    ['未满准备时长却已领取', { powerDone: true, roadDone: true, prepareMs: PREPARE_MS - 1, claimed: true }],
    ['未领取却已扩建', { expanded: true, claimed: false }],
    ['未扩建却已继续经营', { continuing: true, expanded: false }],
  ] as const)('拒绝 %s', (_name, patch) => {
    const save = validSave();
    expect(() => parseLevel(JSON.stringify({ ...save, quest: { ...save.quest, ...patch } }))).toThrow();
  });

  it.each([
    ['非法 city JSON', () => 'not json'],
    ['city 非字符串', () => ({ version: 1 })],
    ['city 版本错误', (city: Record<string, unknown>) => JSON.stringify({ ...city, version: 2 })],
    ['city 宽度非整数', (city: Record<string, unknown>) => JSON.stringify({ ...city, width: 120.5 })],
    ['city mapData 非字符串', (city: Record<string, unknown>) => JSON.stringify({ ...city, mapData: [] })],
    ['city 资金为负', (city: Record<string, unknown>) => JSON.stringify({ ...city, funds: -1 })],
    ['city 资金缺失', (city: Record<string, unknown>) => JSON.stringify({ ...city, funds: undefined })],
    ['city 资金 NaN', (city: Record<string, unknown>) => JSON.stringify({ ...city, funds: Number.NaN })],
    ['city 宽度为零', (city: Record<string, unknown>) => JSON.stringify({ ...city, width: 0 })],
    ['city 高度为负', (city: Record<string, unknown>) => JSON.stringify({ ...city, height: -1 })],
    ['city mapData 非法 base64', (city: Record<string, unknown>) => JSON.stringify({ ...city, mapData: '!invalid-base64!' })],
    ['city mapData 解码长度不足', (city: Record<string, unknown>) => JSON.stringify({ ...city, mapData: 'AAAA' })],
    ['city mopData 解码长度不足', (city: Record<string, unknown>) => JSON.stringify({ ...city, mopData: 'AAAA' })],
  ] as const)('拒绝无效城市：%s', (_name, corrupt) => {
    const save = validSave();
    const city = JSON.parse(save.city) as Record<string, unknown>;
    expect(() => parseLevel(JSON.stringify({ ...save, city: corrupt(city) }))).toThrow();
  });
});
