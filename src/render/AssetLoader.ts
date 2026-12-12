import { Assets, ImageSource, Spritesheet, type SpritesheetData, Texture } from 'pixi.js';
import type { ActionSetMap, AnimSequence, AtlasManifest, TileSetMap } from '../shared/types';
import { AssetCache } from './AssetCache';

export interface AssetLoadProgress {
  readonly loaded: number;
  readonly total: number;
  readonly category: string;
  readonly file: string;
  readonly bytesLoaded: number;
  readonly cacheHits: number;
  readonly fromCache: boolean;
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

export interface ExtendedSpritesheetMeta {
  image?: string;
  scale?: string;
  size?: { w: number; h: number };
  mobileImage?: string;
  mobileSize?: { w: number; h: number };
}

export interface AtlasImageChoice {
  readonly imageFile: string;
  readonly preScaled: boolean;
  readonly origW: number;
  readonly origH: number;
  readonly targetScale: number;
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
 * Resolves which atlas image file to fetch (pre-scaled `@0.5x.webp` on mobile when available,
 * otherwise full-res `.webp` with optional client-side downscaling).
 */
export function resolveAtlasImageChoice(
  raw: SpritesheetData,
  useDownscale: boolean,
  scale: number,
): AtlasImageChoice {
  const meta = (raw.meta ?? {}) as ExtendedSpritesheetMeta;
  const origW = meta.size?.w ?? 0;
  const origH = meta.size?.h ?? 0;
  if (useDownscale && typeof meta.mobileImage === 'string' && meta.mobileImage.length > 0) {
    return {
      imageFile: meta.mobileImage,
      preScaled: true,
      origW,
      origH,
      targetScale: scale,
    };
  }
  return {
    imageFile: meta.image ?? '',
    preScaled: false,
    origW,
    origH,
    targetScale: useDownscale ? scale : 1,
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
  readonly resource: ImageBitmap | HTMLCanvasElement | HTMLImageElement;
  readonly origW: number;
  readonly origH: number;
  readonly width: number;
  readonly height: number;
}

async function decodeBlobAsHtmlImage(blob: Blob): Promise<HTMLImageElement> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode atlas image via HTMLImageElement'));
      el.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function decodeAtlasBlob(
  blob: Blob,
  origWHint: number,
  origHHint: number,
  scale: number,
  preScaled: boolean,
): Promise<DecodedAtlasImage> {
  // Fast path: full-res or already pre-scaled @0.5x.webp on server -> zero client resizing!
  if (preScaled || scale >= 0.99) {
    if (typeof createImageBitmap === 'function') {
      try {
        const bmp = await createImageBitmap(blob);
        const origW = origWHint > 0 ? origWHint : preScaled ? Math.round(bmp.width / scale) : bmp.width;
        const origH = origHHint > 0 ? origHHint : preScaled ? Math.round(bmp.height / scale) : bmp.height;
        return { resource: bmp, origW, origH, width: bmp.width, height: bmp.height };
      } catch {
        // WebKit/Safari can reject createImageBitmap on certain blobs or under transient memory pressure;
        // fall back cleanly to HTMLImageElement decoding before failing.
      }
    }
    const img = await decodeBlobAsHtmlImage(blob);
    const origW = origWHint > 0 ? origWHint : preScaled ? Math.round(img.naturalWidth / scale) : img.naturalWidth;
    const origH = origHHint > 0 ? origHHint : preScaled ? Math.round(img.naturalHeight / scale) : img.naturalHeight;
    return { resource: img, origW, origH, width: img.naturalWidth, height: img.naturalHeight };
  }

  // Client-side downscale fallback (only used if a spritesheet has no pre-scaled mobileImage)
  const hintW = origWHint > 0 ? Math.max(1, Math.round(origWHint * scale)) : 0;
  const hintH = origHHint > 0 ? Math.max(1, Math.round(origHHint * scale)) : 0;

  if (typeof createImageBitmap === 'function') {
    let bmp: ImageBitmap | null = null;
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
      try {
        bmp = await createImageBitmap(blob);
      } catch {
        bmp = null;
      }
    }

    if (bmp) {
      const expectedW = hintW > 0 ? hintW : Math.max(1, Math.round(bmp.width * scale));
      const expectedH = hintH > 0 ? hintH : Math.max(1, Math.round(bmp.height * scale));
      const origW = origWHint > 0 ? origWHint : Math.round(bmp.width / scale);
      const origH = origHHint > 0 ? origHHint : Math.round(bmp.height / scale);

      if (bmp.width <= expectedW + 1 && bmp.height <= expectedH + 1) {
        return { resource: bmp, origW, origH, width: bmp.width, height: bmp.height };
      }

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
  }

  const img = await decodeBlobAsHtmlImage(blob);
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
}

interface TrackedAtlasSource {
  readonly source: ImageSource;
  readonly imageUrl: string;
  readonly origW: number;
  readonly origH: number;
  readonly targetScale: number;
  readonly preScaled: boolean;
}

async function loadCachedSpritesheet(
  jsonUrl: string,
  cache: AssetCache,
  useDownscale: boolean,
  scale: number,
  forceFresh = false,
  expectWebp = false,
): Promise<{ sheet: Spritesheet; fromCache: boolean; trackedSource: TrackedAtlasSource }> {
  let { data: rawData, fromCache: jsonFromCache } = await cache.fetchJson<SpritesheetData>(jsonUrl, forceFresh);

  const slashIdx = jsonUrl.lastIndexOf('/');
  const dir = slashIdx >= 0 ? jsonUrl.slice(0, slashIdx + 1) : '';
  let choice = resolveAtlasImageChoice(rawData, useDownscale, scale);

  // Self-heal stale HTTP-cached pre-WebP spritesheet JSONs that still reference removed `.png` atlases
  if (expectWebp && !forceFresh && choice.imageFile.toLowerCase().endsWith('.png')) {
    await cache.evict(jsonUrl);
    const fresh = await cache.fetchJson<SpritesheetData>(jsonUrl, true);
    rawData = fresh.data;
    jsonFromCache = false;
    choice = resolveAtlasImageChoice(rawData, useDownscale, scale);
  }

  const imageUrl = `${dir}${choice.imageFile}`;
  let { blob, fromCache: imgFromCache } = await cache.fetchBlob(imageUrl, 'image', forceFresh);
  let decoded: DecodedAtlasImage;
  try {
    decoded = await decodeAtlasBlob(blob, choice.origW, choice.origH, choice.targetScale, choice.preScaled);
  } catch (decodeErr) {
    if (imgFromCache && !forceFresh) {
      await cache.evict(imageUrl);
      const freshImg = await cache.fetchBlob(imageUrl, 'image', true);
      blob = freshImg.blob;
      imgFromCache = false;
      decoded = await decodeAtlasBlob(blob, choice.origW, choice.origH, choice.targetScale, choice.preScaled);
    } else {
      throw decodeErr;
    }
  }

  const actualResolution = decoded.width / Math.max(1, decoded.origW);
  const effectiveScale = actualResolution < 0.99 ? actualResolution : 1;

  const sheetData =
    effectiveScale < 0.99
      ? scaleSpritesheetData(rawData, decoded.width, decoded.height, decoded.origW, decoded.origH, effectiveScale)
      : rawData;

  const source = new ImageSource({
    resource: decoded.resource,
    resolution: effectiveScale,
    scaleMode: 'linear',
    alphaMode: 'premultiply-alpha-on-upload',
    autoGarbageCollect: false,
  });
  source.autoGarbageCollect = false;
  const baseTex = new Texture({ source });
  const sheet = new Spritesheet(baseTex, sheetData);
  await sheet.parse();
  return {
    sheet,
    fromCache: jsonFromCache && imgFromCache,
    trackedSource: {
      source,
      imageUrl,
      origW: choice.origW,
      origH: choice.origH,
      targetScale: choice.targetScale,
      preScaled: choice.preScaled,
    },
  };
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
 * Loads categorized PixiJS v8 Spritesheet atlases with persistent Cache Storage API caching,
 * WebP + pre-scaled mobile `@0.5x.webp` support, lazy tier loading, and real-time progress reporting.
 */
export class AssetLoader {
  readonly memoryProfile: AssetMemoryProfile;
  readonly assetCache: AssetCache;
  private readonly textures = new Map<string, Texture>();
  private readonly loadedSources: TrackedAtlasSource[] = [];
  private readonly loadedCategories = new Set<string>();
  private readonly pendingCategories = new Map<string, Promise<void>>();
  private readonly angleKeysCache = new WeakMap<Record<number, AnimSequence>, number[]>();
  private manifest: AtlasManifest | null = null;
  private onCategoryLoadedCb: ((category: string) => void) | null = null;
  private serialChain: Promise<void> = Promise.resolve();

  constructor(memoryProfile?: AssetMemoryProfile, assetCache?: AssetCache) {
    this.memoryProfile = memoryProfile ?? detectAssetMemoryProfile();
    this.assetCache = assetCache ?? new AssetCache();
  }

  /**
   * Re-uploads (and if WebKit closed an ImageBitmap, re-decodes from local Cache Storage)
   * every loaded atlas ImageSource after a WebGL context loss/restore event on iPadOS/iOS Safari.
   */
  async restoreAllTexturesAfterContextLoss(): Promise<void> {
    for (const entry of this.loadedSources) {
      try {
        const res = entry.source.resource as { width?: number; height?: number } | null;
        const needsRedecode = !res || (typeof res.width === 'number' && res.width === 0);
        if (needsRedecode) {
          const { blob } = await this.assetCache.fetchBlob(entry.imageUrl, 'image');
          const decoded = await decodeAtlasBlob(
            blob,
            entry.origW,
            entry.origH,
            entry.targetScale,
            entry.preScaled,
          );
          entry.source.resource = decoded.resource;
        }
        entry.source.autoGarbageCollect = false;
        entry.source.update();
      } catch (err) {
        console.warn(`[AssetLoader] Failed to restore texture ${entry.imageUrl} after WebGL context restore:`, err);
      }
    }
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

  private async loadSingleAtlas(category: string, url: string): Promise<{ sheet: Spritesheet; fromCache: boolean }> {
    const useDownscale =
      this.memoryProfile.lowMemory &&
      this.memoryProfile.spriteTextureScale < 0.99 &&
      !FULL_RES_CATEGORIES.has(category);
    const expectWebp = Boolean(this.manifest?.version.toLowerCase().includes('webp'));

    try {
      const res = await loadCachedSpritesheet(
        url,
        this.assetCache,
        useDownscale,
        this.memoryProfile.spriteTextureScale,
        false,
        expectWebp,
      );
      this.loadedSources.push(res.trackedSource);
      return { sheet: res.sheet, fromCache: res.fromCache };
    } catch (firstErr) {
      console.warn(`[AssetLoader] Cached load failed for ${url}, retrying fresh from network:`, firstErr);
      await this.assetCache.evict(url);
      try {
        const res = await loadCachedSpritesheet(
          url,
          this.assetCache,
          useDownscale,
          this.memoryProfile.spriteTextureScale,
          true,
          expectWebp,
        );
        this.loadedSources.push(res.trackedSource);
        return { sheet: res.sheet, fromCache: res.fromCache };
      } catch (retryErr) {
        console.warn(`[AssetLoader] Fresh cached load failed for ${url}, falling back to Pixi Assets.load:`, retryErr);
        const bustedUrl = this.assetCache.buildVersionedNetworkUrl(url, true);
        const sheet = await Assets.load<Spritesheet>(bustedUrl);
        if (sheet.textureSource) {
          sheet.textureSource.autoGarbageCollect = false;
        }
        return { sheet, fromCache: false };
      }
    }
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
        const startStats = this.assetCache.getStats();
        onProgress?.({
          loaded,
          total,
          category: item.category,
          file: item.file,
          bytesLoaded: startStats.networkBytes,
          cacheHits: startStats.cacheHits,
          fromCache: false,
          phase: 'start',
        });
        const { sheet, fromCache } = await this.loadSingleAtlas(item.category, item.url);
        if (sheet?.textures) {
          for (const [frameName, tex] of Object.entries(sheet.textures)) {
            this.textures.set(frameName, tex);
          }
        }
        loaded++;
        const doneStats = this.assetCache.getStats();
        onProgress?.({
          loaded,
          total,
          category: item.category,
          file: item.file,
          bytesLoaded: doneStats.networkBytes,
          cacheHits: doneStats.cacheHits,
          fromCache,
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

  getOrRequestTexture(frameKey: string): Texture | undefined {
    const tex = this.textures.get(frameKey);
    if (!tex && this.manifest) {
      const cat = AssetLoader.getCategoryForFrameKey(frameKey);
      if (cat && !this.loadedCategories.has(cat) && !this.pendingCategories.has(cat)) {
        void this.ensureCategories([cat]);
      }
    }
    return tex;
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

  resolveActionSequence(
    actionSetIndex: ActionSetMap,
    setId: string,
    preferredActions: readonly string[],
    rotation: number,
  ): AnimSequence | undefined {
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
    return seq && seq.frames.length > 0 ? seq : undefined;
  }

  resolveActionTexture(
    actionSetIndex: ActionSetMap,
    setId: string,
    preferredActions: readonly string[],
    rotation: number,
    frameIndex = 0,
  ): Texture | undefined {
    const seq = this.resolveActionSequence(actionSetIndex, setId, preferredActions, rotation);
    if (!seq) return undefined;
    const frameKey = seq.frames[frameIndex % seq.frames.length];
    return frameKey ? this.getOrRequestTexture(frameKey) : undefined;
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
