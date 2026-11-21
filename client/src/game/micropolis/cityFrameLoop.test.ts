import { describe, expect, it, vi } from 'vitest';
import { createCityFrameLoop } from './cityFrameLoop';

function harness() {
  let callback: ((time: number) => void) | undefined;
  let visible = true;
  let paused = false;
  let animate = false;
  const simulate = vi.fn();
  const render = vi.fn();
  const onError = vi.fn();
  const cancelFrame = vi.fn();
  let nextHandle = 0;
  const loop = createCityFrameLoop({
    requestFrame: (next) => { callback = next; return ++nextHandle; },
    cancelFrame,
    isVisible: () => visible,
    isPaused: () => paused,
    wantsAnimation: () => animate,
    simulate,
    render,
    onError,
  });
  return { loop, simulate, render, onError, cancelFrame,
    frame(time: number) { callback?.(time); },
    visible(value: boolean) { visible = value; },
    paused(value: boolean) { paused = value; },
    animate(value: boolean) { animate = value; },
  };
}

describe('stable city frame scheduling', () => {
  it('clock/UI invalidations cannot restart or accelerate the 900ms simulation', () => {
    const h = harness();
    for (let time = 0; time <= 3000; time += 100) { h.loop.invalidate(); h.frame(time); }
    expect(h.simulate).toHaveBeenCalledTimes(3);
    h.loop.stop();
  });
  it('does not repaint the static map for every browser frame', () => {
    const h = harness();
    for (let time = 0; time < 900; time += 16) h.frame(time);
    expect(h.render).toHaveBeenCalledTimes(1);
    expect(h.render).toHaveBeenCalledWith(true);
    h.loop.invalidate(); h.frame(900);
    expect(h.render).toHaveBeenCalledTimes(2);
  });
  it('limits night animation without invalidating the map layer', () => {
    const h = harness(); h.animate(true);
    for (let time = 0; time < 800; time += 10) h.frame(time);
    expect(h.render.mock.calls.length).toBeLessThanOrEqual(25);
    expect(h.render.mock.calls.filter(([dirty]) => dirty)).toHaveLength(1);
  });
  it('skips hidden tabs and resumes without a catch-up simulation burst', () => {
    const h = harness(); h.frame(0); h.visible(false);
    h.frame(10000); h.frame(20000);
    expect(h.simulate).not.toHaveBeenCalled();
    h.visible(true); h.frame(20016);
    expect(h.simulate).not.toHaveBeenCalled();
    h.frame(20900);
    expect(h.simulate).toHaveBeenCalledTimes(1);
  });
  it('keeps paused cities stationary, then resumes at the normal cadence', () => {
    const h = harness(); h.frame(0); h.paused(true); h.frame(2000); h.frame(4000);
    expect(h.simulate).not.toHaveBeenCalled();
    h.paused(false); h.frame(4016); h.frame(4900);
    expect(h.simulate).toHaveBeenCalledTimes(1);
  });
  it('stops on runtime errors and cancels the owned RAF on teardown', () => {
    const h = harness(); h.simulate.mockImplementation(() => { throw new Error('WASM runtime failed'); });
    h.frame(0); h.frame(900); h.frame(1800);
    expect(h.onError).toHaveBeenCalledTimes(1);
    expect(h.simulate).toHaveBeenCalledTimes(1);
    const other = harness(); other.loop.stop(); other.frame(1000);
    expect(other.cancelFrame).toHaveBeenCalledOnce();
    expect(other.render).not.toHaveBeenCalled();
  });
});
