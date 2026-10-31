import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import GameHub from './GameHub';
import { freshCityLocalSave, writeCityLocalSave } from './cityLocalSave';

vi.mock('./MicropolisCityScene', () => ({
  default: ({ cityFunds, iscBalance, onInjectIsc, onFundsSnapshot }: { cityFunds: number; iscBalance: number; onInjectIsc: (amount: number) => number | false; onFundsSnapshot: (funds: number) => void }) => (
    <section data-testid="micropolis-scene">
      <h1>冰雪城市建设局</h1>
      <span data-testid="micropolis-city-funds">${cityFunds}</span>
      <span data-testid="micropolis-scene-isc">{iscBalance} ISC</span>
      <button type="button" onClick={() => { const funds = onInjectIsc(1); if (funds !== false) onFundsSnapshot(cityFunds + funds); }}>注入 1 ISC</button>
      <button type="button" onClick={() => onFundsSnapshot(cityFunds)}>同步城市资金</button>
    </section>
  ),
}));

beforeEach(() => window.localStorage.clear());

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
