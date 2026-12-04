import { describe, expect, it } from 'vitest';
import { BUILDINGS, FACTIONS, GROUND_ID, RES, TICK_RATE, TIER, UNITS } from '../src/shared/constants';
import {
  ALL_FERTILITIES,
  computeIslandFertilities,
  getBuildingUpgradeSpec,
  getRequiredBuildingTier,
  getRequiredFertilityForBuilding,
} from '../src/shared/progression';
import { generateRandomMap } from '../src/shared/RandomMapGenerator';
import type { BuildingDef, GameData, MapData, MapTileTuple } from '../src/shared/types';
import { computeBuildingAnimFrame, resolveBuildingAnimationSpec } from '../src/render/MapRenderer';
import { WorldMirror } from '../src/render/WorldMirror';
import { createEconomyBuilding } from '../src/sim/economy/Production';
import { CollectorUnit } from '../src/sim/entities/UnitEntity';
import { GroundUnitEntity } from '../src/sim/entities/GroundUnitEntity';
import { SimWorld } from '../src/sim/world/SimWorld';
import { isPlayerBuildableId } from '../src/ui/BuildMenu';

function createDef(
  id: number,
  key: string,
  opts: Partial<BuildingDef> = {},
): BuildingDef {
  return {
    id,
    key,
    name: opts.name ?? key,
    baseclass: opts.baseclass ?? 'production',
    radius: opts.radius ?? 0,
    cost: opts.cost ?? 0,
    costInactive: opts.costInactive ?? 0,
    sizeX: opts.sizeX ?? 2,
    sizeY: opts.sizeY ?? 2,
    inhabitants: opts.inhabitants ?? 0,
    tooltipText: null,
    tier: opts.tier ?? 0,
    buildingCosts: opts.buildingCosts ?? { [RES.GOLD]: 50 },
    showStatusIcons: false,
    translucent: false,
    health: opts.health ?? 200,
    storage: opts.storage ?? { type: 'PositiveTotalNumSlotsStorage', limit: 10, slotNum: 4 },
    productionLines: opts.productionLines ?? [],
    collectors: opts.collectors ?? {},
    fieldBuilder: null,
    depositResources: opts.depositResources ?? {},
    actionsets: opts.actionsets ?? { 0: [{ setId: 'as_test', weight: 1 }] },
  };
}

function createTwoIslandFixtures(): { gameData: GameData; mapData: MapData } {
  const tiles: MapTileTuple[] = [];
  // Two 16x16 islands separated by open water so multi-island fertilities, AI, and trade routes work
  const W = 52;
  const H = 26;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const inIsl0 = x >= 4 && x <= 19 && y >= 5 && y <= 20;
      const inIsl1 = x >= 32 && x <= 47 && y >= 5 && y <= 20;
      if (inIsl0) {
        const isCoast = x === 4 || x === 19 || y === 5 || y === 20;
        tiles.push([x, y, isCoast ? GROUND_ID.BEACH_SHALLOW : GROUND_ID.GRASS, 'straight', 45, 0]);
      } else if (inIsl1) {
        const isCoast = x === 32 || x === 47 || y === 5 || y === 20;
        tiles.push([x, y, isCoast ? GROUND_ID.BEACH_SHALLOW : GROUND_ID.GRASS, 'straight', 45, 1]);
      } else {
        tiles.push([x, y, GROUND_ID.DEEP_WATER, 'straight', 45, -1]);
      }
    }
  }

  const mapData: MapData = {
    id: 'parity-two-island',
    name: 'Parity Two Island',
    properties: {},
    bounds: { minX: 0, maxX: W - 1, minY: 0, maxY: H - 1, width: W, height: H },
    islands: [
      { id: 0, minX: 4, maxX: 19, minY: 5, maxY: 20, tileCount: 256 },
      { id: 1, minX: 32, maxX: 47, minY: 5, maxY: 20, tileCount: 256 },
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
      [RES.CLAY]: { id: RES.CLAY, name: 'Clay', value: 2, tradeable: true, shownInInventory: true },
      [RES.TREES]: { id: RES.TREES, name: 'Trees', value: 1, tradeable: false, shownInInventory: false },
      [RES.SUGAR]: { id: RES.SUGAR, name: 'Sugar', value: 3, tradeable: true, shownInInventory: true },
      [RES.TOBACCO_PLANTS]: { id: RES.TOBACCO_PLANTS, name: 'Tobacco Plants', value: 3, tradeable: true, shownInInventory: true },
      [RES.SPICE_PLANTS]: { id: RES.SPICE_PLANTS, name: 'Spice Plants', value: 4, tradeable: true, shownInInventory: true },
      [RES.WOOL]: { id: RES.WOOL, name: 'Wool', value: 2, tradeable: true, shownInInventory: true },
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
    units: {},
    buildMenuPerTier: [],
    buildMenuPerType: [],
    actionSetIndex: {
      as_test: {
        idle: { 45: { durationMs: 1000, frames: ['dummy'] } },
        work: { 45: { durationMs: 1000, frames: ['dummy'] } },
      },
    },
    groundClasses: {
      [GROUND_ID.DEEP_WATER]: ['water'],
      [GROUND_ID.SHALLOW_WATER]: ['coastline', 'water'],
      [GROUND_ID.BEACH_SHALLOW]: ['coastline'],
      [GROUND_ID.BEACH]: ['constructible'],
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
      startResources: { [RES.BOARDS]: 40, [RES.FOOD]: 20, [RES.TOOLS]: 20, [RES.BRICKS]: 20 },
      playerStartRes: { [RES.GOLD]: 10000 },
      storageBuildingCapacity: {},
    },
    buildings: {
      [BUILDINGS.WAREHOUSE]: createDef(BUILDINGS.WAREHOUSE, 'warehouse', {
        sizeX: 3,
        sizeY: 3,
        radius: 12,
        buildingCosts: { [RES.GOLD]: 500 },
      }),
      [BUILDINGS.STORAGE]: createDef(BUILDINGS.STORAGE, 'storage', {
        sizeX: 2,
        sizeY: 2,
        radius: 8,
        buildingCosts: { [RES.GOLD]: 200, [RES.BOARDS]: 4 },
      }),
      [BUILDINGS.MAIN_SQUARE]: createDef(BUILDINGS.MAIN_SQUARE, 'main_square', {
        sizeX: 3,
        sizeY: 3,
        radius: 10,
        buildingCosts: { [RES.GOLD]: 250, [RES.BOARDS]: 4 },
      }),
      [BUILDINGS.TRAIL]: createDef(BUILDINGS.TRAIL, 'trail', {
        sizeX: 1,
        sizeY: 1,
        buildingCosts: { [RES.GOLD]: 5 },
      }),
      [BUILDINGS.GRAVEL_PATH]: createDef(BUILDINGS.GRAVEL_PATH, 'gravel_path', {
        sizeX: 1,
        sizeY: 1,
        buildingCosts: { [RES.GOLD]: 15, [RES.BRICKS]: 1 },
      }),
      [BUILDINGS.TREE]: createDef(BUILDINGS.TREE, 'tree', {
        sizeX: 1,
        sizeY: 1,
        tier: TIER.NATURE,
        storage: { type: 'SlotsStorage', slotSizes: { [RES.TREES]: 5 } },
        productionLines: [{ id: 'tree_grow', time: 10, consumes: [], produces: [[RES.TREES, 1]] }],
      }),
      [BUILDINGS.LUMBERJACK]: createDef(BUILDINGS.LUMBERJACK, 'lumberjack', {
        sizeX: 2,
        sizeY: 2,
        radius: 8,
        buildingCosts: { [RES.GOLD]: 100, [RES.BOARDS]: 4 },
        storage: { type: 'SlotsStorage', slotSizes: { [RES.TREES]: 5, [RES.BOARDS]: 5 } },
        productionLines: [{ id: 'boards', time: 20, consumes: [[RES.TREES, -1]], produces: [[RES.BOARDS, 1]] }],
      }),
      [BUILDINGS.CLAY_DEPOSIT]: createDef(BUILDINGS.CLAY_DEPOSIT, 'clay_deposit', {
        sizeX: 2,
        sizeY: 2,
        tier: TIER.NATURE,
      }),
      [BUILDINGS.CLAY_PIT]: createDef(BUILDINGS.CLAY_PIT, 'clay_pit', {
        sizeX: 2,
        sizeY: 2,
        radius: 6,
        buildingCosts: { [RES.GOLD]: 150, [RES.BOARDS]: 4 },
        storage: { type: 'SlotsStorage', slotSizes: { [RES.CLAY]: 200 } },
        productionLines: [{ id: 'clay', time: 1, consumes: [], produces: [[RES.CLAY, 1]] }],
      }),
      [BUILDINGS.SUGARCANE_FIELD]: createDef(BUILDINGS.SUGARCANE_FIELD, 'sugarcane_field', {
        sizeX: 2,
        sizeY: 2,
        buildingCosts: { [RES.GOLD]: 40 },
      }),
      [BUILDINGS.TOBACCO_FIELD]: createDef(BUILDINGS.TOBACCO_FIELD, 'tobacco_field', {
        sizeX: 2,
        sizeY: 2,
        buildingCosts: { [RES.GOLD]: 40 },
      }),
      [BUILDINGS.SPICE_FIELD]: createDef(BUILDINGS.SPICE_FIELD, 'spice_field', {
        sizeX: 2,
        sizeY: 2,
        buildingCosts: { [RES.GOLD]: 40 },
      }),
      [BUILDINGS.POTATO_FIELD]: createDef(BUILDINGS.POTATO_FIELD, 'potato_field', {
        sizeX: 2,
        sizeY: 2,
        buildingCosts: { [RES.GOLD]: 40 },
      }),
      [BUILDINGS.RESIDENTIAL]: createDef(BUILDINGS.RESIDENTIAL, 'residential', {
        sizeX: 2,
        sizeY: 2,
        inhabitants: 2,
        buildingCosts: { [RES.GOLD]: 50, [RES.BOARDS]: 2 },
      }),
      [BUILDINGS.BOAT_BUILDER]: createDef(BUILDINGS.BOAT_BUILDER, 'boat_builder', {
        sizeX: 3,
        sizeY: 3,
        buildingCosts: { [RES.GOLD]: 300, [RES.BOARDS]: 6 },
      }),
      [BUILDINGS.FISH_DEPOSIT]: createDef(BUILDINGS.FISH_DEPOSIT, 'fish_deposit', {
        sizeX: 1,
        sizeY: 1,
        tier: TIER.NATURE,
      }),
    },
  };

  return { gameData, mapData };
}

describe('Original Unknown Horizons Parity Features (Pillars 1-6)', () => {
  it('Pillar 1: supports 0, 1, or 2 AI factions with distinct personalities and matchSettings', () => {
    const { gameData, mapData } = createTwoIslandFixtures();

    const w0 = new SimWorld(42, mapData, gameData, false, null, false, {
      matchSettings: { aiCount: 0, enablePirates: false, enableDisasters: false, startResources: 'abundant' },
    });
    expect(w0.aiOpponents.length).toBe(0);
    expect(w0.getDiplomacyEntries().some((e) => e.factionId === FACTIONS.AI_OPPONENT)).toBe(false);
    expect(w0.getDiplomacyEntries().some((e) => e.factionId === FACTIONS.AI_OPPONENT_2)).toBe(false);
    // Pirates disabled -> no pirate ship spawned
    const pirateShips = [...w0.ships.values()].filter((s) => s.ownerId === FACTIONS.PIRATES);
    expect(pirateShips.length).toBe(0);
    // Abundant start resources -> higher starting gold than scarce
    const wScarce = new SimWorld(42, mapData, gameData, false, null, false, {
      matchSettings: { aiCount: 2, enablePirates: true, enableDisasters: true, startResources: 'scarce' },
    });
    expect(w0.wallet.gold).toBeGreaterThan(wScarce.wallet.gold);
    expect(wScarce.aiOpponents.length).toBe(2);

    const entries = wScarce.getDiplomacyEntries();
    const ai1 = entries.find((e) => e.factionId === FACTIONS.AI_OPPONENT);
    const ai2 = entries.find((e) => e.factionId === FACTIONS.AI_OPPONENT_2);
    expect(ai1?.personality).toBe('mercantile');
    expect(ai2?.personality).toBe('martial');
  });

  it('Pillar 2: enforces island fertilities, finite deposit depletion, and tree felling/regrowth', () => {
    const { gameData, mapData } = createTwoIslandFixtures();
    const fertMap = computeIslandFertilities([0, 1, 2], 12345, false);
    const union = new Set([...(fertMap[0] ?? []), ...(fertMap[1] ?? []), ...(fertMap[2] ?? [])]);
    for (const crop of ALL_FERTILITIES) {
      expect(union.has(crop)).toBe(true);
    }

    const world = new SimWorld(777, mapData, gameData, true, null, false, {
      enforceFertilities: true,
      enableFiniteDeposits: true,
      enableTreeRegrowth: true,
      matchSettings: { aiCount: 0, enablePirates: false, enableDisasters: false, startResources: 'standard' },
    });
    world.wallet.gold = 10000;

    // Place Kontor on island 0 coast (x=4, y=10)
    const wh = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 10, 45);
    expect(wh.ok).toBe(true);

    // Find a crop that island 0 does NOT have (force island 0 fertilities to just ['potatoes', 'corn'])
    world.islandFertilities.set(0, new Set(['potatoes', 'corn']));
    expect(getRequiredFertilityForBuilding(BUILDINGS.SPICE_FIELD)).toBe('spices');
    const badField = world.placeBuilding(BUILDINGS.SPICE_FIELD, 8, 10, 45);
    expect(badField.ok).toBe(false);
    if (!badField.ok) expect(badField.reason).toBe('INFERTILE_ISLAND');

    const goodField = world.placeBuilding(BUILDINGS.POTATO_FIELD, 8, 10, 45);
    expect(goodField.ok).toBe(true);

    // Finite deposit depletion: place a clay deposit + clay pit, shrink remaining to 2 and tick
    const depId = 9001;
    world.buildings.set(depId, {
      id: depId,
      buildingId: BUILDINGS.CLAY_DEPOSIT,
      x: 11,
      y: 10,
      sizeX: 2,
      sizeY: 2,
      rotation: 45,
      actionSetId: 'as_test',
      action: 'idle',
      level: TIER.NATURE,
      ownerId: FACTIONS.NATURE,
    });
    world.grid.setBuildingFootprint(11, 10, 2, 2, depId, false);
    const pitRes = world.placeBuilding(BUILDINGS.CLAY_PIT, 11, 10, 45);
    expect(pitRes.ok).toBe(true);
    if (!pitRes.ok) return;
    const pitId = pitRes.diff.addedBuildings[0]!.id;
    const pitEb = world.econBuildings.get(pitId)!;
    expect(pitEb.depositMax).toBe(120);
    expect(pitEb.depositRemaining).toBe(120);

    pitEb.depositRemaining = 2;
    for (let i = 0; i < 60; i++) world.stepTick();
    expect(pitEb.depositRemaining).toBe(0);
    const pitInspector = world.inspectBuilding(pitId);
    expect(pitInspector?.productionDetails?.status).toBe('depleted');
    expect(pitInspector?.productionDetails?.depositRemaining).toBe(0);

    // Tree felling & 45s regrowth
    const treeId = 9002;
    const treeInst = {
      id: treeId,
      buildingId: BUILDINGS.TREE,
      x: 10,
      y: 13,
      sizeX: 1,
      sizeY: 1,
      rotation: 45,
      actionSetId: 'as_test',
      action: 'idle',
      level: TIER.NATURE,
      ownerId: FACTIONS.NATURE,
    };
    world.buildings.set(treeId, treeInst);
    world.grid.setBuildingFootprint(10, 13, 1, 1, treeId, false);
    const treeEb = createEconomyBuilding(treeInst, gameData.buildings[BUILDINGS.TREE]!, gameData, false);
    treeEb.woodRemaining = 1;
    treeEb.storage.add(RES.TREES, 2);
    world.econBuildings.set(treeId, treeEb);
    // Place lumberjack next to tree so its collector fells & removes it from the map
    const ljRes = world.placeBuilding(BUILDINGS.LUMBERJACK, 7, 13, 45);
    expect(ljRes.ok).toBe(true);
    if (!ljRes.ok) return;
    const ljId = ljRes.diff.addedBuildings[0]!.id;

    let treeRemoved = false;
    for (let i = 0; i < 400; i++) {
      const t = world.stepTick();
      if (t.removedBuildingIds.includes(treeId) || !world.buildings.has(treeId)) {
        treeRemoved = true;
        break;
      }
    }
    expect(treeRemoved).toBe(true);
    expect(world.buildings.has(treeId)).toBe(false);
    expect(world.grid.getBuildingIdAt(10, 13)).toBe(0);

    // Lumberjack inspector should suggest building a Forester when no mature trees remain in radius
    const ljEb = world.econBuildings.get(ljId)!;
    ljEb.storage.remove(RES.TREES, ljEb.storage.get(RES.TREES));
    ljEb.producing = false;
    const ljInfo = world.inspectBuilding(ljId);
    expect(ljInfo?.productionDetails?.statusLabel).toContain('Förster');

    // Seed 35 existing trees on one side of the Forester radius (simulating a forest edge with an open clearing)
    let seededTrees = 0;
    for (let ty = 6; ty <= 18 && seededTrees < 35; ty++) {
      for (let tx = 14; tx <= 18 && seededTrees < 35; tx++) {
        if (world.grid.getBuildingIdAt(tx, ty) !== 0) continue;
        if (!world.grid.isConstructible(tx, ty) || world.grid.isCoastline(tx, ty)) continue;
        const tid = 8000 + seededTrees++;
        const tInst = {
          id: tid,
          buildingId: BUILDINGS.TREE,
          x: tx,
          y: ty,
          sizeX: 1,
          sizeY: 1,
          rotation: 45,
          actionSetId: 'as_test',
          action: 'idle_full',
          level: TIER.NATURE,
          ownerId: FACTIONS.NATURE,
        };
        world.buildings.set(tid, tInst);
        world.grid.setBuildingFootprint(tx, ty, 1, 1, tid, false);
        const tEb = createEconomyBuilding(tInst, gameData.buildings[BUILDINGS.TREE]!, gameData, false);
        tEb.storage.add(RES.TREES, 1);
        world.econBuildings.set(tid, tEb);
      }
    }
    expect(seededTrees).toBeGreaterThanOrEqual(30);

    // Place a Forester at the forest edge and verify it STILL dispatches a FORESTER_COLLECTOR and plants into the bare clearing
    expect(isPlayerBuildableId(BUILDINGS.FORESTER)).toBe(true);
    const forRes = world.placeBuilding(BUILDINGS.FORESTER, 12, 13, 45);
    expect(forRes.ok).toBe(true);
    if (!forRes.ok) return;
    const foresterId = forRes.diff.addedBuildings[0]!.id;

    let plantedSaplingId = 0;
    for (let i = 0; i < 400 && !plantedSaplingId; i++) {
      const t = world.stepTick();
      const sap = t.addedBuildings.find((b) => b.buildingId === BUILDINGS.TREE && b.regrowing);
      if (sap) plantedSaplingId = sap.id;
    }
    expect(plantedSaplingId).toBeGreaterThan(0);
    expect(world.buildings.get(plantedSaplingId)?.regrowing).toBe(true);

    // Forester inspector shows trees/saplings count
    const forInfo = world.inspectBuilding(foresterId);
    expect(forInfo?.serviceDetails?.note).toContain('Setzlinge');

    // Pause lumberjack briefly so we can verify sapling matures cleanly after 35s
    ljEb.paused = true;
    for (let i = 0; i < 36 * TICK_RATE; i++) world.stepTick();
    expect(world.buildings.get(plantedSaplingId)?.regrowing).toBe(false);
    expect(world.econBuildings.get(plantedSaplingId)?.woodRemaining).toBe(2);
    expect(world.econBuildings.get(plantedSaplingId)?.storage.get(RES.TREES)).toBeGreaterThanOrEqual(1);
  });

  it('Pillar 3: upgrades hubs (+storage & +carts) and upgrades Trails to faster Gravel Paths', () => {
    const { gameData, mapData } = createTwoIslandFixtures();
    const world = new SimWorld(101, mapData, gameData, true, null, false, {
      enforceStorageLimits: true,
      matchSettings: { aiCount: 0, enablePirates: false, enableDisasters: false, startResources: 'abundant' },
    });
    world.wallet.gold = 10000;

    const wh = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 10, 45);
    expect(wh.ok).toBe(true);
    if (!wh.ok) return;
    const whId = wh.diff.addedBuildings[0]!.id;
    const settlement = world.settlements.get(0)!;
    settlement.add(RES.BRICKS, 20);
    settlement.add(RES.TOOLS, 20);
    settlement.add(RES.BOARDS, 30);

    const limitBefore = settlement.getCapacity();
    const cartsBefore = [...world.collectors.units.values()].filter((u) => u.homeBuildingId === whId).length;
    expect(getBuildingUpgradeSpec(BUILDINGS.WAREHOUSE, 0)).not.toBeNull();

    const up1 = world.upgradeBuilding(whId);
    expect(up1.ok).toBe(true);
    expect(world.buildings.get(whId)?.level).toBe(1);
    expect(settlement.getCapacity()).toBeGreaterThan(limitBefore);
    const cartsAfter = [...world.collectors.units.values()].filter((u) => u.homeBuildingId === whId).length;
    expect(cartsAfter).toBe(cartsBefore + 1);

    // Build a line of trails, then upgrade one via upgradeBuilding and the rest via dragging GRAVEL_PATH
    const trailLine = world.placeRoadLine(7, 10, 10, 10, false, BUILDINGS.TRAIL);
    expect(trailLine.ok).toBe(true);
    if (!trailLine.ok) return;
    expect(trailLine.diff.addedBuildings.length).toBe(4);
    expect(world.grid.getRoadTier(7, 10)).toBe(1);

    const firstTrailId = trailLine.diff.addedBuildings[0]!.id;
    const upRoad = world.upgradeBuilding(firstTrailId);
    expect(upRoad.ok).toBe(true);
    expect(world.grid.getRoadTier(7, 10)).toBe(2);

    const gravelLine = world.placeRoadLine(7, 10, 10, 10, false, BUILDINGS.GRAVEL_PATH);
    expect(gravelLine.ok).toBe(true);
    if (!gravelLine.ok) return;
    expect(gravelLine.diff.addedBuildings.length).toBe(3); // remaining 3 trails upgraded in place
    expect(world.grid.getRoadTier(10, 10)).toBe(2);

    // Verify CollectorUnit moves faster on Gravel Path (tier 2) than Trail (tier 1)
    const unitTrail = new CollectorUnit(1, 1000001, 1, 0, 0);
    const unitGravel = new CollectorUnit(2, 1000001, 1, 0, 0);
    unitTrail.assignOutboundPath(
      2,
      [
        [1, 0],
        [2, 0],
        [3, 0],
      ],
      0,
      0,
      () => 1,
    );
    unitGravel.assignOutboundPath(
      2,
      [
        [1, 0],
        [2, 0],
        [3, 0],
      ],
      0,
      0,
      () => 2,
    );
    let trailTicks = 0;
    while (unitTrail.advanceMovement(() => 1) === 'MOVING' && trailTicks < 100) trailTicks++;
    let gravelTicks = 0;
    while (unitGravel.advanceMovement(() => 2) === 'MOVING' && gravelTicks < 100) gravelTicks++;
    expect(gravelTicks).toBeLessThan(trailTicks);
  });

  it('Pillar 4: supports multi-good trade routes, waitUntilFull, foreign AI Kontor trade & diplomatic proposals', () => {
    const { gameData, mapData } = createTwoIslandFixtures();
    const world = new SimWorld(202, mapData, gameData, false, null, false, {
      matchSettings: { aiCount: 1, enablePirates: false, enableDisasters: false, startResources: 'abundant' },
    });

    // Player settles island 0, AI settles island 1
    const playerWhRes = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 10, 45);
    expect(playerWhRes.ok).toBe(true);
    if (!playerWhRes.ok) return;
    const playerWhId = playerWhRes.diff.addedBuildings[0]!.id;

    const aiWhRes = world.placeBuildingForOwner(FACTIONS.AI_OPPONENT, BUILDINGS.WAREHOUSE, 32, 10, 45);
    expect(aiWhRes.ok).toBe(true);
    if (!aiWhRes.ok) return;
    const aiWhId = aiWhRes.diff.addedBuildings[0]!.id;

    // Push a trade proposal from AI and accept it via respondToDiplomacyProposal
    const prop = world.diplomacy.pushProposal(
      FACTIONS.AI_OPPONENT,
      'trade',
      0,
      'Handelsvertrag',
      world.loop.getTick(),
      1000,
    );
    expect(prop).not.toBeNull();
    expect(world.getDiplomaticProposals().length).toBe(1);

    const resp = world.respondToDiplomacyProposal(prop.id, true);
    expect(resp).toBe(true);
    expect(world.diplomacy.canTrade(FACTIONS.PLAYER, FACTIONS.AI_OPPONENT)).toBe(true);

    // Test tribute demand rejection reduces standing
    const standingBefore = world.diplomacy.getReputation(FACTIONS.PLAYER, FACTIONS.AI_OPPONENT);
    const trib = world.diplomacy.pushProposal(
      FACTIONS.AI_OPPONENT,
      'tribute_demand',
      300,
      'Tributforderung',
      world.loop.getTick(),
      1000,
    );
    expect(world.respondToDiplomacyProposal(trib.id, false)).toBe(true);
    expect(world.diplomacy.getReputation(FACTIONS.PLAYER, FACTIONS.AI_OPPONENT)).toBeLessThan(standingBefore);

    // Position player ship right next to the AI Kontor on island 1 and configure a multi-good trade route selling boards & buying clay
    const ship = [...world.ships.values()].find((s) => s.ownerId === FACTIONS.PLAYER);
    expect(ship).toBeDefined();
    ship!.x = 31;
    ship!.y = 10;
    ship!.addCargo(RES.BOARDS, 6);

    const aiSettlement = world.settlements.get(1)!;
    aiSettlement.add(RES.CLAY, 10);
    const goldBefore = world.wallet.gold;

    world.setShipTradeRoute(ship!.id, {
      enabled: true,
      stops: [
        {
          warehouseId: aiWhId,
          resourceId: RES.BOARDS,
          amount: 4,
          mode: 'unload',
          orders: [
            { resourceId: RES.BOARDS, amount: 4, mode: 'unload' },
            { resourceId: RES.CLAY, amount: 2, mode: 'load' },
          ],
          waitUntilFull: false,
        },
        {
          warehouseId: playerWhId,
          resourceId: RES.CLAY,
          amount: 2,
          mode: 'unload',
          orders: [{ resourceId: RES.CLAY, amount: 2, mode: 'unload' }],
          waitUntilFull: false,
        },
      ],
    });

    // Step simulation so the ship executes its foreign dock stop on island 1
    for (let i = 0; i < 60; i++) world.stepTick();
    // Ship sold 4 boards to AI (earned gold) and bought 2 clay from AI
    expect(ship!.getCargo(RES.BOARDS)).toBeLessThan(6);
    expect(ship!.getCargo(RES.CLAY)).toBeGreaterThan(0);
    expect(world.wallet.gold).not.toBe(goldBefore);
  });

  it('Pillar 5 & 6: generates deterministic random maps and roundtrips full state via Save/Load snapshot', () => {
    const { gameData } = createTwoIslandFixtures();
    const cfg = { seed: 424242, size: 'small' as const };
    const mapA = generateRandomMap(cfg);
    const mapB = generateRandomMap(cfg);

    expect(mapA.id).toBe(mapB.id);
    expect(mapA.islands.length).toBeGreaterThanOrEqual(2);
    expect(mapA.tiles.length).toBe(mapB.tiles.length);
    expect(mapA.tiles[0]).toEqual(mapB.tiles[0]);

    const world = new SimWorld(cfg.seed, mapA, gameData, false, null, false, {
      enforceFertilities: true,
      enableFiniteDeposits: true,
      enableTreeRegrowth: true,
      matchSettings: {
        aiCount: 2,
        enablePirates: true,
        enableDisasters: false,
        startResources: 'abundant',
        randomMapConfig: cfg,
      },
    });
    expect(world.aiOpponents.length).toBe(2);
    expect(world.islandFertilities.size).toBe(mapA.islands.length);

    world.diplomacy.pushProposal(
      FACTIONS.AI_OPPONENT_2,
      'peace',
      250,
      'Friedensangebot',
      world.loop.getTick(),
      500,
    );

    for (let i = 0; i < 30; i++) world.stepTick();

    const snap = world.exportSnapshot();
    expect(snap.matchSettings?.randomMapConfig).toEqual(cfg);
    expect(snap.matchSettings?.aiCount).toBe(2);
    expect(snap.aiStates?.length).toBe(2);
    expect(snap.enforceFertilities).toBe(true);
    expect(snap.enableFiniteDeposits).toBe(true);
    expect(snap.enableTreeRegrowth).toBe(true);

    const restored = SimWorld.fromSnapshot(snap, mapA, gameData);
    expect(restored.aiOpponents.length).toBe(2);
    expect(restored.matchSettings.aiCount).toBe(2);
    expect(restored.matchSettings.enableDisasters).toBe(false);
    expect(restored.matchSettings.randomMapConfig).toEqual(cfg);
    expect(restored.enforceFertilities).toBe(true);
    expect(restored.enableFiniteDeposits).toBe(true);
    expect(restored.enableTreeRegrowth).toBe(true);
    expect(restored.getDiplomaticProposals().length).toBe(1);
    expect(restored.getDiplomaticProposals()[0]?.fromFactionId).toBe(FACTIONS.AI_OPPONENT_2);
  });

  it('Endgame Pillar 1: separates Citizens (Tier 3) vs Merchants (Tier 4) and gates Tier 4/5 Prestige hub upgrades', () => {
    const { gameData, mapData } = createTwoIslandFixtures();

    expect(getRequiredBuildingTier(BUILDINGS.BREWERY, gameData)).toBe(TIER.CITIZENS);
    expect(getRequiredBuildingTier(BUILDINGS.PASTRY_SHOP, gameData)).toBe(TIER.MERCHANTS);
    expect(getRequiredBuildingTier(BUILDINGS.VINEYARD, gameData)).toBe(TIER.MERCHANTS);
    expect(getRequiredBuildingTier(BUILDINGS.WINERY, gameData)).toBe(TIER.MERCHANTS);

    const msL2 = getBuildingUpgradeSpec(BUILDINGS.MAIN_SQUARE, 1);
    expect(msL2?.requiredTier).toBe(TIER.MERCHANTS);
    const whL3 = getBuildingUpgradeSpec(BUILDINGS.WAREHOUSE, 2);
    expect(whL3?.requiredTier).toBe(TIER.ARISTOCRATS);

    const world = new SimWorld(42, mapData, gameData, false, null, true, {
      enforceStorageLimits: true,
      matchSettings: { aiCount: 0, enablePirates: false, enableDisasters: false, startResources: 'abundant' },
    });
    world.wallet.gold = 10000;
    const whRes = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 10, 45);
    expect(whRes.ok).toBe(true);
    if (!whRes.ok) return;
    const whId = whRes.diff.addedBuildings[0]!.id;

    // Give plenty of resources for upgrades
    const inv = world.settlements.get(0)!;
    inv.setCapacity(200);
    inv.add(RES.BOARDS, 60);
    inv.add(RES.BRICKS, 60);
    inv.add(RES.TOOLS, 40);

    // Upgrade Warehouse L0 -> L1 -> L2 works before Aristocrats
    expect(world.upgradeBuilding(whId).ok).toBe(true);
    expect(world.upgradeBuilding(whId).ok).toBe(true);

    // L2 -> L3 (Handelsmetropole) must be tier-locked until Aristocrats (Tier 5)
    const lockedAttempt = world.upgradeBuilding(whId);
    expect(lockedAttempt.ok).toBe(false);
    if (!lockedAttempt.ok) expect(lockedAttempt.reason).toBe('TIER_LOCKED');

    // Place a residential house and promote it to Aristocrats -> syncUnlockedTier unlocks Tier 5
    const houseRes = world.placeBuilding(BUILDINGS.RESIDENTIAL, 8, 10, 45);
    expect(houseRes.ok).toBe(true);
    if (!houseRes.ok) return;
    const houseId = houseRes.diff.addedBuildings[0]!.id;
    world.buildings.get(houseId)!.level = TIER.ARISTOCRATS;
    for (let i = 0; i < TICK_RATE; i++) world.stepTick();
    expect(world.getUnlockedTier()).toBe(TIER.ARISTOCRATS);

    const capBefore = inv.getCapacity();
    const okAttempt = world.upgradeBuilding(whId);
    expect(okAttempt.ok).toBe(true);
    expect(world.buildings.get(whId)?.level).toBe(3);
    expect(inv.getCapacity()).toBeGreaterThan(capBefore);
  });

  it('Endgame Pillar 2: Swordsmen capture an enemy Kontor & entire island intact at <= 20% HP and sync WorldMirror', () => {
    const { gameData, mapData } = createTwoIslandFixtures();
    const world = new SimWorld(77, mapData, gameData, false, null, false, {
      matchSettings: { aiCount: 1, enablePirates: false, enableDisasters: false, startResources: 'standard' },
    });

    // Player settles island 0; AI settles island 1 with Kontor + House + stored boards
    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 10, 45).ok).toBe(true);
    const aiWh = world.placeBuildingForOwner(FACTIONS.AI_OPPONENT, BUILDINGS.WAREHOUSE, 32, 10, 45);
    expect(aiWh.ok).toBe(true);
    if (!aiWh.ok) return;
    const aiWhId = aiWh.diff.addedBuildings[0]!.id;
    const aiHouse = world.placeBuildingForOwner(FACTIONS.AI_OPPONENT, BUILDINGS.RESIDENTIAL, 36, 10, 45);
    expect(aiHouse.ok).toBe(true);
    if (!aiHouse.ok) return;
    const aiHouseId = aiHouse.diff.addedBuildings[0]!.id;

    const aiInv = world.settlements.get(1);
    expect(aiInv).toBeDefined();
    aiInv!.add(RES.BOARDS, 20);
    const expectedMinBoards = Math.floor(aiInv!.get(RES.BOARDS) * 0.5);

    // Sync initial state into a WorldMirror
    const mirror = new WorldMirror(mapData, gameData);
    mirror.applyReady([...world.buildings.values()], world.resources, world.getShipSummaries());
    expect(mirror.grid.getSettlementOwner(33, 11)).toBe(FACTIONS.AI_OPPONENT);

    // Declare war, weaken enemy Kontor to 24% HP, and let a player Swordsman land the capture blow
    world.setDiplomacyAction(FACTIONS.AI_OPPONENT, 'war');
    const whInst = world.buildings.get(aiWhId)!;
    const maxHp = whInst.maxHp ?? 600;
    whInst.hp = Math.ceil(maxHp * 0.24);

    const soldier = new GroundUnitEntity(9001, 'Schwertkämpfer #1', 35, 11, FACTIONS.PLAYER, UNITS.SWORDSMAN);
    soldier.targetBuildingId = whInst.id;
    world.groundUnits.set(soldier.id, soldier);

    // Step ticks and forward diffs to mirror until capture occurs
    let captured = false;
    for (let i = 0; i < 80; i++) {
      const diff = world.stepTick();
      mirror.applyDiff(
        world.resources,
        diff.addedBuildings,
        diff.updatedBuildings,
        diff.removedBuildingIds,
        diff.claimedTiles,
        world.getShipSummaries(),
      );
      if (world.buildings.get(whInst.id)?.ownerId === FACTIONS.PLAYER) {
        captured = true;
        break;
      }
    }

    expect(captured).toBe(true);
    // Kontor & AI house survived intact and now belong to Player
    expect(world.buildings.get(whInst.id)?.ownerId).toBe(FACTIONS.PLAYER);
    expect(world.buildings.get(whInst.id)?.hp).toBe(Math.round(maxHp * 0.5));
    expect(world.buildings.get(aiHouseId)?.ownerId).toBe(FACTIONS.PLAYER);
    // Territory transferred in both SimWorld and WorldMirror
    expect(world.grid.getSettlementOwner(33, 11)).toBe(FACTIONS.PLAYER);
    expect(mirror.grid.getSettlementOwner(33, 11)).toBe(FACTIONS.PLAYER);
    // 50% of stored boards preserved for the conqueror
    expect(world.settlements.get(1)?.get(RES.BOARDS)).toBeGreaterThanOrEqual(expectedMinBoards);
    // Conquer event logged in Chronik
    expect(world.diplomacy.getEvents().some((e) => e.text.includes('erobert'))).toBe(true);
  });

  it('Endgame Pillar 3: Pipette buildable filter allows player structures and rejects natural deposits/ruins', () => {
    expect(isPlayerBuildableId(BUILDINGS.RESIDENTIAL)).toBe(true);
    expect(isPlayerBuildableId(BUILDINGS.GRAVEL_PATH)).toBe(true);
    expect(isPlayerBuildableId(BUILDINGS.PASTRY_SHOP)).toBe(true);
    expect(isPlayerBuildableId(BUILDINGS.VINEYARD)).toBe(true);
    expect(isPlayerBuildableId(BUILDINGS.TREE)).toBe(false);
    expect(isPlayerBuildableId(BUILDINGS.CLAY_DEPOSIT)).toBe(false);
    expect(isPlayerBuildableId(BUILDINGS.SETTLER_RUIN)).toBe(false);
  });

  it('Dynamic Side Quests: spawns, accepts, delivers goods for gold/reputation, and persists via Save/Load', () => {
    const { gameData, mapData } = createTwoIslandFixtures();
    const world = new SimWorld(314, mapData, gameData, false, null, false, {
      matchSettings: { aiCount: 1, enablePirates: false, enableDisasters: false, startResources: 'abundant' },
    });

    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 10, 45).ok).toBe(true);
    const inv = world.settlements.get(0)!;
    inv.setCapacity(200);
    inv.add(RES.BOARDS, 50);
    inv.add(RES.FOOD, 50);

    // Spawn quests until we get a delivery quest (deterministic PRNG)
    let deliveryId = 0;
    for (let attempt = 0; attempt < 12; attempt++) {
      world.spawnSideQuestNow();
      const found = world.getQuestViews().find((q) => q.kind === 'deliver_goods');
      if (found) {
        deliveryId = found.id;
        break;
      }
      for (const q of world.getQuestViews()) world.declineQuest(q.id);
    }
    expect(deliveryId).toBeGreaterThan(0);

    const questBefore = world.getQuestViews().find((q) => q.id === deliveryId)!;
    expect(questBefore.status).toBe('offered');
    expect(world.acceptQuest(deliveryId)).toBe(true);
    expect(world.getQuestViews().find((q) => q.id === deliveryId)?.status).toBe('active');

    // Save/Load preserves active quest state
    const snap = world.exportSnapshot();
    expect(snap.questState?.quests.some((q) => q.id === deliveryId && q.status === 'active')).toBe(true);
    const restored = SimWorld.fromSnapshot(snap, mapData, gameData);
    expect(restored.getQuestViews().some((q) => q.id === deliveryId && q.status === 'active')).toBe(true);

    // Deliver quest -> grants gold reward & increments completed count
    const goldBefore = restored.wallet.gold;
    const res = restored.deliverQuest(deliveryId);
    expect(res.ok).toBe(true);
    expect(restored.wallet.gold).toBe(goldBefore + questBefore.rewardGold);
    expect(restored.getCompletedQuestsCount()).toBe(1);
    expect(restored.getQuestViews().some((q) => q.id === deliveryId)).toBe(false);
  });

  it('Victory System: triggers Metropolis victory, supports Endless continuation & Save/Load, and Domination victory', () => {
    const { gameData, mapData } = createTwoIslandFixtures();
    const world = new SimWorld(515, mapData, gameData, false, null, false, {
      matchSettings: { aiCount: 0, enablePirates: false, enableDisasters: false, startResources: 'abundant' },
    });

    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 10, 45).ok).toBe(true);
    // Place 4 houses on clear grass tiles, promote 1 to Aristocrats and reach >= 80 inhabitants
    let placedHouses = 0;
    for (let hy = 7; hy <= 16 && placedHouses < 4; hy += 2) {
      for (let hx = 7; hx <= 16 && placedHouses < 4; hx += 2) {
        const res = world.placeBuilding(BUILDINGS.RESIDENTIAL, hx, hy, 45);
        if (!res.ok) continue;
        const bid = res.diff.addedBuildings[0]!.id;
        const b = world.buildings.get(bid)!;
        const eb = world.econBuildings.get(bid)!;
        b.level = placedHouses === 0 ? TIER.ARISTOCRATS : TIER.CITIZENS;
        eb.inhabitants = 24;
        placedHouses++;
      }
    }
    expect(placedHouses).toBe(4);

    for (let i = 0; i < TICK_RATE; i++) world.stepTick();

    const v = world.getVictoryState();
    expect(v).not.toBeNull();
    expect(v?.isVictory).toBe(true);
    expect(v?.kind).toBe('metropolis');
    expect(v?.acknowledged).toBe(false);
    expect(v?.stats.inhabitants).toBeGreaterThanOrEqual(80);

    // Acknowledge victory for Endless mode & verify persistence
    expect(world.acknowledgeVictory()).toBe(true);
    expect(world.getVictoryState()?.acknowledged).toBe(true);
    const snap = world.exportSnapshot();
    const restored = SimWorld.fromSnapshot(snap, mapData, gameData);
    expect(restored.getVictoryState()?.kind).toBe('metropolis');
    expect(restored.getVictoryState()?.acknowledged).toBe(true);

    // Domination victory test: AI settles island 1, then Player conquers it via captureWarehouse
    const domWorld = new SimWorld(808, mapData, gameData, false, null, false, {
      matchSettings: { aiCount: 1, enablePirates: false, enableDisasters: false, startResources: 'standard' },
    });
    expect(domWorld.placeBuilding(BUILDINGS.WAREHOUSE, 4, 10, 45).ok).toBe(true);
    const aiWhRes = domWorld.placeBuildingForOwner(FACTIONS.AI_OPPONENT, BUILDINGS.WAREHOUSE, 32, 10, 45);
    expect(aiWhRes.ok).toBe(true);
    if (!aiWhRes.ok) return;
    const aiWhInst = domWorld.buildings.get(aiWhRes.diff.addedBuildings[0]!.id)!;

    // Step 1 second so hadAiWarehouse is recorded, then conquer the last AI Kontor
    for (let i = 0; i < TICK_RATE; i++) domWorld.stepTick();
    expect(domWorld.getVictoryState()).toBeNull();

    expect(domWorld.captureWarehouse(aiWhInst, FACTIONS.PLAYER)).toBe(true);
    for (let i = 0; i < TICK_RATE; i++) domWorld.stepTick();

    const domVictory = domWorld.getVictoryState();
    expect(domVictory).not.toBeNull();
    expect(domVictory?.kind).toBe('domination');
    expect(domVictory?.isVictory).toBe(true);
    expect(domVictory?.stats.islandsConquered).toBe(1);
  });

  it('Progression Pacing: resets happiness after tier-up and requires both Faith & Textiles + 3 Bricks for Settlers', () => {
    const { gameData, mapData } = createTwoIslandFixtures();
    gameData.buildings[BUILDINGS.PAVILION] = createDef(BUILDINGS.PAVILION, 'pavilion', {
      sizeX: 2,
      sizeY: 2,
      radius: 10,
      buildingCosts: { [RES.GOLD]: 50 },
    });

    const world = new SimWorld(909, mapData, gameData, false, null, false, {
      difficulty: 'normal',
      matchSettings: { aiCount: 0, enablePirates: false, enableDisasters: false, startResources: 'standard' },
    });

    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 10, 45).ok).toBe(true);
    // Normal difficulty starts with <= 2 bricks so player must build Clay Pit + Brickyard for Settlers
    expect(world.settlements.get(0)!.get(RES.BRICKS)).toBeLessThanOrEqual(2);

    // Place a house & pavilion on clear tiles inside warehouse radius
    let houseId = 0;
    let pavPlaced = false;
    for (let y = 7; y <= 14 && (!houseId || !pavPlaced); y += 2) {
      for (let x = 7; x <= 14 && (!houseId || !pavPlaced); x += 2) {
        if (!houseId) {
          const r = world.placeBuilding(BUILDINGS.RESIDENTIAL, x, y, 45);
          if (r.ok) houseId = r.diff.addedBuildings[0]!.id;
        } else if (!pavPlaced) {
          const r = world.placeBuilding(BUILDINGS.PAVILION, x, y, 45);
          if (r.ok) pavPlaced = true;
        }
      }
    }
    expect(houseId).toBeGreaterThan(0);
    expect(pavPlaced).toBe(true);

    const eb = world.econBuildings.get(houseId)!;
    eb.storage.add(RES.FOOD, 5);
    eb.happiness = 85;

    // 1. Sailors -> Pioneers resets happiness to 52 so no instant double-upgrade occurs
    for (let i = 0; i < 32; i++) world.stepTick();
    expect(eb.instance.level).toBe(TIER.PIONEERS);
    expect(eb.happiness).toBeLessThanOrEqual(56);

    // 2. Even at high happiness + plenty of bricks + Pavilion, Pioneers must NOT advance without Textiles
    const inv = world.settlements.get(0)!;
    inv.add(RES.BOARDS, 20);
    inv.add(RES.BRICKS, 10);
    eb.happiness = 95;
    for (let i = 0; i < 64; i++) world.stepTick();
    expect(eb.instance.level).toBe(TIER.PIONEERS);

    // 3. Supplying Textiles alongside Pavilion & 3 Bricks unlocks Settlers cleanly
    eb.storage.add(RES.TEXTILE, 4);
    eb.happiness = 95;
    for (let i = 0; i < 32; i++) world.stepTick();
    expect(eb.instance.level).toBe(TIER.SETTLERS);
    expect(eb.happiness).toBeLessThanOrEqual(56);
  });

  it('Gravel Path over Trail: auto-synthesizes GRAVEL_PATH when omitted from game-data.json and replaces TRAIL cleanly in WorldMirror & SimWorld', () => {
    const { gameData, mapData } = createTwoIslandFixtures();
    // Simulate real upstream game-data.json where trail.yaml holds as_gravel_path and no gravel_path.yaml exists
    delete gameData.buildings[BUILDINGS.GRAVEL_PATH];
    gameData.buildings[BUILDINGS.TRAIL]!.actionsets[TIER.PIONEERS] = [{ setId: 'as_gravel_path', weight: 10 }];

    const world = new SimWorld(915, mapData, gameData, false, null, false, {
      matchSettings: { aiCount: 0, enablePirates: false, enableDisasters: false, startResources: 'abundant' },
    });
    const mirror = new WorldMirror(mapData, gameData);

    const whRes = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 10, 45);
    expect(whRes.ok).toBe(true);
    world.settlements.get(0)!.add(RES.BRICKS, 20);
    world.wallet.gold = 5000;

    // Build a 4-tile TRAIL line first
    const trailRes = world.placeRoadLine(7, 10, 10, 10, false, BUILDINGS.TRAIL);
    expect(trailRes.ok).toBe(true);
    if (!trailRes.ok) return;

    mirror.applyReady([...world.buildings.values()], world.settlements.get(0)!.toSnapshot(), world.getShipSummaries());

    // Hover preview and drag preview for GRAVEL_PATH directly over existing TRAIL tiles must both be valid
    const hoverCheck = mirror.validatePreview(BUILDINGS.GRAVEL_PATH, 7, 10, 45);
    expect(hoverCheck.valid).toBe(true);
    const dragPreview = mirror.previewRoadLine(7, 10, 10, 10, false, BUILDINGS.GRAVEL_PATH);
    expect(dragPreview.valid).toBe(true);
    expect(dragPreview.tiles.length).toBe(4);

    // 1. Single-tile click upgrade over a TRAIL tile
    const singleUpgrade = world.placeRoadLine(7, 10, 7, 10, false, BUILDINGS.GRAVEL_PATH);
    expect(singleUpgrade.ok).toBe(true);
    if (!singleUpgrade.ok) return;
    expect(singleUpgrade.diff.addedBuildings.length).toBe(1);
    expect(singleUpgrade.diff.addedBuildings[0]!.buildingId).toBe(BUILDINGS.GRAVEL_PATH);
    expect(singleUpgrade.diff.addedBuildings[0]!.actionSetId).toBe('as_gravel_path');
    expect(world.grid.getRoadTier(7, 10)).toBe(2);
    mirror.applyDiff(
      world.settlements.get(0)!.toSnapshot(),
      singleUpgrade.diff.addedBuildings,
      singleUpgrade.diff.updatedBuildings,
      singleUpgrade.diff.removedBuildingIds,
      singleUpgrade.diff.claimedTiles,
      world.getShipSummaries(),
    );

    // 2. Drag-line GRAVEL_PATH over mixed (1 existing GRAVEL_PATH + 3 TRAIL) tiles
    const lineUpgrade = world.placeRoadLine(7, 10, 10, 10, false, BUILDINGS.GRAVEL_PATH);
    expect(lineUpgrade.ok).toBe(true);
    if (!lineUpgrade.ok) return;
    expect(lineUpgrade.diff.addedBuildings.length).toBe(3);
    expect(lineUpgrade.diff.removedBuildingIds.length).toBe(3);
    // Removed TRAIL IDs must never leak back in updatedBuildings
    const removedSet = new Set(lineUpgrade.diff.removedBuildingIds);
    for (const u of lineUpgrade.diff.updatedBuildings) {
      expect(removedSet.has(u.id)).toBe(false);
    }

    mirror.applyDiff(
      world.settlements.get(0)!.toSnapshot(),
      lineUpgrade.diff.addedBuildings,
      lineUpgrade.diff.updatedBuildings,
      lineUpgrade.diff.removedBuildingIds,
      lineUpgrade.diff.claimedTiles,
      world.getShipSummaries(),
    );

    for (let x = 7; x <= 10; x++) {
      expect(world.grid.getRoadTier(x, 10)).toBe(2);
      expect(mirror.grid.getRoadTier(x, 10)).toBe(2);
      const mid = mirror.grid.getBuildingIdAt(x, 10);
      expect(mirror.buildings.get(mid)?.buildingId).toBe(BUILDINGS.GRAVEL_PATH);
    }
    for (const oldId of removedSet) {
      expect(mirror.buildings.has(oldId)).toBe(false);
    }
  });

  it('Foreign Building Inspector: shows owner & diplomacy stance while redacting enemy internal economy/storage/production data', () => {
    const { gameData, mapData } = createTwoIslandFixtures();
    gameData.buildings[BUILDINGS.WOODEN_TOWER] = createDef(BUILDINGS.WOODEN_TOWER, 'wooden_tower', {
      sizeX: 2,
      sizeY: 2,
      radius: 8,
      buildingCosts: { [RES.GOLD]: 100, [RES.BOARDS]: 4 },
    });
    const world = new SimWorld(922, mapData, gameData, false, null, false, {
      matchSettings: { aiCount: 1, enablePirates: false, enableDisasters: false, startResources: 'abundant' },
    });

    // Player settles island 0, AI settles island 1
    const playerWh = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 10, 45);
    expect(playerWh.ok).toBe(true);
    if (!playerWh.ok) return;
    const playerWhId = playerWh.diff.addedBuildings[0]!.id;

    const aiWh = world.placeBuildingForOwner(FACTIONS.AI_OPPONENT, BUILDINGS.WAREHOUSE, 32, 10, 45);
    expect(aiWh.ok).toBe(true);
    if (!aiWh.ok) return;
    const aiWhId = aiWh.diff.addedBuildings[0]!.id;
    world.settlements.get(1)!.add(RES.BOARDS, 40);
    world.aiWallet.gold = 5000;

    const aiHouse = world.placeBuildingForOwner(FACTIONS.AI_OPPONENT, BUILDINGS.RESIDENTIAL, 36, 10, 45);
    expect(aiHouse.ok).toBe(true);
    if (!aiHouse.ok) return;
    const aiHouseId = aiHouse.diff.addedBuildings[0]!.id;

    const aiLj = world.placeBuildingForOwner(FACTIONS.AI_OPPONENT, BUILDINGS.LUMBERJACK, 36, 13, 45);
    expect(aiLj.ok).toBe(true);
    if (!aiLj.ok) return;
    const aiLjId = aiLj.diff.addedBuildings[0]!.id;

    let aiTowerId = 0;
    for (let ty = 6; ty <= 17 && !aiTowerId; ty += 2) {
      for (let tx = 35; tx <= 42 && !aiTowerId; tx += 2) {
        const res = world.placeBuildingForOwner(FACTIONS.AI_OPPONENT, BUILDINGS.WOODEN_TOWER, tx, ty, 45);
        if (res.ok) aiTowerId = res.diff.addedBuildings[0]!.id;
      }
    }
    expect(aiTowerId).toBeGreaterThan(0);

    // Seed AI buildings with internal inventory & production state to ensure none of it leaks
    world.settlements.get(1)!.add(RES.BOARDS, 42);
    const aiHouseEb = world.econBuildings.get(aiHouseId)!;
    aiHouseEb.inhabitants = 5;
    aiHouseEb.happiness = 88;
    const aiLjEb = world.econBuildings.get(aiLjId)!;
    aiLjEb.producing = true;
    aiLjEb.storage.add(RES.BOARDS, 4);

    // 1. Own player Kontor keeps full hubInfo, ownerName & isForeign = false
    const ownInfo = world.inspectBuilding(playerWhId)!;
    expect(ownInfo.isForeign).toBe(false);
    expect(ownInfo.ownerName).toBe('Dein Reich');
    expect(ownInfo.hubInfo).toBeDefined();

    // 2. Foreign AI Kontor (neutral) exposes owner + stance + HP + diplomatic hint, but NO hubInfo/storage/upkeep/upgrade
    const aiWhInfo = world.inspectBuilding(aiWhId)!;
    expect(aiWhInfo.isForeign).toBe(true);
    expect(aiWhInfo.ownerId).toBe(FACTIONS.AI_OPPONENT);
    expect(aiWhInfo.ownerName).toBe('Vasco da Gama');
    expect(aiWhInfo.ownerKind).toBe('ai');
    expect(aiWhInfo.diplomaticStance).toBe('neutral');
    expect(aiWhInfo.maxHp).toBeGreaterThan(0);
    expect(aiWhInfo.hubInfo).toBeUndefined();
    expect(aiWhInfo.upgradeInfo).toBeUndefined();
    expect(aiWhInfo.upkeepPerMin).toBeUndefined();
    expect(aiWhInfo.radiusInfo).toBeUndefined();
    expect(Object.keys(aiWhInfo.storage).length).toBe(0);
    expect(aiWhInfo.serviceDetails?.note).toContain('Handelsvertrag');

    // Declaring war updates diplomaticStance and switches Kontor hint to conquest rule
    world.diplomacy.setStance(FACTIONS.PLAYER, FACTIONS.AI_OPPONENT, 'war', 1);
    const aiWhWar = world.inspectBuilding(aiWhId)!;
    expect(aiWhWar.diplomaticStance).toBe('war');
    expect(aiWhWar.serviceDetails?.note).toContain('Schwertkämpfer');

    // 3. Foreign AI House hides inhabitants, happiness, needs, taxes
    const aiHouseInfo = world.inspectBuilding(aiHouseId)!;
    expect(aiHouseInfo.isForeign).toBe(true);
    expect(aiHouseInfo.ownerName).toBe('Vasco da Gama');
    expect(aiHouseInfo.residentialDetails).toBeUndefined();
    expect(aiHouseInfo.inhabitants).toBe(0);
    expect(aiHouseInfo.happiness).toBe(0);

    // 4. Foreign AI Producer hides productionDetails, storage, upkeep, producing flag, and harvest radius
    const aiLjInfo = world.inspectBuilding(aiLjId)!;
    expect(aiLjInfo.isForeign).toBe(true);
    expect(aiLjInfo.ownerName).toBe('Vasco da Gama');
    expect(aiLjInfo.productionDetails).toBeUndefined();
    expect(aiLjInfo.producing).toBe(false);
    expect(aiLjInfo.canPause).toBeUndefined();
    expect(aiLjInfo.radiusInfo).toBeUndefined();
    expect(Object.keys(aiLjInfo.storage).length).toBe(0);

    // 5. Foreign AI Tower exposes only its own combat danger radius (siblingCount = 0)
    const aiTowerInfo = world.inspectBuilding(aiTowerId)!;
    expect(aiTowerInfo.isForeign).toBe(true);
    expect(aiTowerInfo.ownerName).toBe('Vasco da Gama');
    expect(aiTowerInfo.radiusInfo?.kind).toBe('combat');
    expect(aiTowerInfo.radiusInfo?.siblingCount).toBe(0);
  });

  it('Building Animations: animates Windmill blades & multi-frame buildings and keeps continuous production smoothly in work action', () => {
    // 1. Windmill visual specs: full speed when grinding, gentle breeze when idle, frozen when paused/constructing
    const baseWindmill = {
      id: 42,
      buildingId: BUILDINGS.WINDMILL,
      x: 10,
      y: 10,
      sizeX: 2,
      sizeY: 2,
      rotation: 45,
      actionSetId: 'as_windmill0',
      action: 'work',
      level: TIER.CITIZENS,
      ownerId: FACTIONS.PLAYER,
    };
    const wmWork = resolveBuildingAnimationSpec(baseWindmill);
    expect(wmWork.animate).toBe(true);
    expect(wmWork.preferredActions[0]).toBe('work');
    expect(wmWork.speedMultiplier).toBe(1.0);

    const wmIdle = resolveBuildingAnimationSpec({ ...baseWindmill, action: 'idle' });
    expect(wmIdle.animate).toBe(true);
    expect(wmIdle.preferredActions[0]).toBe('work');
    expect(wmIdle.speedMultiplier).toBeGreaterThan(0);
    expect(wmIdle.speedMultiplier).toBeLessThan(1.0);

    const wmPaused = resolveBuildingAnimationSpec({ ...baseWindmill, paused: true });
    expect(wmPaused.animate).toBe(false);
    expect(wmPaused.preferredActions[0]).toBe('idle');

    const wmSite = resolveBuildingAnimationSpec({ ...baseWindmill, underConstruction: true });
    expect(wmSite.animate).toBe(false);
    expect(wmSite.preferredActions[0]).toBe('idle');

    // Market square & animal pastures stay lively; standard workshops follow their active action
    const sqSpec = resolveBuildingAnimationSpec({
      ...baseWindmill,
      buildingId: BUILDINGS.MAIN_SQUARE,
      actionSetId: 'as_mainsquare0',
      action: 'idle',
    });
    expect(sqSpec.preferredActions[0]).toBe('work');

    const bakeryIdle = resolveBuildingAnimationSpec({
      ...baseWindmill,
      buildingId: BUILDINGS.BAKERY,
      actionSetId: 'as_bakery0',
      action: 'idle',
    });
    expect(bakeryIdle.preferredActions[0]).toBe('idle');

    // 2. Windmill frame progression covers all 35 frames at a calm ~4.8s pace (never 500ms strobe)
    const seenFrames = new Set<number>();
    for (let t = 0; t < 6000; t += 100) {
      seenFrames.add(computeBuildingAnimFrame(t, 42, 2000, 35, wmWork.speedMultiplier, wmWork));
    }
    expect(seenFrames.size).toBeGreaterThanOrEqual(28);
    expect(computeBuildingAnimFrame(500, 42, 2000, 35, 0, wmWork)).toBe(0);
    expect(computeBuildingAnimFrame(500, 42, 2000, 1, 1.0, wmWork)).toBe(0);
    const fA = computeBuildingAnimFrame(0, 10, 2000, 35, wmWork.speedMultiplier, wmWork);
    const fB = computeBuildingAnimFrame(0, 11, 2000, 35, wmWork.speedMultiplier, wmWork);
    expect(fA).not.toBe(fB);

    // 2b. Sheep pastures move calmly (never turbo even with 500ms fallback), ALWAYS forward (no moonwalk),
    // include multi-stop grazing pauses, and desynchronize across neighboring pastures
    const pastureSpec = resolveBuildingAnimationSpec({
      ...baseWindmill,
      buildingId: BUILDINGS.PASTURE,
      actionSetId: 'as_pasture0',
      action: 'work',
    });
    expect(pastureSpec.minDurationMs).toBeGreaterThanOrEqual(18000);
    expect(pastureSpec.restFraction).toBeGreaterThan(0);
    expect(pastureSpec.multiPause).toBe(true);

    // Over 1 second, a 200-frame sheep pasture should advance at most ~18 frames (calm walk, not 200-frame turbo)
    const pastureFrames1s = new Set<number>();
    for (let t = 0; t < 1000; t += 50) {
      pastureFrames1s.add(computeBuildingAnimFrame(t, 101, 500, 200, pastureSpec.speedMultiplier, pastureSpec));
    }
    expect(pastureFrames1s.size).toBeLessThanOrEqual(18);

    // Verify animals NEVER walk backward across 10 different entity IDs and include grazing pauses
    for (let id = 100; id < 110; id++) {
      let prev = computeBuildingAnimFrame(0, id, 10000, 200, pastureSpec.speedMultiplier, pastureSpec);
      for (let t = 100; t <= 30000; t += 100) {
        const cur = computeBuildingAnimFrame(t, id, 10000, 200, pastureSpec.speedMultiplier, pastureSpec);
        const delta = cur - prev;
        // Must either stay paused (0), advance forward (>0, small step), or wrap cleanly near 199 -> 0
        const validForwardOrWrap = (delta >= 0 && delta <= 10) || (prev >= 185 && cur <= 15);
        expect(validForwardOrWrap).toBe(true);
        prev = cur;
      }
    }

    // Verify grazing rest pauses exist over a full cycle (consecutive 300ms samples hold the same pose)
    let holdStreak = 0;
    let maxHoldStreak = 0;
    let prevF = -1;
    for (let t = 0; t < 28000; t += 300) {
      const f = computeBuildingAnimFrame(t, 101, 10000, 200, pastureSpec.speedMultiplier, pastureSpec);
      if (f === prevF) {
        holdStreak++;
        if (holdStreak > maxHoldStreak) maxHoldStreak = holdStreak;
      } else {
        holdStreak = 0;
      }
      prevF = f;
    }
    expect(maxHoldStreak).toBeGreaterThanOrEqual(3);

    // Signal fire flickers smoothly (~1.2-1.5s loop -> ~8-12 FPS, neither 500ms strobe nor choppy 3.5 FPS)
    const fireSpec = resolveBuildingAnimationSpec({
      ...baseWindmill,
      buildingId: BUILDINGS.SIGNAL_FIRE,
      actionSetId: 'as_signalfire0',
      action: 'idle',
    });
    expect(fireSpec.minDurationMs).toBeGreaterThanOrEqual(1100);
    expect(fireSpec.minDurationMs).toBeLessThanOrEqual(1600);
    const fireFrames1s = new Set<number>();
    for (let t = 0; t < 1000; t += 50) {
      fireFrames1s.add(computeBuildingAnimFrame(t, 77, 1400, 10, fireSpec.speedMultiplier, fireSpec));
    }
    expect(fireFrames1s.size).toBeGreaterThanOrEqual(6);

    // 3. Continuous production keeps action='work' across consecutive cycles without 1-tick idle flicker
    const { gameData, mapData } = createTwoIslandFixtures();
    gameData.buildings[BUILDINGS.WINDMILL] = createDef(BUILDINGS.WINDMILL, 'windmill', {
      sizeX: 2,
      sizeY: 2,
      radius: 8,
      buildingCosts: { [RES.GOLD]: 100 },
      storage: { type: 'SlotsStorage', slotSizes: { [RES.CORN]: 8, [RES.FLOUR]: 8 } },
      productionLines: [{ id: 'flour', time: 1, consumes: [[RES.CORN, -1]], produces: [[RES.FLOUR, 1]] }],
      actionsets: { [TIER.SAILORS]: [{ setId: 'as_windmill0', weight: 10 }] },
    });
    gameData.actionSetIndex['as_windmill0'] = {
      idle: { 45: { durationMs: 5000, frames: ['idle_0'] } },
      work: { 45: { durationMs: 2000, frames: ['w0', 'w1', 'w2'] } },
    };

    const world = new SimWorld(955, mapData, gameData, false, null, false, {
      matchSettings: { aiCount: 0, enablePirates: false, enableDisasters: false, startResources: 'abundant' },
    });
    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 10, 45).ok).toBe(true);
    let wmId = 0;
    for (let ty = 7; ty <= 14 && !wmId; ty += 2) {
      for (let tx = 8; tx <= 14 && !wmId; tx += 2) {
        const res = world.placeBuilding(BUILDINGS.WINDMILL, tx, ty, 45);
        if (res.ok) wmId = res.diff.addedBuildings[0]!.id;
      }
    }
    expect(wmId).toBeGreaterThan(0);

    const eb = world.econBuildings.get(wmId)!;
    eb.storage.add(RES.CORN, 2);
    // Start cycle 1
    world.stepTick();
    expect(eb.instance.action).toBe('work');

    // Step across cycle 1 completion into cycle 2: action must NEVER flicker to 'idle' while corn remains
    for (let i = 0; i < TICK_RATE * 2 + 2; i++) {
      world.stepTick();
      if (eb.storage.get(RES.CORN) > 0 || eb.producing) {
        expect(eb.instance.action).toBe('work');
      }
    }
    expect(eb.storage.get(RES.FLOUR)).toBe(2);

    // Once corn is exhausted and cycle 2 finishes, next tick cleanly transitions to 'idle'
    world.stepTick();
    expect(eb.instance.action).toBe('idle');
  });
});



