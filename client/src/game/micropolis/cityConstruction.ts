import { MICROPOLIS_TOOLS, type MicropolisSession, type MicropolisTool } from './micropolisBridge';

export type ConstructionPreview = {
  tool: MicropolisTool; x: number; y: number; left: number; top: number; size: number;
  label: string; cost: number; valid: boolean; reason: string;
};

export function needsConstructionConfirmation(tool: MicropolisTool): boolean {
  return ['residential', 'commercial', 'industrial', 'coal', 'police', 'fire'].includes(tool);
}

/** Native zone tools use the clicked tile as the (1,1) anchor, including 4x4 coal plants. */
export function previewCityConstruction(session: MicropolisSession, tool: MicropolisTool, x: number, y: number): ConstructionPreview {
  const item = MICROPOLIS_TOOLS.find(item => item.id === tool);
  const size = tool === 'coal' ? 4 : needsConstructionConfirmation(tool) ? 3 : 1;
  const left = x - (size > 1 ? 1 : 0);
  const top = y - (size > 1 ? 1 : 0);
  let reason = '';
  if (left < 0 || top < 0 || left + size > session.width || top + size > session.height) reason = '建筑占地超出地图边界';
  else {
    // Conservative preflight: do not silently clear an existing street, tree or building.
    for (let dx = 0; dx < size && !reason; dx++) for (let dy = 0; dy < size; dy++) {
      if ((session.mapData[(left + dx) * session.height + top + dy] & 0x03ff) !== 0) {
        reason = '占地内已有设施或树木，请先清理或选择空地';
        break;
      }
    }
  }
  const cost = item?.cost ?? 0;
  if (!reason && session.snapshot().funds < cost) reason = `城市资金不足，需要 $${cost}`;
  return { tool, x, y, left, top, size, label: item?.label ?? '建筑', cost, valid: !reason, reason };
}

export function inspectCityTile(session: MicropolisSession, x: number, y: number): string {
  const raw = session.mapData[x * session.height + y] ?? 0;
  const tile = raw & 0x03ff;
  if (tile === 0) return `空地 · 网格 ${x}, ${y} · 可选择建设工具规划街区`;
  // Subtiles are queried through their actual native zone anchor, not guessed from artwork.
  for (let dx = -4; dx <= 1; dx++) for (let dy = -4; dy <= 1; dy++) {
    const cx = x + dx; const cy = y + dy;
    if (cx < 0 || cy < 0 || cx >= session.width || cy >= session.height) continue;
    const value = session.mapData[cx * session.height + cy] ?? 0;
    if (!(value & 0x0400)) continue;
    const base = value & 0x03ff;
    const size = base >= 693 && base <= 708 ? 4 : base >= 709 && base <= 744 ? 6 : base >= 745 && base <= 760 ? 4 : base >= 811 && base <= 826 ? 4 : 3;
    if (x < cx - 1 || y < cy - 1 || x >= cx - 1 + size || y >= cy - 1 + size) continue;
    const label = base >= 240 && base <= 404 ? '住宅区' : base >= 423 && base <= 609 ? '商业区' : base >= 612 && base <= 692 ? '工业区' : base >= 745 && base <= 760 ? '燃煤电厂' : base >= 761 && base <= 769 ? '消防局' : base >= 770 && base <= 778 ? '警察局' : '公共设施';
    return `${label} · ${size}×${size} 占地 · ${value & 0x8000 ? '已接通电力' : '尚未通电'} · 网格 ${cx}, ${cy}`;
  }
  if ((tile >= 64 && tile <= 206) || tile === 237 || tile === 238) return `道路 · 网格 ${x}, ${y}`;
  if (tile >= 208 && tile <= 222) return `电网 · 原生导电图块 · 网格 ${x}, ${y}`;
  if (tile >= 2 && tile <= 20) return `水域 · 网格 ${x}, ${y}`;
  if (tile >= 21 && tile <= 43) return `绿地与树木 · 网格 ${x}, ${y}`;
  return `城市设施 · 原生图块 ${tile} · 网格 ${x}, ${y}`;
}
