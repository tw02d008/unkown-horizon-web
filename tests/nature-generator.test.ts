import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isGameData, isMapData } from '../src/shared/guards';
import { generateNatureObjects } from '../src/sim/world/NatureGenerator';

const ASSETS_DIR = path.resolve(process.cwd(), 'public/assets');

describe('NatureGenerator', () => {
  it('generates deterministic, non-overlapping nature objects with valid actionsets', () => {
    const rawData: unknown = JSON.parse(fs.readFileSync(path.join(ASSETS_DIR, 'game-data.json'), 'utf8'));
    const rawMap: unknown = JSON.parse(fs.readFileSync(path.join(ASSETS_DIR, 'maps/development.json'), 'utf8'));
    expect(isGameData(rawData)).toBe(true);
    expect(isMapData(rawMap)).toBe(true);
    if (!isGameData(rawData) || !isMapData(rawMap)) return;

    const first = generateNatureObjects(rawMap, rawData, 1602);
    const second = generateNatureObjects(rawMap, rawData, 1602);
    expect(first).toEqual(second);
    expect(first.length).toBeGreaterThan(20);

    const occupied = new Set<string>();
    for (const obj of first) {
      for (let dy = 0; dy < obj.sizeY; dy++) {
        for (let dx = 0; dx < obj.sizeX; dx++) {
          const key = `${obj.x + dx},${obj.y + dy}`;
          expect(occupied.has(key), `Overlap at ${key}`).toBe(false);
          occupied.add(key);
        }
      }
      const frames = rawData.actionSetIndex[obj.actionSetId]?.[obj.action]?.[obj.rotation]?.frames;
      expect(frames && frames.length > 0, `Missing frames for ${obj.actionSetId}/${obj.action}/${obj.rotation}`).toBe(true);
    }
  });
});
