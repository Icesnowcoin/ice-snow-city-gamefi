import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFallbackSession, createMicropolisBrowserSession, MICROPOLIS_HARD_TIMEOUTS, type MicropolisSession, type MicropolisSnapshot } from '@/game/micropolis/micropolisBridge';
import { loadPersistedMicropolisCity, persistSerializedMicropolisCity, saveMicropolisSafetyCopy } from '@/game/micropolis/micropolisPersistence';
import { createCityFrameLoop } from '@/game/micropolis/cityFrameLoop';
import MicropolisCityScene from './MicropolisCityScene';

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

function mountScene() {
  const onFundsSnapshot = vi.fn();
  const view = render(<MicropolisCityScene gameTime={0} cityFunds={100000} iscBalance={1} onInjectIsc={() => 1000} onFundsSnapshot={onFundsSnapshot} />);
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
    expect(onFundsSnapshot).toHaveBeenCalledWith(100000);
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
