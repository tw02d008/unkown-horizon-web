import { Assets, Spritesheet, Texture } from 'pixi.js';
import type { ActionSetMap, AtlasManifest, TileSetMap } from '../shared/types';

/**
 * Loads categorized PixiJS v8 Spritesheet atlases and provides fast frame lookup
 * for tile sets (`ts_*`) and action sets (`as_*`).
 */
export class AssetLoader {
  private readonly textures = new Map<string, Texture>();
  private readonly loadedCategories = new Set<string>();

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

    const seq = actionEntry[rotation] ?? actionEntry[45] ?? Object.values(actionEntry)[0];
    if (!seq || seq.frames.length === 0) return undefined;
    const frameKey = seq.frames[frameIndex % seq.frames.length];
    return frameKey ? this.textures.get(frameKey) : undefined;
  }
}
