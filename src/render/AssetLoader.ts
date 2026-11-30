import { Assets, Spritesheet, Texture } from 'pixi.js';
import type { ActionSetMap, AnimSequence, AtlasManifest, TileSetMap } from '../shared/types';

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
 * Loads categorized PixiJS v8 Spritesheet atlases and provides fast frame lookup
 * for tile sets (`ts_*`) and action sets (`as_*`).
 */
export class AssetLoader {
  private readonly textures = new Map<string, Texture>();
  private readonly loadedCategories = new Set<string>();
  private readonly angleKeysCache = new WeakMap<Record<number, AnimSequence>, number[]>();

  async loadCategories(manifest: AtlasManifest, categories: readonly string[]): Promise<void> {
    const urls: string[] = [];
    for (const cat of categories) {
      if (this.loadedCategories.has(cat)) continue;
      const files = manifest.categories[cat];
      if (!files) continue;
      for (const relPath of files) {
        urls.push(`./${relPath}`);
      }
      this.loadedCategories.add(cat);
    }
    if (urls.length === 0) return;

    const loaded = await Assets.load<Spritesheet>(urls);
    for (const url of urls) {
      const sheet = loaded[url];
      if (!sheet) continue;
      for (const [frameName, tex] of Object.entries(sheet.textures)) {
        this.textures.set(frameName, tex);
      }
    }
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
    return frameKey ? this.textures.get(frameKey) : undefined;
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
