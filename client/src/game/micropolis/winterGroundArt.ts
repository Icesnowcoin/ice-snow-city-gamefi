import type { WinterTile } from './winterCityRenderer';

const N = 1, E = 2, S = 4, W = 8;
const SNOW = '#f6fafb';
const ASPHALT = '#53636d';
const LANE = 'rgba(250,237,204,.76)';
const CROSSWALK = 'rgba(248,244,225,.82)';
const DIRECTIONS = [N, E, S, W] as const;
const ENDS: Record<number, readonly [number, number]> = {
  [N]: [8, 0], [E]: [16, 8], [S]: [8, 16], [W]: [0, 8],
};

/** One continuous centreline for bends; junction arms only follow native bits. */
function roadPath(ctx: CanvasRenderingContext2D, mask: number): void {
  ctx.beginPath();
  const arms = DIRECTIONS.filter((bit) => mask & bit);
  if (arms.length === 2) {
    const [a, b] = arms.map((bit) => ENDS[bit]);
    ctx.moveTo(a[0], a[1]);
    if (mask === (N | S) || mask === (E | W)) {
      ctx.lineTo(b[0], b[1]);
    } else {
      // A small-radius continuous turn, not two disconnected rectangles.
      ctx.lineTo(8 + (a[0] - 8) * .44, 8 + (a[1] - 8) * .44);
      ctx.quadraticCurveTo(8, 8, 8 + (b[0] - 8) * .44, 8 + (b[1] - 8) * .44);
      ctx.lineTo(b[0], b[1]);
    }
  } else {
    for (const bit of arms) {
      ctx.moveTo(8, 8); ctx.lineTo(...ENDS[bit]);
    }
  }
}

function stroke(ctx: CanvasRenderingContext2D, color: string, width: number): void {
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
}

function segment(ctx: CanvasRenderingContext2D, x: number, y: number, xx: number, yy: number, color: string, width: number): void {
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(xx, yy); stroke(ctx, color, width);
}

function crossing(ctx: CanvasRenderingContext2D, bit: number): void {
  ctx.fillStyle = CROSSWALK;
  for (let i = 0; i < 5; i++) {
    const across = 4.35 + i * 1.6;
    if (bit === N || bit === S) ctx.fillRect(across, bit === N ? 2.9 : 12.1, .72, 1);
    else ctx.fillRect(bit === W ? 2.9 : 12.1, across, 1, .72);
  }
}

/**
 * Paint only the native road overlay in [0,16] logical pixels. The caller may
 * cache it at 3x, then paint its EXISTING rail/wire overlays on top. No map,
 * traffic, tools, routing, sprites or animation are created or modified here.
 */
export function paintWinterRoad(ctx: CanvasRenderingContext2D, tile: Readonly<WinterTile>): void {
  const mask = tile.road & 15;
  if (!mask) return;
  const count = DIRECTIONS.filter((bit) => mask & bit).length;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, 16, 16); ctx.clip();
  ctx.lineCap = 'butt'; ctx.lineJoin = 'round'; ctx.setLineDash([]);
  roadPath(ctx, mask);
  stroke(ctx, '#dae7ee', 13.8); // soft ice-blue snowbank underside
  stroke(ctx, '#f5fafb', 12.9); // clean ploughed shoulder, not grey padding
  stroke(ctx, '#83939d', 10.5); // narrow bevel on the exposed pavement
  stroke(ctx, ASPHALT, 9.4);

  if (count <= 2) {
    // Follow the very same curve as the pavement, including native corners.
    ctx.setLineDash([2.4, 2.9]);
    stroke(ctx, LANE, .38); ctx.setLineDash([]);
  } else {
    // Paint stops at the approaches; the real junction centre stays clear.
    for (const bit of DIRECTIONS) if (mask & bit) {
      const [x, y] = ENDS[bit];
      segment(ctx, x, y, x + (8 - x) * .25, y + (8 - y) * .25, LANE, .38);
      // A railway/power crossing is not a pedestrian intersection decoration.
      if (!tile.bridge && !tile.rail && !tile.wire) crossing(ctx, bit);
    }
  }

  // Native bridges retain the SAME centreline and open edges as ordinary roads.
  if (tile.bridge && mask === (E | W)) {
    segment(ctx, 0, 1, 16, 1, '#eff7fa', .8);
    segment(ctx, 0, 15, 16, 15, '#bbced8', .8);
  } else if (tile.bridge && mask === (N | S)) {
    segment(ctx, 1, 0, 1, 16, '#eff7fa', .8);
    segment(ctx, 15, 0, 15, 16, '#bbced8', .8);
  }
  ctx.restore();
}

// The source texture is shared; CanvasPattern objects belong to their context.
// Null is cached too: unavailable Canvas APIs must not cause per-frame retries.
let snowTexture: HTMLCanvasElement | OffscreenCanvas | null | undefined;
const snowPatterns = new WeakMap<CanvasRenderingContext2D, CanvasPattern | null>();

function texture(): HTMLCanvasElement | OffscreenCanvas | null {
  if (snowTexture !== undefined) return snowTexture;
  snowTexture = null;
  let canvas: HTMLCanvasElement | OffscreenCanvas;
  let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (typeof document !== 'undefined') {
    canvas = document.createElement('canvas');
    canvas.width = canvas.height = 96;
    ctx = canvas.getContext('2d');
  } else if (typeof OffscreenCanvas !== 'undefined') {
    canvas = new OffscreenCanvas(96, 96); ctx = canvas.getContext('2d');
  } else return null;
  if (!ctx) return null;
  ctx.fillStyle = SNOW; ctx.fillRect(0, 0, 96, 96);
  // Sparse, low-contrast relief. Fixed positions: no random world objects,
  // gradients, filters, noise buffers or changing texture on dirty frames.
  ctx.strokeStyle = 'rgba(177,211,229,.15)'; ctx.lineWidth = .65;
  ctx.beginPath();
  for (const [x, y, length] of [[6, 12, 14], [43, 8, 9], [69, 28, 18], [22, 39, 10], [51, 58, 17], [7, 72, 12], [76, 83, 11]]) {
    ctx.moveTo(x, y); ctx.quadraticCurveTo(x + length * .5, y - .9, x + length, y);
  }
  ctx.stroke();
  ctx.fillStyle = 'rgba(177,211,229,.13)';
  for (const [x, y] of [[31, 18], [82, 9], [11, 48], [63, 41], [37, 75], [87, 61], [57, 89]]) {
    ctx.fillRect(x, y, .65, .45);
  }
  snowTexture = canvas;
  return canvas;
}

function snowPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (snowPatterns.has(ctx)) return snowPatterns.get(ctx)!;
  const source = typeof ctx.createPattern === 'function' ? texture() : null;
  const pattern = source ? ctx.createPattern(source, 'repeat') : null;
  snowPatterns.set(ctx, pattern);
  return pattern;
}

/**
 * One full-canvas screen-space fill before ground/buildings. width/height are
 * backing-store pixels (including DPR). Texture/pattern generation is lazy and
 * cached; call once per dirty frame, NEVER once per empty map tile. The caller's
 * transform, alpha, composite mode and styles are restored afterwards.
 */
export function paintWinterSnowBackground(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
  const pattern = snowPattern(ctx);
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = pattern ?? SNOW; ctx.fillRect(0, 0, width, height);
  ctx.restore();
}
