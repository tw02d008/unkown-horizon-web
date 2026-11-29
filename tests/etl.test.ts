import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILDINGS, UNITS } from '../src/shared/constants';
import { isAtlasManifest, isGameData, isMapData, isMapIndex, isRecord } from '../src/shared/guards';

const ASSETS_DIR = path.resolve(process.cwd(), 'public/assets');

describe('ETL output verification', () => {
  it('produces valid game-data.json with core buildings, units, and animations', () => {
    const raw: unknown = JSON.parse(fs.readFileSync(path.join(ASSETS_DIR, 'game-data.json'), 'utf8'));
    expect(isGameData(raw)).toBe(true);
    if (!isGameData(raw)) return;

    const warehouse = raw.buildings[BUILDINGS.WAREHOUSE];
    expect(warehouse).toBeDefined();
    expect(warehouse?.sizeX).toBe(3);
    expect(warehouse?.sizeY).toBe(3);

    const lumberjack = raw.buildings[BUILDINGS.LUMBERJACK];
    expect(lumberjack).toBeDefined();
    expect(lumberjack?.productionLines.length).toBeGreaterThan(0);

    const trail = raw.buildings[BUILDINGS.TRAIL];
    expect(trail).toBeDefined();

    const huker = raw.units[UNITS.HUKER_SHIP];
    expect(huker).toBeDefined();
    expect(huker?.velocity).toBe(12);

    expect(raw.tileSetIndex['ts_grass0']?.['straight']?.[45]?.frames.length).toBeGreaterThan(0);
    expect(raw.actionSetIndex['as_trail']?.['single']?.[45]?.frames.length).toBeGreaterThan(0);
    expect(raw.actionSetIndex['as_trail']?.['a']?.[135]?.frames.length).toBeGreaterThan(0);
  });

  it('produces valid converted maps and map index', () => {
    const rawIndex: unknown = JSON.parse(
      fs.readFileSync(path.join(ASSETS_DIR, 'maps/index.json'), 'utf8'),
    );
    expect(isMapIndex(rawIndex)).toBe(true);
    if (!isMapIndex(rawIndex)) return;

    expect(rawIndex.length).toBeGreaterThanOrEqual(1);
    const devEntry = rawIndex.find((m) => m.id === 'development') ?? rawIndex[0];
    expect(devEntry).toBeDefined();
    if (!devEntry) return;

    const mapPath = path.resolve(process.cwd(), 'public', devEntry.file);
    const rawMap: unknown = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
    expect(isMapData(rawMap)).toBe(true);
    if (!isMapData(rawMap)) return;

    expect(rawMap.tiles.length).toBe(devEntry.tileCount);
    expect(rawMap.islands.length).toBe(devEntry.islandCount);
  });

  it('produces valid PixiJS spritesheet atlases with ground-aligned anchors', () => {
    const rawManifest: unknown = JSON.parse(
      fs.readFileSync(path.join(ASSETS_DIR, 'atlases/manifest.json'), 'utf8'),
    );
    expect(isAtlasManifest(rawManifest)).toBe(true);
    if (!isAtlasManifest(rawManifest)) return;

    const baseSheets = rawManifest.categories['base'];
    expect(baseSheets).toBeDefined();
    expect(baseSheets?.length).toBeGreaterThan(0);

    for (const sheetPaths of Object.values(rawManifest.categories)) {
      for (const relJson of sheetPaths) {
        const jsonPath = path.resolve(process.cwd(), 'public', relJson);
        expect(fs.existsSync(jsonPath)).toBe(true);
        const sheetData: unknown = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
        expect(isRecord(sheetData)).toBe(true);
        if (!isRecord(sheetData)) continue;

        const meta = sheetData['meta'];
        expect(isRecord(meta)).toBe(true);
        if (isRecord(meta) && typeof meta['image'] === 'string') {
          const pngPath = path.join(path.dirname(jsonPath), meta['image']);
          expect(fs.existsSync(pngPath)).toBe(true);
        }

        const frames = sheetData['frames'];
        expect(isRecord(frames)).toBe(true);
        if (isRecord(frames)) {
          for (const frame of Object.values(frames)) {
            expect(isRecord(frame)).toBe(true);
            if (!isRecord(frame)) continue;
            expect(isRecord(frame['anchor'])).toBe(true);
          }
        }
      }
    }
  });
});
