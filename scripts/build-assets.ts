import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import { packAsync } from 'free-tex-packer-core';
import type { TexturePackerOptions } from 'free-tex-packer-core';
import sharp from 'sharp';
import { ASSET_SCALE } from '../src/shared/constants.ts';
import type { AtlasManifest } from '../src/shared/types.ts';
import { isRecord } from '../src/shared/guards.ts';

const ROOT = process.cwd();
const GFX_DIR = path.join(ROOT, 'uh-original', 'content', 'gfx');
const ATLAS_OUT_DIR = path.join(ROOT, 'public', 'assets', 'atlases');
const MAX_ATLAS_DIM = 4096;
const CLOUDFLARE_MAX_BYTES = 25 * 1024 * 1024;
const FULL_RES_ONLY_CATEGORIES = new Set(['base', 'terrain']);
const MOBILE_SCALE = 0.5;

interface PackCategory {
  name: string;
  dirs: string[];
}

interface SpriteEntry {
  path: string;
  contents: Buffer;
  xmlOffset?: { xOffset: number; yOffset: number };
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

function readScaledXmlOffset(
  pngPath: string,
  parser: XMLParser,
  scale: number,
): { xOffset: number; yOffset: number } | undefined {
  const xmlPath = `${pngPath.slice(0, -4)}.xml`;
  if (!fs.existsSync(xmlPath)) return undefined;
  const parsed: unknown = parser.parse(fs.readFileSync(xmlPath, 'utf8'));
  if (!isRecord(parsed)) return undefined;
  const node = isRecord(parsed['animation']) ? parsed['animation'] : parsed;
  const rawX = node['@_x_offset'] ?? node['x_offset'];
  const rawY = node['@_y_offset'] ?? node['y_offset'];
  const xOffset = typeof rawX === 'number' ? rawX : typeof rawX === 'string' ? Number.parseFloat(rawX) : 0;
  const yOffset = typeof rawY === 'number' ? rawY : typeof rawY === 'string' ? Number.parseFloat(rawY) : 0;
  if (!Number.isFinite(xOffset) && !Number.isFinite(yOffset)) return undefined;
  return {
    xOffset: (Number.isFinite(xOffset) ? xOffset : 0) * scale,
    yOffset: (Number.isFinite(yOffset) ? yOffset : 0) * scale,
  };
}

function collectPngs(relDir: string, xmlParser: XMLParser, scale: number): SpriteEntry[] {
  const root = path.join(GFX_DIR, relDir);
  if (!fs.existsSync(root)) return [];
  const items: SpriteEntry[] = [];
  const walk = (dir: string): void => {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      const fullPath = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(fullPath);
      } else if (ent.name.toLowerCase().endsWith('.png')) {
        const key = toPosix(path.relative(GFX_DIR, fullPath));
        const xmlOffset = readScaledXmlOffset(fullPath, xmlParser, scale);
        items.push({ path: key, contents: fs.readFileSync(fullPath), xmlOffset });
      }
    }
  };
  walk(root);
  return items;
}

function detectRealEsrgan(): boolean {
  const probe = spawnSync('realesrgan-ncnn-vulkan', ['-h'], { stdio: 'ignore' });
  return !probe.error;
}

async function upscaleWithSharp(buf: Buffer, scale: number): Promise<Buffer> {
  const img = sharp(buf);
  const meta = await img.metadata();
  const w = meta.width ?? 64;
  const h = meta.height ?? 64;
  return img
    .resize(w * scale, h * scale, { kernel: sharp.kernel.lanczos3 })
    .sharpen({ sigma: 0.65, m1: 0.3, m2: 1.0 })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function upscaleSprites(
  entries: readonly SpriteEntry[],
  scale: number,
  useRealEsrgan: boolean,
): Promise<Array<{ path: string; contents: Buffer }>> {
  if (scale <= 1 || entries.length === 0) {
    return entries.map((e) => ({ path: e.path, contents: e.contents }));
  }

  let esrganBuffers: Map<number, Buffer> | null = null;
  if (useRealEsrgan) {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'uh-esrgan-'));
    const inDir = path.join(tmpBase, 'in');
    const outDir = path.join(tmpBase, 'out');
    fs.mkdirSync(inDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
    try {
      for (let i = 0; i < entries.length; i++) {
        const item = entries[i];
        if (item) fs.writeFileSync(path.join(inDir, `${i}.png`), item.contents);
      }
      const scaleArg = scale === 4 ? '4' : '2';
      const modelName = scale === 4 ? 'realesrgan-x4plus' : 'realesr-animevideov3';
      const res = spawnSync(
        'realesrgan-ncnn-vulkan',
        ['-i', inDir, '-o', outDir, '-n', modelName, '-s', scaleArg, '-f', 'png'],
        { stdio: 'pipe' },
      );
      if (res.status === 0) {
        esrganBuffers = new Map();
        for (let i = 0; i < entries.length; i++) {
          const outFile = path.join(outDir, `${i}.png`);
          if (fs.existsSync(outFile)) {
            esrganBuffers.set(i, fs.readFileSync(outFile));
          }
        }
      }
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  }

  const concurrency = Math.max(4, os.cpus().length);
  const results: Array<{ path: string; contents: Buffer }> = new Array(entries.length);
  let cursor = 0;

  const worker = async (): Promise<void> => {
    while (cursor < entries.length) {
      const idx = cursor++;
      const entry = entries[idx];
      if (!entry) continue;
      const aiBuf = esrganBuffers?.get(idx);
      if (aiBuf) {
        const origMeta = await sharp(entry.contents).metadata();
        const targetW = (origMeta.width ?? 64) * scale;
        const targetH = (origMeta.height ?? 64) * scale;
        const aiMeta = await sharp(aiBuf).metadata();
        const normalized =
          aiMeta.width === targetW && aiMeta.height === targetH
            ? aiBuf
            : await sharp(aiBuf).resize(targetW, targetH, { kernel: sharp.kernel.lanczos3 }).png({ compressionLevel: 9 }).toBuffer();
        results[idx] = { path: entry.path, contents: normalized };
      } else {
        results[idx] = { path: entry.path, contents: await upscaleWithSharp(entry.contents, scale) };
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, entries.length) }, () => worker()));
  return results;
}

/**
 * Injects PixiJS v8 `anchor` computed from scaled XML offsets (when present) or Unknown Horizons'
 * FIFE ground alignment: `yShift = Math.floor(w / 4) - Math.floor(h / 2)` -> `anchorY = (h - Math.floor(w / 4)) / h`.
 */
function patchSpritesheetJson(
  rawJson: string,
  imageFileName: string,
  xmlOffsets: ReadonlyMap<string, { xOffset: number; yOffset: number }>,
  mobileInfo?: { image: string; w: number; h: number },
): string {
  const parsed: unknown = JSON.parse(rawJson);
  if (!isRecord(parsed) || !isRecord(parsed['frames']) || !isRecord(parsed['meta'])) {
    throw new Error(`Invalid spritesheet JSON for ${imageFileName}`);
  }
  const frames = parsed['frames'];
  for (const [frameKey, frameObj] of Object.entries(frames)) {
    if (!isRecord(frameObj)) continue;
    const sourceSize = isRecord(frameObj['sourceSize']) ? frameObj['sourceSize'] : frameObj['frame'];
    if (!isRecord(sourceSize)) continue;
    const w = typeof sourceSize['w'] === 'number' ? sourceSize['w'] : 64 * ASSET_SCALE;
    const h = typeof sourceSize['h'] === 'number' ? sourceSize['h'] : 64 * ASSET_SCALE;
    const xmlOff = xmlOffsets.get(frameKey);
    const groundCenterY = h - Math.floor(w / 4);
    const anchorX = xmlOff ? Number(((w * 0.5 - xmlOff.xOffset) / w).toFixed(6)) : 0.5;
    const anchorY = xmlOff ? Number(((h * 0.5 - xmlOff.yOffset) / h).toFixed(6)) : Number((groundCenterY / h).toFixed(6));
    delete frameObj['pivot'];
    frameObj['anchor'] = { x: anchorX, y: anchorY };
  }
  parsed['meta']['image'] = imageFileName;
  parsed['meta']['scale'] = '1';
  if (mobileInfo) {
    parsed['meta']['mobileImage'] = mobileInfo.image;
    parsed['meta']['mobileSize'] = { w: mobileInfo.w, h: mobileInfo.h };
  }
  return JSON.stringify(parsed);
}

interface PackStats {
  jsonFiles: string[];
  desktopBytes: number;
  mobileBytes: number;
}

async function packCategory(
  category: PackCategory,
  xmlParser: XMLParser,
  useRealEsrgan: boolean,
  hash: ReturnType<typeof createHash>,
): Promise<PackStats> {
  const entries: SpriteEntry[] = [];
  for (const relDir of category.dirs) {
    entries.push(...collectPngs(relDir, xmlParser, ASSET_SCALE));
  }
  if (entries.length === 0) return { jsonFiles: [], desktopBytes: 0, mobileBytes: 0 };

  const xmlOffsets = new Map<string, { xOffset: number; yOffset: number }>();
  for (const e of entries) {
    if (e.xmlOffset) xmlOffsets.set(e.path, e.xmlOffset);
  }

  const images = await upscaleSprites(entries, ASSET_SCALE, useRealEsrgan);

  const options: TexturePackerOptions = {
    textureName: category.name,
    width: MAX_ATLAS_DIM,
    height: MAX_ATLAS_DIM,
    fixedSize: false,
    powerOfTwo: false,
    padding: 2,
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

  const generateMobile = !FULL_RES_ONLY_CATEGORIES.has(category.name);
  const jsonFiles: string[] = [];
  const imageByBase = new Map<string, string>();
  const mobileByBase = new Map<string, { image: string; w: number; h: number }>();
  let desktopBytes = 0;
  let mobileBytes = 0;

  for (const item of outputs) {
    if (item.name.endsWith('.png')) {
      const base = item.name.slice(0, -4);
      const webpName = `${base}.webp`;
      imageByBase.set(base, webpName);

      const srcImg = sharp(item.buffer);
      const meta = await srcImg.metadata();
      const origW = meta.width ?? 1;
      const origH = meta.height ?? 1;

      const webpBuf = await sharp(item.buffer)
        .webp({ quality: 86, alphaQuality: 95, effort: 5 })
        .toBuffer();
      if (webpBuf.byteLength > CLOUDFLARE_MAX_BYTES) {
        throw new Error(`Atlas ${webpName} exceeds Cloudflare 25 MiB limit (${webpBuf.byteLength} bytes)`);
      }
      fs.writeFileSync(path.join(ATLAS_OUT_DIR, webpName), webpBuf);
      desktopBytes += webpBuf.byteLength;
      hash.update(webpName).update(webpBuf);

      if (generateMobile) {
        const halfW = Math.max(1, Math.round(origW * MOBILE_SCALE));
        const halfH = Math.max(1, Math.round(origH * MOBILE_SCALE));
        const mobileName = `${base}@0.5x.webp`;
        const mobileBuf = await sharp(item.buffer)
          .resize(halfW, halfH, { kernel: sharp.kernel.lanczos3 })
          .webp({ quality: 82, alphaQuality: 92, effort: 5 })
          .toBuffer();
        fs.writeFileSync(path.join(ATLAS_OUT_DIR, mobileName), mobileBuf);
        mobileByBase.set(base, { image: mobileName, w: halfW, h: halfH });
        mobileBytes += mobileBuf.byteLength;
        hash.update(mobileName).update(mobileBuf);
      } else {
        mobileBytes += webpBuf.byteLength;
      }
    }
  }
  for (const item of outputs) {
    if (item.name.endsWith('.json')) {
      const base = item.name.slice(0, -5);
      const imageName = imageByBase.get(base) ?? `${base}.webp`;
      const mobileInfo = mobileByBase.get(base);
      const patched = patchSpritesheetJson(item.buffer.toString('utf8'), imageName, xmlOffsets, mobileInfo);
      fs.writeFileSync(path.join(ATLAS_OUT_DIR, item.name), patched);
      hash.update(item.name).update(patched);
      jsonFiles.push(`assets/atlases/${item.name}`);
    }
  }
  jsonFiles.sort();
  return { jsonFiles, desktopBytes, mobileBytes };
}

async function main(): Promise<void> {
  fs.rmSync(ATLAS_OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(ATLAS_OUT_DIR, { recursive: true });

  const useRealEsrgan = ASSET_SCALE > 1 && detectRealEsrgan();
  const xmlParser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });
  const modeLabel =
    ASSET_SCALE <= 1
      ? '1x (original)'
      : useRealEsrgan
        ? `${ASSET_SCALE}x (realesrgan-ncnn-vulkan + sharp fallback)`
        : `${ASSET_SCALE}x (sharp Lanczos3 + Unsharp Mask)`;
  console.log(`[build:assets] Upscaling mode: ${modeLabel}, format: WebP (+0.5x mobile WebP), max atlas: ${MAX_ATLAS_DIM}x${MAX_ATLAS_DIM}`);

  const contentHash = createHash('sha256');
  const categories: Record<string, string[]> = {};
  let totalDesktopBytes = 0;
  let totalMobileBytes = 0;
  for (const cat of CATEGORIES) {
    const start = Date.now();
    const res = await packCategory(cat, xmlParser, useRealEsrgan, contentHash);
    categories[cat.name] = res.jsonFiles;
    totalDesktopBytes += res.desktopBytes;
    totalMobileBytes += res.mobileBytes;
    const mb = (res.desktopBytes / (1024 * 1024)).toFixed(2);
    const mobMb = (res.mobileBytes / (1024 * 1024)).toFixed(2);
    console.log(
      `[build:assets] ${cat.name}: ${res.jsonFiles.length} page(s), ${mb} MB desktop / ${mobMb} MB mobile in ${Date.now() - start}ms`,
    );
  }

  const versionHash = contentHash.digest('hex').slice(0, 10);
  const manifest: AtlasManifest = {
    version: `2.0.0-webp-${versionHash}`,
    categories,
  };
  fs.writeFileSync(path.join(ATLAS_OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(
    `[build:assets] Done! Manifest ${manifest.version} — Total: ${(totalDesktopBytes / (1024 * 1024)).toFixed(2)} MB desktop, ${(totalMobileBytes / (1024 * 1024)).toFixed(2)} MB mobile`,
  );
}

main().catch((err: unknown) => {
  console.error('[build:assets] Failed:', err);
  process.exit(1);
});
