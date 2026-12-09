import { describe, expect, it } from 'vitest';
import { BUILDINGS, FACTIONS, GROUND_ID, RES, TIER, UNITS } from '../src/shared/constants';
import { FogOfWarGrid } from '../src/shared/fogOfWar';
import { getBuildingUpgradeSpec, getRequiredBuildingTier } from '../src/shared/progression';
import type { BuildingDef, GameData, MapData, MapTileTuple } from '../src/shared/types';
import { defaultMaxHpForBuilding } from '../src/sim/combat/CombatManager';
import { GroundUnitEntity } from '../src/sim/entities/GroundUnitEntity';
import { ShipEntity } from '../src/sim/entities/ShipEntity';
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

function createTwoIslandFixtures(): { gameData: GameData; mapData: MapData } {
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
    id: 'two-island-expansion-test',
    name: 'Two Island Test',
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
      [RES.TEXTILE]: { id: RES.TEXTILE, name: 'Textile', value: 5, tradeable: true, shownInInventory: true },
      [RES.LIQUOR]: { id: RES.LIQUOR, name: 'Liquor', value: 6, tradeable: true, shownInInventory: true },
      [RES.SWORD]: { id: RES.SWORD, name: 'Sword', value: 12, tradeable: true, shownInInventory: true },
      [RES.WOOL]: { id: RES.WOOL, name: 'Wool', value: 3, tradeable: true, shownInInventory: true },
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
        [RES.TEXTILE]: 30,
        [RES.LIQUOR]: 30,
        [RES.SWORD]: 10,
      },
      playerStartRes: { [RES.GOLD]: 25000 },
      storageBuildingCapacity: {},
    },
    buildings: {
      [BUILDINGS.WAREHOUSE]: makeBuildingDef(BUILDINGS.WAREHOUSE, 'warehouse', {
        sizeX: 3,
        sizeY: 3,
        radius: 16,
        buildingCosts: { [RES.GOLD]: 500 },
      }),
      [BUILDINGS.TRAIL]: makeBuildingDef(BUILDINGS.TRAIL, 'trail', {
        sizeX: 1,
        sizeY: 1,
        baseclass: 'path.Road',
        buildingCosts: { [RES.GOLD]: 5 },
      }),
      [BUILDINGS.RESIDENTIAL]: makeBuildingDef(BUILDINGS.RESIDENTIAL, 'residential', {
        sizeX: 2,
        sizeY: 2,
        radius: 14,
        inhabitants: 2,
        buildingCosts: { [RES.GOLD]: 50, [RES.BOARDS]: 2 },
        actionsets: {
          0: [{ setId: 'as_tent', weight: 1 }],
          1: [{ setId: 'as_pioneer', weight: 1 }],
        },
      }),
      [BUILDINGS.WEAVER]: makeBuildingDef(BUILDINGS.WEAVER, 'weaver', {
        sizeX: 2,
        sizeY: 2,
        cost: 5,
        costInactive: 1,
        buildingCosts: { [RES.GOLD]: 100, [RES.BOARDS]: 2 },
        storage: { type: 'SlotsStorage', slotSizes: { [RES.WOOL]: 6, [RES.TEXTILE]: 6 } },
        productionLines: [
          { id: 'weave', time: 15, consumes: [[RES.WOOL, -1]], produces: [[RES.TEXTILE, 1]] },
        ],
      }),
      [BUILDINGS.BARRACKS]: makeBuildingDef(BUILDINGS.BARRACKS, 'barracks', {
        sizeX: 2,
        sizeY: 2,
        cost: 15,
        buildingCosts: { [RES.GOLD]: 200, [RES.BOARDS]: 4 },
      }),
    },
    units: {
      [UNITS.HUKER_SHIP]: {
        id: UNITS.HUKER_SHIP,
        key: 'huker_ship',
        name: 'Huker',
        baseclass: 'ship',
        radius: 5,
        velocity: 12,
        health: 150,
        storage: null,
        actionsets: { 0: [{ setId: 'as_huker', weight: 1 }] },
      },
      [UNITS.FRIGATE]: {
        id: UNITS.FRIGATE,
        key: 'frigate',
        name: 'Frigate',
        baseclass: 'ship',
        radius: 5,
        velocity: 14,
        health: 200,
        storage: null,
        actionsets: { 0: [{ setId: 'as_frigate', weight: 1 }] },
      },
      [UNITS.SWORDSMAN]: {
        id: UNITS.SWORDSMAN,
        key: 'swordsman',
        name: 'Swordsman',
        baseclass: 'units.fighting.GroundUnit',
        radius: 3,
        velocity: 10,
        health: 120,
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
    },
  };

  return { gameData, mapData };
}

describe('Anno/UH 5-Feature Expansion', () => {
  it('1) Direct ship trading works at Free Trader & peaceful AI warehouse and rejects war/distant partners', () => {
    const { gameData, mapData } = createTwoIslandFixtures();
    const world = new SimWorld(101, mapData, gameData, false, null, false, {
      difficulty: 'normal',
      enableConstructionSites: false,
      matchSettings: { aiCount: 1, enablePirates: false, enableDisasters: false, startResources: 'standard', enableFogOfWar: false },
    });

    const playerShip = [...world.ships.values()].find((s) => s.ownerId === FACTIONS.PLAYER)!;
    const traderShip = [...world.ships.values()].find((s) => s.ownerId === FACTIONS.FREE_TRADER)!;
    expect(playerShip).toBeDefined();
    expect(traderShip).toBeDefined();

    // Move player ship next to Free Trader
    playerShip.x = traderShip.x + 2;
    playerShip.y = traderShip.y;
    const summaryNear = world.getShipSummaries().find((s) => s.id === playerShip.id)!;
    expect(summaryNear.nearTradePartner?.kind).toBe('trader');

    const goldBefore = world.wallet.gold;
    const buyRes = world.tradeShipWithPartner(
      playerShip.id,
      'trader',
      traderShip.id,
      RES.BOARDS,
      4,
    );
    expect(buyRes.ok).toBe(true);
    expect(playerShip.getCargo(RES.BOARDS)).toBe(4);
    expect(world.wallet.gold).toBeLessThan(goldBefore);

    const sellAll = world.tradeShipWithPartner(playerShip.id, 'trader', traderShip.id, 0, -999);
    expect(sellAll.ok).toBe(true);
    expect(playerShip.getTotalCargo()).toBe(0);

    // Move far away -> rejected
    playerShip.x = 46;
    playerShip.y = 46;
    const tooFar = world.tradeShipWithPartner(playerShip.id, 'trader', traderShip.id, RES.BOARDS, 1);
    expect(tooFar.ok).toBe(false);

    // Place AI warehouse on island 1 and test war rejection
    const aiWhRes = world.placeBuildingForOwner(FACTIONS.AI_OPPONENT, BUILDINGS.WAREHOUSE, 28, 30, 45);
    expect(aiWhRes.ok).toBe(true);
    const aiWh = [...world.warehouses.values()].find((w) => w.ownerId === FACTIONS.AI_OPPONENT)!;
    playerShip.x = aiWh.x - 2;
    playerShip.y = aiWh.y;
    world.setDiplomacyAction(FACTIONS.AI_OPPONENT, 'war');
    const warTrade = world.tradeShipWithPartner(playerShip.id, 'ai', aiWh.id, RES.BOARDS, 1);
    expect(warTrade.ok).toBe(false);
  });

  it('2) Floating building status badges detect no_road, paused, upgrade_ready, and fire', () => {
    const { gameData, mapData } = createTwoIslandFixtures();
    const world = new SimWorld(102, mapData, gameData, false, null, false, {
      difficulty: 'normal',
      enableConstructionSites: false,
      matchSettings: { aiCount: 0, enablePirates: false, enableDisasters: false, startResources: 'standard', enableFogOfWar: false },
    });

    const wh = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45);
    expect(wh.ok).toBe(true);

    const weaverRes = world.placeBuilding(BUILDINGS.WEAVER, 10, 10, 45);
    expect(weaverRes.ok).toBe(true);
    const weaverId = weaverRes.ok ? weaverRes.diff.addedBuildings[0]!.id : 0;

    // Weaver without adjacent road -> 'no_road'
    let badges = world.getBuildingStatusBadges();
    expect(badges.find((b) => b.buildingId === weaverId)?.kind).toBe('no_road');

    // Pause weaver -> 'paused'
    world.toggleBuildingPause(weaverId);
    badges = world.getBuildingStatusBadges();
    expect(badges.find((b) => b.buildingId === weaverId)?.kind).toBe('paused');

    // Trigger fire on weaver -> 'fire' takes top priority
    world.triggerFire(weaverId);
    badges = world.getBuildingStatusBadges();
    expect(badges.find((b) => b.buildingId === weaverId)?.kind).toBe('fire');

    // Residential house with road & >= 80 happiness -> 'upgrade_ready'
    const road = world.placeBuilding(BUILDINGS.TRAIL, 8, 12, 45);
    expect(road.ok).toBe(true);
    const houseRes = world.placeBuilding(BUILDINGS.RESIDENTIAL, 9, 12, 45);
    expect(houseRes.ok).toBe(true);
    const houseId = houseRes.ok ? houseRes.diff.addedBuildings[0]!.id : 0;
    const houseEb = world.econBuildings.get(houseId)!;
    houseEb.happiness = 90;
    badges = world.getBuildingStatusBadges();
    expect(badges.find((b) => b.buildingId === houseId)?.kind).toBe('upgrade_ready');
  });

  it('3) Fog of War reveals around player units/buildings and persists across Save/Load', () => {
    const { gameData, mapData } = createTwoIslandFixtures();
    const fog = new FogOfWarGrid(mapData.bounds, true);
    expect(fog.isExplored(35, 35)).toBe(false);
    const delta1 = fog.revealCircle(10, 10, 6);
    expect(delta1.length).toBeGreaterThan(0);
    expect(fog.isExplored(10, 10)).toBe(true);
    expect(fog.revealCircle(10, 10, 6).length).toBe(0); // idempotent delta

    const world = new SimWorld(103, mapData, gameData, false, null, false, {
      difficulty: 'normal',
      enableConstructionSites: false,
      matchSettings: { aiCount: 0, enablePirates: false, enableDisasters: false, startResources: 'standard', enableFogOfWar: true },
    });
    expect(world.fog.enabled).toBe(true);
    const ship = [...world.ships.values()].find((s) => s.ownerId === FACTIONS.PLAYER)!;
    expect(world.fog.isExplored(ship.x, ship.y)).toBe(true);
    expect(world.fog.isExplored(40, 40)).toBe(false);

    // Move ship near island 1 and step ticks so vision reveals
    ship.x = 34;
    ship.y = 34;
    for (let i = 0; i < 4; i++) world.stepTick();
    expect(world.fog.isExplored(34, 34)).toBe(true);
    expect(world.drainFogReveals().length).toBeGreaterThan(0);

    // Save/Load preserves explored mask
    const save = world.exportSnapshot('two-island-expansion-test');
    expect(save.fogOfWar?.enabled).toBe(true);
    const restored = SimWorld.fromSnapshot(save, mapData, gameData);
    expect(restored.fog.enabled).toBe(true);
    expect(restored.fog.isExplored(34, 34)).toBe(true);
    expect(restored.fog.isExplored(45, 2)).toBe(false);
  });

  it('4) Grand Cathedral Monument upgrades through 4 phases, boosts victory, and upgradeAllReadyHouses works', () => {
    const { gameData, mapData } = createTwoIslandFixtures();
    const world = new SimWorld(104, mapData, gameData, false, null, false, {
      difficulty: 'normal',
      enableConstructionSites: false,
      matchSettings: { aiCount: 0, enablePirates: false, enableDisasters: false, startResources: 'standard', enableFogOfWar: false },
    });

    const wh = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45);
    expect(wh.ok).toBe(true);
    world.wallet.gold += 20_000;
    const inv = world.settlements.get(0)!;
    inv.add(RES.BOARDS, 200);
    inv.add(RES.BRICKS, 200);
    inv.add(RES.TOOLS, 100);
    inv.add(RES.TEXTILE, 50);
    inv.add(RES.LIQUOR, 50);

    // Place 2 ready Sailor houses and run mass upgrade even while auto-upgrades are locked
    world.setUpgradeLock(true);
    const h1 = world.placeBuilding(BUILDINGS.RESIDENTIAL, 8, 8, 45);
    const h2 = world.placeBuilding(BUILDINGS.RESIDENTIAL, 10, 8, 45);
    expect(h1.ok && h2.ok).toBe(true);
    const h1Id = h1.ok ? h1.diff.addedBuildings[0]!.id : 0;
    const h2Id = h2.ok ? h2.diff.addedBuildings[0]!.id : 0;
    for (const hid of [h1Id, h2Id]) {
      const eb = world.econBuildings.get(hid)!;
      eb.happiness = 92;
      eb.foodTicksLeft = 500;
    }
    const massRes = world.upgradeAllReadyHouses(0);
    expect(massRes.upgraded).toBe(2);
    expect(world.buildings.get(h1Id)?.level).toBe(TIER.PIONEERS);
    expect(world.buildings.get(h2Id)?.level).toBe(TIER.PIONEERS);

    // Build Grand Cathedral Monument (4×4) and upgrade across phases 0 -> 1 -> 2 -> 3
    expect(getRequiredBuildingTier(BUILDINGS.MONUMENT)).toBe(TIER.CITIZENS);
    expect(getBuildingUpgradeSpec(BUILDINGS.MONUMENT, 0)?.nextLevel).toBe(1);
    const mon = world.placeBuilding(BUILDINGS.MONUMENT, 12, 12, 45);
    expect(mon.ok).toBe(true);
    const monId = mon.ok ? mon.diff.addedBuildings[0]!.id : 0;
    expect(defaultMaxHpForBuilding(BUILDINGS.MONUMENT)).toBe(2500);

    for (const expectedLevel of [1, 2, 3]) {
      const up = world.upgradeBuilding(monId);
      expect(up.ok).toBe(true);
      expect(world.buildings.get(monId)?.level).toBe(expectedLevel);
    }
    // Completed monument satisfies Metropolis goal!
    const metroGoal = world.getVictoryGoals().find((g) => g.id === 'metropolis');
    expect(metroGoal?.achieved).toBe(true);
  });

  it('5) Military: Walls (450 HP), Musketeer ranged projectiles, and Ship Escort & Patrol + Save/Load', () => {
    const { gameData, mapData } = createTwoIslandFixtures();
    const world = new SimWorld(105, mapData, gameData, false, null, false, {
      difficulty: 'normal',
      enableConstructionSites: false,
      matchSettings: { aiCount: 1, enablePirates: false, enableDisasters: false, startResources: 'standard', enableFogOfWar: false },
    });

    const wh = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45);
    expect(wh.ok).toBe(true);

    // Wall (BUILDINGS.BARRIER): Pioneer tier, 450 HP
    expect(getRequiredBuildingTier(BUILDINGS.BARRIER)).toBe(TIER.PIONEERS);
    expect(defaultMaxHpForBuilding(BUILDINGS.BARRIER)).toBe(450);
    const wall = world.placeBuilding(BUILDINGS.BARRIER, 11, 10, 45);
    expect(wall.ok).toBe(true);
    const wallId = wall.ok ? wall.diff.addedBuildings[0]!.id : 0;
    expect(world.buildings.get(wallId)?.maxHp).toBe(450);

    // Barracks recruits Musketeer (350 G + 1 Sword + 1 Tool)
    const barracks = world.placeBuilding(BUILDINGS.BARRACKS, 8, 12, 45);
    expect(barracks.ok).toBe(true);
    const barracksId = barracks.ok ? barracks.diff.addedBuildings[0]!.id : 0;
    const musketRes = world.recruitSoldier(barracksId, UNITS.MUSKETEER);
    expect(musketRes.ok).toBe(true);
    const musketeer = musketRes.ok ? musketRes.unit : null;
    expect(musketeer?.unitTypeId).toBe(UNITS.MUSKETEER);
    expect(musketeer?.maxHp).toBe(75);
    expect(musketeer?.attackRange).toBe(6.5);

    // Musketeer fires visible projectile at hostile enemy ground unit 5 tiles away!
    world.setDiplomacyAction(FACTIONS.AI_OPPONENT, 'war');
    const enemy = new GroundUnitEntity(
      250_001,
      'Feind #1',
      musketeer!.x + 5,
      musketeer!.y,
      FACTIONS.AI_OPPONENT,
      UNITS.SWORDSMAN,
    );
    world.groundUnits.set(enemy.id, enemy);
    const initialEnemyHp = enemy.hp;
    world.stepTick();
    expect(world.getProjectileViews().length).toBeGreaterThan(0);
    for (let i = 0; i < 12; i++) world.stepTick();
    expect(enemy.hp).toBeLessThan(initialEnemyHp);

    // Frigate Escort & Patrol + Save/Load persistence
    const huker = [...world.ships.values()].find((s) => s.ownerId === FACTIONS.PLAYER)!;
    const frigate = new ShipEntity(9001, 'Fregatte Nord', 2, 2, FACTIONS.PLAYER, UNITS.FRIGATE);
    world.ships.set(frigate.id, frigate);

    const escortRes = world.setShipEscort(frigate.id, huker.id);
    expect(escortRes.ok).toBe(true);
    expect(world.getShipSummaries().find((s) => s.id === frigate.id)?.escortShipId).toBe(huker.id);

    const patrolRes = world.setShipPatrol(frigate.id, 2, 18);
    expect(patrolRes.ok).toBe(true);
    expect(world.getShipSummaries().find((s) => s.id === frigate.id)?.patrolActive).toBe(true);
    expect(frigate.escortShipId).toBeNull();

    const save = world.exportSnapshot('two-island-expansion-test');
    const restored = SimWorld.fromSnapshot(save, mapData, gameData);
    const restoredFrigate = restored.ships.get(frigate.id)!;
    expect(restoredFrigate.patrolOrigin).not.toBeNull();
    expect(restoredFrigate.patrolTarget).toEqual({ x: 2, y: 18 });
  });
});
