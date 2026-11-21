import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import GameHub from './GameHub';
import { freshCityLocalSave, readCityLocalSave, writeCityLocalSave } from './cityLocalSave';

vi.mock('./MicropolisCityScene', () => ({
  default: ({ gameTime, cityFunds, iscBalance, onInjectIsc, onFundsSnapshot }: { gameTime: number; cityFunds: number; iscBalance: number; onInjectIsc: (amount: number) => number | false; onFundsSnapshot: (funds: number) => void }) => (
    <section data-testid="micropolis-scene">
      <h1>冰雪城市建设局</h1>
      <span data-testid="micropolis-game-time">{gameTime}</span>
      <span data-testid="micropolis-city-funds">${cityFunds}</span>
      <span data-testid="micropolis-scene-isc">{iscBalance} ISC</span>
      <button type="button" onClick={() => { const funds = onInjectIsc(1); if (funds !== false) onFundsSnapshot(cityFunds + funds); }}>注入 1 ISC</button>
      <button type="button" onClick={() => onFundsSnapshot(cityFunds)}>同步城市资金</button>
      <button type="button" onClick={() => onFundsSnapshot(cityFunds + 1000)}>模拟城市收入 $1000</button>
    </section>
  ),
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

  fireEvent.click(screen.getByRole('button', { name: '模拟城市收入 $1000' }));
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
