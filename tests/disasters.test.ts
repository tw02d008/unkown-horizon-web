import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILDINGS, RES, TIER } from '../src/shared/constants';
import { isGameData, isMapData, isSaveGameSnapshot } from '../src/shared/guards';
import type { GameData, IslandInfo, MapData } from '../src/shared/types';
import { FIRE_HAVOC_TICKS, PLAGUE_HAVOC_TICKS } from '../src/sim/economy/DisasterManager';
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

function findSpotNear(
  world: SimWorld,
  island: IslandInfo,
  buildingId: number,
  nx: number,
  ny: number,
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
      const d = Math.hypot(x - nx, y - ny);
      if (d < bestDist) {
        bestDist = d;
        best = [x, y];
      }
    }
  }
  if (!best) throw new Error(`No valid spot for ${buildingId}`);
  return best;
}

describe('Milestone 6 Fire Disaster & Fire Station Suppression', () => {
  it('turns an unattended burning house into a SETTLER_RUIN after 480 ticks', () => {
    const { gameData, mapData } = loadFixtures();
    const world = new SimWorld(1602, mapData, gameData);
    const island = mapData.islands[0];
    if (!island) return;

    const [wx, wy] = findSpotNear(world, island, BUILDINGS.WAREHOUSE, island.minX + 8, island.minY + 8);
    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, wx, wy, 45).ok).toBe(true);
    const inv = world.getSettlement(island.id);
    if (!inv) return;
    inv.add(RES.FOOD, 20);

    const [hx, hy] = findSpotNear(world, island, BUILDINGS.RESIDENTIAL, wx + 3, wy + 3);
    const houseRes = world.placeBuilding(BUILDINGS.RESIDENTIAL, hx, hy, 45);
    expect(houseRes.ok).toBe(true);
    const houseId = houseRes.ok ? houseRes.diff.addedBuildings[0]?.id ?? 0 : 0;

    // Wait briefly so house becomes Pioneer or ignite explicitly
    world.triggerFire(houseId);
    expect(world.getActiveFires().length).toBe(1);

    for (let t = 0; t < FIRE_HAVOC_TICKS + 5; t++) {
      world.stepTick();
    }

    expect(world.getActiveFires().length).toBe(0);
    const collapsed = world.buildings.get(houseId);
    expect(collapsed?.buildingId).toBe(BUILDINGS.SETTLER_RUIN);
    expect(world.econBuildings.get(houseId)?.inhabitants).toBe(0);
  });

  it('dispatches Fire Station DisasterRecoveryCollector to extinguish burning house before ruin', () => {
    const { gameData, mapData } = loadFixtures();
    const world = new SimWorld(1602, mapData, gameData);
    const island = mapData.islands[0];
    if (!island) return;

    const [wx, wy] = findSpotNear(world, island, BUILDINGS.WAREHOUSE, island.minX + 8, island.minY + 8);
    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, wx, wy, 45).ok).toBe(true);
    const inv = world.getSettlement(island.id);
    if (!inv) return;
    inv.add(RES.GOLD, 5000);
    inv.add(RES.BOARDS, 30);
    inv.add(RES.BRICKS, 20);
    inv.add(RES.TOOLS, 10);

    const [hx, hy] = findSpotNear(world, island, BUILDINGS.RESIDENTIAL, wx + 3, wy + 3);
    const houseRes = world.placeBuilding(BUILDINGS.RESIDENTIAL, hx, hy, 45);
    expect(houseRes.ok).toBe(true);
    const houseId = houseRes.ok ? houseRes.diff.addedBuildings[0]?.id ?? 0 : 0;

    const [fx, fy] = findSpotNear(world, island, BUILDINGS.FIRE_STATION, hx + 3, hy);
    expect(world.placeBuilding(BUILDINGS.FIRE_STATION, fx, fy, 45).ok).toBe(true);

    world.triggerFire(houseId);
    expect(world.getActiveFires().length).toBe(1);

    let extinguishedTick = -1;
    for (let t = 0; t < FIRE_HAVOC_TICKS; t++) {
      world.stepTick();
      if (world.getActiveFires().length === 0) {
        extinguishedTick = t;
        break;
      }
    }

    expect(extinguishedTick).toBeGreaterThanOrEqual(0);
    expect(extinguishedTick).toBeLessThan(FIRE_HAVOC_TICKS);
    expect(world.buildings.get(houseId)?.buildingId).toBe(BUILDINGS.RESIDENTIAL);
    expect(world.econBuildings.get(houseId)?.onFire).toBe(false);
    expect(world.buildings.get(houseId)?.level).toBe(TIER.SAILORS);
  });

  it('Milestone 11: Untreated Plague reduces residents and collapses house; Doctor with Medical Herbs cures it', () => {
    const { gameData, mapData } = loadFixtures();
    const world = new SimWorld(1602, mapData, gameData);
    const island = mapData.islands[0];
    if (!island) return;

    const [wx, wy] = findSpotNear(world, island, BUILDINGS.WAREHOUSE, island.minX + 8, island.minY + 8);
    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, wx, wy, 45).ok).toBe(true);
    const inv = world.getSettlement(island.id)!;
    inv.add(RES.GOLD, 10000);
    inv.add(RES.BOARDS, 40);
    inv.add(RES.BRICKS, 40);
    inv.add(RES.TOOLS, 20);
    inv.add(RES.FOOD, 20);

    // Part A: Untreated Plague kills inhabitants & ruins house, and serializes cleanly mid-plague
    const [hx1, hy1] = findSpotNear(world, island, BUILDINGS.RESIDENTIAL, wx + 3, wy + 3);
    const h1Res = world.placeBuilding(BUILDINGS.RESIDENTIAL, hx1, hy1, 45);
    expect(h1Res.ok).toBe(true);
    const house1Id = h1Res.ok ? h1Res.diff.addedBuildings[0]!.id : 0;
    const eb1 = world.econBuildings.get(house1Id)!;
    eb1.inhabitants = 6;

    world.triggerPlague(house1Id);
    expect(world.getActivePlagues().length).toBe(1);
    expect(world.inspectBuilding(house1Id)?.plagued).toBe(true);

    // Step 200 ticks -> residents decline & Save/Load keeps plague state
    for (let t = 0; t < 200; t++) world.stepTick();
    expect(eb1.inhabitants).toBeLessThan(6);
    const snap = world.exportSnapshot('development');
    const copy: unknown = JSON.parse(JSON.stringify(snap));
    expect(isSaveGameSnapshot(copy)).toBe(true);
    if (!isSaveGameSnapshot(copy)) return;
    const restored = SimWorld.fromSnapshot(copy, mapData, gameData);
    expect(restored.getActivePlagues().length).toBe(1);

    // Finish untreated duration -> collapses into SETTLER_RUIN
    for (let t = 0; t < PLAGUE_HAVOC_TICKS - 190; t++) world.stepTick();
    expect(world.getActivePlagues().length).toBe(0);
    expect(world.buildings.get(house1Id)?.buildingId).toBe(BUILDINGS.SETTLER_RUIN);

    // Part B: Doctor requires MEDICAL_HERBS to cure plagued house
    const [hx2, hy2] = findSpotNear(world, island, BUILDINGS.RESIDENTIAL, wx + 6, wy + 3);
    const h2Res = world.placeBuilding(BUILDINGS.RESIDENTIAL, hx2, hy2, 45);
    expect(h2Res.ok).toBe(true);
    const house2Id = h2Res.ok ? h2Res.diff.addedBuildings[0]!.id : 0;

    const [dx, dy] = findSpotNear(world, island, BUILDINGS.DOCTOR, hx2 + 3, hy2);
    expect(world.placeBuilding(BUILDINGS.DOCTOR, dx, dy, 45).ok).toBe(true);

    world.triggerPlague(house2Id);
    expect(world.getActivePlagues().length).toBe(1);

    // Without medical herbs, Doctor waits
    for (let t = 0; t < 80; t++) world.stepTick();
    expect(world.getActivePlagues().length).toBe(1);

    // Provide MEDICAL_HERBS -> Doctor dispatches, consumes 1 herb, and cures plague before ruin
    inv.add(RES.MEDICAL_HERBS, 2);
    let curedTick = -1;
    for (let t = 0; t < 260; t++) {
      world.stepTick();
      if (world.getActivePlagues().length === 0) {
        curedTick = t;
        break;
      }
    }
    expect(curedTick).toBeGreaterThanOrEqual(0);
    expect(world.buildings.get(house2Id)?.buildingId).toBe(BUILDINGS.RESIDENTIAL);
    expect(world.econBuildings.get(house2Id)?.diseaseTicksRemaining).toBe(0);
    expect(world.inspectBuilding(house2Id)?.plagued).toBe(false);
    expect(inv.get(RES.MEDICAL_HERBS)).toBeLessThan(2);
  });
});
