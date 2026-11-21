import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let getLightSprite: typeof import('./lightSpriteCache').getLightSprite;
let radial: ReturnType<typeof vi.fn>;
let linear: ReturnType<typeof vi.fn>;
let stops: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  vi.resetModules();
  stops = vi.fn();
  radial = vi.fn(() => ({ addColorStop: stops }));
  linear = vi.fn(() => ({ addColorStop: stops }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    createRadialGradient: radial, createLinearGradient: linear,
    fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  ({ getLightSprite } = await import('./lightSpriteCache'));
});
afterEach(() => vi.restoreAllMocks());

describe('bounded night light sprites', () => {
  it('reuses the same lamp and vehicle without recreating gradients each animation frame', () => {
    const lamp = getLightSprite('lamp', 80, 'warm');
    const car = getLightSprite('trail', 80, '255, 239, 182');
    for (let i = 0; i < 300; i++) {
      expect(getLightSprite('lamp', 80, 'warm')).toBe(lamp);
      expect(getLightSprite('trail', 80, '255, 239, 182')).toBe(car);
    }
    expect(radial).toHaveBeenCalledTimes(1);
    expect(linear).toHaveBeenCalledTimes(1);
    expect(lamp.width).toBe(80);
    expect(car.height).toBe(24);
  });

  it('keeps red congestion and warm headlights distinct', () => {
    const warm = getLightSprite('trail', 80, '255, 239, 182');
    const red = getLightSprite('trail', 80, '255, 45, 45');
    expect(red).not.toBe(warm);
    expect(stops).toHaveBeenCalledWith(1, 'rgba(255, 45, 45, .9)');
  });

  it('regenerates correctly for a changed zoom without resizing a sprite still in use', () => {
    const old = getLightSprite('lamp', 40, 'warm');
    const zoomed = getLightSprite('lamp', 100, 'warm');
    expect(zoomed).not.toBe(old);
    expect(old.width).toBe(40);
    expect(zoomed.width).toBe(100);
  });

  it('bounds retained sprites when repeatedly changing zoom', () => {
    const old = getLightSprite('lamp', 40, 'warm');
    for (let i = 1; i <= 8; i++) getLightSprite('lamp', 40 + i, 'warm');
    expect(getLightSprite('lamp', 40, 'warm')).not.toBe(old);
    expect(radial).toHaveBeenCalledTimes(10);
  });
});
