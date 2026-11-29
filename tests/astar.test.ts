import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILDINGS, RES } from '../src/shared/constants';
import { isGameData, isMapData } from '../src/shared/guards';
import type { GameData, MapData } from '../src/shared/types';
import { computeRoadAction } from '../src/sim/world/RoadBitmask';
import { SimWorld } from '../src/sim/world/SimWorld';

const ASSETS_DIR = path.resolve(process.cwd(), 'public/assets');

function loadAssets(): { gameData: GameData; mapData: MapData } {
  const rawData: unknown = JSON.parse(fs.readFileSync(path.join(ASSETS_DIR, 'game-data.json'), 'utf8'));
  const rawMap: unknown = JSON.parse(fs.readFileSync(path.join(ASSETS_DIR, 'maps/test-map-tiny.json'), 'utf8'));
  if (!isGameData(rawData) || !isMapData(rawMap)) {
    throw new Error('Failed to load test assets');
  }
  return { gameData: rawData, mapData: rawMap };
}

describe('RoadBitmask & A* RoadPathfinder', () => {
  it('computes neighbor bitmask strings including diagonal fills (e..h)', () => {
    const roads = new Set<string>(['10,10', '10,9', '11,10', '11,9']);
    const has = (x: number, y: number): boolean => roads.has(`${x},${y}`);
    expect(computeRoadAction(10, 10, has)).toBe('abe');
    expect(computeRoadAction(5, 5, has)).toBe('single');
  });

  it('builds a drag road line, updates neighbor bitmasks, and finds shortest A* road path', () => {
    const { gameData, mapData } = loadAssets();
    const world = new SimWorld(1602, mapData, gameData);

    // Claim settlement on coastline first
    let settled = false;
    for (let y = world.grid.minY; y < world.grid.minY + world.grid.height - 3 && !settled; y++) {
      for (let x = world.grid.minX; x < world.grid.minX + world.grid.width - 3 && !settled; x++) {
        if (world.placeBuilding(BUILDINGS.WAREHOUSE, x, y, 45).ok) {
          settled = true;
        }
      }
    }
    expect(settled).toBe(true);

    // Find a clear 6x6 settled constructible patch
    let patchX = -1;
    let patchY = -1;
    for (let y = world.grid.minY; y < world.grid.minY + world.grid.height - 6 && patchX === -1; y++) {
      for (let x = world.grid.minX; x < world.grid.minX + world.grid.width - 6; x++) {
        let clear = true;
        for (let dy = 0; dy < 6 && clear; dy++) {
          for (let dx = 0; dx < 6; dx++) {
            if (
              !world.grid.isConstructible(x + dx, y + dy) ||
              world.grid.getSettlementOwner(x + dx, y + dy) !== 1 ||
              world.grid.getBuildingIdAt(x + dx, y + dy) > 0
            ) {
              clear = false;
            }
          }
        }
        if (clear) {
          patchX = x;
          patchY = y;
          break;
        }
      }
    }
    expect(patchX).toBeGreaterThanOrEqual(0);

    const goldBefore = world.resources[RES.GOLD] ?? 0;
    const roadRes = world.placeRoadLine(patchX, patchY, patchX + 4, patchY + 3, true);
    expect(roadRes.ok).toBe(true);
    if (!roadRes.ok) return;

    // Manhattan length from (0,0) to (4,3) is 8 tiles -> 8 * 5 = 40 Gold
    expect(roadRes.diff.addedBuildings.length).toBe(8);
    expect(world.resources[RES.GOLD]).toBe(goldBefore - 40);

    const path = world.pathfinder.findRoadPath(world.grid, patchX, patchY, patchX + 4, patchY + 3);
    expect(path).not.toBeNull();
    expect(path?.length).toBe(8);
    expect(path?.[0]).toEqual([patchX, patchY]);
    expect(path?.[7]).toEqual([patchX + 4, patchY + 3]);

    // Cutting the road breaks A* pathfinding
    const mid = path?.[3];
    expect(mid).toBeDefined();
    if (mid) {
      const del = world.demolishAt(mid[0], mid[1]);
      expect(del.ok).toBe(true);
      const broken = world.pathfinder.findRoadPath(world.grid, patchX, patchY, patchX + 4, patchY + 3);
      expect(broken).toBeNull();
    }
  });
});
