import { afterEach, describe, expect, it, vi } from 'vitest';
import { paintWinterRoad, paintWinterSnowBackground } from './winterGroundArt';
import { classifyWinterTile, type WinterTile } from './winterCityRenderer';
import { createMicropolisSession } from './micropolisBridge';

const N = 1, E = 2, S = 4, W = 8;
const ASPHALT = '#53636d';
type Call = { op: string; args: unknown[]; style?: string | CanvasGradient | CanvasPattern };
type Point = [number, number];
type Stroke = { color: string | CanvasGradient | CanvasPattern; width: number; segments: [Point, Point][] };

/** No native Canvas calls: just method logs, state stack and flattened paths. */
function fakeContext(pattern: CanvasPattern | null = {} as CanvasPattern) {
  const calls: Call[] = [];
  const strokes: Stroke[] = [];
  let cursor: Point = [0, 0];
  let segments: [Point, Point][] = [];
  const states: Array<{
    fillStyle: string | CanvasGradient | CanvasPattern;
    strokeStyle: string | CanvasGradient | CanvasPattern;
    lineWidth: number; lineCap: string; lineJoin: string;
    globalAlpha: number; globalCompositeOperation: string; dash: number[]; transform: number[];
  }> = [];
  const fake = {
    calls, strokes,
    fillStyle: '' as string | CanvasGradient | CanvasPattern,
    strokeStyle: '' as string | CanvasGradient | CanvasPattern,
    lineWidth: 1, lineCap: 'square', lineJoin: 'miter',
    globalAlpha: .4, globalCompositeOperation: 'multiply', dash: [5], transform: [2, 0, 0, 2, 20, 30],
    save() {
      states.push({ fillStyle: this.fillStyle, strokeStyle: this.strokeStyle, lineWidth: this.lineWidth,
        lineCap: this.lineCap, lineJoin: this.lineJoin, globalAlpha: this.globalAlpha,
        globalCompositeOperation: this.globalCompositeOperation, dash: [...this.dash], transform: [...this.transform] });
      calls.push({ op: 'save', args: [] });
    },
    restore() { Object.assign(this, states.pop()); calls.push({ op: 'restore', args: [] }); },
    setTransform(...args: number[]) { this.transform = args; calls.push({ op: 'setTransform', args }); },
    setLineDash(args: number[]) { this.dash = [...args]; calls.push({ op: 'setLineDash', args }); },
    beginPath() { segments = []; calls.push({ op: 'beginPath', args: [] }); },
    rect(...args: number[]) { calls.push({ op: 'rect', args }); },
    clip() { calls.push({ op: 'clip', args: [] }); },
    moveTo(x: number, y: number) { cursor = [x, y]; calls.push({ op: 'moveTo', args: [x, y] }); },
    lineTo(x: number, y: number) { segments.push([cursor, [x, y]]); cursor = [x, y]; calls.push({ op: 'lineTo', args: [x, y] }); },
    quadraticCurveTo(cx: number, cy: number, x: number, y: number) {
      const start = cursor;
      for (let i = 1; i <= 24; i++) {
        const t = i / 24, s = 1 - t;
        const next: Point = [s * s * start[0] + 2 * s * t * cx + t * t * x, s * s * start[1] + 2 * s * t * cy + t * t * y];
        segments.push([cursor, next]); cursor = next;
      }
      calls.push({ op: 'quadraticCurveTo', args: [cx, cy, x, y] });
    },
    stroke() {
      strokes.push({ color: this.strokeStyle, width: this.lineWidth, segments: [...segments] });
      calls.push({ op: 'stroke', args: [this.lineWidth, [...this.dash]], style: this.strokeStyle });
    },
    fillRect(...args: number[]) { calls.push({ op: 'fillRect', args, style: this.fillStyle }); },
    createPattern: vi.fn((_source: CanvasImageSource, _repeat: string) => pattern),
  };
  return { fake, ctx: fake as unknown as CanvasRenderingContext2D };
}

function distanceToSegment(point: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(point[0] - a[0] - t * dx, point[1] - a[1] - t * dy);
}

function asphaltAt(strokes: Stroke[], point: Point): boolean {
  return strokes.some((stroke) => stroke.color === ASPHALT && stroke.segments.some(([a, b]) => distanceToSegment(point, a, b) <= stroke.width / 2));
}

function paintedMask(strokes: Stroke[]): number {
  return ([[N, 8, 0], [E, 16, 8], [S, 8, 16], [W, 0, 8]] as const)
    .reduce((mask, [bit, x, y]) => mask | (asphaltAt(strokes, [x, y]) ? bit : 0), 0);
}

function tile(mask: number, overrides: Partial<WinterTile> = {}): WinterTile {
  return { kind: 'road', tile: 76, road: mask, bridge: false, traffic: 0, rail: 0, wire: 0, ...overrides };
}

function expectConnected(strokes: Stroke[], mask: number): void {
  // Flood the painted asphalt at 1/3 logical pixels, matching sprite cache scale.
  const size = 48;
  const occupied = new Set<number>();
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (asphaltAt(strokes, [(x + .5) / 3, (y + .5) / 3])) occupied.add(y * size + x);
  }
  const reached = new Set<number>();
  const queue = [occupied.values().next().value!];
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    if (reached.has(current)) continue;
    reached.add(current);
    const x = current % size, y = Math.floor(current / size);
    for (const [xx, yy] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
      const next = yy * size + xx;
      if (xx >= 0 && xx < size && yy >= 0 && yy < size && occupied.has(next) && !reached.has(next)) queue.push(next);
    }
  }
  expect(reached.size).toBe(occupied.size);
  expect(paintedMask(strokes)).toBe(mask);
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('winter road ground art is a native read-only overlay', () => {
  it.each([[66, E | W], [67, N | S], [68, N | E], [69, E | S], [70, S | W], [71, N | W],
    [72, N | E | W], [73, N | E | S], [74, E | S | W], [75, N | S | W], [76, 15]])
  ('paints native tile %i as connected asphalt with exactly mask %i', (native, mask) => {
    const input = Object.freeze(classifyWinterTile(native | 0x8000 | 0x1000));
    const before = { ...input };
    const { fake, ctx } = fakeContext();
    paintWinterRoad(ctx, input);
    expectConnected(fake.strokes, mask);
    expect(input).toEqual(before);
    expect(fake.calls.find((call) => call.op === 'rect')?.args).toEqual([0, 0, 16, 16]);
  });

  it('keeps all 16 input masks distinct, with no guessed extra connections', () => {
    const signatures = new Set<string>();
    for (let mask = 0; mask <= 15; mask++) {
      const { fake, ctx } = fakeContext(); paintWinterRoad(ctx, tile(mask));
      expect(paintedMask(fake.strokes)).toBe(mask);
      signatures.add(JSON.stringify(fake.calls));
    }
    expect(signatures.size).toBe(16);
  });

  it('follows continuous native turns and applies exactly the same curve to lane paint', () => {
    for (const mask of [N | E, E | S, S | W, W | N]) {
      const { fake, ctx } = fakeContext(); paintWinterRoad(ctx, tile(mask));
      expect(fake.calls.filter((call) => call.op === 'quadraticCurveTo')).toHaveLength(1);
      expect(fake.strokes.at(-1)?.segments).toEqual(fake.strokes.find((stroke) => stroke.color === ASPHALT)?.segments);
      expect(fake.strokes.at(-1)?.color).toBe('rgba(250,237,204,.76)');
    }
  });

  it('does not reinterpret native traffic frames or bridge/rail/wire connections', () => {
    for (let base = 64; base <= 78; base++) {
      const baseline = fakeContext(); paintWinterRoad(baseline.ctx, classifyWinterTile(base));
      for (let frame = 1; frame <= 8; frame++) {
        const native = base + frame * 16;
        if (native > 206) continue;
        const current = fakeContext(); paintWinterRoad(current.ctx, Object.freeze(classifyWinterTile(native)));
        expect(current.fake.calls).toEqual(baseline.fake.calls);
      }
    }
    for (const native of [64, 65, 77, 78, 221, 222, 237, 238, 239, 79, 95]) {
      const input = Object.freeze(classifyWinterTile(native));
      const { fake, ctx } = fakeContext(); paintWinterRoad(ctx, input);
      expect(paintedMask(fake.strokes)).toBe(input.road);
      expect(fake.calls.filter((call) => call.op === 'fillRect')).toHaveLength(0);
    }
  });

  it('adds crossings only to actual 3/4-way road intersections and only on present arms', () => {
    for (const mask of [0, N, N | S, E | W, N | E, E | S, S | W, N | W]) {
      const { fake, ctx } = fakeContext(); paintWinterRoad(ctx, tile(mask));
      expect(fake.calls.filter((call) => call.op === 'fillRect')).toHaveLength(0);
    }
    for (const mask of [N | E | W, N | E | S, E | S | W, N | S | W, 15]) {
      const { fake, ctx } = fakeContext(); paintWinterRoad(ctx, tile(mask));
      const stripes = fake.calls.filter((call) => call.op === 'fillRect');
      expect(stripes).toHaveLength(mask === 15 ? 20 : 15);
      for (const stripe of stripes) {
        const [x, y, w] = stripe.args as number[];
        const bit = w === 1 ? (x < 8 ? W : E) : (y < 8 ? N : S);
        expect(mask & bit).toBe(bit);
      }
      for (const overrides of [{ bridge: true }, { rail: N | S }, { wire: E | W }]) {
        const special = fakeContext(); paintWinterRoad(special.ctx, tile(mask, overrides));
        expect(special.fake.calls.filter((call) => call.op === 'fillRect')).toHaveLength(0);
        expect(paintedMask(special.fake.strokes)).toBe(mask);
      }
    }
  });

  it('does not allocate canvases, touch simulation state or leak drawing state', () => {
    const create = vi.spyOn(document, 'createElement');
    const { fake, ctx } = fakeContext();
    const input = Object.freeze(tile(N | E));
    paintWinterRoad(ctx, input);
    expect(create).not.toHaveBeenCalled();
    expect(fake).toMatchObject({ fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'square', lineJoin: 'miter',
      globalAlpha: .4, globalCompositeOperation: 'multiply', dash: [5], transform: [2, 0, 0, 2, 20, 30] });
  });
});

describe('snow background is one fill and cached per context', () => {
  it('creates one shared texture and one pattern per context, including resized dirty frames', async () => {
    vi.resetModules();
    const { paintWinterSnowBackground: paint } = await import('./winterGroundArt');
    const source = fakeContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => source.ctx);
    const create = vi.spyOn(document, 'createElement');
    const first = fakeContext(), second = fakeContext();
    paint(first.ctx, 640, 360);
    const textureCalls = source.fake.calls.length;
    paint(first.ctx, 640, 360); paint(first.ctx, 1280, 720); paint(second.ctx, 320, 180);
    expect(create).toHaveBeenCalledTimes(1);
    expect(source.fake.calls).toHaveLength(textureCalls);
    expect(first.fake.createPattern).toHaveBeenCalledTimes(1);
    expect(second.fake.createPattern).toHaveBeenCalledTimes(1);
    const canvas = first.fake.createPattern.mock.calls[0][0] as HTMLCanvasElement;
    expect(canvas.width).toBe(96); expect(canvas.height).toBe(96);
    expect(second.fake.createPattern.mock.calls[0][0]).toBe(canvas);
    expect(first.fake.createPattern.mock.calls[0][1]).toBe('repeat');
    expect(first.fake.calls.filter((call) => call.op === 'fillRect').map((call) => call.args))
      .toEqual([[0, 0, 640, 360], [0, 0, 640, 360], [0, 0, 1280, 720]]);
    expect(first.fake).toMatchObject({ fillStyle: '', globalAlpha: .4, globalCompositeOperation: 'multiply', transform: [2, 0, 0, 2, 20, 30] });
  });

  it('caches null pattern failures instead of generating textures each frame', async () => {
    vi.resetModules();
    const { paintWinterSnowBackground: paint } = await import('./winterGroundArt');
    const source = fakeContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => source.ctx);
    const { fake, ctx } = fakeContext(null);
    paint(ctx, 640, 360); paint(ctx, 640, 360);
    expect(fake.createPattern).toHaveBeenCalledTimes(1);
    expect(fake.calls.filter((call) => call.op === 'fillRect').map((call) => call.style)).toEqual(['#f6fafb', '#f6fafb']);
  });

  it('supports no-DOM/no-Canvas environments with one solid fill, and ignores invalid sizes', async () => {
    vi.resetModules();
    vi.stubGlobal('document', undefined); vi.stubGlobal('OffscreenCanvas', undefined);
    const { paintWinterSnowBackground: paint } = await import('./winterGroundArt');
    const { fake, ctx } = fakeContext();
    for (const [width, height] of [[0, 50], [50, -1], [NaN, 50], [50, Infinity]]) paint(ctx, width, height);
    expect(fake.calls).toHaveLength(0);
    paint(ctx, 800, 600); paint(ctx, 800, 600);
    expect(fake.createPattern).not.toHaveBeenCalled();
    expect(fake.calls.filter((call) => call.op === 'fillRect')).toHaveLength(2);
  });

  it('does not need a real Canvas for its fallback contract', () => {
    const { fake, ctx } = fakeContext();
    (fake as { createPattern?: unknown }).createPattern = undefined;
    paintWinterSnowBackground(ctx, 100, 50);
    expect(fake.calls.filter((call) => call.op === 'fillRect')).toEqual([{ op: 'fillRect', args: [0, 0, 100, 50], style: '#f6fafb' }]);
  });
});

describe('ground art follows the actual shipped MicropolisCore prototype', () => {
  it('paints native tools changing corner to T-junction to cross without changing the map', async () => {
    const session = await createMicropolisSession();
    try {
      expect(session.fallback).not.toBe(true);
      session.city.clearMap();
      const x = 20, y = 20;
      for (const [dx, dy] of [[0, 0], [0, -1], [1, 0]]) expect(session.applyTool('road', x + dx, y + dy).ok).toBe(true);
      const check = (mask: number) => {
        const before = session.mapData.slice();
        const input = Object.freeze(classifyWinterTile(session.mapData[x * session.height + y]));
        expect(input.road).toBe(mask);
        const { fake, ctx } = fakeContext(); paintWinterRoad(ctx, input);
        expectConnected(fake.strokes, mask);
        expect(session.mapData).toEqual(before);
      };
      check(N | E);
      expect(session.applyTool('road', x - 1, y).ok).toBe(true); check(N | E | W);
      expect(session.applyTool('road', x, y + 1).ok).toBe(true); check(15);
    } finally { session.dispose(); }
  }, 60_000);
});
