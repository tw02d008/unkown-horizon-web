import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILDINGS, FACTIONS, RES, TIER } from '../src/shared/constants';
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
    throw new Error('Failed to load M13 fixtures');
  }
  return { gameData: gameRaw, mapData: mapRaw };
}

function findSpot(
  world: SimWorld,
  island: IslandInfo,
  buildingId: number,
  nx: number,
  ny: number,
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
      const d = Math.hypot(x - nx, y - ny);
      if (d < bestDist) {
        bestDist = d;
        best = [x, y];
      }
    }
  }
  if (!best) throw new Error(`No spot for ${buildingId}`);
  return best;
}

describe('Milestone 13 Tier 5 Aristocrats, Barracks & Ground Combat', () => {
  it('upgrades Merchant house to Tier 5 Aristocrats with School, Bath, Doctor & Confectionery', () => {
    const { gameData, mapData } = loadFixtures();
    const world = new SimWorld(1602, mapData, gameData);
    const island = mapData.islands[0]!;
    const [wx, wy] = findSpot(world, island, BUILDINGS.WAREHOUSE, island.minX + 12, island.minY + 12);
    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, wx, wy, 45).ok).toBe(true);
    const inv = world.getSettlement(island.id)!;
    inv.add(RES.GOLD, 20000);
    inv.add(RES.BOARDS, 60);
    inv.add(RES.BRICKS, 60);
    inv.add(RES.TOOLS, 40);
    inv.add(RES.FOOD, 40);

    const [hx, hy] = findSpot(world, island, BUILDINGS.RESIDENTIAL, wx + 4, wy + 2);
    const hRes = world.placeBuilding(BUILDINGS.RESIDENTIAL, hx, hy, 45);
    expect(hRes.ok).toBe(true);
    const houseId = hRes.ok ? hRes.diff.addedBuildings[0]!.id : 0;

    // Place civic coverage buildings needed for Aristocrats
    const [sx, sy] = findSpot(world, island, BUILDINGS.VILLAGE_SCHOOL, hx + 2, hy);
    expect(world.placeBuilding(BUILDINGS.VILLAGE_SCHOOL, sx, sy, 45).ok).toBe(true);
    const [bx, by] = findSpot(world, island, BUILDINGS.PUBLIC_BATH, hx - 2, hy);
    expect(world.placeBuilding(BUILDINGS.PUBLIC_BATH, bx, by, 45).ok).toBe(true);
    const [dx, dy] = findSpot(world, island, BUILDINGS.DOCTOR, hx, hy + 2);
    expect(world.placeBuilding(BUILDINGS.DOCTOR, dx, dy, 45).ok).toBe(true);
    const [px, py] = findSpot(world, island, BUILDINGS.PAVILION, hx, hy - 3);
    expect(world.placeBuilding(BUILDINGS.PAVILION, px, py, 45).ok).toBe(true);

    // Promote house to Tier 4 (MERCHANTS) and supply luxury confectionery + happiness for Aristocrats upgrade
    const eb = world.econBuildings.get(houseId)!;
    eb.instance.level = TIER.MERCHANTS;
    eb.inhabitants = 13;
    eb.happiness = 90;
    eb.storage.add(RES.FOOD, 5);
    eb.storage.add(RES.CONFECTIONERY, 5);
    eb.storage.add(RES.TEXTILE, 5);

    for (let t = 0; t < 200; t++) {
      world.stepTick();
      if (eb.instance.level === TIER.ARISTOCRATS) break;
    }
    expect(eb.instance.level).toBe(TIER.ARISTOCRATS);
    expect(world.getTierCounts()[TIER.ARISTOCRATS]).toBeGreaterThan(0);
  });

  it('recruits Swordsmen at Barracks, navigates land A*, fights melee duel, and persists Save/Load', () => {
    const { gameData, mapData } = loadFixtures();
    const world = new SimWorld(1602, mapData, gameData);
    const island = mapData.islands[0]!;
    const [wx, wy] = findSpot(world, island, BUILDINGS.WAREHOUSE, island.minX + 12, island.minY + 12);
    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, wx, wy, 45).ok).toBe(true);
    const inv = world.getSettlement(island.id)!;
    inv.add(RES.GOLD, 10000);
    inv.add(RES.BOARDS, 60);
    inv.add(RES.BRICKS, 60);
    inv.add(RES.TOOLS, 40);
    inv.add(RES.SWORD, 3);

    const [kx, ky] = findSpot(world, island, BUILDINGS.BARRACKS, wx + 4, wy + 2);
    const kRes = world.placeBuilding(BUILDINGS.BARRACKS, kx, ky, 45);
    expect(kRes.ok).toBe(true);
    if (!kRes.ok) return;
    const barracksId = kRes.diff.addedBuildings[0]!.id;

    // Recruit two player Swordsmen
    const s1 = world.recruitSoldier(barracksId);
    const s2 = world.recruitSoldier(barracksId);
    expect(s1.ok && s2.ok).toBe(true);
    if (!s1.ok || !s2.ok) return;
    expect(inv.get(RES.SWORD)).toBe(1);
    expect(world.getGroundUnitSummaries().length).toBe(2);

    // Move unit 1 via land A*
    const [destX, destY] = findSpot(world, island, BUILDINGS.TRAIL, kx + 6, ky);
    expect(world.moveGroundUnit(s1.unit.id, destX, destY)).toBe(true);
    for (let t = 0; t < 160 && s1.unit.state === 'MARCHING'; t++) {
      world.stepTick();
    }
    expect(Math.hypot(s1.unit.x - destX, s1.unit.y - destY)).toBeLessThan(1.5);

    // Verify Save/Load keeps GroundUnitEntity state cleanly
    const snap = world.exportSnapshot('development');
    const copy: unknown = JSON.parse(JSON.stringify(snap));
    expect(isSaveGameSnapshot(copy)).toBe(true);
    if (!isSaveGameSnapshot(copy)) return;
    const restored = SimWorld.fromSnapshot(copy, mapData, gameData);
    expect(restored.getGroundUnitSummaries().length).toBe(2);

    // Spawn an enemy AI soldier adjacent to s1 and declare war -> s1+s2 engage & defeat enemy soldier!
    const enemy = restored.recruitSoldier(barracksId);
    expect(enemy.ok).toBe(true);
    if (!enemy.ok) return;
    // Re-own spawned unit as AI_OPPONENT for duel verification cleanly via new world helper simulation:
    const aiSoldier = restored.groundUnits.get(enemy.unit.id)!;
    restored.groundUnits.set(
      aiSoldier.id,
      Object.assign(aiSoldier, { ownerId: FACTIONS.AI_OPPONENT }),
    );
    const rs1 = restored.groundUnits.get(s1.unit.id)!;
    aiSoldier.x = rs1.x + 1;
    aiSoldier.y = rs1.y;
    restored.diplomacy.setStance(FACTIONS.PLAYER, FACTIONS.AI_OPPONENT, 'war', 1);
    expect(restored.attackWithGroundUnit(rs1.id, aiSoldier.id)).toBe(true);

    for (let t = 0; t < 240 && restored.groundUnits.has(aiSoldier.id); t++) {
      restored.stepTick();
    }
    expect(restored.groundUnits.has(aiSoldier.id)).toBe(false);
    expect(restored.groundUnits.has(rs1.id)).toBe(true);
  });
});
