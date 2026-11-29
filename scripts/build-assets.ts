import fs from 'node:fs';
import path from 'node:path';
import { packAsync } from 'free-tex-packer-core';
import type { TexturePackerOptions } from 'free-tex-packer-core';
import type { AtlasManifest } from '../src/shared/types.ts';
import { isRecord } from '../src/shared/guards.ts';

const ROOT = process.cwd();
const GFX_DIR = path.join(ROOT, 'uh-original', 'content', 'gfx');
const ATLAS_OUT_DIR = path.join(ROOT, 'public', 'assets', 'atlases');

interface PackCategory {
  name: string;
  dirs: string[];
}

const CATEGORIES: PackCategory[] = [
  { name: 'base', dirs: ['base'] },
  { name: 'terrain', dirs: ['terrain'] },
  { name: 'misc', dirs: ['misc'] },
  { name: 'buildings-sailors', dirs: ['buildings/sailors', 'buildings/placeholder'] },
  { name: 'buildings-pioneers', dirs: ['buildings/pioneers'] },
  { name: 'buildings-settlers', dirs: ['buildings/settlers'] },
  { name: 'buildings-citizens', dirs: ['buildings/citizens'] },
  { name: 'buildings-merchants', dirs: ['buildings/merchants'] },
  {
    name: 'units-workers',
    dirs: [
      'units/animals',
      'units/army',
      'units/carrier',
      'units/farmer',
      'units/fisherman',
      'units/herder',
      'units/hunter',
      'units/lumberjack',
      'units/priest',
    ],
  },
  { name: 'units-inhabitants', dirs: ['units/inhabitant'] },
  { name: 'units-ships', dirs: ['units/ships'] },
];

function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

function collectPngs(relDir: string): Array<{ path: string; contents: Buffer }> {
  const root = path.join(GFX_DIR, relDir);
  if (!fs.existsSync(root)) return [];
  const items: Array<{ path: string; contents: Buffer }> = [];
  const walk = (dir: string): void => {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      const fullPath = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(fullPath);
      } else if (ent.name.toLowerCase().endsWith('.png')) {
        const key = toPosix(path.relative(GFX_DIR, fullPath));
        items.push({ path: key, contents: fs.readFileSync(fullPath) });
      }
    }
  };
  walk(root);
  return items;
}

/**
 * Injects PixiJS v8 `anchor` computed from Unknown Horizons' FIFE ground alignment:
 * `yShift = Math.floor(w / 4) - Math.floor(h / 2)` -> ground diamond center is at `y = h - Math.floor(w / 4)`.
 */
function patchSpritesheetJson(rawJson: string, imageFileName: string): string {
  const parsed: unknown = JSON.parse(rawJson);
  if (!isRecord(parsed) || !isRecord(parsed['frames']) || !isRecord(parsed['meta'])) {
    throw new Error(`Invalid spritesheet JSON for ${imageFileName}`);
  }
  const frames = parsed['frames'];
  for (const frameObj of Object.values(frames)) {
    if (!isRecord(frameObj)) continue;
    const sourceSize = isRecord(frameObj['sourceSize']) ? frameObj['sourceSize'] : frameObj['frame'];
    if (!isRecord(sourceSize)) continue;
    const w = typeof sourceSize['w'] === 'number' ? sourceSize['w'] : 64;
    const h = typeof sourceSize['h'] === 'number' ? sourceSize['h'] : 64;
    const groundCenterY = h - Math.floor(w / 4);
    const anchorY = Number((groundCenterY / h).toFixed(6));
    delete frameObj['pivot'];
    frameObj['anchor'] = { x: 0.5, y: anchorY };
  }
  parsed['meta']['image'] = imageFileName;
  return JSON.stringify(parsed);
}

async function packCategory(category: PackCategory): Promise<string[]> {
  const images: Array<{ path: string; contents: Buffer }> = [];
  for (const relDir of category.dirs) {
    images.push(...collectPngs(relDir));
  }
  if (images.length === 0) return [];

  const options: TexturePackerOptions = {
    textureName: category.name,
    width: 2048,
    height: 2048,
    fixedSize: false,
    powerOfTwo: false,
    padding: 1,
    allowRotation: false,
    allowTrim: true,
    trimMode: 'trim' as TexturePackerOptions['trimMode'],
    detectIdentical: true,
    prependFolderName: true,
    removeFileExtension: false,
    packer: 'MaxRectsBin' as TexturePackerOptions['packer'],
    packerMethod: 'BestShortSideFit' as TexturePackerOptions['packerMethod'],
    exporter: 'Pixi' as TexturePackerOptions['exporter'],
  };
  const outputs = await packAsync(images, options);

  const jsonFiles: string[] = [];
  const pngByBase = new Map<string, string>();
  for (const item of outputs) {
    if (item.name.endsWith('.png')) {
      const base = item.name.slice(0, -4);
      pngByBase.set(base, item.name);
      fs.writeFileSync(path.join(ATLAS_OUT_DIR, item.name), item.buffer);
    }
  }
  for (const item of outputs) {
    if (item.name.endsWith('.json')) {
      const base = item.name.slice(0, -5);
      const imageName = pngByBase.get(base) ?? `${base}.png`;
      const patched = patchSpritesheetJson(item.buffer.toString('utf8'), imageName);
      fs.writeFileSync(path.join(ATLAS_OUT_DIR, item.name), patched);
      jsonFiles.push(`assets/atlases/${item.name}`);
    }
  }
  jsonFiles.sort();
  return jsonFiles;
}

async function main(): Promise<void> {
  fs.rmSync(ATLAS_OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(ATLAS_OUT_DIR, { recursive: true });

  const categories: Record<string, string[]> = {};
  for (const cat of CATEGORIES) {
    const start = Date.now();
    const sheets = await packCategory(cat);
    categories[cat.name] = sheets;
    console.log(`[build:assets] ${cat.name}: ${sheets.length} atlas page(s) in ${Date.now() - start}ms`);
  }

  const manifest: AtlasManifest = {
    version: '1.0.0',
    categories,
  };
  fs.writeFileSync(path.join(ATLAS_OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
}

main().catch((err: unknown) => {
  console.error('[build:assets] Failed:', err);
  process.exit(1);
});
