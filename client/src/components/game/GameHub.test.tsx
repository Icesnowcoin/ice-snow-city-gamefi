import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import GameHub from './GameHub';
import { freshCityLocalSave, readCityLocalSave, writeCityLocalSave } from './cityLocalSave';

type SceneMockProps = {
  gameTime: number;
  cityFunds: number;
  iscBalance: number;
  pendingIsc?: number;
  onCollectIsc?: () => void;
  paused?: boolean;
  onPauseChange?: (paused: boolean) => void;
  onInjectIsc: (amount: number) => number | false;
  onFundsSnapshot: (funds: number) => void;
};

const sceneMock = vi.hoisted(() => ({ props: null as SceneMockProps | null }));

vi.mock('./MicropolisCityScene', () => ({
  default: (props: SceneMockProps) => {
    sceneMock.props = props;
    const { gameTime, cityFunds, iscBalance, pendingIsc = 0, onCollectIsc, paused = false, onPauseChange, onInjectIsc, onFundsSnapshot } = props;
    return (
      <section data-testid="micropolis-scene">
        <h1>冰雪城市建设局</h1>
        <span data-testid="micropolis-game-time">{gameTime}</span>
        <span data-testid="micropolis-city-funds">${cityFunds}</span>
        <span data-testid="micropolis-scene-isc">{iscBalance} ISC</span>
        <span data-testid="micropolis-pending-isc">{pendingIsc} ISC 待领取</span>
        <button type="button" onClick={onCollectIsc} disabled={pendingIsc <= 0}>领取 ISC</button>
        <button type="button" aria-pressed={paused} onClick={() => onPauseChange?.(!paused)}>{paused ? '恢复城市' : '暂停城市'}</button>
        <button type="button" onClick={() => { const funds = onInjectIsc(1); if (funds !== false) onFundsSnapshot(cityFunds + funds); }}>注入 1 ISC</button>
        <button type="button" onClick={() => onFundsSnapshot(cityFunds)}>同步城市资金</button>
        <button type="button" onClick={() => onFundsSnapshot(cityFunds + 1000)}>上报资金快照增加 $1000</button>
      </section>
    );
  },
}));

function setPageVisibility(visibility: DocumentVisibilityState) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibility);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(visibility === 'hidden');
  fireEvent(document, new Event('visibilitychange'));
}

function advanceClock(milliseconds: number) {
  act(() => { vi.advanceTimersByTime(milliseconds); });
}

function expectGameTime(time: number) {
  expect(Number(screen.getByTestId('micropolis-game-time').textContent)).toBe(time);
}

beforeEach(() => {
  window.localStorage.clear();
  sceneMock.props = null;
  vi.useFakeTimers();
  setPageVisibility('visible');
});

afterEach(() => {
  // Unmount before restoring timers so GameHub can clear its intervals and persist.
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('opens directly into the playable Micropolis city scene', () => {
  render(<GameHub />);
  expect(screen.getByTestId('micropolis-scene')).toBeInTheDocument();
  expect(screen.getByTestId('isc-balance')).toHaveTextContent('ISC 0');
  expect(screen.getByText('冰雪城市建设局')).toBeInTheDocument();
  expect(screen.queryByTestId('global-resource-hud')).not.toBeInTheDocument();
  expect(screen.queryByTestId('daily-finance-report')).not.toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: '游戏主导航' })).not.toBeInTheDocument();
});

it('keeps the ISC-to-city-funds action inside the playable scene', () => {
  const save = freshCityLocalSave();
  save.virtualAssets = 1;
  writeCityLocalSave(save);
  render(<GameHub />);
  fireEvent.click(screen.getByRole('button', { name: '注入 1 ISC' }));
  expect(screen.getByTestId('isc-balance')).toHaveTextContent('ISC 0');
  expect(screen.getByTestId('micropolis-city-funds')).toHaveTextContent('$101000');
});

it('forwards live Micropolis funds snapshots without opening a data dashboard', () => {
  render(<GameHub />);
  fireEvent.click(screen.getByRole('button', { name: '同步城市资金' }));
  expect(screen.getByTestId('micropolis-city-funds')).toHaveTextContent('$100000');
  expect(screen.queryByText('城市经营财务报告')).not.toBeInTheDocument();
});

it('advances five game-time units per 500ms rather than updating every 100ms', () => {
  const save = freshCityLocalSave();
  writeCityLocalSave(save);
  render(<GameHub />);
  expectGameTime(save.gameTime);

  advanceClock(100);
  expectGameTime(save.gameTime);
  advanceClock(399);
  expectGameTime(save.gameTime);
  advanceClock(1);
  expectGameTime(save.gameTime + 5);
  advanceClock(500);
  expectGameTime(save.gameTime + 10);
});

it('preserves exactly 4320 game-time units per 432000ms day', () => {
  const save = freshCityLocalSave();
  save.gameTime = 0;
  writeCityLocalSave(save);
  render(<GameHub />);
  expectGameTime(0);
  expect(screen.getByLabelText('城市时间 00:00')).toBeInTheDocument();

  advanceClock(432000 - 500);
  expectGameTime(4320 - 5);
  expect(screen.getByLabelText('城市时间 23:58')).toBeInTheDocument();
  advanceClock(500);
  expectGameTime(4320);
  expect(screen.getByLabelText('城市时间 00:00')).toBeInTheDocument();

  fireEvent(window, new Event('pagehide'));
  expect(readCityLocalSave()).toMatchObject({ gameTime: 4320, financeDay: 1 });
  expect(readCityLocalSave()?.financeReports).toHaveLength(1);
  expect(screen.queryByTestId('daily-finance-report')).not.toBeInTheDocument();
});

it('continues a saved 4290-unit clock across midnight after 3000ms', () => {
  const save = freshCityLocalSave();
  save.gameTime = 4290;
  writeCityLocalSave(save);
  render(<GameHub />);
  expectGameTime(4290);
  expect(screen.getByLabelText('城市时间 23:50')).toBeInTheDocument();

  advanceClock(2500);
  expectGameTime(4315);
  expect(screen.getByLabelText('城市时间 23:58')).toBeInTheDocument();
  advanceClock(499);
  expectGameTime(4315);
  advanceClock(1);
  expectGameTime(4320);
  expect(screen.getByLabelText('城市时间 00:00')).toBeInTheDocument();
});

it('does not advance while hidden and resumes without catching up hidden time', () => {
  const save = freshCityLocalSave();
  writeCityLocalSave(save);
  render(<GameHub />);
  advanceClock(500);
  expectGameTime(save.gameTime + 5);

  setPageVisibility('hidden');
  advanceClock(432000);
  expectGameTime(save.gameTime + 5);
  fireEvent(window, new Event('pagehide'));
  expect(readCityLocalSave()).toMatchObject({ gameTime: save.gameTime + 5, financeDay: 0 });
  expect(readCityLocalSave()?.financeReports).toHaveLength(0);

  setPageVisibility('visible');
  advanceClock(499);
  expectGameTime(save.gameTime + 5);
  advanceClock(1);
  expectGameTime(save.gameTime + 10);
  advanceClock(500);
  expectGameTime(save.gameTime + 15);
});

it('leaves an initially hidden saved clock unchanged until the page becomes visible', () => {
  const save = freshCityLocalSave();
  save.gameTime = 4290;
  writeCityLocalSave(save);
  setPageVisibility('hidden');
  render(<GameHub />);

  advanceClock(3000);
  expectGameTime(4290);
  expect(screen.getByLabelText('城市时间 23:50')).toBeInTheDocument();
  setPageVisibility('visible');
  advanceClock(500);
  expectGameTime(4295);
});

it('keeps ISC injection and revenue settlement correct across clock updates', () => {
  const save = freshCityLocalSave();
  save.virtualAssets = 2;
  save.micropolisRevenueCarry = 250;
  save.resources.pendingIsc = 3;
  writeCityLocalSave(save);
  render(<GameHub />);
  fireEvent.click(screen.getByRole('button', { name: '同步城市资金' }));

  advanceClock(1500);
  expectGameTime(save.gameTime + 15);
  expect(screen.getByTestId('isc-balance')).toHaveTextContent('ISC 2');
  fireEvent.click(screen.getByRole('button', { name: '注入 1 ISC' }));
  expect(screen.getByTestId('isc-balance')).toHaveTextContent('ISC 1');
  expect(screen.getByTestId('micropolis-scene-isc')).toHaveTextContent('1 ISC');
  expect(screen.getByTestId('micropolis-city-funds')).toHaveTextContent('$101000');

  advanceClock(1500);
  fireEvent.click(screen.getByRole('button', { name: '同步城市资金' }));
  fireEvent(window, new Event('pagehide'));
  expect(readCityLocalSave()).toMatchObject({
    gameTime: save.gameTime + 30,
    virtualAssets: 1,
    micropolisFunds: 101000,
    micropolisRevenueCarry: 250,
    resources: { pendingIsc: 3 },
    financeLedger: { iscSpent: 1, cityRevenue: 0 },
  });

  fireEvent.click(screen.getByRole('button', { name: '上报资金快照增加 $1000' }));
  advanceClock(1500);
  fireEvent.click(screen.getByRole('button', { name: '同步城市资金' }));
  fireEvent(window, new Event('pagehide'));
  expect(readCityLocalSave()).toMatchObject({
    gameTime: save.gameTime + 45,
    virtualAssets: 1,
    micropolisFunds: 102000,
    micropolisRevenueCarry: 250,
    resources: { pendingIsc: 4 },
    financeLedger: { iscSpent: 1, cityRevenue: 1000 },
  });
  expect(screen.getByTestId('isc-balance')).toHaveTextContent('ISC 1');
  expect(screen.queryByTestId('global-resource-hud')).not.toBeInTheDocument();
  expect(screen.queryByTestId('daily-finance-report')).not.toBeInTheDocument();
});

it('still rejects ISC injection with an empty balance after clock updates', () => {
  const save = freshCityLocalSave();
  writeCityLocalSave(save);
  render(<GameHub />);
  advanceClock(1500);
  fireEvent.click(screen.getByRole('button', { name: '注入 1 ISC' }));
  advanceClock(500);
  expectGameTime(save.gameTime + 20);
  expect(screen.getByTestId('isc-balance')).toHaveTextContent('ISC 0');
  expect(screen.getByTestId('micropolis-city-funds')).toHaveTextContent('$100000');
  fireEvent(window, new Event('pagehide'));
  expect(readCityLocalSave()).toMatchObject({
    virtualAssets: 0,
    micropolisFunds: 100000,
    financeLedger: { iscSpent: 0, cityRevenue: 0 },
  });
});

it('pauses across a full day without advancing time or creating reports, then resumes normally', () => {
  const save = freshCityLocalSave();
  save.gameTime = 4315;
  save.financeLedger.cityRevenue = 1200;
  save.financeLedger.iscClaimed = 2;
  writeCityLocalSave(save);
  render(<GameHub />);

  expect(screen.getByRole('button', { name: '暂停城市' })).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(screen.getByRole('button', { name: '暂停城市' }));
  expect(sceneMock.props?.paused).toBe(true);
  expect(screen.getByRole('button', { name: '恢复城市' })).toHaveAttribute('aria-pressed', 'true');
  advanceClock(432000);
  expectGameTime(4315);
  fireEvent(window, new Event('pagehide'));
  expect(readCityLocalSave()).toMatchObject({
    gameTime: 4315,
    financeDay: 0,
    financeLedger: { cityRevenue: 1200, iscClaimed: 2 },
    financeReports: [],
  });

  fireEvent.click(screen.getByRole('button', { name: '恢复城市' }));
  expect(sceneMock.props?.paused).toBe(false);
  advanceClock(499);
  expectGameTime(4315);
  advanceClock(1);
  expectGameTime(4320);
  fireEvent(window, new Event('pagehide'));
  const resumed = readCityLocalSave();
  expect(resumed).toMatchObject({ gameTime: 4320, financeDay: 1 });
  expect(resumed?.financeReports).toHaveLength(1);
  expect(resumed?.financeReports[0]).toMatchObject({ day: 0, cityRevenue: 1200, iscClaimed: 2 });
  expect(resumed?.financeLedger).toMatchObject({ day: 1, cityRevenue: 0, iscClaimed: 0 });
  advanceClock(500);
  expectGameTime(4325);
  expect(screen.queryByTestId('daily-finance-report')).not.toBeInTheDocument();
});

it('applies pause immediately before React renders and stays paused when a hidden page returns', () => {
  const save = freshCityLocalSave();
  writeCityLocalSave(save);
  render(<GameHub />);
  advanceClock(499);

  act(() => {
    sceneMock.props!.onPauseChange!(true);
    vi.advanceTimersByTime(1);
  });
  expectGameTime(save.gameTime);
  expect(sceneMock.props?.paused).toBe(true);
  setPageVisibility('hidden');
  advanceClock(1000);
  setPageVisibility('visible');
  advanceClock(1000);
  expectGameTime(save.gameTime);

  fireEvent.click(screen.getByRole('button', { name: '恢复城市' }));
  advanceClock(500);
  expectGameTime(save.gameTime + 5);
});

it('cannot collect without pending ISC, even if the wallet already has a balance', () => {
  const save = freshCityLocalSave();
  save.virtualAssets = 2;
  writeCityLocalSave(save);
  render(<GameHub />);
  expect(screen.getByTestId('micropolis-pending-isc')).toHaveTextContent('0 ISC 待领取');
  expect(screen.getByRole('button', { name: '领取 ISC' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '领取 ISC' }));
  // Exercise the handler directly too: a disabled scene button is not the only safeguard.
  act(() => { sceneMock.props!.onCollectIsc!(); });
  expect(screen.getByTestId('isc-balance')).toHaveTextContent('ISC 2');
  expect(screen.queryByTestId('isc-claim-animation')).not.toBeInTheDocument();
  fireEvent(window, new Event('pagehide'));
  expect(readCityLocalSave()).toMatchObject({
    virtualAssets: 2,
    resources: { pendingIsc: 0, collectedIsc: 0 },
    financeLedger: { iscClaimed: 0, cityRevenue: 0 },
  });
});

it('collects saved pending ISC once, preserves the animation, and persists wallet and ledger', () => {
  const save = freshCityLocalSave();
  save.virtualAssets = 2;
  save.resources.pendingIsc = 7;
  save.resources.collectedIsc = 4;
  save.financeLedger.iscClaimed = 4;
  writeCityLocalSave(save);
  const view = render(<GameHub />);
  expect(screen.getByTestId('micropolis-pending-isc')).toHaveTextContent('7 ISC 待领取');
  expect(screen.getByRole('button', { name: '领取 ISC' })).toBeEnabled();

  fireEvent.click(screen.getByRole('button', { name: '领取 ISC' }));
  expect(screen.getByTestId('isc-balance')).toHaveTextContent('ISC 9');
  expect(screen.getByTestId('micropolis-scene-isc')).toHaveTextContent('9 ISC');
  expect(screen.getByTestId('micropolis-pending-isc')).toHaveTextContent('0 ISC 待领取');
  expect(screen.getByRole('button', { name: '领取 ISC' })).toBeDisabled();
  expect(screen.getByTestId('isc-claim-animation')).toHaveTextContent('＋7 ISC');
  fireEvent.click(screen.getByRole('button', { name: '领取 ISC' }));
  advanceClock(1449);
  expect(screen.getByTestId('isc-claim-animation')).toBeInTheDocument();
  advanceClock(1);
  expect(screen.queryByTestId('isc-claim-animation')).not.toBeInTheDocument();
  advanceClock(50);
  expect(readCityLocalSave()).toMatchObject({
    virtualAssets: 9,
    micropolisFunds: 100000,
    resources: { pendingIsc: 0, collectedIsc: 11 },
    financeLedger: { iscClaimed: 11, cityRevenue: 0, iscSpent: 0 },
  });

  view.unmount();
  render(<GameHub />);
  expect(screen.getByTestId('isc-balance')).toHaveTextContent('ISC 9');
  expect(screen.getByRole('button', { name: '领取 ISC' })).toBeDisabled();
  act(() => { sceneMock.props!.onCollectIsc!(); });
  fireEvent(window, new Event('pagehide'));
  expect(readCityLocalSave()?.financeLedger.iscClaimed).toBe(11);
});

it('settles Micropolis funds snapshot revenue into claimable ISC without granting the initial snapshot', () => {
  const save = freshCityLocalSave();
  save.micropolisRevenueCarry = 750;
  writeCityLocalSave(save);
  render(<GameHub />);
  act(() => { sceneMock.props!.onFundsSnapshot(100000); });
  expect(screen.getByRole('button', { name: '领取 ISC' })).toBeDisabled();
  act(() => { sceneMock.props!.onFundsSnapshot(100500); });
  expect(screen.getByTestId('isc-balance')).toHaveTextContent('ISC 0');
  expect(screen.getByTestId('micropolis-pending-isc')).toHaveTextContent('1 ISC 待领取');
  fireEvent.click(screen.getByRole('button', { name: '领取 ISC' }));
  expect(screen.getByTestId('isc-balance')).toHaveTextContent('ISC 1');
  fireEvent(window, new Event('pagehide'));
  expect(readCityLocalSave()).toMatchObject({
    virtualAssets: 1,
    micropolisFunds: 100500,
    micropolisRevenueCarry: 250,
    resources: { pendingIsc: 0, collectedIsc: 1 },
    financeLedger: { cityRevenue: 500, iscClaimed: 1, cityExpenses: 0 },
  });

  // Repeated snapshots do not grant ISC; fresh operating revenue can be claimed later.
  act(() => { sceneMock.props!.onFundsSnapshot(100500); });
  expect(screen.getByRole('button', { name: '领取 ISC' })).toBeDisabled();
  act(() => { sceneMock.props!.onFundsSnapshot(101250); });
  expect(screen.getByRole('button', { name: '领取 ISC' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: '领取 ISC' }));
  fireEvent(window, new Event('pagehide'));
  expect(readCityLocalSave()).toMatchObject({
    virtualAssets: 2,
    micropolisRevenueCarry: 0,
    resources: { pendingIsc: 0, collectedIsc: 2 },
    financeLedger: { cityRevenue: 1250, iscClaimed: 2 },
  });
});

it('does not double-claim when the same callback is invoked synchronously before a render', () => {
  const save = freshCityLocalSave();
  save.virtualAssets = 1;
  save.resources.pendingIsc = 3;
  writeCityLocalSave(save);
  render(<GameHub />);
  const collect = sceneMock.props!.onCollectIsc!;
  act(() => {
    collect();
    collect();
  });
  expect(screen.getByTestId('isc-balance')).toHaveTextContent('ISC 4');
  expect(screen.getByTestId('isc-claim-animation')).toHaveTextContent('＋3 ISC');
  expect(screen.getAllByTestId('isc-claim-animation')).toHaveLength(1);
  // A retained callback remains harmless even after the normal render completes.
  act(() => { collect(); });
  fireEvent(window, new Event('pagehide'));
  expect(readCityLocalSave()).toMatchObject({
    virtualAssets: 4,
    resources: { pendingIsc: 0, collectedIsc: 3 },
    financeLedger: { iscClaimed: 3 },
  });
});

it('can claim newly settled snapshot revenue in the same synchronous batch only once', () => {
  render(<GameHub />);
  const { onFundsSnapshot, onCollectIsc } = sceneMock.props!;
  act(() => {
    onFundsSnapshot(100000);
    onFundsSnapshot(101000);
    onCollectIsc!();
    onCollectIsc!();
  });
  expect(screen.getByTestId('isc-balance')).toHaveTextContent('ISC 1');
  expect(screen.getByRole('button', { name: '领取 ISC' })).toBeDisabled();
  fireEvent(window, new Event('pagehide'));
  expect(readCityLocalSave()).toMatchObject({
    virtualAssets: 1,
    micropolisFunds: 101000,
    resources: { pendingIsc: 0, collectedIsc: 1 },
    financeLedger: { cityRevenue: 1000, iscClaimed: 1 },
  });
});

it.each([true, false])('does not turn injected ISC into claimable revenue (initial snapshot: %s)', (syncFirst) => {
  const save = freshCityLocalSave();
  save.virtualAssets = 2;
  save.micropolisRevenueCarry = 250;
  writeCityLocalSave(save);
  render(<GameHub />);
  if (syncFirst) fireEvent.click(screen.getByRole('button', { name: '同步城市资金' }));
  fireEvent.click(screen.getByRole('button', { name: '注入 1 ISC' }));
  fireEvent.click(screen.getByRole('button', { name: '同步城市资金' }));
  expect(screen.getByRole('button', { name: '领取 ISC' })).toBeDisabled();
  act(() => { sceneMock.props!.onCollectIsc!(); });
  expect(screen.getByTestId('isc-balance')).toHaveTextContent('ISC 1');
  expect(screen.queryByTestId('isc-claim-animation')).not.toBeInTheDocument();
  fireEvent(window, new Event('pagehide'));
  expect(readCityLocalSave()).toMatchObject({
    virtualAssets: 1,
    micropolisFunds: 101000,
    micropolisRevenueCarry: 250,
    resources: { pendingIsc: 0, collectedIsc: 0 },
    financeLedger: { iscSpent: 1, cityRevenue: 0, iscClaimed: 0 },
  });

  act(() => { sceneMock.props!.onFundsSnapshot(102000); });
  fireEvent.click(screen.getByRole('button', { name: '领取 ISC' }));
  fireEvent(window, new Event('pagehide'));
  expect(readCityLocalSave()).toMatchObject({
    virtualAssets: 2,
    micropolisRevenueCarry: 250,
    resources: { pendingIsc: 0, collectedIsc: 1 },
    financeLedger: { iscSpent: 1, cityRevenue: 1000, iscClaimed: 1 },
  });
});


it('records new-town capital as the opening balance rather than expense or ISC income', () => {
  render(<GameHub />);
  act(() => { (sceneMock.props!.onFundsSnapshot as (funds: number, capital?: boolean) => void)(20000, true); });
  fireEvent(window, new Event('pagehide'));
  expect(readCityLocalSave()).toMatchObject({
    micropolisFunds: 20000,
    resources: { pendingIsc: 0 },
    financeLedger: { openingCityFunds: 20000, cityRevenue: 0, cityExpenses: 0 },
  });
  act(() => { sceneMock.props!.onFundsSnapshot(19900); });
  fireEvent(window, new Event('pagehide'));
  expect(readCityLocalSave()?.financeLedger.cityExpenses).toBe(100);
  act(() => { sceneMock.props!.onFundsSnapshot(20900); });
  fireEvent(window, new Event('pagehide'));
  expect(readCityLocalSave()).toMatchObject({ resources: { pendingIsc: 1 }, financeLedger: { cityRevenue: 1000, cityExpenses: 100, openingCityFunds: 20000 } });
});
