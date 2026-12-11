import { describe, expect, it } from 'vitest';
import {
  CAMPAIGN_CHAPTERS,
  CAMPAIGN_SCENARIOS,
  computeCampaignMedal,
  formatMedalDe,
  getCampaignChapter,
  getNextCampaignChapter,
} from '../src/shared/campaign';
import { BUILDINGS, FACTIONS, GROUND_ID, RES, TICK_RATE, UNITS } from '../src/shared/constants';
import { isScenarioDef } from '../src/shared/guards';
import { ensureSyntheticBuildingDefs } from '../src/shared/syntheticBuildings';
import type { BuildingDef, GameData, MapData, MapTileTuple } from '../src/shared/types';
import { WorldEventManager } from '../src/shared/worldEvents';
import { ScenarioEngine } from '../src/sim/scenario/ScenarioEngine';
import type { HumanPlayerInit } from '../src/sim/world/PlayerState';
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

/** 3-island fixture map so Pirate Fortress spawns on the outermost unclaimed island (island 2). */
function createThreeIslandFixtures(): { gameData: GameData; mapData: MapData } {
  const tiles: MapTileTuple[] = [];
  for (let y = 0; y < 60; y++) {
    for (let x = 0; x < 60; x++) {
      const inIsl0 = x >= 4 && x <= 17 && y >= 4 && y <= 17;
      const inIsl1 = x >= 24 && x <= 37 && y >= 24 && y <= 37;
      const inIsl2 = x >= 44 && x <= 56 && y >= 44 && y <= 56;
      if (inIsl0) {
        const edge = x === 4 || x === 17 || y === 4 || y === 17;
        tiles.push([x, y, edge ? GROUND_ID.BEACH_SHALLOW : GROUND_ID.GRASS, 'straight', 45, 0]);
      } else if (inIsl1) {
        const edge = x === 24 || x === 37 || y === 24 || y === 37;
        tiles.push([x, y, edge ? GROUND_ID.BEACH_SHALLOW : GROUND_ID.GRASS, 'straight', 45, 1]);
      } else if (inIsl2) {
        const edge = x === 44 || x === 56 || y === 44 || y === 56;
        tiles.push([x, y, edge ? GROUND_ID.BEACH_SHALLOW : GROUND_ID.GRASS, 'straight', 45, 2]);
      } else {
        tiles.push([x, y, GROUND_ID.DEEP_WATER, 'straight', 45, -1]);
      }
    }
  }

  const mapData: MapData = {
    id: 'roadmap-v3-test',
    name: 'Roadmap V3 Test',
    properties: {},
    bounds: { minX: 0, minY: 0, maxX: 59, maxY: 59, width: 60, height: 60 },
    islands: [
      { id: 0, minX: 4, minY: 4, maxX: 17, maxY: 17, tileCount: 14 * 14 },
      { id: 1, minX: 24, minY: 24, maxX: 37, maxY: 37, tileCount: 14 * 14 },
      { id: 2, minX: 44, minY: 44, maxX: 56, maxY: 56, tileCount: 13 * 13 },
    ],
    tiles,
  };

  const gameData: GameData = {
    version: '1.0',
    resources: {
      [RES.GOLD]: { id: RES.GOLD, name: 'Gold', value: 1, tradeable: false, shownInInventory: true },
      [RES.BOARDS]: { id: RES.BOARDS, name: 'Boards', value: 10, tradeable: true, shownInInventory: true },
      [RES.TOOLS]: { id: RES.TOOLS, name: 'Tools', value: 25, tradeable: true, shownInInventory: true },
      [RES.FOOD]: { id: RES.FOOD, name: 'Food', value: 8, tradeable: true, shownInInventory: true },
      [RES.BRICKS]: { id: RES.BRICKS, name: 'Bricks', value: 15, tradeable: true, shownInInventory: true },
      [RES.SPICES]: { id: RES.SPICES, name: 'Spices', value: 45, tradeable: true, shownInInventory: true },
      [RES.CANNON]: { id: RES.CANNON, name: 'Cannon', value: 60, tradeable: true, shownInInventory: true },
    },
    tiers: [
      { level: 0, name: 'Sailors', taxIncome: 2, inhabitantsMax: 4 },
      { level: 1, name: 'Pioneers', taxIncome: 4, inhabitantsMax: 8 },
      { level: 2, name: 'Settlers', taxIncome: 6, inhabitantsMax: 12 },
      { level: 3, name: 'Citizens', taxIncome: 8, inhabitantsMax: 16 },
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
    buildings: {
      [BUILDINGS.WAREHOUSE]: makeBuildingDef(BUILDINGS.WAREHOUSE, 'warehouse', {
        radius: 16,
        sizeX: 3,
        sizeY: 3,
        buildingCosts: { [RES.GOLD]: 500, [RES.BOARDS]: 6 },
      }),
      [BUILDINGS.LUMBERJACK]: makeBuildingDef(BUILDINGS.LUMBERJACK, 'lumberjack', {
        sizeX: 2,
        sizeY: 2,
        buildingCosts: { [RES.GOLD]: 50, [RES.BOARDS]: 2 },
      }),
      [BUILDINGS.FISHER]: makeBuildingDef(BUILDINGS.FISHER, 'fisher', {
        sizeX: 2,
        sizeY: 2,
        buildingCosts: { [RES.GOLD]: 50, [RES.BOARDS]: 2 },
      }),
      [BUILDINGS.WOODEN_TOWER]: makeBuildingDef(BUILDINGS.WOODEN_TOWER, 'wooden_tower', {
        sizeX: 2,
        sizeY: 2,
        health: 260,
        buildingCosts: { [RES.GOLD]: 200, [RES.BOARDS]: 4 },
      }),
      [BUILDINGS.RESIDENTIAL]: makeBuildingDef(BUILDINGS.RESIDENTIAL, 'residential', {
        sizeX: 2,
        sizeY: 2,
        inhabitants: 3,
        buildingCosts: { [RES.GOLD]: 50, [RES.BOARDS]: 2 },
      }),
      [BUILDINGS.FARM]: makeBuildingDef(BUILDINGS.FARM, 'farm', {
        sizeX: 2,
        sizeY: 2,
        buildingCosts: { [RES.GOLD]: 100, [RES.BOARDS]: 2 },
      }),
      [BUILDINGS.TRAIL]: makeBuildingDef(BUILDINGS.TRAIL, 'trail', {
        sizeX: 1,
        sizeY: 1,
        buildingCosts: { [RES.GOLD]: 5 },
      }),
      [BUILDINGS.TREE]: makeBuildingDef(BUILDINGS.TREE, 'tree', {
        sizeX: 1,
        sizeY: 1,
        buildingCosts: {},
      }),
    },
    units: {
      [UNITS.HUKER_SHIP]: {
        id: UNITS.HUKER_SHIP,
        key: 'huker',
        name: 'Huker',
        baseclass: 'units.ship.Ship',
        radius: 6,
        velocity: 12,
        health: 150,
        storage: null,
        actionsets: { 0: [{ setId: 'as_huker0', weight: 1 }] },
      },
      [UNITS.FRIGATE]: {
        id: UNITS.FRIGATE,
        key: 'frigate',
        name: 'Frigate',
        baseclass: 'units.ship.FightingShip',
        radius: 8,
        velocity: 12,
        health: 200,
        storage: null,
        actionsets: { 0: [{ setId: 'as_frigate', weight: 1 }] },
      },
    },
    balance: {
      values: {},
      startResources: { [RES.GOLD]: 4000, [RES.BOARDS]: 30, [RES.TOOLS]: 15, [RES.FOOD]: 20, [RES.BRICKS]: 20 },
      playerStartRes: { [RES.GOLD]: 4000, [RES.BOARDS]: 30, [RES.TOOLS]: 15, [RES.FOOD]: 20, [RES.BRICKS]: 20 },
      storageBuildingCapacity: {},
    },
    actionSetIndex: {
      as_test: { idle: { 45: { durationMs: 1000, frames: [] } } },
      as_wooden_tower0: { idle: { 45: { durationMs: 1000, frames: [] } } },
    },
  };

  return { gameData: ensureSyntheticBuildingDefs(gameData), mapData };
}

describe('Paket 1–4 Roadmap V3: World Events, Pirate Fortress, Co-op Teams & Story Campaign', () => {
  it('triggers deterministic World Events, applies market/production modifiers, and survives Save/Load', () => {
    const mgr = new WorldEventManager();
    expect(mgr.getActiveView(0)).toBeNull();

    // Force a spice_boom event via importState and verify price multiplier
    mgr.importState({
      activeId: 'spice_boom',
      startedTick: 100,
      endsTick: 100 + 60 * TICK_RATE,
      nextCheckTick: 2000,
      lastEventId: null,
    });
    expect(mgr.getSellPriceMultiplier(RES.SPICES)).toBe(1.6);
    expect(mgr.getSellPriceMultiplier(RES.BOARDS)).toBe(1.0);
    const view = mgr.getActiveView(100);
    expect(view?.id).toBe('spice_boom');
    expect(view?.remainingSec).toBe(60);

    // Building boom boosts lumberjack & brickyard
    mgr.importState({
      activeId: 'building_boom',
      startedTick: 100,
      endsTick: 100 + 60 * TICK_RATE,
      nextCheckTick: 2000,
      lastEventId: null,
    });
    expect(mgr.getProductionSpeedMultiplier(BUILDINGS.LUMBERJACK)).toBeGreaterThan(1.2);
    expect(mgr.getProductionSpeedMultiplier(BUILDINGS.FARM)).toBe(1.0);

    // Drought slows farms
    mgr.importState({
      activeId: 'drought',
      startedTick: 100,
      endsTick: 100 + 60 * TICK_RATE,
      nextCheckTick: 2000,
      lastEventId: null,
    });
    expect(mgr.getProductionSpeedMultiplier(BUILDINGS.FARM)).toBeLessThan(0.8);

    // Full SimWorld Save/Load roundtrip preserves active world event
    const { gameData, mapData } = createThreeIslandFixtures();
    const w1 = new SimWorld(4242, mapData, gameData, false, null, false, {
      enableConstructionSites: false,
      matchSettings: { aiCount: 0, enablePirates: false, enableDisasters: false, startResources: 'standard' },
    });
    w1.worldEvents.importState({
      activeId: 'hanse_convoy',
      startedTick: 50,
      endsTick: 50 + 90 * TICK_RATE,
      nextCheckTick: 5000,
      lastEventId: null,
    });
    const snap = w1.exportSnapshot('roadmap-v3-test');
    const w2 = SimWorld.fromSnapshot(snap, mapData, gameData);
    expect(w2.getWorldEventView()?.id).toBe('hanse_convoy');
    expect(w2.worldEvents.getSellPriceMultiplier(RES.BOARDS)).toBe(1.4);
  });

  it('spawns a Pirate Fortress on 3+ island maps and supports the 350G Pirate protection-money pact', () => {
    const { gameData, mapData } = createThreeIslandFixtures();
    const world = new SimWorld(999, mapData, gameData, false, null, false, {
      enableConstructionSites: false,
      matchSettings: { aiCount: 0, enablePirates: true, enableDisasters: false, startResources: 'standard' },
    });

    // Pirate Fortress Warehouse + guarding Wooden Tower should exist on island 2
    const pirateBuildings = [...world.buildings.values()].filter((b) => b.ownerId === FACTIONS.PIRATES);
    const pirateFortress = pirateBuildings.find((b) => b.buildingId === BUILDINGS.WAREHOUSE);
    expect(pirateFortress).toBeDefined();
    expect(pirateFortress!.maxHp).toBe(650);
    const fortressIslandId = world.grid.getIslandId(pirateFortress!.x, pirateFortress!.y);
    expect(world.islandNames.get(fortressIslandId)).toContain('Korsaren-Festung');

    // Pirates start at war with player
    expect(world.diplomacy.getRelation(FACTIONS.PLAYER, FACTIONS.PIRATES).stance).toBe('war');

    // Paying 350G protection money establishes a neutral truce
    const goldBefore = world.wallet.gold;
    const pactOk = world.setDiplomacyAction(FACTIONS.PIRATES, 'neutral');
    expect(pactOk).toBe(true);
    expect(world.wallet.gold).toBe(goldBefore - 350);
    expect(world.diplomacy.getRelation(FACTIONS.PLAYER, FACTIONS.PIRATES).stance).toBe('neutral');
  });

  it('auto-allies human players in Multiplayer Co-op Team Mode with bit-identical state hashes', () => {
    const { gameData, mapData } = createThreeIslandFixtures();
    const humans: HumanPlayerInit[] = [
      { factionId: 1, name: 'Kapitän A', color: '#3b82f6' },
      { factionId: 2, name: 'Kapitän B', color: '#22c55e' },
    ];
    const opts = {
      enableConstructionSites: false,
      humanPlayers: humans,
      matchSettings: {
        aiCount: 0 as const,
        enablePirates: false,
        enableDisasters: false,
        enableFogOfWar: true,
        startResources: 'standard' as const,
        coopTeamMode: true,
      },
    };
    const wA = new SimWorld(1337, mapData, gameData, false, null, false, opts);
    const wB = new SimWorld(1337, mapData, gameData, false, null, false, opts);

    expect(wA.diplomacy.areAllies(1, 2)).toBe(true);
    expect(wB.diplomacy.areAllies(1, 2)).toBe(true);

    for (let t = 0; t < 40; t++) {
      wA.stepTick();
      wB.stepTick();
    }
    expect(wA.computeStateHash()).toBe(wB.computeStateHash());
  });

  it('defines 4 valid Story Campaign chapters with Bronze/Silver/Gold medals and evaluates Chapter I to victory', () => {
    expect(CAMPAIGN_CHAPTERS.length).toBe(4);
    for (let i = 0; i < CAMPAIGN_CHAPTERS.length; i++) {
      const ch = CAMPAIGN_CHAPTERS[i]!;
      expect(isScenarioDef(ch.scenario)).toBe(true);
      expect(CAMPAIGN_SCENARIOS[ch.id]).toBeDefined();
      expect(getCampaignChapter(ch.id)?.chapterNumber).toBe(i + 1);
      if (i < 3) {
        expect(getNextCampaignChapter(ch.id)?.chapterNumber).toBe(i + 2);
      } else {
        expect(getNextCampaignChapter(ch.id)).toBeUndefined();
      }
    }

    // Verify Bronze / Silver / Gold time thresholds for Chapter I (8m gold, 15m silver)
    expect(computeCampaignMedal('campaign-ch1', 6 * 60)).toBe('gold');
    expect(computeCampaignMedal('campaign-ch1', 12 * 60)).toBe('silver');
    expect(computeCampaignMedal('campaign-ch1', 25 * 60)).toBe('bronze');
    expect(formatMedalDe('gold')).toContain('Gold');

    // Run Chapter I through SimWorld + ScenarioEngine and verify victory trigger!
    const { gameData, mapData } = createThreeIslandFixtures();
    const ch1 = CAMPAIGN_SCENARIOS['campaign-ch1']!;
    const world = new SimWorld(555, mapData, gameData, false, ch1, false, {
      enableConstructionSites: false,
      matchSettings: { aiCount: 0, enablePirates: false, enableDisasters: false, startResources: 'abundant' },
    });
    const engine = new ScenarioEngine();
    engine.setScenario(ch1);

    // Place warehouse, lumberjack, fisher, 4 residential houses (total 12 inhab) and upgrade one to level 1
    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45).ok).toBe(true);
    expect(world.placeBuilding(BUILDINGS.LUMBERJACK, 8, 8, 45).ok).toBe(true);
    expect(world.placeBuilding(BUILDINGS.FISHER, 4, 12, 45).ok).toBe(true);
    const h1 = world.placeBuilding(BUILDINGS.RESIDENTIAL, 10, 8, 45);
    expect(h1.ok).toBe(true);
    expect(world.placeBuilding(BUILDINGS.RESIDENTIAL, 12, 8, 45).ok).toBe(true);
    expect(world.placeBuilding(BUILDINGS.RESIDENTIAL, 10, 10, 45).ok).toBe(true);
    expect(world.placeBuilding(BUILDINGS.RESIDENTIAL, 12, 10, 45).ok).toBe(true);
    if (h1.ok) {
      const b = world.buildings.get(h1.diff.addedBuildings[0]!.id)!;
      b.level = 1; // Pioneer house
    }
    world.settlements.get(0)!.add(RES.BOARDS, 20);

    const outcome = engine.evaluate({
      tick: 100,
      grid: world.grid,
      pathfinder: world.pathfinder,
      buildings: world.buildings,
      econBuildings: world.econBuildings,
      settlements: world.settlements,
      settlementOwners: world.settlementOwners,
      stats: world.getEconomyStats(),
      piratesSunk: 0,
      gold: world.wallet.gold,
    });
    expect(outcome).toBe('win');
    expect(engine.getView().status).toBe('won');
  });
});
