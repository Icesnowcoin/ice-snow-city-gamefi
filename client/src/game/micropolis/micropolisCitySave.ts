export interface MicropolisCitySave {
  version: 1;
  width: number;
  height: number;
  mapData: string;
  mopData: string;
  funds?: number;
  year?: number;
  month?: number;
  /** Optional for backwards compatibility; chooses the newest IDB/safety copy. */
  savedAtMs?: number;
}

function encodeBytes(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let binary = '';
    for (let index = 0; index < bytes.length; index += 0x8000) {
      const chunk = bytes.subarray(index, index + 0x8000);
      for (let offset = 0; offset < chunk.length; offset += 1) binary += String.fromCharCode(chunk[offset]);
    }
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

function decodeBytes(encoded: string): Uint8Array {
  if (typeof atob === 'function') {
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }
  return new Uint8Array(Buffer.from(encoded, 'base64'));
}

export function captureMicropolisCity(
  width: number,
  height: number,
  mapData: Uint16Array,
  mopData: Uint16Array,
): MicropolisCitySave {
  if (mapData.length !== width * height || mopData.length !== width * height) {
    throw new Error('Micropolis 地图快照尺寸不匹配');
  }
  return {
    version: 1,
    width,
    height,
    mapData: encodeBytes(new Uint8Array(mapData.buffer, mapData.byteOffset, mapData.byteLength)),
    mopData: encodeBytes(new Uint8Array(mopData.buffer, mopData.byteOffset, mopData.byteLength)),
  };
}

export function serializeMicropolisCity(save: MicropolisCitySave): string {
  return JSON.stringify(save);
}

export function parseMicropolisCity(serialized: string): MicropolisCitySave {
  const save = JSON.parse(serialized) as Partial<MicropolisCitySave>;
  if (save.version !== 1 || !Number.isInteger(save.width) || !Number.isInteger(save.height) || typeof save.mapData !== 'string' || typeof save.mopData !== 'string') {
    throw new Error('无效的 Micropolis 城市存档');
  }
  return save as MicropolisCitySave;
}

export function restoreMicropolisCity(
  save: MicropolisCitySave,
  width: number,
  height: number,
  mapData: Uint16Array,
  mopData: Uint16Array,
): void {
  if (save.width !== width || save.height !== height || mapData.length !== width * height || mopData.length !== width * height) {
    throw new Error('Micropolis 城市存档与当前地图尺寸不匹配');
  }
  const savedMap = decodeBytes(save.mapData);
  const savedMop = decodeBytes(save.mopData);
  if (savedMap.byteLength !== mapData.byteLength || savedMop.byteLength !== mopData.byteLength) {
    throw new Error('Micropolis 城市存档数据长度无效');
  }
  new Uint8Array(mapData.buffer, mapData.byteOffset, mapData.byteLength).set(savedMap);
  new Uint8Array(mopData.buffer, mopData.byteOffset, mopData.byteLength).set(savedMop);
}
