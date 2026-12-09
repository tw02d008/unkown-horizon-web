import { describe, expect, it } from 'vitest';
import { ACHIEVEMENTS, evaluateAchievements } from '../src/shared/achievements';
import { BUILDINGS, FACTIONS, GROUND_ID, RES, TIER, UNITS } from '../src/shared/constants';
import { BUILTIN_SCENARIO_ENTRIES, BUILTIN_SCENARIOS } from '../src/shared/customScenarios';
import { generateRandomMap } from '../src/shared/RandomMapGenerator';
import { ensureSyntheticBuildingDefs } from '../src/shared/syntheticBuildings';
import type { BuildingDef, GameData, MapData, MapTileTuple } from '../src/shared/types';
import { GroundUnitEntity } from '../src/sim/entities/GroundUnitEntity';
import { ShipEntity } from '../src/sim/entities/ShipEntity';
import { generateNatureObjects } from '../src/sim/world/NatureGenerator';
import { SimWorld } from '../src/sim/world/SimWorld';

function makeBuildingDef(id: number, key: string, opts: Partial<BuildingDef> = {}): BuildingDef {
  return {
    id,
    key,
    name: key,
    baseclass: opts.baseclass ?? 'production',
    radius: opts.radius ?? 0,
    cost: opts.cost ?? 0,
    costInactive: opts.costInactive ?? 0,
    sizeX: opts.sizeX ?? 2,
    sizeY: opts.sizeY ?? 2,
    inhabitants: opts.inhabitants ?? 0,
    tooltipText: opts.tooltipText ?? null,
    tier: opts.tier ?? 0,
    buildingCosts: opts.buildingCosts ?? { [RES.GOLD]: 50 },
    showStatusIcons: false,
    translucent: false,
    health: opts.health ?? 200,
    storage: opts.storage ?? { type: 'PositiveTotalNumSlotsStorage', limit: 10, slotNum: 4 },
    productionLines: opts.productionLines ?? [],
    collectors: opts.collectors ?? {},
    fieldBuilder: null,
    depositResources: {},
    actionsets: opts.actionsets ?? { 0: [{ setId: 'as_test', weight: 1 }] },
  };
}

function createRoadmapFixtures(): { gameData: GameData; mapData: MapData } {
  const tiles: MapTileTuple[] = [];
  for (let y = 0; y < 48; y++) {
    for (let x = 0; x < 48; x++) {
      const inIsl0 = x >= 4 && x <= 19 && y >= 4 && y <= 19;
      const inIsl1 = x >= 28 && x <= 43 && y >= 28 && y <= 43;
      if (inIsl0) {
        const edge = x === 4 || x === 19 || y === 4 || y === 19;
        tiles.push([x, y, edge ? GROUND_ID.BEACH_SHALLOW : GROUND_ID.GRASS, 'straight', 45, 0]);
      } else if (inIsl1) {
        const edge = x === 28 || x === 43 || y === 28 || y === 43;
        tiles.push([x, y, edge ? GROUND_ID.BEACH_SHALLOW : GROUND_ID.GRASS, 'straight', 45, 1]);
      } else {
        tiles.push([x, y, GROUND_ID.DEEP_WATER, 'straight', 45, -1]);
      }
    }
  }

  const mapData: MapData = {
    id: 'roadmap-two-island-test',
    name: 'Roadmap Two Island Test',
    properties: {},
    bounds: { minX: 0, maxX: 47, minY: 0, maxY: 47, width: 48, height: 48 },
    islands: [
      { id: 0, minX: 4, maxX: 19, minY: 4, maxY: 19, tileCount: 256 },
      { id: 1, minX: 28, maxX: 43, minY: 28, maxY: 43, tileCount: 256 },
    ],
    tiles,
  };

  const gameData: GameData = {
    version: '1.0',
    resources: {
      [RES.GOLD]: { id: RES.GOLD, name: 'Gold', value: 1, tradeable: false, shownInInventory: true },
      [RES.BOARDS]: { id: RES.BOARDS, name: 'Boards', value: 2, tradeable: true, shownInInventory: true },
      [RES.FOOD]: { id: RES.FOOD, name: 'Food', value: 2, tradeable: true, shownInInventory: true },
      [RES.BRICKS]: { id: RES.BRICKS, name: 'Bricks', value: 4, tradeable: true, shownInInventory: true },
      [RES.TOOLS]: { id: RES.TOOLS, name: 'Tools', value: 6, tradeable: true, shownInInventory: true },
      [RES.SWORD]: { id: RES.SWORD, name: 'Sword', value: 12, tradeable: true, shownInInventory: true },
      [RES.CANNON]: { id: RES.CANNON, name: 'Cannon', value: 25, tradeable: true, shownInInventory: true },
    },
    tiers: [
      { level: 0, name: 'Sailors', taxIncome: 2, inhabitantsMax: 4 },
      { level: 1, name: 'Pioneers', taxIncome: 4, inhabitantsMax: 8 },
      { level: 2, name: 'Settlers', taxIncome: 6, inhabitantsMax: 12 },
      { level: 3, name: 'Citizens', taxIncome: 8, inhabitantsMax: 16 },
      { level: 4, name: 'Merchants', taxIncome: 10, inhabitantsMax: 20 },
      { level: 5, name: 'Aristocrats', taxIncome: 14, inhabitantsMax: 24 },
    ],
    tileSets: {},
    tileSetIndex: {},
    buildMenuPerTier: [],
    buildMenuPerType: [],
    groundClasses: {
      [GROUND_ID.DEEP_WATER]: ['water'],
      [GROUND_ID.SHALLOW_WATER]: ['coastline', 'water'],
      [GROUND_ID.BEACH_SHALLOW]: ['coastline'],
      [GROUND_ID.GRASS]: ['constructible'],
    },
    relatedBuildings: [],
    balance: {
      values: {
        happiness_init_value: 75,
        happiness_inhabitants_increase_requirement: 70,
        happiness_level_up_requirement: 80,
        happiness_max_value: 100,
        happiness_min_value: 0,
      },
      startResources: {
        [RES.BOARDS]: 60,
        [RES.FOOD]: 40,
        [RES.TOOLS]: 40,
        [RES.BRICKS]: 60,
        [RES.SWORD]: 10,
        [RES.CANNON]: 10,
      },
      playerStartRes: { [RES.GOLD]: 5000 },
      storageBuildingCapacity: { [BUILDINGS.WAREHOUSE]: 60 },
    },
    buildings: {
      [BUILDINGS.WAREHOUSE]: makeBuildingDef(BUILDINGS.WAREHOUSE, 'Warehouse', {
        baseclass: 'storage',
        sizeX: 3,
        sizeY: 3,
        radius: 18,
        buildingCosts: { [RES.GOLD]: 500, [RES.BOARDS]: 4 },
      }),
      [BUILDINGS.RESIDENTIAL]: makeBuildingDef(BUILDINGS.RESIDENTIAL, 'Tent', {
        baseclass: 'residential',
        sizeX: 2,
        sizeY: 2,
        inhabitants: 4,
        buildingCosts: { [RES.GOLD]: 50, [RES.BOARDS]: 2 },
      }),
      [BUILDINGS.LUMBERJACK]: makeBuildingDef(BUILDINGS.LUMBERJACK, 'Lumberjack', {
        sizeX: 2,
        sizeY: 2,
        radius: 6,
        buildingCosts: { [RES.GOLD]: 100, [RES.BOARDS]: 2 },
      }),
      [BUILDINGS.TRAIL]: makeBuildingDef(BUILDINGS.TRAIL, 'Trail', {
        baseclass: 'road',
        sizeX: 1,
        sizeY: 1,
        buildingCosts: { [RES.GOLD]: 5 },
      }),
      [BUILDINGS.BOAT_BUILDER]: makeBuildingDef(BUILDINGS.BOAT_BUILDER, 'BoatBuilder', {
        sizeX: 3,
        sizeY: 3,
        buildingCosts: { [RES.GOLD]: 200, [RES.BOARDS]: 4 },
      }),
      [BUILDINGS.BARRACKS]: makeBuildingDef(BUILDINGS.BARRACKS, 'Barracks', {
        sizeX: 3,
        sizeY: 3,
        buildingCosts: { [RES.GOLD]: 500, [RES.BOARDS]: 4 },
      }),
      [BUILDINGS.WEAPONSMITH]: makeBuildingDef(BUILDINGS.WEAPONSMITH, 'Weaponsmith', {
        sizeX: 2,
        sizeY: 2,
        buildingCosts: { [RES.GOLD]: 300, [RES.BOARDS]: 2 },
      }),
      [BUILDINGS.TREE]: makeBuildingDef(BUILDINGS.TREE, 'Tree', {
        baseclass: 'nature',
        sizeX: 1,
        sizeY: 1,
      }),
      [BUILDINGS.MOUNTAIN]: makeBuildingDef(BUILDINGS.MOUNTAIN, 'Mountain', {
        baseclass: 'nature',
        sizeX: 3,
        sizeY: 3,
      }),
      [BUILDINGS.CLAY_DEPOSIT]: makeBuildingDef(BUILDINGS.CLAY_DEPOSIT, 'ClayDeposit', {
        baseclass: 'nature',
        sizeX: 2,
        sizeY: 2,
      }),
      [BUILDINGS.STONE_DEPOSIT]: makeBuildingDef(BUILDINGS.STONE_DEPOSIT, 'StoneDeposit', {
        baseclass: 'nature',
        sizeX: 2,
        sizeY: 2,
      }),
    },
    units: {
      [UNITS.HUKER_SHIP]: {
        id: UNITS.HUKER_SHIP,
        key: 'Huker',
        name: 'Huker',
        baseclass: 'ship',
        velocity: 12,
        health: 120,
        radius: 4,
        storage: { type: 'PositiveTotalNumSlotsStorage', limit: 30, slotNum: 4 },
        actionsets: { 0: [{ setId: 'as_huker', weight: 1 }] },
      },
      [UNITS.FRIGATE]: {
        id: UNITS.FRIGATE,
        key: 'Frigate',
        name: 'Frigate',
        baseclass: 'ship',
        velocity: 10,
        health: 220,
        radius: 5,
        storage: { type: 'PositiveTotalNumSlotsStorage', limit: 20, slotNum: 4 },
        actionsets: { 0: [{ setId: 'as_frigate', weight: 1 }] },
      },
      [UNITS.SWORDSMAN]: {
        id: UNITS.SWORDSMAN,
        key: 'swordsman',
        name: 'Swordsman',
        baseclass: 'units.fighting.GroundUnit',
        velocity: 10,
        health: 120,
        radius: 3,
        storage: null,
        actionsets: { 0: [{ setId: 'as_groundunit0', weight: 1 }] },
      },
    },
    actionSetIndex: {
      as_claywall: { idle: { 45: { frames: ['wall.png'], durationMs: 1000 } } },
      as_clinker_church0: { idle: { 45: { frames: ['church.png'], durationMs: 1000 } } },
      as_estate1: { idle: { 45: { frames: ['estate.png'], durationMs: 1000 } } },
      as_bath: { idle: { 45: { frames: ['bath.png'], durationMs: 1000 } } },
      as_groundunit0: { idle: { 45: { frames: ['soldier.png'], durationMs: 1000 } } },
      as_frigate: { idle: { 45: { frames: ['frigate.png'], durationMs: 1000 } } },
    },
  };

  ensureSyntheticBuildingDefs(gameData);
  return { gameData, mapData };
}

describe('Paket 2: Random Map Generator & Built-in Story Scenarios', () => {
  it('generates requested island count and scales deposits with resource richness', () => {
    const { gameData } = createRoadmapFixtures();
    const scarceMap = generateRandomMap({ seed: 4242, size: 'medium', islandCount: 4, richness: 'scarce' });
    const richMap = generateRandomMap({ seed: 4242, size: 'medium', islandCount: 4, richness: 'rich' });

    expect(scarceMap.islands.length).toBeGreaterThanOrEqual(3);
    expect(scarceMap.properties['resource_richness']).toBe('scarce');
    expect(richMap.properties['resource_richness']).toBe('rich');

    const scarceNature = generateNatureObjects(scarceMap, gameData, 4242);
    const richNature = generateNatureObjects(richMap, gameData, 4242);
    const countDeposits = (objs: typeof scarceNature) =>
      objs.filter(
        (o) =>
          o.buildingId === BUILDINGS.MOUNTAIN ||
          o.buildingId === BUILDINGS.CLAY_DEPOSIT ||
          o.buildingId === BUILDINGS.STONE_DEPOSIT,
      ).length;

    expect(countDeposits(richNature)).toBeGreaterThan(countDeposits(scarceNature));
  });

  it('registers all 3 built-in story scenarios and evaluates custom scenario conditions', () => {
    expect(BUILTIN_SCENARIO_ENTRIES.length).toBe(3);
    for (const entry of BUILTIN_SCENARIO_ENTRIES) {
      expect(BUILTIN_SCENARIOS[entry.id]).toBeDefined();
    }

    const { gameData, mapData } = createRoadmapFixtures();
    const world = new SimWorld(101, mapData, gameData, true, BUILTIN_SCENARIOS['custom-cathedral-race'] ?? null, false);
    world.wallet.gold = 5000;

    // Place Warehouse & Monument on island 0 and advance Monument to Phase IV (level 3)
    const wh = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45);
    expect(wh.ok).toBe(true);
    const inv = world.settlements.get(0);
    expect(inv).toBeDefined();
    inv!.add(RES.BOARDS, 60);
    inv!.add(RES.BRICKS, 60);
    inv!.add(RES.TOOLS, 40);

    const mon = world.placeBuilding(BUILDINGS.MONUMENT, 9, 9, 45);
    expect(mon.ok).toBe(true);
    const monInst = [...world.buildings.values()].find((b) => b.buildingId === BUILDINGS.MONUMENT);
    expect(monInst).toBeDefined();
    monInst!.level = 3;

    // Step enough ticks to trigger scenario evaluation (every 16 ticks)
    for (let i = 0; i < 32; i++) world.stepTick();
    const progress = world.getScenarioProgress();
    expect(progress.status).toBe('won');
  });
});

describe('Paket 3: Endgame Military Units, Pirate Bounties & Amphibious Operations', () => {
  it('supports Ship of the Line (380 HP, 8 cap) and Siege Cannon (bonus building damage)', () => {
    const lineShip = new ShipEntity(1, 'Linienschiff #1', 2, 2, FACTIONS.PLAYER, UNITS.SHIP_OF_THE_LINE);
    expect(lineShip.maxHp).toBe(380);
    expect(lineShip.troopCapacity).toBe(8);

    const siege = new GroundUnitEntity(2, 'Belagerungskanone #1', 10, 10, FACTIONS.PLAYER, UNITS.SIEGE_CANNON);
    expect(siege.maxHp).toBe(110);
    expect(siege.attackRange).toBeGreaterThanOrEqual(7);
    expect(siege.buildingDamage).toBeGreaterThan(siege.attackDamage * 2);
  });

  it('recruits Siege Cannons at Barracks, builds Ship of the Line, and awards Pirate Bounties', () => {
    const { gameData, mapData } = createRoadmapFixtures();
    const world = new SimWorld(202, mapData, gameData, false, null, false, {
      matchSettings: {
        aiCount: 1,
        enablePirates: true,
        enableDisasters: false,
        startResources: 'abundant',
      },
    });
    // Ensure player warehouse & generous resources
    world.wallet.gold = 10000;
    const wh = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45);
    expect(wh.ok).toBe(true);
    const inv = world.settlements.get(0)!;
    inv.add(RES.BOARDS, 60);
    inv.add(RES.BRICKS, 40);
    inv.add(RES.TOOLS, 30);
    inv.add(RES.SWORD, 20);
    inv.add(RES.CANNON, 20);

    // Find a clear interior spot for Barracks and a clear coast spot for BoatBuilder
    let brkPlaced = false;
    for (let y = 6; y <= 15 && !brkPlaced; y++) {
      for (let x = 6; x <= 15 && !brkPlaced; x++) {
        const res = world.placeBuilding(BUILDINGS.BARRACKS, x, y, 45);
        if (res.ok) brkPlaced = true;
      }
    }
    expect(brkPlaced).toBe(true);
    const barracksInst = [...world.buildings.values()].find((b) => b.buildingId === BUILDINGS.BARRACKS)!;
    const rec = world.recruitSoldier(barracksInst.id, UNITS.SIEGE_CANNON);
    expect(rec.ok).toBe(true);
    const siegeUnit = [...world.groundUnits.values()].find((u) => u.unitTypeId === UNITS.SIEGE_CANNON);
    expect(siegeUnit).toBeDefined();

    let bbPlaced = false;
    for (let y = 4; y <= 16 && !bbPlaced; y++) {
      for (let x = 4; x <= 16 && !bbPlaced; x++) {
        const res = world.placeBuilding(BUILDINGS.BOAT_BUILDER, x, y, 45);
        if (res.ok) bbPlaced = true;
      }
    }
    expect(bbPlaced).toBe(true);
    const bbInst = [...world.buildings.values()].find((b) => b.buildingId === BUILDINGS.BOAT_BUILDER)!;
    const shipRes = world.buildShip(bbInst.id, UNITS.SHIP_OF_THE_LINE);
    expect(shipRes.ok).toBe(true);
    const lineShip = [...world.ships.values()].find((s) => s.unitTypeId === UNITS.SHIP_OF_THE_LINE);
    expect(lineShip).toBeDefined();
    expect(lineShip!.maxHp).toBe(380);

    // Pirate Bounty check: put a weak pirate ship right next to our Ship of the Line and let combat sink it
    const pirate = new ShipEntity(99999, 'Piraten-Brigg', lineShip!.x + 2, lineShip!.y, FACTIONS.PIRATES, UNITS.FRIGATE);
    pirate.hp = 10;
    world.ships.set(pirate.id, pirate);

    const goldBefore = world.wallet.gold;
    const repBefore = world.diplomacy.getReputation(FACTIONS.PLAYER, FACTIONS.AI_OPPONENT);
    for (let i = 0; i < 40; i++) {
      world.stepTick();
      if (!world.ships.has(pirate.id)) break;
    }
    expect(world.ships.has(pirate.id)).toBe(false);
    expect(world.wallet.gold).toBeGreaterThanOrEqual(goldBefore + 200);
    expect(world.getEconomyStats().piratesSunk ?? 0).toBeGreaterThanOrEqual(1);
    expect(world.diplomacy.getReputation(FACTIONS.PLAYER, FACTIONS.AI_OPPONENT)).toBeGreaterThanOrEqual(repBefore + 8);
  });
});

describe('Paket 4: Building Move, Economy History, Save Persistence & Achievements', () => {
  it('moves player buildings on same island, updates footprint, charges 25 G, and rejects Warehouse moves', () => {
    const { gameData, mapData } = createRoadmapFixtures();
    const world = new SimWorld(303, mapData, gameData, true, null, false);
    world.wallet.gold = 2000;

    const wh = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45);
    expect(wh.ok).toBe(true);
    const whInst = [...world.buildings.values()].find((b) => b.buildingId === BUILDINGS.WAREHOUSE)!;

    // Warehouse cannot be moved
    const badMove = world.moveBuilding(whInst.id, 4, 12, 45);
    expect(badMove.ok).toBe(false);

    // Place a Lumberjack and move it to a new tile on the same island
    const inv = world.settlements.get(0)!;
    inv.add(RES.BOARDS, 20);
    const lj = world.placeBuilding(BUILDINGS.LUMBERJACK, 9, 9, 45);
    expect(lj.ok).toBe(true);
    const ljInst = [...world.buildings.values()].find((b) => b.buildingId === BUILDINGS.LUMBERJACK)!;
    const goldBefore = world.wallet.gold;

    const moved = world.moveBuilding(ljInst.id, 13, 13, 135);
    expect(moved.ok).toBe(true);
    expect(world.wallet.gold).toBe(goldBefore - 25);
    expect(world.grid.getBuildingIdAt(9, 9)).toBe(0);
    expect(world.grid.getBuildingIdAt(13, 13)).toBe(ljInst.id);
    expect(world.buildings.get(ljInst.id)?.rotation).toBe(135);
  });

  it('records statsHistory over time and preserves it through Save/Load snapshots', () => {
    const { gameData, mapData } = createRoadmapFixtures();
    const world = new SimWorld(404, mapData, gameData, false, null, false);
    expect(world.statsHistory.length).toBeGreaterThanOrEqual(1);

    for (let i = 0; i < 485; i++) world.stepTick();
    expect(world.statsHistory.length).toBeGreaterThanOrEqual(2);
    expect(world.getEconomyStats().history?.length).toBeGreaterThanOrEqual(2);

    const snap = world.exportSnapshot('roadmap-two-island-test');
    expect(snap.statsHistory?.length).toBeGreaterThanOrEqual(2);

    const restored = SimWorld.fromSnapshot(snap, mapData, gameData);
    expect(restored.statsHistory.length).toBe(snap.statsHistory?.length);
    expect(restored.getEconomyStats().history?.length).toBe(snap.statsHistory?.length);
  });

  it('evaluates all 10 achievements and unlocks only newly satisfied ones', () => {
    expect(ACHIEVEMENTS.length).toBe(10);
    const unlocked = new Set<string>();

    const first = evaluateAchievements(
      {
        islandsOwned: 1,
        inhabitants: 12,
        gold: 2000,
        highestTier: TIER.SAILORS,
        piratesSunk: 0,
        completedQuests: 0,
        hasCompletedMonument: false,
        hasShipOfTheLine: false,
        hasAlliance: false,
        wallCount: 0,
        warshipCount: 0,
      },
      unlocked,
    );
    expect(first.map((a) => a.id)).toEqual(['first_colony']);

    const second = evaluateAchievements(
      {
        islandsOwned: 3,
        inhabitants: 60,
        gold: 12000,
        highestTier: TIER.CITIZENS,
        piratesSunk: 2,
        completedQuests: 3,
        hasCompletedMonument: true,
        hasShipOfTheLine: true,
        hasAlliance: true,
        wallCount: 6,
        warshipCount: 3,
      },
      unlocked,
    );
    expect(second.length).toBe(9);
    expect(unlocked.size).toBe(10);
  });

  it('renames islands and player warehouses, syncs names, and persists through Save/Load', () => {
    const { gameData, mapData } = createRoadmapFixtures();
    const world = new SimWorld(505, mapData, gameData, true, null, false);
    world.wallet.gold = 3000;

    // Name island 0 before settling — new Kontor should automatically adopt the custom name
    const r0 = world.renameIsland(0, '  Neuhafen   ');
    expect(r0).toEqual({ ok: true, name: 'Neuhafen' });

    const wh = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45);
    expect(wh.ok).toBe(true);
    const whInfo = world.getWarehouseSummaries()[0]!;
    expect(whInfo.name).toBe('Neuhafen');

    // Rename Kontor -> updates both warehouse and islandNames
    const r1 = world.renameWarehouse(whInfo.id, 'Königshafen');
    expect(r1).toEqual({ ok: true, name: 'Königshafen' });
    expect(world.getWarehouseSummaries()[0]!.name).toBe('Königshafen');
    expect(world.getIslandNamesSnapshot()[0]).toBe('Königshafen');
    expect(world.inspectBuilding(whInfo.id)?.warehouseName).toBe('Königshafen');

    // Reject empty names
    expect(world.renameWarehouse(whInfo.id, '   ').ok).toBe(false);

    // Save/Load preserves custom names
    const snap = world.exportSnapshot('roadmap-two-island-test');
    const restored = SimWorld.fromSnapshot(snap, mapData, gameData);
    expect(restored.getWarehouseSummaries()[0]!.name).toBe('Königshafen');
    expect(restored.getIslandNamesSnapshot()[0]).toBe('Königshafen');
  });
});
