export const ASSET_CACHE_PREFIX = 'uh-web-assets-';
/** Internal schema revision so poisoned legacy Cache Storage buckets are automatically purged on upgrade. */
const ASSET_CACHE_SCHEMA = 'v2-';

export interface CachedFetchResult {
  readonly response: Response;
  readonly fromCache: boolean;
  readonly networkBytes: number;
}

export interface AssetCacheStats {
  readonly networkBytes: number;
  readonly cacheHits: number;
  readonly networkFetches: number;
  readonly persistentSupported: boolean;
}

export type ExpectedAssetKind = 'json' | 'image' | 'audio' | 'any';

function isHtmlContentType(res: Response): boolean {
  const ct = (res.headers.get('content-type') ?? '').toLowerCase();
  return ct.includes('text/html');
}

function isValidContentTypeForKind(res: Response, kind: ExpectedAssetKind): boolean {
  if (isHtmlContentType(res)) return false;
  if (kind === 'image') {
    const ct = (res.headers.get('content-type') ?? '').toLowerCase();
    // Allow missing content-type (local/dev mocks), image/*, or generic octet-stream,
    // while rejecting text/plain, text/html, application/json error pages, etc.
    if (ct && !ct.startsWith('image/') && !ct.includes('octet-stream')) {
      return false;
    }
  }
  return true;
}

/**
 * Persistent client-side asset cache backed by the browser Cache Storage API.
 * Unlike the browser HTTP disk cache (which on iOS Safari evicts large files or
 * serves stale `immutable` unhashed JSON files across format migrations),
 * Cache Storage persists reliably across reloads, validates Content-Type against
 * Cloudflare Pages SPA `index.html` fallbacks, and appends `?v=<manifestVersion>`
 * on network fetches so stale HTTP disk-cache entries are never resurrected.
 */
export class AssetCache {
  private cache: Cache | null = null;
  private cacheName = '';
  private version = 'v1';
  private networkBytes = 0;
  private cacheHits = 0;
  private networkFetches = 0;

  isPersistentAvailable(): boolean {
    return typeof caches !== 'undefined' && typeof caches.open === 'function';
  }

  getVersion(): string {
    return this.version;
  }

  async init(version: string): Promise<void> {
    const safeVersion = version.trim() || 'v1';
    this.version = safeVersion;
    if (!this.isPersistentAvailable()) return;
    const nextName = `${ASSET_CACHE_PREFIX}${ASSET_CACHE_SCHEMA}${safeVersion}`;
    if (this.cache && this.cacheName === nextName) return;

    try {
      this.cache = await caches.open(nextName);
      this.cacheName = nextName;
      // Clean up older versioned (and pre-v2) caches asynchronously so storage never bloats
      void this.pruneOldCaches(nextName);
      // Best-effort request for persistent storage on mobile browsers
      if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
        void navigator.storage.persist().catch(() => {});
      }
    } catch {
      this.cache = null;
      this.cacheName = '';
    }
  }

  getStats(): AssetCacheStats {
    return {
      networkBytes: this.networkBytes,
      cacheHits: this.cacheHits,
      networkFetches: this.networkFetches,
      persistentSupported: this.cache !== null,
    };
  }

  private resolveAbsoluteUrl(url: string): string {
    if (typeof window !== 'undefined' && window.location?.href) {
      try {
        return new URL(url, window.location.href).href;
      } catch {
        return url;
      }
    }
    return url;
  }

  /**
   * Appends `?v=<manifestVersion>` (and optional retry nonce) to network requests
   * so browsers cannot serve stale `Cache-Control: immutable` files from the HTTP
   * disk cache after an asset format migration (e.g. PNG -> WebP).
   */
  buildVersionedNetworkUrl(url: string, forceFresh = false): string {
    const absUrl = this.resolveAbsoluteUrl(url);
    try {
      const parsed = new URL(absUrl);
      parsed.searchParams.set('v', this.version);
      if (forceFresh) {
        parsed.searchParams.set('r', String(Date.now()));
      }
      return parsed.href;
    } catch {
      const sep = absUrl.includes('?') ? '&' : '?';
      return `${absUrl}${sep}v=${encodeURIComponent(this.version)}${forceFresh ? `&r=${Date.now()}` : ''}`;
    }
  }

  async evict(url: string): Promise<void> {
    if (!this.cache || typeof this.cache.delete !== 'function') return;
    const absUrl = this.resolveAbsoluteUrl(url);
    try {
      await this.cache.delete(absUrl);
    } catch {
      // Ignore cache delete errors
    }
  }

  async fetchCached(
    url: string,
    expectedKind: ExpectedAssetKind = 'any',
    forceFresh = false,
  ): Promise<CachedFetchResult> {
    const absUrl = this.resolveAbsoluteUrl(url);

    if (this.cache && !forceFresh) {
      try {
        const hit = await this.cache.match(absUrl);
        if (hit && hit.ok) {
          if (isValidContentTypeForKind(hit, expectedKind)) {
            this.cacheHits++;
            return { response: hit, fromCache: true, networkBytes: 0 };
          }
          // Poisoned cache entry (e.g. Cloudflare Pages SPA HTML fallback) — evict immediately
          await this.evict(absUrl);
        }
      } catch {
        // Ignore cache read error and fall back to network
      }
    }

    const networkUrl = this.buildVersionedNetworkUrl(absUrl, forceFresh);
    const res = await fetch(networkUrl, forceFresh ? { cache: 'reload' } : undefined);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} loading ${url}`);
    }
    if (!isValidContentTypeForKind(res, expectedKind)) {
      const ct = res.headers.get('content-type') ?? 'unknown';
      throw new Error(`Unexpected content-type "${ct}" loading ${url}`);
    }

    const headerLen = Number.parseInt(res.headers.get('content-length') ?? '0', 10);
    const networkBytes = Number.isFinite(headerLen) && headerLen > 0 ? headerLen : 0;

    if (this.cache) {
      try {
        await this.cache.put(absUrl, res.clone());
      } catch {
        // Quota exceeded or private browsing — continue without failing load
      }
    }

    this.networkFetches++;
    if (networkBytes > 0) {
      this.networkBytes += networkBytes;
    }

    return { response: res, fromCache: false, networkBytes };
  }

  async fetchJson<T>(url: string, forceFresh = false): Promise<{ data: T; fromCache: boolean }> {
    const { response, fromCache, networkBytes } = await this.fetchCached(url, 'json', forceFresh);
    const text = await response.text();
    if (!fromCache && networkBytes === 0) {
      this.networkBytes += text.length;
    }
    try {
      return { data: JSON.parse(text) as T, fromCache };
    } catch (err) {
      if (fromCache) {
        await this.evict(url);
        return this.fetchJson<T>(url, true);
      }
      throw err;
    }
  }

  async fetchBlob(
    url: string,
    expectedKind: 'image' | 'audio' | 'any' = 'any',
    forceFresh = false,
  ): Promise<{ blob: Blob; fromCache: boolean }> {
    const { response, fromCache, networkBytes } = await this.fetchCached(url, expectedKind, forceFresh);
    const blob = await response.blob();
    if (blob.size === 0 || (expectedKind === 'image' && blob.type.toLowerCase().includes('text/html'))) {
      if (fromCache) {
        await this.evict(url);
        return this.fetchBlob(url, expectedKind, true);
      }
      throw new Error(`Invalid empty/HTML blob loading ${url}`);
    }
    if (!fromCache && networkBytes === 0 && blob.size > 0) {
      this.networkBytes += blob.size;
    }
    return { blob, fromCache };
  }

  private async pruneOldCaches(keepName: string): Promise<void> {
    if (!this.isPersistentAvailable()) return;
    try {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith(ASSET_CACHE_PREFIX) && k !== keepName)
          .map((k) => caches.delete(k)),
      );
    } catch {
      // Ignore cleanup errors
    }
  }
}
