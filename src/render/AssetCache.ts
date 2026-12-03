export const ASSET_CACHE_PREFIX = 'uh-web-assets-';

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

/**
 * Persistent client-side asset cache backed by the browser Cache Storage API.
 * Unlike the browser HTTP disk cache (which on iOS Safari evicts large files or
 * bypasses on pull-to-refresh), Cache Storage persists reliably across reloads
 * and lets us invalidate cleanly whenever `manifest.version` changes.
 */
export class AssetCache {
  private cache: Cache | null = null;
  private cacheName = '';
  private networkBytes = 0;
  private cacheHits = 0;
  private networkFetches = 0;

  isPersistentAvailable(): boolean {
    return typeof caches !== 'undefined' && typeof caches.open === 'function';
  }

  async init(version: string): Promise<void> {
    if (!this.isPersistentAvailable()) return;
    const safeVersion = version.trim() || 'v1';
    const nextName = `${ASSET_CACHE_PREFIX}${safeVersion}`;
    if (this.cache && this.cacheName === nextName) return;

    try {
      this.cache = await caches.open(nextName);
      this.cacheName = nextName;
      // Clean up older versioned caches asynchronously so storage never bloats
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

  async fetchCached(url: string): Promise<CachedFetchResult> {
    const absUrl = this.resolveAbsoluteUrl(url);

    if (this.cache) {
      try {
        const hit = await this.cache.match(absUrl);
        if (hit && hit.ok) {
          this.cacheHits++;
          return { response: hit, fromCache: true, networkBytes: 0 };
        }
      } catch {
        // Ignore cache read error and fall back to network
      }
    }

    const res = await fetch(absUrl);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} loading ${url}`);
    }

    const headerLen = Number.parseInt(res.headers.get('content-length') ?? '0', 10);
    let networkBytes = Number.isFinite(headerLen) && headerLen > 0 ? headerLen : 0;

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

  async fetchJson<T>(url: string): Promise<{ data: T; fromCache: boolean }> {
    const { response, fromCache, networkBytes } = await this.fetchCached(url);
    const text = await response.text();
    if (!fromCache && networkBytes === 0) {
      this.networkBytes += text.length;
    }
    return { data: JSON.parse(text) as T, fromCache };
  }

  async fetchBlob(url: string): Promise<{ blob: Blob; fromCache: boolean }> {
    const { response, fromCache, networkBytes } = await this.fetchCached(url);
    const blob = await response.blob();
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
