import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILDINGS, FACTIONS, RES, UNITS } from '../src/shared/constants';
import { isGameData, isMapData, isSaveGameSnapshot } from '../src/shared/guards';
import type { GameData, IslandInfo, MapData } from '../src/shared/types';
import { validateBuildingPlacement } from '../src/sim/world/BuildValidator';
import { SimWorld } from '../src/sim/world/SimWorld';

function loadFixtures(mapName: 'development' | 'mp-dev' = 'development'): { gameData: GameData; mapData: MapData } {
  const root = process.cwd();
  const gameRaw: unknown = JSON.parse(
    fs.readFileSync(path.join(root, 'public/assets/game-data.json'), 'utf8'),
  );
  const mapRaw: unknown = JSON.parse(
    fs.readFileSync(path.join(root, `public/assets/maps/${mapName}.json`), 'utf8'),
  );
  if (!isGameData(gameRaw) || !isMapData(mapRaw)) {
    throw new Error(`Failed to load ${mapName} fixtures`);
  }
  return { gameData: gameRaw, mapData: mapRaw };
}

function findSpot(
  world: SimWorld,
  island: IslandInfo,
  buildingId: number,
  nearX?: number,
  nearY?: number,
  ownerId: number = FACTIONS.PLAYER,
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
        ownerId,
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
  if (!best) throw new Error(`No valid spot for ${buildingId}`);
  return best;
}

describe('Milestone 8 Naval Combat, Ballistics, Coastal Towers, Warships & Flotsam', () => {
  it('builds a Frigate & Coastal Tower, fires cannonballs to sink a Pirate, drops flotsam, salvages & repairs', () => {
    const { gameData, mapData } = loadFixtures();
    const world = new SimWorld(1602, mapData, gameData);
    const island = mapData.islands[0];
    expect(island).toBeDefined();
    if (!island) return;

    const [wx, wy] = findSpot(world, island, BUILDINGS.WAREHOUSE, island.maxX - 4, island.minY + 12);
    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, wx, wy, 45).ok).toBe(true);
    const inv = world.getSettlement(island.id);
    expect(inv).toBeDefined();
    if (!inv) return;

    inv.add(RES.GOLD, 10000);
    inv.add(RES.BOARDS, 60);
    inv.add(RES.TOOLS, 20);
    inv.add(RES.CANNON, 10);

    // Build Shipyard (Boat Builder) & Coastal Defense Tower (Wooden Tower)
    const [bbX, bbY] = findSpot(world, island, BUILDINGS.BOAT_BUILDER, wx, wy + 5);
    const bbRes = world.placeBuilding(BUILDINGS.BOAT_BUILDER, bbX, bbY, 45);
    expect(bbRes.ok).toBe(true);
    if (!bbRes.ok) return;
    const boatBuilderId = bbRes.diff.addedBuildings[0]!.id;

    const [twX, twY] = findSpot(world, island, BUILDINGS.WOODEN_TOWER, bbX, bbY);
    expect(world.placeBuilding(BUILDINGS.WOODEN_TOWER, twX, twY, 45).ok).toBe(true);

    // Build a Frigate warship
    const frigateRes = world.buildShip(boatBuilderId, UNITS.FRIGATE);
    expect(frigateRes.ok).toBe(true);
    if (!frigateRes.ok) return;
    const frigate = frigateRes.ship;
    expect(frigate.unitTypeId).toBe(UNITS.FRIGATE);
    expect(frigate.maxHp).toBe(200);

    // Bring Pirate ship into combat range of Frigate & Wooden Tower
    const pirate = [...world.ships.values()].find((s) => s.unitTypeId === UNITS.PIRATE_SHIP);
    expect(pirate).toBeDefined();
    if (!pirate) return;
    pirate.x = frigate.x + 3;
    pirate.y = frigate.y;
    pirate.patrolWaypoints = [];

    expect(world.attackShip(frigate.id, pirate.id)).toBe(true);

    let sawProjectile = false;
    let sankTick = -1;
    for (let t = 0; t < 400; t++) {
      world.stepTick();
      if (world.getProjectileViews().length > 0) sawProjectile = true;
      if (!world.ships.has(pirate.id)) {
        sankTick = t;
        break;
      }
    }

    expect(sawProjectile).toBe(true);
    expect(sankTick).toBeGreaterThan(0);
    expect(world.getFlotsamViews().length).toBeGreaterThanOrEqual(1);

    const drop = world.getFlotsamViews()[0]!;
    const goldBeforeSalvage = world.wallet.gold;
    expect(world.moveShip(frigate.id, drop.x, drop.y)).toBe(true);
    // If frigate is right on/adjacent to flotsam, step until salvaged
    for (let t = 0; t < 160 && world.getFlotsamViews().length > 0; t++) {
      world.stepTick();
    }
    // Note: if water tile rounding placed move target 1 tile away, step closer
    if (world.getFlotsamViews().length > 0) {
      frigate.x = drop.x;
      frigate.y = drop.y;
      world.stepTick();
    }
    expect(world.getFlotsamViews().length).toBe(0);
    expect(world.wallet.gold).toBeGreaterThan(goldBeforeSalvage);

    // Verify SaveGameSnapshot preserves mid-combat state (ship HP, cooldowns)
    frigate.hp = 110;
    const snap = world.exportSnapshot('development');
    const copy: unknown = JSON.parse(JSON.stringify(snap));
    expect(isSaveGameSnapshot(copy)).toBe(true);
    if (!isSaveGameSnapshot(copy)) return;
    const restored = SimWorld.fromSnapshot(copy, mapData, gameData);
    expect(restored.ships.get(frigate.id)?.hp).toBe(110);

    // Verify shipyard repair starts timed repair and restores Frigate back to 200 HP over ticks
    frigate.x = bbX + 2;
    frigate.y = bbY + 3;
    expect(world.repairShip(frigate.id)).toBe(true);
    expect(frigate.repairing).toBe(true);
    expect(frigate.hp).toBeLessThan(200);
    for (let t = 0; t < 240 && frigate.repairing; t++) {
      world.stepTick();
    }
    expect(frigate.repairing).toBe(false);
    expect(frigate.hp).toBe(200);
  });

  it('Milestone 10: Frigate bombards enemy tower & Kontor, repairs damaged buildings, and releases conquered island', () => {
    const { gameData, mapData } = loadFixtures('mp-dev');
    const world = new SimWorld(1602, mapData, gameData);
    const island0 = mapData.islands[0];
    const island1 = mapData.islands[1];
    expect(island0 && island1).toBeTruthy();
    if (!island0 || !island1) return;

    // Player settles island 0 and builds BoatBuilder + Frigate
    const [pwx, pwy] = findSpot(world, island0, BUILDINGS.WAREHOUSE, island0.maxX - 3, island0.minY + 10);
    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, pwx, pwy, 45).ok).toBe(true);
    const pInv = world.getSettlement(island0.id)!;
    pInv.add(RES.GOLD, 10000);
    pInv.add(RES.BOARDS, 60);
    pInv.add(RES.TOOLS, 20);
    pInv.add(RES.CANNON, 10);

    const [bbX, bbY] = findSpot(world, island0, BUILDINGS.BOAT_BUILDER, pwx, pwy + 5);
    const bbRes = world.placeBuilding(BUILDINGS.BOAT_BUILDER, bbX, bbY, 45);
    expect(bbRes.ok).toBe(true);
    if (!bbRes.ok) return;
    const frigateRes = world.buildShip(bbRes.diff.addedBuildings[0]!.id, UNITS.FRIGATE);
    expect(frigateRes.ok).toBe(true);
    if (!frigateRes.ok) return;
    const frigate = frigateRes.ship;

    // AI Opponent settles island 1 with Kontor + Wooden Tower
    const [aiwx, aiwy] = findSpot(world, island1, BUILDINGS.WAREHOUSE, island1.minX + 6, island1.minY + 6, FACTIONS.AI_OPPONENT);
    const aiWhRes = world.placeBuildingForOwner(FACTIONS.AI_OPPONENT, BUILDINGS.WAREHOUSE, aiwx, aiwy, 45);
    expect(aiWhRes.ok).toBe(true);
    if (!aiWhRes.ok) return;
    const aiWhId = aiWhRes.diff.addedBuildings[0]!.id;
    const aiInv = world.getSettlement(island1.id)!;
    aiInv.add(RES.GOLD, 5000);
    aiInv.add(RES.BOARDS, 30);
    aiInv.add(RES.TOOLS, 10);
    aiInv.add(RES.CANNON, 10);

    const [aitX, aitY] = findSpot(world, island1, BUILDINGS.WOODEN_TOWER, aiwx, aiwy, FACTIONS.AI_OPPONENT);
    const aiTowerRes = world.placeBuildingForOwner(FACTIONS.AI_OPPONENT, BUILDINGS.WOODEN_TOWER, aitX, aitY, 45);
    expect(aiTowerRes.ok).toBe(true);
    if (!aiTowerRes.ok) return;
    const aiTowerId = aiTowerRes.diff.addedBuildings[0]!.id;

    // Declare war and command Frigate to bombard AI Wooden Tower
    world.diplomacy.setStance(FACTIONS.PLAYER, FACTIONS.AI_OPPONENT, 'war', 1);
    expect(world.attackBuilding(frigate.id, aiTowerId)).toBe(true);

    // Move Frigate cleanly near tower dock for deterministic test speed
    const dock = world.waterPathfinder.findNearestDockTile(world.grid, aitX, aitY, 8);
    expect(dock).not.toBeNull();
    if (!dock) return;
    frigate.setPath([]);
    frigate.x = dock[0];
    frigate.y = dock[1];

    for (let t = 0; t < 480 && world.buildings.has(aiTowerId); t++) {
      world.stepTick();
    }
    expect(world.buildings.has(aiTowerId)).toBe(false);
    expect(frigate.hp).toBeGreaterThan(0);
    expect(frigate.hp).toBeLessThan(frigate.maxHp);

    // Bombard AI Warehouse partially -> inspect & test Save/Load HP preservation
    const dockWh = world.waterPathfinder.findNearestDockTile(world.grid, aiwx, aiwy, 8);
    expect(dockWh).not.toBeNull();
    if (!dockWh) return;
    frigate.x = dockWh[0];
    frigate.y = dockWh[1];
    expect(world.attackBuilding(frigate.id, aiWhId)).toBe(true);

    for (let t = 0; t < 160; t++) {
      world.stepTick();
      const wh = world.buildings.get(aiWhId);
      if (wh && wh.hp !== undefined && wh.hp < (wh.maxHp ?? 600)) break;
    }
    const damagedWh = world.buildings.get(aiWhId);
    expect(damagedWh?.hp).toBeLessThan(600);
    const snap = world.exportSnapshot('mp-dev');
    const restored = SimWorld.fromSnapshot(JSON.parse(JSON.stringify(snap)), mapData, gameData);
    expect(restored.buildings.get(aiWhId)?.hp).toBe(damagedWh?.hp);

    // Test player building timed repair via inspector action
    const playerWh = [...world.buildings.values()].find(
      (b) => b.ownerId === FACTIONS.PLAYER && b.buildingId === BUILDINGS.WAREHOUSE,
    )!;
    playerWh.hp = 400;
    const inspDamaged = world.inspectBuilding(playerWh.id);
    expect(inspDamaged?.hp).toBe(400);
    expect(inspDamaged?.maxHp).toBe(600);
    expect(world.repairBuilding(playerWh.id)).not.toBeNull();
    expect(world.buildings.get(playerWh.id)?.hp).toBe(400);
    expect(world.inspectBuilding(playerWh.id)?.repairing).toBe(true);
    for (let t = 0; t < 320 && world.inspectBuilding(playerWh.id)?.repairing; t++) {
      world.stepTick();
    }
    expect(world.inspectBuilding(playerWh.id)?.repairing).toBeFalsy();
    expect(world.buildings.get(playerWh.id)?.hp).toBe(600);

    // Destroy AI Warehouse -> island claim should be released!
    expect(world.settledIslands.has(island1.id)).toBe(true);
    for (let t = 0; t < 1000 && world.buildings.has(aiWhId); t++) {
      world.stepTick();
    }
    expect(world.buildings.has(aiWhId)).toBe(false);
    expect(world.settledIslands.has(island1.id)).toBe(false);
    expect(world.getSettlement(island1.id)).toBeUndefined();
  });
});
