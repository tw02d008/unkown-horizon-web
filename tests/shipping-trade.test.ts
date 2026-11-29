import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILDINGS, FACTIONS, RES } from '../src/shared/constants';
import { isGameData, isMapData } from '../src/shared/guards';
import type { GameData, MapData } from '../src/shared/types';
import { SimWorld } from '../src/sim/world/SimWorld';

const ASSETS_DIR = path.resolve(process.cwd(), 'public/assets');

function loadQuattroAssets(): { gameData: GameData; mapData: MapData } {
  const rawData: unknown = JSON.parse(fs.readFileSync(path.join(ASSETS_DIR, 'game-data.json'), 'utf8'));
  const rawMap: unknown = JSON.parse(fs.readFileSync(path.join(ASSETS_DIR, 'maps/quattro.json'), 'utf8'));
  if (!isGameData(rawData) || !isMapData(rawMap)) {
    throw new Error('Failed to load quattro assets');
  }
  return { gameData: rawData, mapData: rawMap };
}

function findWarehouseSpotOnIsland(world: SimWorld, targetIslandId: number): [number, number] {
  for (let y = world.grid.minY; y < world.grid.minY + world.grid.height - 3; y++) {
    for (let x = world.grid.minX; x < world.grid.minX + world.grid.width - 3; x++) {
      let coast = false;
      let land = false;
      let ok = true;
      for (let dy = 0; dy < 3 && ok; dy++) {
        for (let dx = 0; dx < 3; dx++) {
          const tx = x + dx;
          const ty = y + dy;
          if (world.grid.getIslandId(tx, ty) !== targetIslandId || world.grid.getBuildingIdAt(tx, ty) > 0) {
            ok = false;
            break;
          }
          if (world.grid.isCoastline(tx, ty)) coast = true;
          else if (world.grid.isConstructible(tx, ty)) land = true;
          else ok = false;
        }
      }
      if (ok && coast && land) return [x, y];
    }
  }
  throw new Error(`No coastline spot on island ${targetIslandId}`);
}

function findCoastSpotInSettlement(world: SimWorld, targetIslandId: number, size: number): [number, number] {
  for (let y = world.grid.minY; y < world.grid.minY + world.grid.height - size; y++) {
    for (let x = world.grid.minX; x < world.grid.minX + world.grid.width - size; x++) {
      let coast = false;
      let land = false;
      let ok = true;
      for (let dy = 0; dy < size && ok; dy++) {
        for (let dx = 0; dx < size; dx++) {
          const tx = x + dx;
          const ty = y + dy;
          if (
            world.grid.getIslandId(tx, ty) !== targetIslandId ||
            world.grid.getSettlementOwner(tx, ty) !== 1 ||
            world.grid.getBuildingIdAt(tx, ty) > 0
          ) {
            ok = false;
            break;
          }
          if (world.grid.isCoastline(tx, ty)) coast = true;
          else if (world.grid.isConstructible(tx, ty)) land = true;
          else ok = false;
        }
      }
      if (ok && coast && land) return [x, y];
    }
  }
  throw new Error(`No settled coastline spot on island ${targetIslandId}`);
}

describe('Milestone 5 Shipping, Water A*, Colonization & Inter-Island Trade Routes', () => {
  it('sails across ocean via WaterPathfinder, colonizes a 2nd island, builds a ship, and trades boards', () => {
    const { gameData, mapData } = loadQuattroAssets();
    const world = new SimWorld(1602, mapData, gameData);

    // Starter ship spawns in navigable water
    const playerShips = [...world.ships.values()].filter((s) => s.ownerId === FACTIONS.PLAYER);
    expect(playerShips.length).toBe(1);
    const starterShip = playerShips[0]!;
    expect(world.waterPathfinder.isNavigable(world.grid, starterShip.x, starterShip.y)).toBe(true);

    // Found 1st Kontor on Island 0
    const [wh0X, wh0Y] = findWarehouseSpotOnIsland(world, 0);
    const resWh0 = world.placeBuilding(BUILDINGS.WAREHOUSE, wh0X, wh0Y, 45);
    expect(resWh0.ok).toBe(true);
    if (!resWh0.ok) return;
    const wh0Id = resWh0.diff.addedBuildings[0]!.id;

    // Build Boat Builder on Island 0 coast and build a 2nd Huker ship
    const [bbX, bbY] = findCoastSpotInSettlement(world, 0, 3);
    const resBb = world.placeBuilding(BUILDINGS.BOAT_BUILDER, bbX, bbY, 45);
    expect(resBb.ok).toBe(true);
    if (!resBb.ok) return;
    const bbId = resBb.diff.addedBuildings[0]!.id;
    const builtShip = world.buildShip(bbId);
    expect(builtShip.ok).toBe(true);
    expect([...world.ships.values()].filter((s) => s.ownerId === FACTIONS.PLAYER).length).toBe(2);

    // Attempting to colonize Island 1 while ships are far away at Island 0 must fail with ONLY_NEAR_SHIP
    const [wh1X, wh1Y] = findWarehouseSpotOnIsland(world, 1);
    const tooFar = world.placeBuilding(BUILDINGS.WAREHOUSE, wh1X, wh1Y, 45);
    expect(tooFar.ok).toBe(false);
    if (!tooFar.ok) expect(tooFar.reason).toBe('ONLY_NEAR_SHIP');

    // Sail starterShip via WaterPathfinder to Island 1 coast
    const sailed = world.moveShip(starterShip.id, wh1X, wh1Y);
    expect(sailed).toBe(true);
    for (let t = 0; t < 1500 && starterShip.state === 'SAILING'; t++) {
      world.stepTick();
    }
    expect(starterShip.state).toBe('IDLE');
    expect(world.hasShipNearFootprint(wh1X, wh1Y, 3, 3)).toBe(true);

    // Ensure Island 0 has enough boards from initial supply + lumber/shipbuilding test:
    // After wh0 (-12), bb (-4), ship (-8), Island 0 has 6 boards; add 12 boards as Lumberjack output for colonization + trade
    world.getSettlement(0)?.add(RES.BOARDS, 12);

    // Now colonize Island 1!
    const resWh1 = world.placeBuilding(BUILDINGS.WAREHOUSE, wh1X, wh1Y, 45);
    expect(resWh1.ok).toBe(true);
    if (!resWh1.ok) return;
    const wh1Id = resWh1.diff.addedBuildings[0]!.id;

    expect(world.getSettlement(1)?.get(RES.BOARDS)).toBe(0);
    const island0BoardsBefore = world.getSettlement(0)?.get(RES.BOARDS) ?? 0;
    expect(island0BoardsBefore).toBeGreaterThanOrEqual(6);

    // Configure automated Trade Route: load 6 Boards from Island 0 -> unload 6 Boards at Island 1
    expect(
      world.setShipTradeRoute(starterShip.id, {
        enabled: true,
        stops: [
          { warehouseId: wh0Id, resourceId: RES.BOARDS, mode: 'load', amount: 6 },
          { warehouseId: wh1Id, resourceId: RES.BOARDS, mode: 'unload', amount: 6 },
        ],
      }),
    ).toBe(true);

    for (let t = 0; t < 3000; t++) {
      world.stepTick();
      if ((world.getSettlement(1)?.get(RES.BOARDS) ?? 0) >= 6) break;
    }

    expect(world.getSettlement(1)?.get(RES.BOARDS)).toBeGreaterThanOrEqual(6);
    expect(world.getSettlement(0)?.get(RES.BOARDS)).toBeLessThan(island0BoardsBefore);
  });
});
