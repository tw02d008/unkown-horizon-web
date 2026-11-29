import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILDINGS } from '../src/shared/constants';
import { isGameData, isMapData, isSaveGameSnapshot } from '../src/shared/guards';
import type { GameData, IslandInfo, MapData } from '../src/shared/types';
import { validateBuildingPlacement } from '../src/sim/world/BuildValidator';
import { SimWorld } from '../src/sim/world/SimWorld';

function loadFixtures(): { gameData: GameData; mapData: MapData } {
  const root = process.cwd();
  const gameRaw: unknown = JSON.parse(
    fs.readFileSync(path.join(root, 'public/assets/game-data.json'), 'utf8'),
  );
  const mapRaw: unknown = JSON.parse(
    fs.readFileSync(path.join(root, 'public/assets/maps/development.json'), 'utf8'),
  );
  if (!isGameData(gameRaw) || !isMapData(mapRaw)) {
    throw new Error('Failed to load game-data/development fixtures');
  }
  return { gameData: gameRaw, mapData: mapRaw };
}

function findPlacement(
  world: SimWorld,
  island: IslandInfo,
  buildingId: number,
  nearX?: number,
  nearY?: number,
): [number, number] {
  let best: [number, number] | null = null;
  let bestDist = Infinity;

  for (let y = island.minY; y <= island.maxY; y++) {
    for (let x = island.minX; x <= island.maxX; x++) {
      const check = validateBuildingPlacement(
        world.grid,
        world.gameData,
        world.buildings,
        world.getSnapshotResources(),
        world.settledIslands,
        1,
        buildingId,
        x,
        y,
        45,
        true,
      );
      if (!check.valid) continue;
      if (nearX === undefined || nearY === undefined) return [x, y];
      const d = Math.hypot(x - nearX, y - nearY);
      if (d < bestDist) {
        bestDist = d;
        best = [x, y];
      }
    }
  }
  if (!best) throw new Error(`Could not find valid spot for building ${buildingId}`);
  return best;
}

describe('Milestone 6 Deterministic Save/Load & JSON Roundtrip', () => {
  it('restores mid-run SaveGameSnapshot and reproduces bit-for-bit identical 500 ticks', () => {
    const { gameData, mapData } = loadFixtures();
    const world = new SimWorld(1602, mapData, gameData);
    const island = mapData.islands[0];
    if (!island) throw new Error('No island');

    const [wx, wy] = findPlacement(world, island, BUILDINGS.WAREHOUSE);
    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, wx, wy, 45).ok).toBe(true);

    const [lx, ly] = findPlacement(world, island, BUILDINGS.LUMBERJACK, wx + 4, wy + 2);
    expect(world.placeBuilding(BUILDINGS.LUMBERJACK, lx, ly, 45).ok).toBe(true);

    const [hx, hy] = findPlacement(world, island, BUILDINGS.RESIDENTIAL, wx - 4, wy + 2);
    expect(world.placeBuilding(BUILDINGS.RESIDENTIAL, hx, hy, 45).ok).toBe(true);

    // Connect lumberjack and house to warehouse via roads
    world.placeRoadLine(lx, ly + 2, wx + 1, wy + 3, true);
    world.placeRoadLine(hx + 2, hy + 1, wx, wy + 1, true);

    const starterShip = [...world.ships.values()][0];
    expect(starterShip).toBeDefined();
    if (starterShip) {
      expect(world.moveShip(starterShip.id, starterShip.x + 6, starterShip.y)).toBe(true);
    }

    // Advance 320 ticks (mid-movement for ship + collectors + economy)
    for (let t = 0; t < 320; t++) {
      world.stepTick();
    }

    const exported = world.exportSnapshot('development');
    const wireCopy: unknown = JSON.parse(JSON.stringify(exported));
    expect(isSaveGameSnapshot(wireCopy)).toBe(true);
    if (!isSaveGameSnapshot(wireCopy)) return;

    const restored = SimWorld.fromSnapshot(wireCopy, mapData, gameData);
    expect(restored.loop.getTick()).toBe(world.loop.getTick());
    expect(restored.loop.prng.getState()).toBe(world.loop.prng.getState());
    expect(restored.getInhabitants()).toBe(world.getInhabitants());

    // Continue both simulations for 500 ticks independently
    for (let t = 0; t < 500; t++) {
      const a = world.stepTick();
      const b = restored.stepTick();
      expect(b.tick).toBe(a.tick);
      expect(b.unitSnapshot).toEqual(a.unitSnapshot);
    }

    expect(restored.loop.prng.getState()).toBe(world.loop.prng.getState());
    expect(restored.getSnapshotResources()).toEqual(world.getSnapshotResources());
    expect(restored.getTierCounts()).toEqual(world.getTierCounts());
    expect(restored.getShipSummaries()).toEqual(world.getShipSummaries());
    expect(restored.getAllBuildings()).toEqual(world.getAllBuildings());
  });
});
