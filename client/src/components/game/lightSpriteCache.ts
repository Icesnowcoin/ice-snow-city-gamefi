// Bounded cache: zoom changes retain at most eight small light sprites.
const lightSprites = new Map<string, HTMLCanvasElement>();
export function getLightSprite(kind: 'lamp' | 'trail', tilePixels: number, color: string) {
  const key = `${kind}:${tilePixels}:${color}`;
  const cached = lightSprites.get(key);
  if (cached) return cached;
  if (lightSprites.size >= 8) lightSprites.clear();
  const sprite = document.createElement('canvas');
  sprite.width = Math.ceil(tilePixels);
  sprite.height = Math.ceil(kind === 'lamp' ? tilePixels : Math.max(4, tilePixels * .3));
  const ctx = sprite.getContext('2d')!;
  if (kind === 'lamp') {
    const gradient = ctx.createRadialGradient(tilePixels / 2, tilePixels / 2, 0, tilePixels / 2, tilePixels / 2, Math.max(2, tilePixels * .3));
    gradient.addColorStop(0, 'rgba(255, 224, 142, .5)');
    gradient.addColorStop(1, 'rgba(255, 203, 110, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(tilePixels * .2, tilePixels * .2, tilePixels * .6, tilePixels * .6);
    ctx.fillStyle = 'rgba(255, 239, 177, .8)';
    ctx.fillRect(tilePixels * .43, tilePixels * .43, Math.max(1, tilePixels * .12), Math.max(1, tilePixels * .12));
  } else {
    const gradient = ctx.createLinearGradient(0, 0, tilePixels * .72, 0);
    gradient.addColorStop(0, `rgba(${color}, 0)`);
    gradient.addColorStop(.72, `rgba(${color}, .35)`);
    gradient.addColorStop(1, `rgba(${color}, .9)`);
    ctx.strokeStyle = gradient;
    ctx.lineWidth = Math.max(1.2, tilePixels * (color === '255, 45, 45' ? .14 : .1));
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(2, sprite.height / 2); ctx.lineTo(tilePixels * .7, sprite.height / 2); ctx.stroke();
  }
  lightSprites.set(key, sprite);
  return sprite;
}
