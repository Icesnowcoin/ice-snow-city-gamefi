import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFallbackSession, createMicropolisBrowserSession, MICROPOLIS_HARD_TIMEOUTS, type MicropolisSession, type MicropolisSnapshot } from '@/game/micropolis/micropolisBridge';
import { loadPersistedMicropolisCity, persistSerializedMicropolisCity, saveMicropolisSafetyCopy } from '@/game/micropolis/micropolisPersistence';
import { createCityFrameLoop } from '@/game/micropolis/cityFrameLoop';
import { initializeStarterTown } from '@/game/micropolis/micropolisStarterTown';
import MicropolisCityScene from './MicropolisCityScene';
import { DEFAULT_CITY_ZOOM } from '@/game/micropolis/cityViewport';
const lifecycle = vi.hoisted(() => ({
  stateUpdate: vi.fn(),
  invalidate: vi.fn(),
  stop: vi.fn(),
}));

// React 19 silently ignores updates after unmount, so observe setter calls directly.
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)) => {
      const [value, setValue] = actual.useState(initial);
      const trackedSetter = actual.useCallback((next: import('react').SetStateAction<T>) => {
        lifecycle.stateUpdate();
        setValue(next);
      }, [setValue]);
      return [value, trackedSetter] as const;
    },
  };
});

vi.mock('@/game/micropolis/micropolisBridge', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/game/micropolis/micropolisBridge')>(),
  createMicropolisBrowserSession: vi.fn(),
  createFallbackSession: vi.fn(),
}));

vi.mock('@/game/micropolis/micropolisPersistence', () => ({
  loadPersistedMicropolisCity: vi.fn(),
  persistSerializedMicropolisCity: vi.fn(),
  saveMicropolisSafetyCopy: vi.fn(),
}));

vi.mock('@/game/micropolis/micropolisStarterTown', () => ({
  initializeStarterTown: vi.fn(() => ({ center: { x: 60, y: 50 } })),
}));

// Capture callbacks without scheduling RAF or invoking the drawing code.
vi.mock('@/game/micropolis/cityFrameLoop', () => ({
  createCityFrameLoop: vi.fn(() => ({ invalidate: lifecycle.invalidate, stop: lifecycle.stop })),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function mockSession() {
  const snapshot: MicropolisSnapshot = {
    funds: 100000, population: 0, year: 1900, month: 0, roads: 0,
    residential: 0, commercial: 0, industrial: 0, pollution: 0, score: 0,
    powerCoverage: 0, waterCoverage: 0, residentialDemand: 0, commercialDemand: 0, industrialDemand: 0,
  };
  return {
    engine: {}, city: {}, width: 120, height: 100, fallback: false,
    mapData: new Uint16Array(12000), mopData: new Uint16Array(12000),
    networkState: { powerLines: new Set<string>(), waterPipes: new Set<string>() },
    snapshot: vi.fn(() => snapshot),
    injectFunds: vi.fn(() => snapshot),
    spendFunds: vi.fn(() => snapshot),
    applyTool: vi.fn(() => ({ ok: true, message: 'built' })),
    tick: vi.fn(), saveCitySnapshot: vi.fn(() => 'serialized-city'),
    restoreCitySnapshot: vi.fn(), dispose: vi.fn(),
  } satisfies MicropolisSession;
}

function mountScene(props: Partial<import('react').ComponentProps<typeof MicropolisCityScene>> = {}) {
  const onFundsSnapshot = vi.fn();
  const view = render(<MicropolisCityScene gameTime={0} cityFunds={100000} iscBalance={1} onInjectIsc={() => 1000} onFundsSnapshot={onFundsSnapshot} {...props} />);
  const options = vi.mocked(createCityFrameLoop).mock.calls[0][0];
  return { ...view, onFundsSnapshot, options };
}

async function settle(work: () => void = () => undefined) {
  await act(async () => { work(); });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.mocked(loadPersistedMicropolisCity).mockResolvedValue(null);
  vi.mocked(persistSerializedMicropolisCity).mockResolvedValue('indexeddb');
  vi.mocked(createCityFrameLoop).mockImplementation(() => ({ invalidate: lifecycle.invalidate, stop: lifecycle.stop }));
  vi.mocked(initializeStarterTown).mockReturnValue({ center: { x: 60, y: 50 } } as ReturnType<typeof initializeStarterTown>);
});

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('MicropolisCityScene lifecycle', () => {
  it('releases a created session and explicitly blocks when persisted-save reading rejects', async () => {
    const created = mockSession();
    vi.mocked(createMicropolisBrowserSession).mockResolvedValue(created);
    vi.mocked(loadPersistedMicropolisCity).mockRejectedValue(new Error('存档读取失败'));
    const { onFundsSnapshot, options } = mountScene();
    await settle();

    expect(created.dispose).toHaveBeenCalledTimes(1);
    expect(created.snapshot).not.toHaveBeenCalled();
    expect(onFundsSnapshot).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('存档读取失败');
    expect(screen.getByRole('alert')).toHaveTextContent('禁止任何静默回退和假建造');
    expect(screen.getByRole('button', { name: '道路$10' })).toBeDisabled();
    expect(createFallbackSession).not.toHaveBeenCalled();
    act(() => { options.simulate(); fireEvent(window, new Event('pagehide')); });
    expect(created.tick).not.toHaveBeenCalled();
    expect(created.saveCitySnapshot).not.toHaveBeenCalled();
    cleanup();
    expect(created.dispose).toHaveBeenCalledTimes(1);
  });

  it('releases the created session when persisted-save reading exceeds the hard timeout', async () => {
    const created = mockSession();
    vi.mocked(createMicropolisBrowserSession).mockResolvedValue(created);
    vi.mocked(loadPersistedMicropolisCity).mockReturnValue(deferred<null>().promise);
    mountScene();
    await settle();
    expect(created.dispose).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(MICROPOLIS_HARD_TIMEOUTS.restore); });

    expect(created.dispose).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent('restore-save');
    expect(created.snapshot).not.toHaveBeenCalled();
    expect(createFallbackSession).not.toHaveBeenCalled();
  });

  it('clears the active ref and pending save on runtime error, so pagehide cannot snapshot a released session', async () => {
    const created = mockSession();
    vi.mocked(createMicropolisBrowserSession).mockResolvedValue(created);
    const { onFundsSnapshot, options, unmount } = mountScene();
    await settle();
    expect(onFundsSnapshot).toHaveBeenCalledWith(100000, true);
    expect(screen.getByRole('button', { name: '道路$10' })).toBeEnabled();

    act(() => { options.simulate(); });
    expect(created.tick).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);
    act(() => { options.onError(new Error('runtime failed')); });
    expect(created.dispose).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(screen.getByTestId('micropolis-wasm-error')).toHaveTextContent('simulation-runtime');
    expect(screen.getByRole('alert')).toHaveTextContent('runtime failed');
    expect(screen.getByRole('button', { name: '道路$10' })).toBeDisabled();

    const snapshotCalls = created.snapshot.mock.calls.length;
    act(() => { options.simulate(); fireEvent(window, new Event('pagehide')); vi.advanceTimersByTime(6000); });
    expect(created.tick).toHaveBeenCalledTimes(1);
    expect(created.snapshot).toHaveBeenCalledTimes(snapshotCalls);
    expect(created.saveCitySnapshot).not.toHaveBeenCalled();
    expect(persistSerializedMicropolisCity).not.toHaveBeenCalled();
    expect(saveMicropolisSafetyCopy).not.toHaveBeenCalled();
    expect(createFallbackSession).not.toHaveBeenCalled();
    unmount();
    expect(created.dispose).toHaveBeenCalledTimes(1);
    expect(lifecycle.stop).toHaveBeenCalledTimes(1);
  });

  it('releases initialization that completes after unmount without calling any state setter', async () => {
    const created = mockSession();
    const pending = deferred<MicropolisSession>();
    vi.mocked(createMicropolisBrowserSession).mockReturnValue(pending.promise);
    const { unmount, onFundsSnapshot, options } = mountScene();
    const onAttempt = vi.mocked(createMicropolisBrowserSession).mock.calls[0][0]!;
    unmount();
    lifecycle.stateUpdate.mockClear();
    lifecycle.invalidate.mockClear();
    await settle(() => {
      onAttempt(2, 4, { source: 'network', wasmBytes: 100, dataBytes: 200 });
      options.onError(new Error('late runtime error'));
      pending.resolve(created);
    });

    expect(created.dispose).toHaveBeenCalledTimes(1);
    expect(loadPersistedMicropolisCity).not.toHaveBeenCalled();
    expect(created.snapshot).not.toHaveBeenCalled();
    expect(onFundsSnapshot).not.toHaveBeenCalled();
    expect(lifecycle.stateUpdate).not.toHaveBeenCalled();
    expect(lifecycle.invalidate).not.toHaveBeenCalled();
    expect(lifecycle.stop).toHaveBeenCalledTimes(1);
  });

  it('releases a session when a pending save read rejects after unmount without updating error state', async () => {
    const created = mockSession();
    const persisted = deferred<null>();
    vi.mocked(createMicropolisBrowserSession).mockResolvedValue(created);
    vi.mocked(loadPersistedMicropolisCity).mockReturnValue(persisted.promise);
    const { unmount, onFundsSnapshot } = mountScene();
    await settle();
    expect(loadPersistedMicropolisCity).toHaveBeenCalledTimes(1);
    unmount();
    lifecycle.stateUpdate.mockClear();
    await settle(() => persisted.reject(new Error('late read failure')));

    expect(created.dispose).toHaveBeenCalledTimes(1);
    expect(created.snapshot).not.toHaveBeenCalled();
    expect(onFundsSnapshot).not.toHaveBeenCalled();
    expect(lifecycle.stateUpdate).not.toHaveBeenCalled();
  });

  it('rechecks unmount after asynchronous city restore before publishing the session', async () => {
    const created = mockSession();
    const restoring = deferred<void>();
    const persisted = { save: { version: 1, width: 120, height: 100, mapData: '', mopData: '' }, backend: 'indexeddb' } as const;
    vi.mocked(createMicropolisBrowserSession).mockResolvedValue(created);
    vi.mocked(loadPersistedMicropolisCity).mockResolvedValue(persisted);
    // The production interface is synchronous; tolerate an asynchronous mock to exercise the await boundary.
    created.restoreCitySnapshot.mockImplementation(() => restoring.promise);
    const { unmount, onFundsSnapshot } = mountScene();
    await settle();
    expect(created.restoreCitySnapshot).toHaveBeenCalledTimes(1);
    unmount();
    lifecycle.stateUpdate.mockClear();
    await settle(() => restoring.resolve(undefined));

    expect(created.dispose).toHaveBeenCalledTimes(1);
    expect(created.snapshot).not.toHaveBeenCalled();
    expect(onFundsSnapshot).not.toHaveBeenCalled();
    expect(lifecycle.stateUpdate).not.toHaveBeenCalled();
  });
});

describe('MicropolisCityScene playable controls', () => {
  let created: ReturnType<typeof mockSession>;
  const bounds = { x: 0, y: 0, left: 0, top: 0, right: 844, bottom: 300, width: 844, height: 300, toJSON: () => ({}) };
  beforeEach(() => {
    created = mockSession();
    vi.mocked(createMicropolisBrowserSession).mockResolvedValue(created);
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(bounds);
  });

  function pointer(canvas: HTMLElement, type: string, x: number, y: number, id = 1, primary = true, pointerType = 'touch') {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
    Object.defineProperties(event, { pointerId: { value: id }, isPrimary: { value: primary }, pointerType: { value: pointerType } });
    fireEvent(canvas, event);
  }

  it('exposes the existing pending ISC claim callback only when a real session is ready', async () => {
    const pending = deferred<MicropolisSession>();
    vi.mocked(createMicropolisBrowserSession).mockReturnValue(pending.promise);
    const claim = vi.fn();
    mountScene({ pendingIsc: 3, onCollectIsc: claim });
    expect(screen.queryByRole('button', { name: '领取 3 ISC' })).not.toBeInTheDocument();
    await settle(() => pending.resolve(created));
    fireEvent.click(screen.getByRole('button', { name: /城市财政/ }));
    fireEvent.click(screen.getByRole('button', { name: '领取 3 ISC' }));
    expect(claim).toHaveBeenCalledTimes(1);
    expect(created.injectFunds).not.toHaveBeenCalled();
    expect(created.applyTool).not.toHaveBeenCalled();
  });

  it('disables claims when there is no pending income', async () => {
    const claim = vi.fn();
    mountScene({ pendingIsc: 0, onCollectIsc: claim });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /城市财政/ }));
    fireEvent.click(screen.getByRole('button', { name: '领取 0 ISC' }));
    expect(claim).not.toHaveBeenCalled();
  });

  it('uses controlled pause state for the same simulation loop and reports the next state to GameHub', async () => {
    const pause = vi.fn();
    const { options } = mountScene({ paused: true, onPauseChange: pause });
    await settle();
    expect(options.isPaused()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '继续模拟' }));
    expect(pause).toHaveBeenCalledWith(false);
  });

  it('zooms the live viewport without building or spending and can restore the wider street view', async () => {
    mountScene();
    await settle();
    const canvas = screen.getByLabelText('可拖拽的城市网格地图');
    expect(canvas).toHaveAttribute('data-viewport-zoom', String(DEFAULT_CITY_ZOOM));
    fireEvent.click(screen.getByRole('button', { name: '放大地图' }));
    expect(canvas).toHaveAttribute('data-viewport-zoom', String(DEFAULT_CITY_ZOOM + .25));
    fireEvent.click(screen.getByRole('button', { name: '恢复街区视角' }));
    expect(canvas).toHaveAttribute('data-viewport-zoom', String(DEFAULT_CITY_ZOOM));
    expect(created.applyTool).not.toHaveBeenCalled();
    expect(created.spendFunds).not.toHaveBeenCalled();
  });

  it('builds the real tile under a tap at the changed zoom level', async () => {
    mountScene();
    await settle();
    const canvas = screen.getByLabelText('可拖拽的城市网格地图');
    Object.defineProperty(canvas, 'setPointerCapture', { configurable: true, value: vi.fn() });
    fireEvent.click(screen.getByRole('button', { name: '放大地图' }));
    fireEvent.click(screen.getByRole('button', { name: '道路$10' }));
    const x = bounds.width / 2 + 1.5 * 16 * (DEFAULT_CITY_ZOOM + .25);
    const y = bounds.height / 2 + .5 * 16 * (DEFAULT_CITY_ZOOM + .25);
    pointer(canvas, 'pointerdown', x, y);
    pointer(canvas, 'pointerup', x, y);
    expect(created.applyTool).toHaveBeenCalledExactlyOnceWith('road', 61, 50);
  });

  it('does not build after a drag, interrupted pointer capture, or a second finger', async () => {
    mountScene();
    await settle();
    const canvas = screen.getByLabelText('可拖拽的城市网格地图');
    Object.defineProperty(canvas, 'setPointerCapture', { configurable: true, value: vi.fn() });
    fireEvent.click(screen.getByRole('button', { name: '道路$10' }));
    pointer(canvas, 'pointerdown', 600, 180);
    pointer(canvas, 'pointermove', 650, 180);
    pointer(canvas, 'pointerup', 650, 180);
    expect(Number(canvas.getAttribute('data-viewport-x'))).toBeLessThan(60);
    pointer(canvas, 'pointerdown', 600, 180);
    pointer(canvas, 'lostpointercapture', 600, 180);
    pointer(canvas, 'pointerup', 600, 180);
    pointer(canvas, 'pointerdown', 600, 180);
    pointer(canvas, 'pointerdown', 630, 180, 2, false);
    pointer(canvas, 'pointerup', 600, 180);
    expect(created.applyTool).not.toHaveBeenCalled();
  });

  it.each(['throw', 'missing'])('keeps actual canvas taps working when pointer capture is %s', async (mode) => {
    mountScene();
    await settle();
    const canvas = screen.getByLabelText('可拖拽的城市网格地图');
    Object.defineProperty(canvas, 'setPointerCapture', { configurable: true, value: mode === 'throw' ? () => { throw new DOMException('No active pointer', 'NotFoundError'); } : undefined });
    fireEvent.click(screen.getByRole('button', { name: '道路$10' }));
    pointer(canvas, 'pointerdown', 438, 166);
    pointer(canvas, 'pointerup', 438, 166);
    expect(created.applyTool).toHaveBeenCalledExactlyOnceWith('road', 60, 50);
    expect(screen.getByTestId('city-action-marker')).toBeInTheDocument();
    expect(createFallbackSession).not.toHaveBeenCalled();
  });

  it('ignores stale cancellation of another pointer and only cancels the matching active finger', async () => {
    mountScene();
    await settle();
    const canvas = screen.getByLabelText('可拖拽的城市网格地图');
    fireEvent.click(screen.getByRole('button', { name: '道路$10' }));
    pointer(canvas, 'pointerdown', 438, 166, 7);
    pointer(canvas, 'pointercancel', 438, 166, 6);
    pointer(canvas, 'lostpointercapture', 438, 166, 6);
    pointer(canvas, 'pointerup', 438, 166, 7);
    expect(created.applyTool).toHaveBeenCalledTimes(1);
    pointer(canvas, 'pointerdown', 438, 166, 8);
    pointer(canvas, 'pointercancel', 438, 166, 8);
    pointer(canvas, 'pointerup', 438, 166, 8);
    expect(created.applyTool).toHaveBeenCalledTimes(1);
    pointer(canvas, 'pointerdown', 438, 166, 9);
    pointer(canvas, 'pointerup', 438, 166, 9);
    expect(created.applyTool).toHaveBeenCalledTimes(2);
  });

  it('accepts small touch jitter but not a moved release with no move event', async () => {
    mountScene();
    await settle();
    const canvas = screen.getByLabelText('可拖拽的城市网格地图');
    fireEvent.click(screen.getByRole('button', { name: '道路$10' }));
    pointer(canvas, 'pointerdown', 438, 166);
    pointer(canvas, 'pointermove', 448, 166);
    pointer(canvas, 'pointerup', 448, 166);
    expect(created.applyTool).toHaveBeenCalledTimes(1);
    expect(canvas).toHaveAttribute('data-viewport-x', '60');
    pointer(canvas, 'pointerdown', 438, 166);
    pointer(canvas, 'pointerup', 500, 166);
    expect(created.applyTool).toHaveBeenCalledTimes(1);
  });

  it('shows the selected operation, grid and actual native expense rather than leaving loading text', async () => {
    let funds = 100000;
    const original = created.snapshot();
    created.snapshot.mockImplementation(() => ({ ...original, funds }));
    created.applyTool.mockImplementation(() => { funds -= 10; return { ok: true, message: '公园已放置' }; });
    const { container } = mountScene();
    await settle();
    expect(container.querySelector('[data-engine-state="ready"]')).toHaveAttribute('translate', 'no');
    expect(screen.queryByText('正在加载真实城市模拟核心…')).not.toBeInTheDocument();
    expect(container.querySelector('.isc-micropolis-city__build-grid')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '公园$10' }));
    expect(container.querySelector('.isc-micropolis-city__feedback-message')).toHaveTextContent('公园已选中');
    expect(container.querySelector('.isc-micropolis-city__tool-hint')).toHaveTextContent('点空地建设');
    expect(container.querySelector('.isc-micropolis-city__build-grid')).toBeInTheDocument();
    const canvas = screen.getByLabelText('可拖拽的城市网格地图');
    pointer(canvas, 'pointerdown', 438, 166);
    pointer(canvas, 'pointerup', 438, 166);
    expect(container.querySelector('.isc-micropolis-city__tool-hint')).toHaveTextContent('公园已放置 · 已扣 $10 · 地块 60, 50');
    expect(screen.getByTestId('city-action-marker')).toBeInTheDocument();
  });

  it('updates visible operation feedback even when a translator has replaced its text node', async () => {
    const { container } = mountScene();
    await settle();
    const message = container.querySelector('.isc-micropolis-city__feedback-message')!;
    const translated = document.createElement('font');
    translated.textContent = '正在加载真实城市模拟核心…';
    message.replaceChildren(translated);
    fireEvent.click(screen.getByRole('button', { name: '公园$10' }));
    expect(message).toHaveTextContent('公园已选中');
    expect(message).not.toHaveTextContent('正在加载');
    expect(message.querySelector('font')).toBeNull();
  });

  it('states the water limitation rather than claiming auxiliary pipes control native production', async () => {
    mountScene();
    await settle();
    fireEvent.click(screen.getByRole('button', { name: '查看供电供水覆盖' }));
    expect(screen.getByLabelText('供电供水覆盖图例')).toHaveTextContent('目前不会因缺水停产');
  });
});


describe('Map-first construction safety and new-city protection', () => {
  it('only initializes a starter town for a session with no persisted city', async () => {
    const created = mockSession();
    vi.mocked(createMicropolisBrowserSession).mockResolvedValue(created);
    const { onFundsSnapshot } = mountScene();
    await settle();
    expect(initializeStarterTown).toHaveBeenCalledExactlyOnceWith(created);
    expect(onFundsSnapshot).toHaveBeenCalledWith(100000, true);
    cleanup();
    vi.mocked(initializeStarterTown).mockClear();
    const restored = mockSession();
    vi.mocked(createMicropolisBrowserSession).mockResolvedValue(restored);
    vi.mocked(loadPersistedMicropolisCity).mockResolvedValue({ save: { version: 1, width: 120, height: 100, mapData: '', mopData: '' }, backend: 'indexeddb' });
    mountScene();
    await settle();
    expect(restored.restoreCitySnapshot).toHaveBeenCalledTimes(1);
    expect(initializeStarterTown).not.toHaveBeenCalled();
  });
  it('blocks an unrecoverable save rather than starting over and overwriting it', async () => {
    const created = mockSession();
    created.restoreCitySnapshot.mockImplementation(() => { throw new Error('corrupt'); });
    vi.mocked(createMicropolisBrowserSession).mockResolvedValue(created);
    vi.mocked(loadPersistedMicropolisCity).mockResolvedValue({ save: { version: 1, width: 120, height: 100, mapData: '', mopData: '' }, backend: 'indexeddb' });
    mountScene();
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent('原存档已保留');
    expect(initializeStarterTown).not.toHaveBeenCalled();
    expect(persistSerializedMicropolisCity).not.toHaveBeenCalled();
    expect(created.dispose).toHaveBeenCalledTimes(1);
  });
  it('starts in view mode and only submits a planned zone after explicit confirmation', async () => {
    const created = mockSession();
    vi.mocked(createMicropolisBrowserSession).mockResolvedValue(created);
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 844, height: 300, right: 844, bottom: 300 } as DOMRect);
    mountScene();
    await settle();
    const canvas = screen.getByLabelText('可拖拽的城市网格地图');
    Object.defineProperty(canvas, 'setPointerCapture', { configurable: true, value: vi.fn() });
    const tap = () => {
      for (const type of ['pointerdown', 'pointerup']) {
        const event = new MouseEvent(type, { bubbles: true, clientX: 432, clientY: 160 });
        Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true } });
        fireEvent(canvas, event);
      }
    };
    tap();
    expect(created.applyTool).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('确认建造')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '住宅区$100' }));
    tap();
    expect(screen.getByTestId('city-placement-footprint')).toBeInTheDocument();
    expect(created.applyTool).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '取消建造' }));
    expect(created.applyTool).not.toHaveBeenCalled();
    tap();
    fireEvent.click(screen.getByRole('button', { name: '确认建造' }));
    expect(created.applyTool).toHaveBeenCalledExactlyOnceWith('residential', 60, 50);
    expect(screen.queryByLabelText('确认建造')).not.toBeInTheDocument();
  });
});
