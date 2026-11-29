import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILDINGS, RES, TIER } from '../src/shared/constants';
import { isGameData, isMapData } from '../src/shared/guards';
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

function findSpotNear(
  world: SimWorld,
  island: IslandInfo,
  buildingId: number,
  nearX: number,
  nearY: number,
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
      const d = Math.hypot(x - nearX, y - nearY);
      if (d < bestDist) {
        bestDist = d;
        best = [x, y];
      }
    }
  }
  if (!best) throw new Error(`No valid spot for building ${buildingId}`);
  return best;
}

function findAdjacentRoadCandidate(world: SimWorld, b: { x: number; y: number; sizeX: number; sizeY: number }): [number, number] | null {
  for (let x = b.x; x < b.x + b.sizeX; x++) {
    for (const y of [b.y - 1, b.y + b.sizeY]) {
      if (world.grid.isRoad(x, y)) return [x, y];
      if (validateBuildingPlacement(world.grid, world.gameData, world.buildings, world.getSnapshotResources(), world.settledIslands, 1, BUILDINGS.TRAIL, x, y, 45, true).valid) {
        return [x, y];
      }
    }
  }
  for (let y = b.y; y < b.y + b.sizeY; y++) {
    for (const x of [b.x - 1, b.x + b.sizeX]) {
      if (world.grid.isRoad(x, y)) return [x, y];
      if (validateBuildingPlacement(world.grid, world.gameData, world.buildings, world.getSnapshotResources(), world.settledIslands, 1, BUILDINGS.TRAIL, x, y, 45, true).valid) {
        return [x, y];
      }
    }
  }
  return null;
}

function connectBuildings(world: SimWorld, aId: number, bId: number): void {
  const a = world.buildings.get(aId);
  const b = world.buildings.get(bId);
  if (!a || !b) return;
  const pA = findAdjacentRoadCandidate(world, a);
  const pB = findAdjacentRoadCandidate(world, b);
  if (pA && pB) {
    if (!world.placeRoadLine(pA[0], pA[1], pB[0], pB[1], true).ok) {
      world.placeRoadLine(pA[0], pA[1], pB[0], pB[1], false);
    }
  }
}

describe('Milestone 6 Full Tech-Tree & Settler/Citizen/Merchant Tiers', () => {
  it('validates deposit buildings and advances Brickyard, Farm->Weaver, and residential Tiers 0..4', () => {
    const { gameData, mapData } = loadFixtures();
    const world = new SimWorld(1602, mapData, gameData);
    const island = mapData.islands[0];
    expect(island).toBeDefined();
    if (!island) return;

    // 1. Place Kontor + Lagerzelt so settlement covers clay deposit & inland space
    const [wx, wy] = findSpotNear(world, island, BUILDINGS.WAREHOUSE, island.minX + 10, island.minY + 10);
    const whRes = world.placeBuilding(BUILDINGS.WAREHOUSE, wx, wy, 45);
    expect(whRes.ok).toBe(true);
    const whId = whRes.ok ? whRes.diff.addedBuildings[0]?.id ?? 0 : 0;

    // Seed generous boards/tools/food/gold to test multi-stage chains cleanly
    const inv = world.getSettlement(island.id);
    expect(inv).toBeDefined();
    if (!inv) return;
    inv.add(RES.GOLD, 25000);
    inv.add(RES.BOARDS, 80);
    inv.add(RES.TOOLS, 40);
    inv.add(RES.FOOD, 30);

    // Locate clay deposit on this island and expand settlement radius if needed
    const clayDeposit = [...world.buildings.values()].find(
      (b) => b.buildingId === BUILDINGS.CLAY_DEPOSIT && world.grid.getIslandId(b.x, b.y) === island.id,
    );
    expect(clayDeposit).toBeDefined();
    if (clayDeposit) {
      // Reject off-deposit Clay Pit placement
      const [badX, badY] = findSpotNear(world, island, BUILDINGS.RESIDENTIAL, wx, wy);
      const badCheck = world.placeBuilding(BUILDINGS.CLAY_PIT, badX, badY, 45);
      expect(badCheck.ok).toBe(false);
      if (!badCheck.ok) expect(badCheck.reason).toBe('NO_DEPOSIT');

      // Ensure settlement covers the clay deposit via Storage Tent nearby
      if (world.grid.getSettlementOwner(clayDeposit.x, clayDeposit.y) !== 1) {
        const [sx, sy] = findSpotNear(world, island, BUILDINGS.STORAGE, clayDeposit.x, clayDeposit.y);
        const stRes = world.placeBuilding(BUILDINGS.STORAGE, sx, sy, 45);
        expect(stRes.ok).toBe(true);
      }

      // Place Clay Pit ON the clay deposit + Brickyard beside Warehouse + connect by road
      const pitRes = world.placeBuilding(BUILDINGS.CLAY_PIT, clayDeposit.x, clayDeposit.y, 45);
      expect(pitRes.ok).toBe(true);
      const pitId = pitRes.ok ? pitRes.diff.addedBuildings[0]?.id ?? 0 : 0;
      const [bx, by] = findSpotNear(world, island, BUILDINGS.BRICKYARD, wx + 4, wy + 2);
      const brickRes = world.placeBuilding(BUILDINGS.BRICKYARD, bx, by, 45);
      expect(brickRes.ok).toBe(true);
      const brickId = brickRes.ok ? brickRes.diff.addedBuildings[0]?.id ?? 0 : 0;
      connectBuildings(world, pitId, whId);
      connectBuildings(world, brickId, whId);
    }

    // 2. Place Residential house + all tier services + road to Kontor
    const [rx, ry] = findSpotNear(world, island, BUILDINGS.RESIDENTIAL, wx + 2, wy + 4);
    const houseRes = world.placeBuilding(BUILDINGS.RESIDENTIAL, rx, ry, 45);
    expect(houseRes.ok).toBe(true);
    const houseId = houseRes.ok ? houseRes.diff.addedBuildings[0]?.id ?? 0 : 0;
    connectBuildings(world, houseId, whId);

    const [px, py] = findSpotNear(world, island, BUILDINGS.PAVILION, rx + 2, ry);
    expect(world.placeBuilding(BUILDINGS.PAVILION, px, py, 45).ok).toBe(true);

    // 3. Build Farm + Pasture + Weaver to test multi-stage agricultural textiles
    const [fx, fy] = findSpotNear(world, island, BUILDINGS.FARM, wx + 6, wy + 6);
    const farmRes = world.placeBuilding(BUILDINGS.FARM, fx, fy, 45);
    expect(farmRes.ok).toBe(true);
    const farmId = farmRes.ok ? farmRes.diff.addedBuildings[0]?.id ?? 0 : 0;
    const [pax, pay] = findSpotNear(world, island, BUILDINGS.PASTURE, fx + 3, fy);
    expect(world.placeBuilding(BUILDINGS.PASTURE, pax, pay, 45).ok).toBe(true);
    const [wvx, wvy] = findSpotNear(world, island, BUILDINGS.WEAVER, fx - 3, fy);
    const weaverRes = world.placeBuilding(BUILDINGS.WEAVER, wvx, wvy, 45);
    expect(weaverRes.ok).toBe(true);
    const weaverId = weaverRes.ok ? weaverRes.diff.addedBuildings[0]?.id ?? 0 : 0;
    connectBuildings(world, farmId, whId);
    connectBuildings(world, weaverId, whId);

    // Step ~2400 ticks (~150s sim time): Brickyard produces bricks, Farm+Weaver produce textiles, house upgrades Sailors->Pioneers
    for (let t = 0; t < 2400; t++) {
      world.stepTick();
    }

    expect(inv.get(RES.BRICKS)).toBeGreaterThanOrEqual(4);
    expect(world.buildings.get(houseId)?.level).toBeGreaterThanOrEqual(TIER.PIONEERS);

    // Unlock Pioneers/Settlers/Citizens/Merchants infrastructure
    const [scx, scy] = findSpotNear(world, island, BUILDINGS.VILLAGE_SCHOOL, rx, ry + 3);
    expect(world.placeBuilding(BUILDINGS.VILLAGE_SCHOOL, scx, scy, 45).ok).toBe(true);
    const [spX, spY] = findSpotNear(world, island, BUILDINGS.SALT_PONDS, wx + 5, wy);
    expect(world.placeBuilding(BUILDINGS.SALT_PONDS, spX, spY, 45).ok).toBe(true);
    const [pbx, pby] = findSpotNear(world, island, BUILDINGS.PUBLIC_BATH, rx - 3, ry);
    expect(world.placeBuilding(BUILDINGS.PUBLIC_BATH, pbx, pby, 45).ok).toBe(true);

    // Provide some settled luxury goods produced/imported so Tavern & high-tier upgrade complete quickly
    inv.add(RES.SALT, 10);
    inv.add(RES.TOBACCO_PRODUCTS, 10);
    inv.add(RES.CONDIMENTS, 10);
    inv.add(RES.CONFECTIONERY, 10);
    inv.add(RES.BRICKS, 12);

    for (let t = 0; t < 2600; t++) {
      world.stepTick();
    }

    const finalHouse = world.buildings.get(houseId);
    expect(finalHouse).toBeDefined();
    expect(finalHouse?.level).toBe(TIER.MERCHANTS);
    const tiers = world.getTierCounts();
    expect((tiers[TIER.MERCHANTS] ?? 0)).toBeGreaterThan(0);
  });
});
