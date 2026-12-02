import type { WinterArtId } from './winterArtLayout';

export const WINTER_ART_URLS: Record<WinterArtId, { day: string; lights: string }> = {
  cottage: { day: '/manus-storage/public/cottage_c2d366e0.webp', lights: '/manus-storage/public/cottage-lights_80f22232.webp' },
  apartment: { day: '/manus-storage/public/apartment_4f46cf02.webp', lights: '/manus-storage/public/apartment-lights_7b0ebe1e.webp' },
  store: { day: '/manus-storage/public/store_99030883.webp', lights: '/manus-storage/public/store-lights_d683ca7b.webp' },
  factory: { day: '/manus-storage/public/factory_b308ee1d.webp', lights: '/manus-storage/public/factory-lights_d91a791d.webp' },
};
type ArtLayer = 'day' | 'lights';
type ImageSlot = { image: HTMLImageElement; ready: boolean };

/** Art is optional; it never gates WASM initialization or alters native state. */
export class WinterArtRegistry {
  private slots = new Map<string, ImageSlot>();
  private listeners = new Set<() => void>();
  constructor(private createImage: () => HTMLImageElement = () => new Image(), private timeoutMs = 12_000) {}
  image(asset: WinterArtId, layer: ArtLayer = 'day'): HTMLImageElement | null {
    const slot = this.slots.get(`${asset}:${layer}`);
    return slot?.ready ? slot.image : null;
  }
  readyCount(): number { return Object.keys(WINTER_ART_URLS).filter(id => this.image(id as WinterArtId)).length; }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    for (const asset of Object.keys(WINTER_ART_URLS) as WinterArtId[]) for (const layer of ['day', 'lights'] as ArtLayer[]) {
      const key = `${asset}:${layer}`;
      if (this.slots.has(key)) continue;
      const image = this.createImage();
      const slot: ImageSlot = { image, ready: false };
      this.slots.set(key, slot);
      let settled = false;
      const finish = (loaded: boolean) => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        image.onload = null; image.onerror = null;
        slot.ready = loaded && image.naturalWidth > 0;
        this.listeners.forEach(notify => notify());
      };
      const timer = setTimeout(() => finish(false), this.timeoutMs);
      image.onload = () => finish(true);
      image.onerror = () => finish(false);
      image.crossOrigin = 'anonymous';
      image.src = WINTER_ART_URLS[asset][layer];
    }
    listener();
    return () => { this.listeners.delete(listener); };
  }
}
const registry = new WinterArtRegistry();
export const getWinterArtImage = (asset: WinterArtId, layer: ArtLayer = 'day') => registry.image(asset, layer);
export const getWinterArtReadyCount = () => registry.readyCount();
export const loadWinterCityArt = (onChange: () => void) => registry.subscribe(onChange);
