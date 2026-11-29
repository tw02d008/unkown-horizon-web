import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILDINGS, RES, TIER, TICK_DURATION_MS, UNIT_STRIDE } from '../src/shared/constants';
import { isGameData, isMapData } from '../src/shared/guards';
import type { GameData, MapData } from '../src/shared/types';
import { ViewSync } from '../src/render/ViewSync';
import { SimWorld } from '../src/sim/world/SimWorld';

const ASSETS_DIR = path.resolve(process.cwd(), 'public/assets');

function loadDevelopmentAssets(): { gameData: GameData; mapData: MapData } {
  const rawData: unknown = JSON.parse(fs.readFileSync(path.join(ASSETS_DIR, 'game-data.json'), 'utf8'));
  const rawMap: unknown = JSON.parse(fs.readFileSync(path.join(ASSETS_DIR, 'maps/development.json'), 'utf8'));
  if (!isGameData(rawData) || !isMapData(rawMap)) {
    throw new Error('Failed to load assets');
  }
  return { gameData: rawData, mapData: rawMap };
}

function findCoastWarehouse(world: SimWorld): [number, number] {
  for (let y = world.grid.minY; y < world.grid.minY + world.grid.height - 3; y++) {
    for (let x = world.grid.minX; x < world.grid.minX + world.grid.width - 3; x++) {
      if (world.placeBuilding(BUILDINGS.WAREHOUSE, x, y, 45).ok) {
        return [x, y];
      }
    }
  }
  throw new Error('No warehouse spot found');
}

function findAdjacentFreeRect(
  world: SimWorld,
  originX: number,
  originY: number,
  size: number,
  maxDist: number,
): [number, number] {
  for (let r = 2; r <= maxDist; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const x = originX + dx;
        const y = originY + dy;
        let ok = true;
        for (let ty = 0; ty < size && ok; ty++) {
          for (let tx = 0; tx < size; tx++) {
            const gx = x + tx;
            const gy = y + ty;
            const existingId = world.grid.getBuildingIdAt(gx, gy);
            const existing = existingId > 0 ? world.buildings.get(existingId) : undefined;
            const freeOrTree =
              existingId === 0 ||
              existing?.buildingId === BUILDINGS.TREE ||
              existing?.buildingId === BUILDINGS.AMBIENT;
            if (
              !world.grid.isConstructible(gx, gy) ||
              world.grid.getSettlementOwner(gx, gy) !== 1 ||
              !freeOrTree
            ) {
              ok = false;
              break;
            }
          }
        }
        if (ok) return [x, y];
      }
    }
  }
  throw new Error('No free rect found near origin');
}

function findAdjacentLandTile(
  world: SimWorld,
  bx: number,
  by: number,
  size: number,
): [number, number] {
  for (let x = bx; x < bx + size; x++) {
    for (const y of [by - 1, by + size]) {
      if (world.grid.isConstructible(x, y) && world.grid.getSettlementOwner(x, y) === 1 && world.grid.getBuildingIdAt(x, y) === 0) {
        return [x, y];
      }
    }
  }
  for (let y = by; y < by + size; y++) {
    for (const x of [bx - 1, bx + size]) {
      if (world.grid.isConstructible(x, y) && world.grid.getSettlementOwner(x, y) === 1 && world.grid.getBuildingIdAt(x, y) === 0) {
        return [x, y];
      }
    }
  }
  throw new Error('No adjacent land tile found');
}

describe('Milestone 4 Economy, Market Carts, Residential Upgrades & ViewSync', () => {
  it('runs deterministic lumberjack -> market cart -> warehouse delivery & sailor -> pioneer upgrade', () => {
    const { gameData, mapData } = loadDevelopmentAssets();
    const world = new SimWorld(1602, mapData, gameData);

    const [whX, whY] = findCoastWarehouse(world);
    const [ljX, ljY] = findAdjacentFreeRect(world, whX, whY, 2, 16);
    expect(world.placeBuilding(BUILDINGS.LUMBERJACK, ljX, ljY, 45).ok).toBe(true);

    const [whRoadX, whRoadY] = findAdjacentLandTile(world, whX, whY, 3);
    const [ljRoadX, ljRoadY] = findAdjacentLandTile(world, ljX, ljY, 2);

    // Connect Warehouse to Lumberjack via road line
    const roadRes = world.placeRoadLine(whRoadX, whRoadY, ljRoadX, ljRoadY, true);
    expect(roadRes.ok).toBe(true);

    // Place a Residential house within range of Warehouse (community + food)
    const [houseX, houseY] = findAdjacentFreeRect(world, whX, whY, 2, 10);
    const houseRes = world.placeBuilding(BUILDINGS.RESIDENTIAL, houseX, houseY, 45);
    expect(houseRes.ok).toBe(true);
    if (!houseRes.ok) return;
    const houseId = houseRes.diff.addedBuildings[0]!.id;

    // Connect house to warehouse road as well
    const [hRoadX, hRoadY] = findAdjacentLandTile(world, houseX, houseY, 2);
    expect(world.placeRoadLine(whRoadX, whRoadY, hRoadX, hRoadY, true).ok).toBe(true);

    const boardsAfterBuild = world.resources[RES.BOARDS] ?? 0;
    let sawUnitSnapshot = false;
    let upgradedToPioneer = false;

    // Run 800 ticks (50 seconds at 16 TPS)
    for (let t = 0; t < 800; t++) {
      const step = world.stepTick();
      if (step.unitSnapshot.length > 0) {
        sawUnitSnapshot = true;
        expect(step.unitSnapshot.length % UNIT_STRIDE).toBe(0);
      }
      const house = world.buildings.get(houseId);
      if (house && house.level === TIER.PIONEERS) {
        upgradedToPioneer = true;
      }
    }

    expect(sawUnitSnapshot).toBe(true);
    expect(upgradedToPioneer).toBe(true);
    expect(world.getPioneerCount()).toBeGreaterThanOrEqual(2);
    // Lumberjack should have delivered boards, or upgrade consumed 3 boards and Lumberjack replenished
    expect((world.resources[RES.BOARDS] ?? 0) + 3).toBeGreaterThan(boardsAfterBuild);

    // Determinism check against a second fresh SimWorld with same seed & commands
    const worldB = new SimWorld(1602, mapData, gameData);
    findCoastWarehouse(worldB);
    worldB.placeBuilding(BUILDINGS.LUMBERJACK, ljX, ljY, 45);
    worldB.placeRoadLine(whRoadX, whRoadY, ljRoadX, ljRoadY, true);
    worldB.placeBuilding(BUILDINGS.RESIDENTIAL, houseX, houseY, 45);
    worldB.placeRoadLine(whRoadX, whRoadY, hRoadX, hRoadY, true);
    for (let t = 0; t < 800; t++) worldB.stepTick();

    expect(worldB.resources).toEqual(world.resources);
    expect(worldB.getPioneerCount()).toBe(world.getPioneerCount());
    expect(worldB.loop.prng.getState()).toBe(world.loop.prng.getState());
  });

  it('interpolates movable unit snapshots smoothly between ticks in ViewSync', () => {
    const sync = new ViewSync();
    const buf1 = new Float32Array([1, 1000008, 10, 20, 225, 1, 0]);
    const buf2 = new Float32Array([1, 1000008, 12, 24, 225, 1, 1]);

    sync.onUnitSnapshot(1, buf1, 1000);
    sync.onUnitSnapshot(2, buf2, 1000 + TICK_DURATION_MS);

    const mid = sync.updateAtTime(1000 + TICK_DURATION_MS * 1.5);
    expect(mid).toHaveLength(1);
    expect(mid[0]?.interpX).toBeCloseTo(11, 4);
    expect(mid[0]?.interpY).toBeCloseTo(22, 4);

    const end = sync.updateAtTime(1000 + TICK_DURATION_MS * 2.5);
    expect(end[0]?.interpX).toBeCloseTo(12, 4);
    expect(end[0]?.interpY).toBeCloseTo(24, 4);
  });
});
