export const CITY_SIMULATION_INTERVAL_MS = 900;
export const CITY_ANIMATION_INTERVAL_MS = 1000 / 30;

type FrameLoopOptions = {
  requestFrame: (callback: (time: number) => void) => number;
  cancelFrame: (handle: number) => void;
  isVisible: () => boolean;
  isPaused: () => boolean;
  wantsAnimation: () => boolean;
  simulate: () => void;
  render: (dirty: boolean) => void;
  onError: (error: unknown) => void;
};

/** One lifetime-stable RAF owner. UI/clock changes cannot accelerate simulation.
 * Hidden tabs and paused simulations never accumulate catch-up work. */
export function createCityFrameLoop(options: FrameLoopOptions) {
  let handle: number | null = null;
  let stopped = false;
  let dirty = true;
  let lastSimulation: number | null = null;
  let lastAnimation = -Infinity;
  const frame = (time: number) => {
    if (stopped) return;
    handle = null;
    try {
      if (!options.isVisible()) {
        lastSimulation = time;
        dirty = true;
      } else {
        if (lastSimulation === null || options.isPaused()) lastSimulation = time;
        if (!options.isPaused() && time - lastSimulation >= CITY_SIMULATION_INTERVAL_MS) {
          options.simulate();
          lastSimulation = time;
          dirty = true;
        }
        if (dirty || (options.wantsAnimation() && time - lastAnimation >= CITY_ANIMATION_INTERVAL_MS)) {
          options.render(dirty);
          dirty = false;
          lastAnimation = time;
        }
      }
    } catch (error) {
      stopped = true;
      options.onError(error);
    }
    if (!stopped) handle = options.requestFrame(frame);
  };
  handle = options.requestFrame(frame);
  return {
    invalidate() { dirty = true; },
    stop() { stopped = true; if (handle !== null) options.cancelFrame(handle); handle = null; },
  };
}
