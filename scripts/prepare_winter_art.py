#!/usr/bin/env python3
"""Optimize native-alpha generated sprites; derive same-pixel glass masks for game lighting.
No background removal, no generated scenery or text overlays. Sources stay outside the repo.
"""
from pathlib import Path
import json
import numpy as np
from PIL import Image

ROOT = Path('/home/ubuntu/webdev-static-assets/isc-winter-sprites')
OUT = ROOT / 'optimized'
OUT.mkdir(parents=True, exist_ok=True)
rows = []
REGIONS = {
    'cottage': [(0.38,0.335,0.50,0.49),(0.22,0.41,0.28,0.51),(0.61,0.44,0.68,0.55),(0.22,0.64,0.29,0.79),(0.585,0.675,0.67,0.82),(0.825,0.37,0.845,0.46),(0.80,0.62,0.83,0.74)],
    'apartment': [(x,y,x+w,y+0.11) for x,w in [(0.20,0.11),(0.39,0.07),(0.575,0.11),(0.80,0.04),(0.865,0.02)] for y in [0.29,0.46,0.63,0.79]],
    'store': [(0.21,0.37,0.28,0.49),(0.39,0.385,0.47,0.50),(0.585,0.405,0.66,0.525),(0.78,0.395,0.81,0.51),(0.842,0.365,0.868,0.47),(0.18,0.675,0.35,0.825),(0.495,0.71,0.66,0.865)],
    'factory': [(0.09,0.415,0.24,0.553),(0.305,0.433,0.45,0.58),(0.494,0.457,0.64,0.608),(0.69,0.48,0.84,0.62),(0.308,0.65,0.45,0.735),(0.697,0.675,0.835,0.77)],
}
for name in ['cottage', 'apartment', 'store', 'factory']:
    source = Image.open(ROOT / f'{name}.png').convert('RGBA')
    assert source.getchannel('A').getextrema()[0] == 0, f'{name}: actual alpha required'
    # Keep all image content; downsample, not a creative edit or background removal.
    source.thumbnail((512, 512), Image.Resampling.LANCZOS)
    source.save(OUT / f'{name}.webp', quality=88, method=6)
    pixels = np.array(source)
    r, g, b, a = [pixels[:, :, i].astype(np.float32) for i in range(4)]
    # Assets were generated with distinctly blue unlit glass. This deterministic
    # color mask shares the exact sprite coordinates; it never paints the snow roof.
    glass = (a > 200) & (b > r * 1.25) & (b > g * 1.06) & (g > 48) & (r < 130) & (b > 72)
    allowed = np.zeros_like(glass)
    for x1,y1,x2,y2 in REGIONS[name]:
        allowed[int(y1*source.height):int(y2*source.height), int(x1*source.width):int(x2*source.width)] = True
    glass &= allowed
    mask = np.zeros_like(pixels)
    mask[:, :, 0] = 255; mask[:, :, 1] = 210; mask[:, :, 2] = 130
    mask[:, :, 3] = np.where(glass, np.minimum(a, 158), 0).astype(np.uint8)
    Image.fromarray(mask, 'RGBA').save(OUT / f'{name}-lights.webp', lossless=True, method=6)
    rows.append({'asset': name, 'width': source.width, 'height': source.height,
                 'spriteBytes': (OUT / f'{name}.webp').stat().st_size,
                 'lightsBytes': (OUT / f'{name}-lights.webp').stat().st_size,
                 'glassMaskPixels': int(glass.sum()), 'nativeAlpha': True})
(OUT / 'asset-preparation.json').write_text(json.dumps(rows, indent=2) + '\n')
print(json.dumps(rows, indent=2))
