import { Spritesheet, type SpritesheetData, Texture, TextureSource } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import {
  AssetLoader,
  CORE_ATLAS_CATEGORIES,
  DEFERRED_TIER_CATEGORIES,
  detectAssetMemoryProfile,
  FULL_RES_CATEGORIES,
  scaleSpritesheetData,
} from '../src/render/AssetLoader';

describe('Mobile / iOS Low-Memory Atlas Loader', () => {
  it('detects iPhone, iPadOS, Android, and low-RAM devices as low-memory while keeping Desktop full-res', () => {
    const iphone = detectAssetMemoryProfile({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      maxTouchPoints: 5,
    });
    expect(iphone).toEqual({ lowMemory: true, spriteTextureScale: 0.5, concurrency: 1 });

    const ipadOs = detectAssetMemoryProfile({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
      maxTouchPoints: 5,
    });
    expect(ipadOs).toEqual({ lowMemory: true, spriteTextureScale: 0.5, concurrency: 1 });

    const android = detectAssetMemoryProfile({
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/128.0.0.0 Mobile Safari/537.36',
      maxTouchPoints: 5,
    });
    expect(android.lowMemory).toBe(true);

    const lowRamLaptop = detectAssetMemoryProfile({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/128.0.0.0',
      maxTouchPoints: 0,
      deviceMemory: 4,
    });
    expect(lowRamLaptop.lowMemory).toBe(true);

    const desktop = detectAssetMemoryProfile({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36',
      maxTouchPoints: 0,
      deviceMemory: 16,
    });
    expect(desktop).toEqual({ lowMemory: false, spriteTextureScale: 1, concurrency: 4 });
  });

  it('preserves exact PixiJS world size, UVs, and anchors when downscaling a 4096x4096 atlas to 2048x2048 (0.5x)', async () => {
    const rawData: SpritesheetData = {
      frames: {
        'buildings/sailors/warehouse/idle/45/0.png': {
          frame: { x: 256, y: 512, w: 384, h: 256 },
          rotated: false,
          trimmed: true,
          spriteSourceSize: { x: 24, y: 16, w: 384, h: 256 },
          sourceSize: { w: 432, h: 300 },
          anchor: { x: 0.5, y: 0.72 },
        },
        'units/ships/huker/idle/135/0.png': {
          frame: { x: 1024, y: 1024, w: 200, h: 200 },
          rotated: false,
          trimmed: false,
          spriteSourceSize: { x: 0, y: 0, w: 200, h: 200 },
          sourceSize: { w: 200, h: 200 },
          anchor: { x: 0.5, y: 0.5 },
        },
      },
      meta: {
        image: 'buildings-sailors-0.png',
        size: { w: 4096, h: 4096 },
        scale: '1',
      },
    };

    const fullSource = new TextureSource({ width: 4096, height: 4096, resolution: 1 });
    const fullSheet = new Spritesheet(new Texture({ source: fullSource }), rawData);
    await fullSheet.parse();

    const scaledData = scaleSpritesheetData(rawData, 2048, 2048, 4096, 4096, 0.5);
    expect(scaledData.meta.scale).toBe('0.5');
    expect(scaledData.meta.size).toEqual({ w: 2048, h: 2048 });

    const halfSource = new TextureSource({ width: 4096, height: 4096, resolution: 0.5 });
    expect(halfSource.pixelWidth).toBe(2048);
    expect(halfSource.pixelHeight).toBe(2048);

    const halfSheet = new Spritesheet(new Texture({ source: halfSource }), scaledData);
    await halfSheet.parse();

    for (const key of Object.keys(rawData.frames)) {
      const fullTex = fullSheet.textures[key]!;
      const halfTex = halfSheet.textures[key]!;
      expect(halfTex.source.pixelWidth).toBe(2048);
      expect(halfTex.source.resolution).toBe(0.5);
      expect(halfTex.orig.width).toBe(fullTex.orig.width);
      expect(halfTex.orig.height).toBe(fullTex.orig.height);
      expect(halfTex.uvs.x0).toBeCloseTo(fullTex.uvs.x0, 5);
      expect(halfTex.uvs.y0).toBeCloseTo(fullTex.uvs.y0, 5);
      expect(halfTex.uvs.x2).toBeCloseTo(fullTex.uvs.x2, 5);
      expect(halfTex.uvs.y2).toBeCloseTo(fullTex.uvs.y2, 5);
      expect(halfTex.defaultAnchor).toEqual(fullTex.defaultAnchor);
    }
  });

  it('keeps terrain/base at full resolution for @pixi/tilemap and maps deferred tier categories correctly', () => {
    expect(FULL_RES_CATEGORIES.has('terrain')).toBe(true);
    expect(FULL_RES_CATEGORIES.has('base')).toBe(true);
    expect(FULL_RES_CATEGORIES.has('units-ships')).toBe(false);
    expect(CORE_ATLAS_CATEGORIES).not.toContain('buildings-pioneers');
    expect(DEFERRED_TIER_CATEGORIES).toContain('buildings-pioneers');
    expect(DEFERRED_TIER_CATEGORIES).toContain('buildings-citizens');

    expect(AssetLoader.getCategoryForFrameKey('buildings/pioneers/farm/idle/45/0.png')).toBe('buildings-pioneers');
    expect(AssetLoader.getCategoryForFrameKey('buildings/settlers/tavern/idle/45/0.png')).toBe('buildings-settlers');
    expect(AssetLoader.getCategoryForFrameKey('buildings/citizens/school/idle/45/0.png')).toBe('buildings-citizens');
    expect(AssetLoader.getCategoryForFrameKey('buildings/merchants/pastry/idle/45/0.png')).toBe('buildings-merchants');
    expect(AssetLoader.getCategoryForFrameKey('units/ships/frigate/idle/45/0.png')).toBe('units-ships');

    expect(AssetLoader.getCategoriesForTier(0)).toEqual([]);
    expect(AssetLoader.getCategoriesForTier(1)).toEqual(['buildings-pioneers']);
    expect(AssetLoader.getCategoriesForTier(2)).toEqual(['buildings-pioneers', 'buildings-settlers']);
    expect(AssetLoader.getCategoriesForTier(4)).toEqual([
      'buildings-pioneers',
      'buildings-settlers',
      'buildings-citizens',
      'buildings-merchants',
    ]);
  });

  it('localizes all building & resource IDs (including Hunter Deer Meat) and scenario/map labels in German', async () => {
    const { BUILDINGS, RES } = await import('../src/shared/constants');
    const {
      BUILDING_DE_NAMES,
      getGermanDifficultyLabel,
      getGermanMapName,
      getGermanResourceName,
      RESOURCE_DE_NAMES,
    } = await import('../src/shared/deNames');

    for (const id of Object.values(BUILDINGS)) {
      expect(BUILDING_DE_NAMES[id], `Missing German building name for id=${id}`).toBeTruthy();
    }
    for (const id of Object.values(RES)) {
      expect(RESOURCE_DE_NAMES[id], `Missing German resource name for id=${id}`).toBeTruthy();
    }
    expect(getGermanResourceName(RES.DEER_MEAT)).toBe('Wildfleisch');
    expect(getGermanResourceName(RES.WILDANIMALFOOD)).toBe('Wildfutter');
    expect(getGermanDifficultyLabel('easy')).toBe('Leicht');
    expect(getGermanDifficultyLabel('medium')).toBe('Mittel');
    expect(getGermanDifficultyLabel('hard')).toBe('Schwer');
    expect(getGermanMapName('development')).toBe('Entwicklungs-Inselwelt');
  });

  it('prefers pre-scaled @0.5x.webp mobileImage on low-memory devices and full-res .webp on desktop', async () => {
    const { resolveAtlasImageChoice } = await import('../src/render/AssetLoader');
    const sheetWithMobile = {
      frames: {},
      meta: {
        image: 'buildings-sailors-0.webp',
        mobileImage: 'buildings-sailors-0@0.5x.webp',
        size: { w: 4096, h: 4096 },
        scale: '1',
      },
    } as unknown as SpritesheetData;

    const mobilePick = resolveAtlasImageChoice(sheetWithMobile, true, 0.5);
    expect(mobilePick.imageFile).toBe('buildings-sailors-0@0.5x.webp');
    expect(mobilePick.preScaled).toBe(true);

    const desktopPick = resolveAtlasImageChoice(sheetWithMobile, false, 1);
    expect(desktopPick.imageFile).toBe('buildings-sailors-0.webp');
    expect(desktopPick.preScaled).toBe(false);

    const legacySheet: SpritesheetData = {
      frames: {},
      meta: { image: 'legacy.png', size: { w: 2048, h: 2048 }, scale: '1' },
    };
    const fallbackPick = resolveAtlasImageChoice(legacySheet, true, 0.5);
    expect(fallbackPick.imageFile).toBe('legacy.png');
    expect(fallbackPick.preScaled).toBe(false);
  });

  it('caches assets persistently via Cache Storage API, serves repeat fetches with 0 network bytes, and prunes old versions', async () => {
    const { ASSET_CACHE_PREFIX, AssetCache } = await import('../src/render/AssetCache');
    const stores = new Map<string, Map<string, Response>>();
    stores.set(`${ASSET_CACHE_PREFIX}old-version`, new Map());

    const mockCaches = {
      open: async (name: string) => {
        let store = stores.get(name);
        if (!store) {
          store = new Map();
          stores.set(name, store);
        }
        return {
          match: async (req: string) => store!.get(req)?.clone(),
          put: async (req: string, res: Response) => {
            store!.set(req, res.clone());
          },
        } as unknown as Cache;
      },
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
    };

    let fetchCount = 0;
    const origCaches = (globalThis as Record<string, unknown>)['caches'];
    const origFetch = globalThis.fetch;
    (globalThis as Record<string, unknown>)['caches'] = mockCaches;
    globalThis.fetch = (async () => {
      fetchCount++;
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'content-length': '11' },
      });
    }) as typeof fetch;

    try {
      const cache = new AssetCache();
      await cache.init('2.0.0-webp-abc123');
      // Wait one microtask for async pruning of stale cache
      await Promise.resolve();
      expect(stores.has(`${ASSET_CACHE_PREFIX}old-version`)).toBe(false);

      const first = await cache.fetchJson<{ ok: boolean }>('https://example.test/assets/test.json');
      expect(first.fromCache).toBe(false);
      expect(first.data.ok).toBe(true);
      expect(fetchCount).toBe(1);
      expect(cache.getStats().networkBytes).toBe(11);

      const second = await cache.fetchJson<{ ok: boolean }>('https://example.test/assets/test.json');
      expect(second.fromCache).toBe(true);
      expect(second.data.ok).toBe(true);
      expect(fetchCount).toBe(1);
      expect(cache.getStats().cacheHits).toBe(1);
      expect(cache.getStats().networkBytes).toBe(11);
    } finally {
      if (origCaches === undefined) delete (globalThis as Record<string, unknown>)['caches'];
      else (globalThis as Record<string, unknown>)['caches'] = origCaches;
      globalThis.fetch = origFetch;
    }
  });

  it('rejects Cloudflare Pages SPA text/html 200 fallbacks, busts stale HTTP caches with ?v=, and self-heals poisoned cache entries', async () => {
    const { ASSET_CACHE_PREFIX, AssetCache } = await import('../src/render/AssetCache');
    const stores = new Map<string, Map<string, Response>>();
    // Pre-seed a poisoned v1 cache bucket from before the schema bump
    stores.set(`${ASSET_CACHE_PREFIX}2.0.0-webp-c58afc1724`, new Map());

    const mockCaches = {
      open: async (name: string) => {
        let store = stores.get(name);
        if (!store) {
          store = new Map();
          stores.set(name, store);
        }
        return {
          match: async (req: string) => store!.get(req)?.clone(),
          put: async (req: string, res: Response) => {
            store!.set(req, res.clone());
          },
          delete: async (req: string) => store!.delete(req),
        } as unknown as Cache;
      },
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
    };

    const requestedUrls: string[] = [];
    let attempt = 0;
    const origCaches = (globalThis as Record<string, unknown>)['caches'];
    const origFetch = globalThis.fetch;
    (globalThis as Record<string, unknown>)['caches'] = mockCaches;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      requestedUrls.push(urlStr);
      attempt++;
      if (urlStr.includes('missing.png')) {
        // Simulate Cloudflare Pages SPA fallback returning index.html with HTTP 200!
        return new Response('<!doctype html><html></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
      return new Response(new Uint8Array([82, 73, 70, 70]), {
        status: 200,
        headers: { 'content-type': 'image/webp', 'content-length': '4' },
      });
    }) as typeof fetch;

    try {
      const cache = new AssetCache();
      await cache.init('2.0.0-webp-c58afc1724');
      await Promise.resolve();
      // Legacy unprefixed v1 bucket must be pruned automatically
      expect(stores.has(`${ASSET_CACHE_PREFIX}2.0.0-webp-c58afc1724`)).toBe(false);

      // HTML fallback for an image must throw and NEVER be cached
      await expect(cache.fetchBlob('https://example.test/assets/atlases/missing.png', 'image')).rejects.toThrow(
        /Unexpected content-type/i,
      );

      // Valid WebP fetch appends ?v=<manifestVersion> to bypass stale immutable HTTP disk cache
      const okRes = await cache.fetchBlob('https://example.test/assets/atlases/units-ships-0.webp', 'image');
      expect(okRes.fromCache).toBe(false);
      expect(okRes.blob.size).toBe(4);
      expect(requestedUrls[attempt - 1]).toContain('?v=2.0.0-webp-c58afc1724');

      // Poison the active cache entry with HTML, verify fetchBlob evicts it and self-heals from network
      const activeStore = stores.get(`${ASSET_CACHE_PREFIX}v2-2.0.0-webp-c58afc1724`)!;
      activeStore.set(
        'https://example.test/assets/atlases/units-ships-0.webp',
        new Response('<html>oops</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
      );
      const healed = await cache.fetchBlob('https://example.test/assets/atlases/units-ships-0.webp', 'image');
      expect(healed.fromCache).toBe(false);
      expect(healed.blob.size).toBe(4);
    } finally {
      if (origCaches === undefined) delete (globalThis as Record<string, unknown>)['caches'];
      else (globalThis as Record<string, unknown>)['caches'] = origCaches;
      globalThis.fetch = origFetch;
    }
  });
});
