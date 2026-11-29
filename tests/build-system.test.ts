import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILDINGS, RES } from '../src/shared/constants';
import { isGameData, isMapData } from '../src/shared/guards';
import type { GameData, MapData } from '../src/shared/types';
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

function findValidWarehouseSpot(world: SimWorld): [number, number] {
  for (let y = world.grid.minY; y < world.grid.minY + world.grid.height - 3; y++) {
    for (let x = world.grid.minX; x < world.grid.minX + world.grid.width - 3; x++) {
      let coast = false;
      let land = false;
      let valid = true;
      for (let dy = 0; dy < 3 && valid; dy++) {
        for (let dx = 0; dx < 3; dx++) {
          const tx = x + dx;
          const ty = y + dy;
          if (world.grid.getIslandId(tx, ty) < 0 || world.grid.getBuildingIdAt(tx, ty) > 0) {
            valid = false;
            break;
          }
          if (world.grid.isCoastline(tx, ty)) coast = true;
          else if (world.grid.isConstructible(tx, ty)) land = true;
          else valid = false;
        }
      }
      if (valid && coast && land) return [x, y];
    }
  }
  throw new Error('No coastline warehouse spot found in test-map-tiny');
}

function findInlandConstructible(world: SimWorld, size: number, settledOnly: boolean): [number, number] {
  for (let y = world.grid.minY; y < world.grid.minY + world.grid.height - size; y++) {
    for (let x = world.grid.minX; x < world.grid.minX + world.grid.width - size; x++) {
      let ok = true;
      for (let dy = 0; dy < size && ok; dy++) {
        for (let dx = 0; dx < size; dx++) {
          const tx = x + dx;
          const ty = y + dy;
          if (!world.grid.isConstructible(tx, ty) || world.grid.getBuildingIdAt(tx, ty) > 0) {
            ok = false;
            break;
          }
          const owner = world.grid.getSettlementOwner(tx, ty);
          if (settledOnly && owner !== 1) ok = false;
          if (!settledOnly && owner !== -1) ok = false;
        }
      }
      if (ok) return [x, y];
    }
  }
  throw new Error(`No ${size}x${size} constructible spot found (settledOnly=${settledOnly})`);
}

describe('SimWorld build validation, settlement radius, and resource deduction', () => {
  it('enforces coast placement for Warehouse, claims settlement, and rejects inland builds outside settlement', () => {
    const { gameData, mapData } = loadAssets();
    const world = new SimWorld(1602, mapData, gameData);

    const [inlandX, inlandY] = findInlandConstructible(world, 3, false);
    const badWh = world.placeBuilding(BUILDINGS.WAREHOUSE, inlandX, inlandY, 45);
    expect(badWh.ok).toBe(false);
    if (!badWh.ok) expect(badWh.reason).toBe('NO_COAST');

    const badHouse = world.placeBuilding(BUILDINGS.RESIDENTIAL, inlandX, inlandY, 45);
    expect(badHouse.ok).toBe(false);
    if (!badHouse.ok) expect(badHouse.reason).toBe('NO_SETTLEMENT');

    const [whX, whY] = findValidWarehouseSpot(world);
    const goldBefore = world.resources[RES.GOLD] ?? 0;
    const boardsBefore = world.resources[RES.BOARDS] ?? 0;

    const okWh = world.placeBuilding(BUILDINGS.WAREHOUSE, whX, whY, 45);
    expect(okWh.ok).toBe(true);
    if (!okWh.ok) return;

    expect(okWh.diff.claimedTiles.length).toBeGreaterThan(100);
    expect(world.resources[RES.GOLD]).toBe(goldBefore - 1000);
    expect(world.resources[RES.BOARDS]).toBe(boardsBefore - 12);

    // Second warehouse on the same island must be rejected
    const secondWh = world.placeBuilding(BUILDINGS.WAREHOUSE, whX, whY, 45);
    expect(secondWh.ok).toBe(false);

    // Now Lumberjack & Residential inside claimed settlement succeed and deduct resources
    const [ljX, ljY] = findInlandConstructible(world, 2, true);
    const toolsBefore = world.resources[RES.TOOLS] ?? 0;
    const okLj = world.placeBuilding(BUILDINGS.LUMBERJACK, ljX, ljY, 45);
    expect(okLj.ok).toBe(true);
    expect(world.resources[RES.TOOLS]).toBe(toolsBefore - 2);

    const [houseX, houseY] = findInlandConstructible(world, 2, true);
    const okHouse = world.placeBuilding(BUILDINGS.RESIDENTIAL, houseX, houseY, 45);
    expect(okHouse.ok).toBe(true);
    expect(world.getInhabitants()).toBeGreaterThanOrEqual(4);

    // Warehouse cannot be demolished
    const tearWh = world.demolishAt(whX + 1, whY + 1);
    expect(tearWh.ok).toBe(false);
    if (!tearWh.ok) expect(tearWh.reason).toBe('NOT_TEARABLE');

    // House can be demolished
    const tearHouse = world.demolishAt(houseX, houseY);
    expect(tearHouse.ok).toBe(true);
  });
});
