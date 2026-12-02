import { Cable, House, Route, Check, X } from 'lucide-react';
import { FIRST_STORE, PREPARE_MS, stageOf, type LevelPoint, type QuestState } from '@/game/micropolis/firstStoreLevel';
import { CITY_TILE_SIZE, type CityViewport } from '@/game/micropolis/cityViewport';
import type { MicropolisTool } from '@/game/micropolis/micropolisBridge';

export interface LevelPlan { tool: MicropolisTool; points: readonly LevelPoint[]; label: string; cost: number }
export type PlanId = 'power' | 'direct' | 'bypass' | 'west' | 'east';
export const LEVEL_PLANS: Record<PlanId, LevelPlan> = {
  power: { tool: 'powerLine', points: FIRST_STORE.powerGap, label: '修复两格电网', cost: 10 },
  direct: { tool: 'road', points: FIRST_STORE.roadGap, label: '修复直连道路', cost: 20 },
  bypass: { tool: 'road', points: FIRST_STORE.bypass, label: '铺设绕行道路', cost: 50 },
  west: { tool: 'residential', points: [FIRST_STORE.lots[0]], label: '扩建西侧住宅区', cost: 100 },
  east: { tool: 'residential', points: [FIRST_STORE.lots[1]], label: '扩建东侧住宅区', cost: 100 },
};
export function FirstStoreObjective({ quest, funds, paused, onPause, onExit }: { quest: QuestState; funds: number; paused: boolean; onPause: () => void; onExit: () => void }) {
  const stage = stageOf(quest);
  const index = { power: 1, road: 2, prepare: 3, claim: 3, expand: 4, done: 5 }[stage];
  const titles = { power: '接通商业区电网', road: '接通住宅与商业街道', prepare: '准备系统开张委托', claim: '领取开张委托款', expand: '扩建一块住宅区', done: '街区建设完成' };
  return <header className="first-store-objective" data-testid="first-store-objective" data-stage={stage}>
    <button className="first-store-exit" onClick={onExit} aria-label="返回原有城市">‹</button>
    <div className="first-store-objective__text"><small>{quest.continuing ? '同一座城 · 自由经营' : `第一家店开张 · ${index}/5`}</small><strong>{quest.continuing ? '继续建设冰雪街区' : titles[stage]}</strong></div>
    <span className="first-store-funds">城市资金 <b data-testid="first-store-funds">${funds.toLocaleString('zh-CN')}</b></span>
    <button className="first-store-pause" onClick={onPause}>{paused ? '继续' : '暂停'}</button>
  </header>;
}

export function FirstStoreMapHints({ quest, viewport, plan, shopDeveloped }: { quest: QuestState; viewport: CityViewport; plan: LevelPlan | null; shopDeveloped: boolean }) {
  if (quest.continuing) return null;
  const px = CITY_TILE_SIZE * viewport.zoom;
  const stage = stageOf(quest);
  const position = (p: LevelPoint, size = 1) => ({ left: `calc(50% + ${(p.x - viewport.x - (size > 1 ? 1 : 0)) * px}px)`, top: `calc(50% + ${(p.y - viewport.y - (size > 1 ? 1 : 0)) * px}px)`, width: size * px, height: size * px });
  const groups = stage === 'power' ? [FIRST_STORE.powerGap] : stage === 'road' ? [FIRST_STORE.roadGap, FIRST_STORE.bypass] : stage === 'expand' ? FIRST_STORE.lots.map(p => [p]) : [];
  return <div className="first-store-hints" aria-hidden="true">
    {groups.flat().map(p => <i key={`${p.x}:${p.y}`} className={`first-store-cell is-${stage}`} style={position(p, stage === 'expand' ? 3 : 1)} />)}
    {plan?.points.map(p => <i key={`plan-${p.x}:${p.y}`} className="first-store-cell is-planned" style={position(p, plan.tool === 'residential' ? 3 : 1)} />)}
    <span className="first-store-shop-label" style={{ left: `calc(50% + ${(FIRST_STORE.shop.x + .5 - viewport.x) * px}px)`, top: `calc(50% + ${(FIRST_STORE.shop.y - 2 - viewport.y) * px}px)` }}>
      <b>商业区 · {quest.claimed ? '委托已完成' : '待开业'}</b><small>{shopDeveloped ? '原生已发展 · 委托独立' : '原生空区 · 委托非营业'}</small>
    </span>
  </div>;
}

export function FirstStoreActions({ quest, plan, funds, paused, onPlan, onConfirm, onCancel, onClaim, onContinue }: {
  quest: QuestState; plan: LevelPlan | null; funds: number; paused: boolean;
  onPlan: (id: PlanId) => void; onConfirm: () => void; onCancel: () => void; onClaim: () => void; onContinue: () => void;
}) {
  if (quest.continuing) return null;
  const stage = stageOf(quest);
  const remaining = Math.ceil((PREPARE_MS - quest.prepareMs) / 1000);
  return <>
    {plan && <div className="first-store-plan isc-micropolis-city__construction" role="group" aria-label="确认关卡施工">
      <div><strong>{plan.label}</strong><span>{plan.tool === 'residential' ? '3×3 原生分区' : `${plan.points.length} 格真实施工`} · 预计 ${plan.cost}</span></div>
      <button onClick={onConfirm} disabled={funds < plan.cost}>确认施工</button><button className="is-cancel" onClick={onCancel} aria-label="取消施工"><X /></button>
    </div>}
    <div className="first-store-actions" role="toolbar" aria-label="首关当前操作">
      {stage === 'power' && <><p>修复两格电线，让商业区真正通电。</p><button data-tool="powerLine" onClick={() => onPlan('power')}><Cable />修复电网 <small>$10</small></button></>}
      {stage === 'road' && <><p>两条路线任选一条，连接现有街道。</p><button data-tool="road" onClick={() => onPlan('direct')}><Route />短路直连 <small>$20</small></button><button onClick={() => onPlan('bypass')}><Route />绕行铺路 <small>$50</small></button></>}
      {(stage === 'prepare' || stage === 'claim') && <><div className="first-store-prepare"><b>{stage === 'claim' ? '开张准备已完成' : paused ? '已暂停准备' : `开张准备 · ${remaining} 秒`}</b><progress max={PREPARE_MS} value={quest.prepareMs} aria-label="开张准备进度" /><small>系统委托款，不是税收或真人交易</small></div><button onClick={onClaim} disabled={stage !== 'claim'}>领取委托款 <small>+$500 · 仅一次</small></button></>}
      {stage === 'expand' && <><p>委托款已到账，规划住宅区；入住由引擎决定。</p><button data-tool="residential" onClick={() => onPlan('west')}><House />西侧住宅 <small>$100</small></button><button onClick={() => onPlan('east')}><House />东侧住宅 <small>$100</small></button></>}
      {stage === 'done' && <><div className="first-store-success" role="status"><Check /><div><strong>第一家店开张 · 委托完成</strong><small>电网已接通｜委托款已领取｜住宅区已扩建</small></div></div><button onClick={onContinue}>保存并继续经营</button></>}
    </div>
  </>;
}
