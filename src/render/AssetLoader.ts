import { Assets, ImageSource, Spritesheet, type SpritesheetData, Texture } from 'pixi.js';
import type { ActionSetMap, AnimSequence, AtlasManifest, TileSetMap } from '../shared/types';

export interface AssetLoadProgress {
  readonly loaded: number;
  readonly total: number;
  readonly category: string;
  readonly file: string;
  readonly bytesLoaded: number;
  readonly phase: 'start' | 'done';
}

export interface AssetMemoryProfile {
  readonly lowMemory: boolean;
  /** Scale factor applied to non-tilemap sprite atlases (0.5 = 75% less VRAM/RAM). */
  readonly spriteTextureScale: number;
  /** Maximum number of atlas pages decoded concurrently. */
  readonly concurrency: number;
}

export interface MemoryDetectEnv {
  readonly userAgent?: string;
  readonly maxTouchPoints?: number;
  readonly deviceMemory?: number;
}

/**
 * Core atlas categories loaded during initial boot (15 pages instead of 34).
 * Higher building tiers are loaded lazily on demand (or quietly in background on desktop).
 */
export const CORE_ATLAS_CATEGORIES = [
  'base',
  'terrain',
  'misc',
  'buildings-sailors',
  'units-workers',
  'units-ships',
] as const;

/** Higher-tier building atlases loaded on demand when unlocked, selected, or present in a save/map. */
export const DEFERRED_TIER_CATEGORIES = [
  'buildings-pioneers',
  'buildings-settlers',
  'buildings-citizens',
  'buildings-merchants',
] as const;

/**
 * Categories kept at full 1.0 resolution even in low-memory mode:
 * - `terrain` is rendered via `@pixi/tilemap`, whose shader uses raw pixel dimensions (`resolution = 1`).
 * - `base` is tiny (1 small sheet).
 */
export const FULL_RES_CATEGORIES: ReadonlySet<string> = new Set(['base', 'terrain']);

const CATEGORY_LABELS_DE: Record<string, string> = {
  base: 'Basis-Elemente',
  terrain: 'Landschaft & Kacheln',
  misc: 'Natur & Effekte',
  'buildings-sailors': 'Gebäude (Matrosen)',
  'buildings-pioneers': 'Gebäude (Pioniere)',
  'buildings-settlers': 'Gebäude (Siedler)',
  'buildings-citizens': 'Gebäude (Bürger)',
  'buildings-merchants': 'Gebäude (Kaufleute)',
  'units-workers': 'Träger & Einheiten',
  'units-ships': 'Schiffe & Boote',
};

export function getCategoryLabelDe(category: string): string {
  return CATEGORY_LABELS_DE[category] ?? category;
}

/**
 * Detects mobile/iOS/low-RAM devices where decoding 34x 4096x4096 RGBA atlases (~1.8 GB)
 * would exceed WebKit's Jetsam memory limit and crash the tab.
 */
export function detectAssetMemoryProfile(env?: MemoryDetectEnv): AssetMemoryProfile {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const ua = env?.userAgent ?? nav?.userAgent ?? '';
  const maxTouchPoints = env?.maxTouchPoints ?? nav?.maxTouchPoints ?? 0;
  const deviceMemory =
    env?.deviceMemory ??
    (nav && 'deviceMemory' in nav ? (nav as Navigator & { deviceMemory?: number }).deviceMemory : undefined);

  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1);
  const isMobile = isIOS || /Android|Mobile|Silk/i.test(ua);
  const isLowRam = typeof deviceMemory === 'number' && deviceMemory > 0 && deviceMemory <= 4;

  if (isMobile || isLowRam) {
    return {
      lowMemory: true,
      spriteTextureScale: 0.5,
      concurrency: 1,
    };
  }
  return {
    lowMemory: false,
    spriteTextureScale: 1,
    concurrency: 4,
  };
}

/**
 * Produces a scaled copy of PixiJS `SpritesheetData` matching a downscaled atlas image.
 * Setting `meta.scale = String(resolution)` ensures PixiJS `Texture` keeps identical logical
 * world dimensions (`orig.width`, `orig.height`) and normalized UVs while using 75% less GPU RAM.
 */
export function scaleSpritesheetData(
  raw: SpritesheetData,
  actualW: number,
  actualH: number,
  origW: number,
  origH: number,
  resolution: number,
): SpritesheetData {
  const safeOrigW = Math.max(1, origW);
  const safeOrigH = Math.max(1, origH);
  const safeActW = Math.max(1, actualW);
  const safeActH = Math.max(1, actualH);
  const scaleX = safeActW / safeOrigW;
  const scaleY = safeActH / safeOrigH;

  const scaledFrames: SpritesheetData['frames'] = {};
  for (const [key, entry] of Object.entries(raw.frames)) {
    const fx = Math.min(safeActW - 1, Math.max(0, Math.round(entry.frame.x * scaleX)));
    const fy = Math.min(safeActH - 1, Math.max(0, Math.round(entry.frame.y * scaleY)));
    const fw = Math.max(1, Math.min(safeActW - fx, Math.round(entry.frame.w * scaleX)));
    const fh = Math.max(1, Math.min(safeActH - fy, Math.round(entry.frame.h * scaleY)));

    const scaledEntry: SpritesheetData['frames'][string] = {
      ...entry,
      frame: { x: fx, y: fy, w: fw, h: fh },
    };
    if (entry.sourceSize) {
      scaledEntry.sourceSize = {
        w: Math.max(1, Math.round(entry.sourceSize.w * resolution)),
        h: Math.max(1, Math.round(entry.sourceSize.h * resolution)),
      };
    }
    if (entry.spriteSourceSize) {
      scaledEntry.spriteSourceSize = {
        x: Math.round(entry.spriteSourceSize.x * resolution),
        y: Math.round(entry.spriteSourceSize.y * resolution),
        w: fw,
        h: fh,
      };
    }
    if (entry.anchor) {
      scaledEntry.anchor = { x: entry.anchor.x, y: entry.anchor.y };
    }
    scaledFrames[key] = scaledEntry;
  }

  return {
    ...raw,
    frames: scaledFrames,
    meta: {
      ...raw.meta,
      scale: String(resolution),
      size: { w: safeActW, h: safeActH },
    },
  };
}

interface DecodedAtlasImage {
  readonly resource: ImageBitmap | HTMLCanvasElement;
  readonly origW: number;
  readonly origH: number;
  readonly width: number;
  readonly height: number;
}

async function decodeDownscaledImage(
  blob: Blob,
  origWHint: number,
  origHHint: number,
  scale: number,
): Promise<DecodedAtlasImage> {
  const hintW = origWHint > 0 ? Math.max(1, Math.round(origWHint * scale)) : 0;
  const hintH = origHHint > 0 ? Math.max(1, Math.round(origHHint * scale)) : 0;

  if (typeof createImageBitmap === 'function') {
    let bmp: ImageBitmap;
    try {
      bmp =
        hintW > 0 && hintH > 0
          ? await createImageBitmap(blob, {
              resizeWidth: hintW,
              resizeHeight: hintH,
              resizeQuality: 'medium',
            })
          : await createImageBitmap(blob);
    } catch {
      bmp = await createImageBitmap(blob);
    }

    const expectedW = hintW > 0 ? hintW : Math.max(1, Math.round(bmp.width * scale));
    const expectedH = hintH > 0 ? hintH : Math.max(1, Math.round(bmp.height * scale));
    const origW = origWHint > 0 ? origWHint : Math.round(bmp.width / scale);
    const origH = origHHint > 0 ? origHHint : Math.round(bmp.height / scale);

    // If browser honored resizeWidth/resizeHeight natively, no temporary canvas needed!
    if (bmp.width <= expectedW + 1 && bmp.height <= expectedH + 1) {
      return { resource: bmp, origW, origH, width: bmp.width, height: bmp.height };
    }

    // Fallback for older Safari versions that ignore resizeWidth: downscale on a short-lived
    // canvas, immediately close the full-size bitmap, convert back to a compact ImageBitmap,
    // and clear the canvas backing store so iOS's 384 MiB canvas cap is never accumulated.
    const canvas = document.createElement('canvas');
    canvas.width = expectedW;
    canvas.height = expectedH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { resource: bmp, origW: bmp.width, origH: bmp.height, width: bmp.width, height: bmp.height };
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(bmp, 0, 0, expectedW, expectedH);
    const actualOrigW = origWHint > 0 ? origWHint : bmp.width;
    const actualOrigH = origHHint > 0 ? origHHint : bmp.height;
    bmp.close();

    try {
      const compactBmp = await createImageBitmap(canvas);
      canvas.width = 0;
      canvas.height = 0;
      return { resource: compactBmp, origW: actualOrigW, origH: actualOrigH, width: expectedW, height: expectedH };
    } catch {
      return { resource: canvas, origW: actualOrigW, origH: actualOrigH, width: expectedW, height: expectedH };
    }
  }

  // Fallback without createImageBitmap
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode atlas image'));
      el.src = objectUrl;
    });
    const actualOrigW = origWHint > 0 ? origWHint : img.naturalWidth;
    const actualOrigH = origHHint > 0 ? origHHint : img.naturalHeight;
    const dstW = Math.max(1, Math.round(actualOrigW * scale));
    const dstH = Math.max(1, Math.round(actualOrigH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(img, 0, 0, dstW, dstH);
    }
    return { resource: canvas, origW: actualOrigW, origH: actualOrigH, width: dstW, height: dstH };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function loadDownscaledSpritesheet(jsonUrl: string, scale: number): Promise<Spritesheet> {
  const jsonRes = await fetch(jsonUrl);
  if (!jsonRes.ok) throw new Error(`HTTP ${jsonRes.status} loading ${jsonUrl}`);
  const rawData = (await jsonRes.json()) as SpritesheetData;

  const slashIdx = jsonUrl.lastIndexOf('/');
  const dir = slashIdx >= 0 ? jsonUrl.slice(0, slashIdx + 1) : '';
  const imageFile = rawData.meta?.image ?? '';
  const imageUrl = `${dir}${imageFile}`;

  const imgRes = await fetch(imageUrl);
  if (!imgRes.ok) throw new Error(`HTTP ${imgRes.status} loading ${imageUrl}`);
  const blob = await imgRes.blob();

  const origWHint = rawData.meta?.size?.w ?? 0;
  const origHHint = rawData.meta?.size?.h ?? 0;
  const decoded = await decodeDownscaledImage(blob, origWHint, origHHint, scale);
  const actualResolution = decoded.width / Math.max(1, decoded.origW);
  const effectiveScale = actualResolution < 0.99 ? scale : 1;

  const scaledData =
    effectiveScale < 0.99
      ? scaleSpritesheetData(rawData, decoded.width, decoded.height, decoded.origW, decoded.origH, effectiveScale)
      : rawData;

  const source = new ImageSource({
    resource: decoded.resource,
    resolution: effectiveScale,
    scaleMode: 'linear',
    alphaMode: 'premultiply-alpha-on-upload',
  });
  const baseTex = new Texture({ source });
  const sheet = new Spritesheet(baseTex, scaledData);
  await sheet.parse();
  return sheet;
}

function measureResourceBytes(): number {
  if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') {
    return 0;
  }
  const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
  let total = 0;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e) continue;
    const size = e.transferSize > 0 ? e.transferSize : e.encodedBodySize > 0 ? e.encodedBodySize : e.decodedBodySize;
    if (size > 0) total += size;
  }
  return total;
}

function yieldMacroTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Selects the closest available angle key (in degrees `[0, 360)`) along the shortest circular arc.
 * Works dynamically for 4-, 8-, 16-, 32-, or 64-angle spritesheets without per-frame allocations.
 */
export function resolveClosestAngleKey(availableAngles: readonly number[], targetDeg: number): number | undefined {
  if (availableAngles.length === 0) return undefined;
  let best = availableAngles[0]!;
  let bestDist = 360;
  for (let i = 0; i < availableAngles.length; i++) {
    const deg = availableAngles[i]!;
    const dist = Math.abs((((deg - targetDeg) % 360) + 540) % 360 - 180);
    if (dist < bestDist) {
      bestDist = dist;
      best = deg;
    }
  }
  return best;
}

/**
 * Loads categorized PixiJS v8 Spritesheet atlases with real-time per-file progress reporting,
 * mobile/iOS low-memory downscaling, lazy tier loading, and fast frame lookup.
 */
export class AssetLoader {
  readonly memoryProfile: AssetMemoryProfile;
  private readonly textures = new Map<string, Texture>();
  private readonly loadedCategories = new Set<string>();
  private readonly pendingCategories = new Map<string, Promise<void>>();
  private readonly angleKeysCache = new WeakMap<Record<number, AnimSequence>, number[]>();
  private manifest: AtlasManifest | null = null;
  private onCategoryLoadedCb: ((category: string) => void) | null = null;
  private serialChain: Promise<void> = Promise.resolve();

  constructor(memoryProfile?: AssetMemoryProfile) {
    this.memoryProfile = memoryProfile ?? detectAssetMemoryProfile();
  }

  static getCategoryForFrameKey(frameKey: string): string | null {
    if (frameKey.startsWith('buildings/pioneers/')) return 'buildings-pioneers';
    if (frameKey.startsWith('buildings/settlers/')) return 'buildings-settlers';
    if (frameKey.startsWith('buildings/citizens/')) return 'buildings-citizens';
    if (frameKey.startsWith('buildings/merchants/')) return 'buildings-merchants';
    if (frameKey.startsWith('buildings/sailors/') || frameKey.startsWith('buildings/placeholder/')) {
      return 'buildings-sailors';
    }
    if (frameKey.startsWith('units/ships/')) return 'units-ships';
    if (frameKey.startsWith('units/inhabitant/')) return 'units-inhabitants';
    if (frameKey.startsWith('units/')) return 'units-workers';
    if (frameKey.startsWith('misc/')) return 'misc';
    if (frameKey.startsWith('terrain/')) return 'terrain';
    if (frameKey.startsWith('base/')) return 'base';
    return null;
  }

  static getCategoriesForTier(unlockedTier: number): string[] {
    const cats: string[] = [];
    if (unlockedTier >= 1) cats.push('buildings-pioneers');
    if (unlockedTier >= 2) cats.push('buildings-settlers');
    if (unlockedTier >= 3) cats.push('buildings-citizens');
    if (unlockedTier >= 4) cats.push('buildings-merchants');
    return cats;
  }

  setManifest(manifest: AtlasManifest): void {
    this.manifest = manifest;
  }

  setOnCategoryLoaded(cb: (category: string) => void): void {
    this.onCategoryLoadedCb = cb;
  }

  isCategoryLoaded(category: string): boolean {
    return this.loadedCategories.has(category);
  }

  private async loadSingleAtlas(category: string, url: string): Promise<Spritesheet> {
    const useDownscale =
      this.memoryProfile.lowMemory &&
      this.memoryProfile.spriteTextureScale < 0.99 &&
      !FULL_RES_CATEGORIES.has(category);

    if (useDownscale) {
      try {
        return await loadDownscaledSpritesheet(url, this.memoryProfile.spriteTextureScale);
      } catch (err) {
        console.warn(`[AssetLoader] Downscaled load failed for ${url}, falling back:`, err);
      }
    }
    return Assets.load<Spritesheet>(url);
  }

  async loadCategories(
    manifest: AtlasManifest,
    categories: readonly string[],
    onProgress?: (info: AssetLoadProgress) => void,
  ): Promise<void> {
    this.manifest = manifest;
    const queue: Array<{ category: string; url: string; file: string }> = [];
    const targetCats: string[] = [];

    for (const cat of categories) {
      if (this.loadedCategories.has(cat)) continue;
      const files = manifest.categories[cat];
      if (!files || files.length === 0) {
        this.loadedCategories.add(cat);
        continue;
      }
      targetCats.push(cat);
      for (const relPath of files) {
        const fileName = relPath.split('/').pop() ?? relPath;
        queue.push({ category: cat, url: `./${relPath}`, file: fileName });
      }
    }
    if (queue.length === 0) return;

    const total = queue.length;
    let loaded = 0;
    let cursor = 0;
    const concurrency = Math.min(this.memoryProfile.concurrency, total);

    const worker = async (): Promise<void> => {
      while (cursor < queue.length) {
        const item = queue[cursor++];
        if (!item) break;
        onProgress?.({
          loaded,
          total,
          category: item.category,
          file: item.file,
          bytesLoaded: measureResourceBytes(),
          phase: 'start',
        });
        const sheet = await this.loadSingleAtlas(item.category, item.url);
        if (sheet?.textures) {
          for (const [frameName, tex] of Object.entries(sheet.textures)) {
            this.textures.set(frameName, tex);
          }
        }
        loaded++;
        onProgress?.({
          loaded,
          total,
          category: item.category,
          file: item.file,
          bytesLoaded: measureResourceBytes(),
          phase: 'done',
        });
        // Give mobile browsers a turn to release transient decode buffers and repaint the bar
        if (this.memoryProfile.lowMemory) {
          await yieldMacroTask();
        }
      }
    };

    const workers: Promise<void>[] = [];
    for (let i = 0; i < concurrency; i++) {
      workers.push(worker());
    }
    await Promise.all(workers);

    for (const cat of targetCats) {
      this.loadedCategories.add(cat);
      this.onCategoryLoadedCb?.(cat);
    }
  }

  /**
   * Lazily loads one or more atlas categories on demand with per-category deduplication.
   * On mobile/low-memory devices, categories are queued sequentially to prevent memory spikes.
   */
  ensureCategories(
    categories: readonly string[],
    onProgress?: (info: AssetLoadProgress) => void,
  ): Promise<void> {
    if (!this.manifest) return Promise.resolve();
    const manifest = this.manifest;
    const waits: Promise<void>[] = [];

    for (const cat of categories) {
      if (this.loadedCategories.has(cat)) continue;
      if (!manifest.categories[cat]?.length) {
        this.loadedCategories.add(cat);
        continue;
      }
      const existing = this.pendingCategories.get(cat);
      if (existing) {
        waits.push(existing);
        continue;
      }

      const run = async (): Promise<void> => {
        try {
          await this.loadCategories(manifest, [cat], onProgress);
        } catch (err) {
          console.error(`[AssetLoader] Failed lazy-loading category ${cat}:`, err);
        } finally {
          this.pendingCategories.delete(cat);
        }
      };

      let promise: Promise<void>;
      if (this.memoryProfile.lowMemory) {
        promise = this.serialChain.then(run, run);
        this.serialChain = promise;
      } else {
        promise = run();
      }

      this.pendingCategories.set(cat, promise);
      waits.push(promise);
    }

    return waits.length > 0 ? Promise.all(waits).then(() => undefined) : Promise.resolve();
  }

  getTexture(frameKey: string): Texture | undefined {
    return this.textures.get(frameKey);
  }

  resolveTileTexture(
    tileSetIndex: TileSetMap,
    setId: string,
    shape: string,
    rotation: number,
  ): Texture | undefined {
    const setEntry = tileSetIndex[setId];
    if (!setEntry) return undefined;
    const shapeEntry = setEntry[shape] ?? setEntry['straight'];
    if (!shapeEntry) return undefined;
    const seq = shapeEntry[rotation] ?? shapeEntry[45] ?? Object.values(shapeEntry)[0];
    const frameKey = seq?.frames[0];
    return frameKey ? this.textures.get(frameKey) : undefined;
  }

  resolveActionTexture(
    actionSetIndex: ActionSetMap,
    setId: string,
    preferredActions: readonly string[],
    rotation: number,
    frameIndex = 0,
  ): Texture | undefined {
    const setEntry = actionSetIndex[setId];
    if (!setEntry) return undefined;

    let actionEntry = undefined;
    for (const name of preferredActions) {
      if (setEntry[name]) {
        actionEntry = setEntry[name];
        break;
      }
    }
    if (!actionEntry) {
      const firstKey = Object.keys(setEntry)[0];
      if (firstKey) actionEntry = setEntry[firstKey];
    }
    if (!actionEntry) return undefined;

    let seq = actionEntry[rotation];
    if (!seq) {
      const angles = this.getSortedAngleKeys(actionEntry);
      const closest = resolveClosestAngleKey(angles, rotation);
      seq = closest !== undefined ? actionEntry[closest] : undefined;
    }
    if (!seq || seq.frames.length === 0) return undefined;
    const frameKey = seq.frames[frameIndex % seq.frames.length];
    if (!frameKey) return undefined;
    const tex = this.textures.get(frameKey);
    if (!tex && this.manifest) {
      const cat = AssetLoader.getCategoryForFrameKey(frameKey);
      if (cat && !this.loadedCategories.has(cat) && !this.pendingCategories.has(cat)) {
        void this.ensureCategories([cat]);
      }
    }
    return tex;
  }

  private getSortedAngleKeys(actionEntry: Record<number, AnimSequence>): number[] {
    const cached = this.angleKeysCache.get(actionEntry);
    if (cached) return cached;
    const keys = Object.keys(actionEntry)
      .map((k) => Number.parseFloat(k))
      .filter((n) => Number.isFinite(n))
      .sort((a, b) => a - b);
    this.angleKeysCache.set(actionEntry, keys);
    return keys;
  }
}
