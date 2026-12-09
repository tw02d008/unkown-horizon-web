import { TilemapPipe } from '@pixi/tilemap';
import { Matrix } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { collectSameTypeRangeCircles } from '../src/render/BuildPreview';
import { patchTilemapPipeUniforms } from '../src/render/layers/patchTilemapPipe';
import { extractTerritoryBorderSegments } from '../src/render/TerritoryBorderOverlay';
import { BUILDINGS, FACTIONS, GROUND_ID, RES, TIER } from '../src/shared/constants';
import { getBuildingRadiusInfo, getRequiredBuildingTier } from '../src/shared/progression';
import type { BuildingDef, GameData, MapData, MapTileTuple } from '../src/shared/types';
import { SimWorld } from '../src/sim/world/SimWorld';
import { PanelRenderGuard } from '../src/ui/domStability';
import { pickDefaultMapEntry, sortMapsForMenu } from '../src/ui/StartOverlay';
import { parseTouchPreference, TouchGestureTracker } from '../src/ui/TouchController';

function createMinimalBuildingDef(
  id: number,
  key: string,
  opts: Partial<BuildingDef> = {},
): BuildingDef {
  return {
    id,
    key,
    name: key,
    baseclass: 'production',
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
    depositResources: {},
    actionsets: opts.actionsets ?? { 0: [{ setId: 'as_test', weight: 1 }] },
  };
}

function createSyntheticFixtures(): { gameData: GameData; mapData: MapData } {
  const tiles: MapTileTuple[] = [];
  for (let y = 0; y < 24; y++) {
    for (let x = 0; x < 24; x++) {
      const inIsland = x >= 4 && x <= 19 && y >= 4 && y <= 19;
      if (!inIsland) {
        tiles.push([x, y, GROUND_ID.DEEP_WATER, 'straight', 45, -1]);
      } else if (x === 4 || x === 19 || y === 4 || y === 19) {
        tiles.push([x, y, GROUND_ID.BEACH_SHALLOW, 'straight', 45, 0]);
      } else {
        tiles.push([x, y, GROUND_ID.GRASS, 'straight', 45, 0]);
      }
    }
  }

  const mapData: MapData = {
    id: 'synthetic-test',
    name: 'Synthetic Test',
    properties: {},
    bounds: { minX: 0, maxX: 23, minY: 0, maxY: 23, width: 24, height: 24 },
    islands: [{ id: 0, minX: 4, maxX: 19, minY: 4, maxY: 19, tileCount: 256 }],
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
      startResources: { [RES.BOARDS]: 40, [RES.FOOD]: 20, [RES.TOOLS]: 20, [RES.BRICKS]: 20 },
      playerStartRes: { [RES.GOLD]: 10000 },
      storageBuildingCapacity: {},
    },
    buildings: {
      [BUILDINGS.WAREHOUSE]: createMinimalBuildingDef(BUILDINGS.WAREHOUSE, 'warehouse', {
        sizeX: 3,
        sizeY: 3,
        radius: 10,
        buildingCosts: { [RES.GOLD]: 500 },
      }),
      [BUILDINGS.STORAGE]: createMinimalBuildingDef(BUILDINGS.STORAGE, 'storage', {
        sizeX: 2,
        sizeY: 2,
        radius: 8,
        cost: 5,
        buildingCosts: { [RES.GOLD]: 200, [RES.BOARDS]: 4 },
      }),
      [BUILDINGS.BARRACKS]: createMinimalBuildingDef(BUILDINGS.BARRACKS, 'barracks', {
        sizeX: 2,
        sizeY: 2,
        cost: 15,
        buildingCosts: { [RES.GOLD]: 200, [RES.BOARDS]: 4 },
      }),
      [BUILDINGS.RESIDENTIAL]: createMinimalBuildingDef(BUILDINGS.RESIDENTIAL, 'residential', {
        sizeX: 2,
        sizeY: 2,
        radius: 12,
        inhabitants: 2,
        actionsets: {
          0: [{ setId: 'as_tent', weight: 1 }],
          1: [{ setId: 'as_pioneer', weight: 1 }],
        },
      }),
      [BUILDINGS.FISHER]: createMinimalBuildingDef(BUILDINGS.FISHER, 'fisher', {
        sizeX: 2,
        sizeY: 2,
        cost: 10,
        costInactive: 2,
        buildingCosts: { [RES.GOLD]: 100, [RES.BOARDS]: 4 },
        storage: { type: 'SlotsStorage', slotSizes: { [RES.FISH]: 5, [RES.FOOD]: 5 } },
        productionLines: [
          { id: 'fish', time: 30, consumes: [[RES.FISH, -1]], produces: [[RES.FOOD, 1]] },
        ],
      }),
      [BUILDINGS.LUMBERJACK]: createMinimalBuildingDef(BUILDINGS.LUMBERJACK, 'lumberjack', {
        sizeX: 2,
        sizeY: 2,
        radius: 8,
        cost: 5,
        costInactive: 1,
        buildingCosts: { [RES.GOLD]: 100, [RES.BOARDS]: 4 },
        storage: { type: 'SlotsStorage', slotSizes: { [RES.TREES]: 5, [RES.BOARDS]: 5 } },
        productionLines: [
          { id: 'boards', time: 20, consumes: [[RES.TREES, -1]], produces: [[RES.BOARDS, 1]] },
        ],
      }),
      [BUILDINGS.BRICKYARD]: createMinimalBuildingDef(BUILDINGS.BRICKYARD, 'brickyard', {
        sizeX: 2,
        sizeY: 2,
        tier: 1,
        cost: 10,
        productionLines: [
          { id: 'bricks', time: 30, consumes: [[RES.CLAY, -1]], produces: [[RES.BRICKS, 1]] },
        ],
      }),
      [BUILDINGS.TRAIL]: createMinimalBuildingDef(BUILDINGS.TRAIL, 'trail', {
        sizeX: 1,
        sizeY: 1,
        buildingCosts: { [RES.GOLD]: 5 },
      }),
      [BUILDINGS.LOOKOUT]: createMinimalBuildingDef(BUILDINGS.LOOKOUT, 'lookout', {
        sizeX: 2,
        sizeY: 2,
        radius: 8,
      }),
    },
    units: {},
    buildMenuPerTier: [],
    buildMenuPerType: [],
    actionSetIndex: {},
    tileSetIndex: {},
  };

  return { gameData, mapData };
}

describe('UX & Bugfix verification suite', () => {
  it('patches @pixi/tilemap TilemapPipe.execute to read active globalUniformData instead of stale _activeUniforms.at(-1)', () => {
    patchTilemapPipeUniforms();

    const activeProj = new Matrix(1, 0, 0, 1, 0, 0);
    const activeWorld = new Matrix(1, 0, 0, 1, 50, 25);
    const staleFilterProj = new Matrix(2.5, 0, 0, 2.5, -300, -180);
    const staleFilterWorld = new Matrix(1, 0, 0, 1, -220, -140);

    const outProjTrans = new Matrix();
    const outAnimFrame = new Float32Array(2);
    let adaptorCalled = false;

    const fakePipe = {
      renderer: {
        globalUniforms: {
          globalUniformData: {
            projectionMatrix: activeProj,
            worldTransformMatrix: activeWorld,
            offset: { x: 10, y: 5 },
          },
          // Stale filter uniform left at the end of _activeUniforms after FilterSystem.pop()
          _activeUniforms: [
            { uniforms: { uProjectionMatrix: staleFilterProj, uWorldTransformMatrix: staleFilterWorld } },
          ],
        },
      },
      tileAnim: [3, 4] as [number, number],
      adaptor: {
        pipe_uniforms: {
          uniforms: {
            u_proj_trans: outProjTrans,
            u_anim_frame: outAnimFrame,
          },
          update: () => {},
        },
        execute: () => {
          adaptorCalled = true;
        },
      },
    };

    const fakeTilemap = {
      isRenderable: true,
      groupBlendMode: 'normal',
      state: { blendMode: 'normal' },
      worldTransform: new Matrix(1, 0, 0, 1, 100, 200),
      compositeParent: false,
    };

    (TilemapPipe.prototype.execute as unknown as (this: typeof fakePipe, arg: { tilemap: typeof fakeTilemap }) => void).call(
      fakePipe,
      { tilemap: fakeTilemap },
    );

    expect(adaptorCalled).toBe(true);
    // Expected tx = (50 - 10) + 100 = 140, ty = (25 - 5) + 200 = 220 (NOT stale filter's -520 / -320)
    expect(outProjTrans.a).toBe(1);
    expect(outProjTrans.tx).toBe(140);
    expect(outProjTrans.ty).toBe(220);
    expect(outAnimFrame[0]).toBe(3);
    expect(outAnimFrame[1]).toBe(4);
  });

  it('repairs damaged buildings and ships over time and persists mid-repair state across Save/Load', () => {
    const { gameData, mapData } = createSyntheticFixtures();
    const world = new SimWorld(1602, mapData, gameData, false, null, false);

    // Place Kontor on coast (x=4 is coastline, x=5,6 is grass)
    const whRes = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45);
    expect(whRes.ok).toBe(true);
    if (!whRes.ok) return;
    const whId = whRes.diff.addedBuildings[0]!.id;
    const wh = world.buildings.get(whId)!;
    wh.hp = 400;

    // Starting repair should NOT instantly heal to 600
    expect(world.repairBuilding(whId)).not.toBeNull();
    expect(wh.hp).toBe(400);
    expect(world.inspectBuilding(whId)?.repairing).toBe(true);

    // Halfway through repair, HP has risen partially and survives Save/Load
    for (let t = 0; t < 80; t++) world.stepTick();
    expect(wh.hp).toBeGreaterThan(400);
    expect(wh.hp).toBeLessThan(600);

    const snap = world.exportSnapshot('synthetic-test');
    const restored = SimWorld.fromSnapshot(JSON.parse(JSON.stringify(snap)), mapData, gameData);
    expect(restored.inspectBuilding(whId)?.repairing).toBe(true);

    for (let t = 0; t < 200 && restored.inspectBuilding(whId)?.repairing; t++) {
      restored.stepTick();
    }
    expect(restored.inspectBuilding(whId)?.repairing).toBeFalsy();
    expect(restored.buildings.get(whId)?.hp).toBe(600);

    // Ship timed repair near Kontor
    const ship = [...world.ships.values()].find((s) => s.ownerId === FACTIONS.PLAYER);
    expect(ship).toBeDefined();
    if (!ship) return;
    ship.x = 3;
    ship.y = 9;
    ship.hp = 75;
    expect(world.repairShip(ship.id)).toBe(true);
    expect(ship.repairing).toBe(true);
    expect(ship.hp).toBe(75);
    for (let t = 0; t < 240 && ship.repairing; t++) {
      world.stepTick();
    }
    expect(ship.repairing).toBe(false);
    expect(ship.hp).toBe(ship.maxHp);
  });

  it('computes production vs demand resource flows and population food overview in EconomyStats', () => {
    const { gameData, mapData } = createSyntheticFixtures();
    const world = new SimWorld(1602, mapData, gameData, false, null, false);

    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45).ok).toBe(true);
    expect(world.placeBuilding(BUILDINGS.RESIDENTIAL, 8, 8, 45).ok).toBe(true);
    expect(world.placeBuilding(BUILDINGS.RESIDENTIAL, 10, 8, 45).ok).toBe(true);
    expect(world.placeBuilding(BUILDINGS.FISHER, 4, 12, 45).ok).toBe(true);

    const stats = world.getEconomyStats();
    expect(stats.population).toBeDefined();
    expect(stats.population?.houseCount).toBe(2);
    expect(stats.population?.totalInhabitants).toBe(4);
    expect(stats.population?.maxInhabitants).toBe(8);
    // 2 houses consume 2.0 food/min; 1 fisher (time 30s, output 1) produces 2.0 food/min
    expect(stats.population?.foodDemandPerMin).toBe(2);
    expect(stats.population?.foodProductionPerMin).toBe(2);

    const foodFlow = stats.resourceFlows?.find((f) => f.resId === RES.FOOD);
    expect(foodFlow).toBeDefined();
    expect(foodFlow?.productionPerMin).toBe(2);
    expect(foodFlow?.residentDemandPerMin).toBe(2);
    expect(foodFlow?.netPerMin).toBe(0);
  });

  it('locks higher-tier buildings until residential tiers advance when enforceTierUnlocks is enabled', () => {
    const { gameData, mapData } = createSyntheticFixtures();
    const world = new SimWorld(1602, mapData, gameData, false, null, true);

    expect(getRequiredBuildingTier(BUILDINGS.WAREHOUSE)).toBe(TIER.SAILORS);
    expect(getRequiredBuildingTier(BUILDINGS.BRICKYARD)).toBe(TIER.PIONEERS);
    expect(getRequiredBuildingTier(BUILDINGS.SMELTERY)).toBe(TIER.SETTLERS);
    expect(getRequiredBuildingTier(BUILDINGS.BAKERY)).toBe(TIER.CITIZENS);

    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45).ok).toBe(true);
    const lockedRes = world.placeBuilding(BUILDINGS.BRICKYARD, 8, 8, 45);
    expect(lockedRes.ok).toBe(false);
    if (!lockedRes.ok) expect(lockedRes.reason).toBe('TIER_LOCKED');

    // Place a residential house, feed it, and step until it upgrades to Pioneers
    const houseRes = world.placeBuilding(BUILDINGS.RESIDENTIAL, 8, 8, 45);
    expect(houseRes.ok).toBe(true);
    if (!houseRes.ok) return;
    const houseId = houseRes.diff.addedBuildings[0]!.id;
    const eb = world.econBuildings.get(houseId)!;
    eb.storage.add(RES.FOOD, 4);
    eb.happiness = 85;

    for (let t = 0; t < 40 && world.getUnlockedTier() < TIER.PIONEERS; t++) {
      world.stepTick();
    }
    expect(world.getUnlockedTier()).toBe(TIER.PIONEERS);

    // Pioneer buildings are now unlocked
    expect(world.placeBuilding(BUILDINGS.BRICKYARD, 10, 8, 45).ok).toBe(true);

    // Save/Load preserves unlockedTier and enforceTierUnlocks
    const snap = world.exportSnapshot('synthetic-test');
    const restored = SimWorld.fromSnapshot(JSON.parse(JSON.stringify(snap)), mapData, gameData);
    expect(restored.getUnlockedTier()).toBe(TIER.PIONEERS);
    expect(restored.enforceTierUnlocks).toBe(true);
  });

  it('extracts closed territory border segments distinguishing inland frontiers from coastal edges', () => {
    const { gameData, mapData } = createSyntheticFixtures();
    const world = new SimWorld(1602, mapData, gameData, false, null, false);

    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45).ok).toBe(true);
    const segments = extractTerritoryBorderSegments(world.grid, 45);

    expect(segments.length).toBeGreaterThan(0);
    expect(segments.some((s) => s.ownerId === FACTIONS.PLAYER && s.inland)).toBe(true);
    expect(segments.some((s) => s.ownerId === FACTIONS.PLAYER && !s.inland)).toBe(true);
  });

  it('provides residential happiness breakdown, shared island storage on hubs, honest radii, and fire/ruin chronicle logs', () => {
    const { gameData, mapData } = createSyntheticFixtures();
    const world = new SimWorld(1602, mapData, gameData, false, null, false);

    // Honest radius classification: road processors like Weaver show NO circle; Farm/Warehouse/MainSquare/Tower do
    expect(getBuildingRadiusInfo(BUILDINGS.WEAVER, gameData)).toBeNull();
    expect(getBuildingRadiusInfo(BUILDINGS.BRICKYARD, gameData)).toBeNull();
    expect(getBuildingRadiusInfo(BUILDINGS.FARM, gameData)?.kind).toBe('harvest');
    expect(getBuildingRadiusInfo(BUILDINGS.WAREHOUSE, gameData)?.kind).toBe('territory');
    expect(getBuildingRadiusInfo(BUILDINGS.MAIN_SQUARE, gameData)?.kind).toBe('service');
    expect(getBuildingRadiusInfo(BUILDINGS.WOODEN_TOWER, gameData)?.kind).toBe('combat');

    const whRes = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45);
    expect(whRes.ok).toBe(true);
    if (!whRes.ok) return;
    const whId = whRes.diff.addedBuildings[0]!.id;

    // Warehouse hub inspector exposes shared island inventory rather than empty local storage
    const whInsp = world.inspectBuilding(whId);
    expect(whInsp?.hubInfo).toBeDefined();
    expect(whInsp?.hubInfo?.marketCarts).toBe(3);
    expect(whInsp?.hubInfo?.sharedInventory[RES.BOARDS]).toBeGreaterThan(0);

    // Residential inspector exposes happiness delta & need checklist
    const hRes = world.placeBuilding(BUILDINGS.RESIDENTIAL, 8, 8, 45);
    expect(hRes.ok).toBe(true);
    if (!hRes.ok) return;
    const houseId = hRes.diff.addedBuildings[0]!.id;
    const hInsp = world.inspectBuilding(houseId);
    expect(hInsp?.residentialDetails).toBeDefined();
    expect(hInsp?.residentialDetails?.hasRoad).toBe(false);
    expect(hInsp?.residentialDetails?.needs.some((n) => n.label === 'Nahrung' && !n.satisfied)).toBe(true);
    expect(hInsp?.residentialDetails?.needs.some((n) => n.label === 'Gemeinschaft' && n.satisfied)).toBe(true);

    // Triggering fire and letting it burn to ruin writes danger events with coordinates into chronicle
    world.triggerFire(houseId);
    const afterIgnite = world.getDiplomaticEvents();
    expect(afterIgnite.some((e) => e.kind === 'danger' && e.text.includes('Brand') && e.x === 8)).toBe(true);

    for (let t = 0; t < 500; t++) world.stepTick();
    const afterRuin = world.getDiplomaticEvents();
    expect(afterRuin.some((e) => e.kind === 'danger' && e.text.includes('Ruine') && e.x === 8)).toBe(true);
  });

  it('classifies touch taps, camera drags, multi-touch pinches, and long-presses without accidental clicks', () => {
    expect(parseTouchPreference('touch')).toBe('touch');
    expect(parseTouchPreference('desktop')).toBe('desktop');
    expect(parseTouchPreference('auto')).toBe('auto');
    expect(parseTouchPreference('unknown')).toBe('auto');

    const tracker = new TouchGestureTracker();

    // 1. Clean touch tap with minor finger jitter (<= 14px)
    expect(tracker.onPointerDown(1, 100, 100, 'touch')).toEqual({ isMultiTouch: false, isFirstPointer: true });
    expect(tracker.onPointerMove(1, 108, 106).movedBeyondTap).toBe(false);
    expect(tracker.onPointerUp(1, 108, 106)).toBe('tap');

    // 2. Single-finger pan drag (> 14px) never fires tap
    tracker.onPointerDown(2, 200, 200, 'touch');
    expect(tracker.onPointerMove(2, 240, 210).movedBeyondTap).toBe(true);
    expect(tracker.onPointerUp(2, 240, 210)).toBe('drag');

    // 3. Two-finger pinch-zoom suppresses tap on BOTH finger releases even if finger 1 barely moved
    expect(tracker.onPointerDown(3, 300, 300, 'touch').isMultiTouch).toBe(false);
    expect(tracker.onPointerDown(4, 380, 300, 'touch').isMultiTouch).toBe(true);
    expect(tracker.onPointerUp(4, 420, 300)).toBe('pinch');
    expect(tracker.onPointerUp(3, 300, 300)).toBe('pinch');

    // 4. Long-press consumed suppresses trailing pointerup tap
    tracker.onPointerDown(5, 150, 150, 'touch');
    tracker.markLongPressConsumed();
    expect(tracker.onPointerUp(5, 151, 151)).toBe('longpress-consumed');

    // 5. Pointercancel cleans up active pointers cleanly
    tracker.onPointerDown(6, 50, 50, 'touch');
    tracker.onPointerCancel(6);
    expect(tracker.activeCount).toBe(0);
    expect(tracker.onPointerUp(6, 50, 50)).toBe('ignore');
  });

  it('deducts real monthly upkeep, enforces difficulty caps & storage limits, supports pausing and 50% demolish refunds', () => {
    const { gameData, mapData } = createSyntheticFixtures();

    const normalWorld = new SimWorld(1602, mapData, gameData, false, null, false, {
      difficulty: 'normal',
      enableConstructionSites: false,
      enforceStorageLimits: true,
    });
    const hardWorld = new SimWorld(1602, mapData, gameData, false, null, false, {
      difficulty: 'hard',
      enableConstructionSites: false,
      enforceStorageLimits: true,
    });

    // Difficulty caps starting gold & goods
    expect(normalWorld.wallet.gold).toBe(6000);
    expect(hardWorld.wallet.gold).toBe(3500);

    expect(normalWorld.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45).ok).toBe(true);
    expect(hardWorld.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45).ok).toBe(true);
    const inv = normalWorld.settlements.get(0)!;
    const hardInv = hardWorld.settlements.get(0)!;
    expect(inv.get(RES.BOARDS)).toBe(24);
    expect(hardInv.get(RES.BOARDS)).toBe(16);

    // Storage limit is 40 with 1 Kontor, and expands to 70 after building a Storage tent
    expect(inv.getCapacity()).toBe(40);
    inv.add(RES.BOARDS, 999);
    expect(inv.get(RES.BOARDS)).toBe(40);

    expect(normalWorld.placeBuilding(BUILDINGS.STORAGE, 8, 8, 45).ok).toBe(true);
    expect(inv.getCapacity()).toBe(70);

    // Place a fisher (cost: 10, costInactive: 2) and check upkeep deduction after 480 ticks (30s)
    const fishRes = normalWorld.placeBuilding(BUILDINGS.FISHER, 4, 12, 45);
    expect(fishRes.ok).toBe(true);
    if (!fishRes.ok) return;
    const fishId = fishRes.diff.addedBuildings[0]!.id;
    const fishEb = normalWorld.econBuildings.get(fishId)!;
    fishEb.storage.add(RES.FISH, 2);

    const goldBeforeUpkeep = normalWorld.wallet.gold;
    for (let t = 0; t < 480; t++) normalWorld.stepTick();
    expect(normalWorld.wallet.gold).toBeLessThan(goldBeforeUpkeep);

    // Ensure fisher is actively producing before measuring active vs paused upkeep
    normalWorld.stepTick();
    normalWorld.stepTick();
    expect(fishEb.producing).toBe(true);
    const activeUpkeep = normalWorld.getEconomyStats().upkeepPerMin;
    expect(normalWorld.toggleBuildingPause(fishId)).not.toBeNull();
    expect(normalWorld.inspectBuilding(fishId)?.paused).toBe(true);
    const pausedUpkeep = normalWorld.getEconomyStats().upkeepPerMin;
    expect(pausedUpkeep).toBeLessThan(activeUpkeep);

    // Demolishing refunds 50% of building materials (4 boards -> +2 boards, no gold refund)
    const goldBeforeDemolish = normalWorld.wallet.gold;
    const boardsBeforeDemolish = inv.get(RES.BOARDS);
    expect(normalWorld.demolishAt(4, 12).ok).toBe(true);
    expect(normalWorld.wallet.gold).toBe(goldBeforeDemolish);
    expect(inv.get(RES.BOARDS)).toBe(boardsBeforeDemolish + 2);
  });

  it('builds structures over timed construction sites and applies tax rate, emigration, and upgrade lock', () => {
    const { gameData, mapData } = createSyntheticFixtures();
    const world = new SimWorld(1602, mapData, gameData, false, null, false, {
      difficulty: 'normal',
      enableConstructionSites: true,
      enforceStorageLimits: true,
    });

    // First Kontor completes immediately so player can begin settling
    const whRes = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45);
    expect(whRes.ok).toBe(true);
    if (!whRes.ok) return;
    const whId = whRes.diff.addedBuildings[0]!.id;
    expect(world.inspectBuilding(whId)?.underConstruction).toBeFalsy();

    // Subsequent buildings start under construction and survive Save/Load
    const houseRes = world.placeBuilding(BUILDINGS.RESIDENTIAL, 8, 8, 45);
    expect(houseRes.ok).toBe(true);
    if (!houseRes.ok) return;
    const houseId = houseRes.diff.addedBuildings[0]!.id;
    expect(world.inspectBuilding(houseId)?.underConstruction).toBe(true);

    for (let t = 0; t < 24; t++) world.stepTick();
    const midInspect = world.inspectBuilding(houseId);
    expect(midInspect?.underConstruction).toBe(true);
    expect(midInspect?.constructionProgress).toBeGreaterThan(0);

    const snap = world.exportSnapshot('synthetic-test');
    const restored = SimWorld.fromSnapshot(JSON.parse(JSON.stringify(snap)), mapData, gameData);
    expect(restored.inspectBuilding(houseId)?.underConstruction).toBe(true);

    for (let t = 0; t < 160 && restored.inspectBuilding(houseId)?.underConstruction; t++) {
      restored.stepTick();
    }
    expect(restored.inspectBuilding(houseId)?.underConstruction).toBeFalsy();

    // Upgrade lock blocks automatic upgrades even at high happiness
    const eb = restored.econBuildings.get(houseId)!;
    eb.storage.add(RES.FOOD, 4);
    eb.happiness = 95;
    restored.setUpgradeLock(true);
    for (let t = 0; t < 32; t++) restored.stepTick();
    expect(restored.buildings.get(houseId)?.level).toBe(0);

    // Unlocking upgrades allows the house to advance
    restored.setUpgradeLock(false);
    for (let t = 0; t < 32; t++) restored.stepTick();
    expect(restored.buildings.get(houseId)?.level).toBe(1);

    // High tax rate (150%) + missing needs drops happiness and triggers emigration below 25%
    restored.setTaxRate(1.5);
    expect(restored.getEconomyStats().taxRate).toBe(1.5);
    eb.storage.remove(RES.FOOD, 99);
    eb.foodTicksLeft = 0;
    eb.happiness = 20;
    eb.inhabitants = 5;
    for (let t = 0; t < 48; t++) restored.stepTick();
    expect(eb.inhabitants).toBeLessThan(5);
  });

  it('commands squads in formation, tracks army stances, and embarks/disembarks soldiers on ships', () => {
    const { gameData, mapData } = createSyntheticFixtures();
    const world = new SimWorld(1602, mapData, gameData, false, null, false, {
      difficulty: 'normal',
      enableConstructionSites: false,
      enforceStorageLimits: false,
    });

    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45).ok).toBe(true);
    const barRes = world.placeBuilding(BUILDINGS.BARRACKS, 8, 8, 45);
    expect(barRes.ok).toBe(true);
    if (!barRes.ok) return;
    const barracksId = barRes.diff.addedBuildings[0]!.id;

    const inv = world.settlements.get(0)!;
    inv.add(RES.SWORD, 5);

    const s1 = world.recruitSoldier(barracksId);
    const s2 = world.recruitSoldier(barracksId);
    expect(s1).not.toBeNull();
    expect(s2).not.toBeNull();
    expect(world.groundUnits.size).toBe(2);

    // Soldier wages are included in EconomyStats
    expect(world.getEconomyStats().soldierUpkeepPerMin).toBe(20);

    // Army stance persists across Save/Load
    world.setArmyStance('attack');
    expect(world.getEconomyStats().armyStance).toBe('attack');

    // Squad command moves all soldiers in formation
    const ordered = world.commandAllSoldiers(12, 12);
    expect(ordered).toBe(true);
    for (const u of world.groundUnits.values()) {
      expect(u.state).toBe('MARCHING');
    }

    // Move ship near coast & embark soldiers
    const ship = [...world.ships.values()].find((s) => s.ownerId === FACTIONS.PLAYER);
    expect(ship).toBeDefined();
    if (!ship) return;
    ship.x = 3;
    ship.y = 9;
    // Move soldiers near coast within embark radius
    for (const u of world.groundUnits.values()) {
      u.x = 5;
      u.y = 9;
    }

    const embarked = world.embarkSoldiers(ship.id);
    expect(embarked.ok).toBe(true);
    if (!embarked.ok) return;
    expect(embarked.count).toBe(2);
    expect(world.groundUnits.size).toBe(0);
    expect(ship.embarkedSoldiers.length).toBe(2);

    // Embarked soldiers survive Save/Load
    const snap = world.exportSnapshot('synthetic-test');
    const restored = SimWorld.fromSnapshot(JSON.parse(JSON.stringify(snap)), mapData, gameData);
    expect(restored.getEconomyStats().armyStance).toBe('attack');
    const restoredShip = restored.ships.get(ship.id)!;
    expect(restoredShip.embarkedSoldiers.length).toBe(2);

    // Disembark on the opposite coast of the island
    restoredShip.x = 20;
    restoredShip.y = 12;
    const disembarked = restored.disembarkSoldiers(restoredShip.id);
    expect(disembarked.ok).toBe(true);
    if (!disembarked.ok) return;
    expect(disembarked.count).toBe(2);
    expect(restoredShip.embarkedSoldiers.length).toBe(0);
    expect(restored.groundUnits.size).toBe(2);
  });

  it('tracks per-building input/pickup wait times, market cart logistics statistics, and same-type sibling range circles', () => {
    const { gameData, mapData } = createSyntheticFixtures();
    const world = new SimWorld(1602, mapData, gameData, false, null, false);

    const whRes = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45);
    expect(whRes.ok).toBe(true);
    if (!whRes.ok) return;
    const whId = whRes.diff.addedBuildings[0]!.id;

    // Place 2 lumberjacks to test both sibling range circles and input/pickup wait telemetry
    const lj1Res = world.placeBuilding(BUILDINGS.LUMBERJACK, 8, 8, 45);
    const lj2Res = world.placeBuilding(BUILDINGS.LUMBERJACK, 12, 8, 45);
    expect(lj1Res.ok).toBe(true);
    expect(lj2Res.ok).toBe(true);
    if (!lj1Res.ok || !lj2Res.ok) return;
    const lj1Id = lj1Res.diff.addedBuildings[0]!.id;
    const lj2Id = lj2Res.diff.addedBuildings[0]!.id;

    // Connect warehouse (x=4..6, y=8..10) to lj1 (x=8..9, y=8..9) with a road tile at (7, 9)
    expect(world.placeBuilding(BUILDINGS.TRAIL, 7, 9, 45).ok).toBe(true);

    // Same-type sibling range extraction excludes selected building and finds the sibling
    const siblings = collectSameTypeRangeCircles(
      world.buildings,
      BUILDINGS.LUMBERJACK,
      FACTIONS.PLAYER,
      lj1Id,
      8,
      0x4ade80,
    );
    expect(siblings).toHaveLength(1);
    expect(siblings[0]?.id).toBe(lj2Id);

    // Step 32 ticks (2s) with no trees: lj1 waits for input -> inputWaitSeconds > 0
    for (let t = 0; t < 32; t++) world.stepTick();
    const waitInsp = world.inspectBuilding(lj1Id);
    expect(waitInsp?.radiusInfo?.siblingCount).toBe(1);
    expect(waitInsp?.productionDetails?.status).toBe('waiting_input');
    expect(waitInsp?.productionDetails?.inputWaitSeconds).toBeGreaterThanOrEqual(2);

    // Provide trees and finished boards waiting for pickup -> market cart picks up boards & records pickup wait
    const lj1Eb = world.econBuildings.get(lj1Id)!;
    lj1Eb.storage.add(RES.TREES, 2);
    lj1Eb.storage.add(RES.BOARDS, 3);
    // Let goods wait briefly before pickup completes
    for (let t = 0; t < 160; t++) world.stepTick();

    const afterInsp = world.inspectBuilding(lj1Id);
    expect(afterInsp?.productionDetails?.avgInputWaitSeconds).toBeGreaterThan(0);
    expect(afterInsp?.productionDetails?.pickupSamples).toBeGreaterThanOrEqual(1);

    const stats = world.getEconomyStats();
    expect(stats.logistics).toBeDefined();
    expect(stats.logistics?.totalCarts).toBe(3);
    expect(stats.logistics?.completedPickups).toBeGreaterThanOrEqual(1);

    const hubInsp = world.inspectBuilding(whId);
    expect(hubInsp?.hubInfo?.marketCarts).toBe(3);
    expect(hubInsp?.hubInfo?.cartTasks?.length).toBe(3);
  });

  it('defers live panel DOM rebuilds while pointer press is active so button clicks never drop mid-tick', async () => {
    const rootListeners = new Map<string, Array<() => void>>();
    const winListeners = new Map<string, Array<() => void>>();

    const fakeRoot = {
      addEventListener: (ev: string, cb: () => void) => {
        const list = rootListeners.get(ev) ?? [];
        list.push(cb);
        rootListeners.set(ev, list);
      },
      contains: () => false,
    } as unknown as HTMLElement;

    const prevWin = globalThis.window;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        addEventListener: (ev: string, cb: () => void) => {
          const list = winListeners.get(ev) ?? [];
          list.push(cb);
          winListeners.set(ev, list);
        },
      },
    });

    try {
      const guard = new PanelRenderGuard(fakeRoot);
      const rendered: string[] = [];

      // Idle render executes synchronously
      guard.runOrDefer(() => rendered.push('initial'));
      expect(rendered).toEqual(['initial']);

      // Simulate pointerdown on button -> live ticks arrive during click -> must NOT rebuild DOM yet
      for (const cb of rootListeners.get('pointerdown') ?? []) cb();
      expect(guard.isInteracting()).toBe(true);

      guard.runOrDefer(() => rendered.push('tick-1'));
      guard.runOrDefer(() => rendered.push('tick-2-latest'));
      expect(rendered).toEqual(['initial']);

      // Simulate pointerup followed synchronously by click -> DOM still untouched during click turn
      for (const cb of winListeners.get('pointerup') ?? []) cb();
      expect(rendered).toEqual(['initial']);

      // After click turn finishes (setTimeout 0), only the latest deferred render flushes
      await new Promise((r) => setTimeout(r, 15));
      expect(guard.isInteracting()).toBe(false);
      expect(rendered).toEqual(['initial', 'tick-2-latest']);
    } finally {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: prevWin,
      });
    }
  });

  it('picks a multi-island map as default instead of development so AI opponents can settle', () => {
    const mk = (id: string, islandCount: number) => ({
      id,
      name: id,
      file: `assets/maps/${id}.json`,
      width: 120,
      height: 120,
      tileCount: 2500,
      islandCount,
      properties: {},
    });
    const maps = [
      mk('development', 2),
      mk('test-map-tiny', 1),
      mk('quattro', 4),
      mk('full-house', 6),
      mk('singularity40', 1),
    ];

    const picked = pickDefaultMapEntry(maps);
    expect(picked?.id).toBe('quattro');

    const sorted = sortMapsForMenu(maps);
    expect(sorted[0]?.id).toBe('quattro');
    expect(sorted[1]?.id).toBe('full-house');
    expect(sorted.at(-1)?.id).not.toBe('quattro');
    expect(sorted.findIndex((m) => m.id === 'development')).toBeGreaterThan(
      sorted.findIndex((m) => m.id === 'full-house'),
    );
  });

  it('manually loads and unloads goods between a player ship and a nearby warehouse', () => {
    const { gameData, mapData } = createSyntheticFixtures();
    const world = new SimWorld(1707, mapData, gameData, false, null, false);

    // Place player warehouse on coast (x=4 is coastline, x=5,6 is grass)
    const whRes = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45);
    expect(whRes.ok).toBe(true);
    if (!whRes.ok) return;
    const whId = whRes.diff.addedBuildings[0]!.id;

    const ship = [...world.ships.values()].find((s) => s.ownerId === FACTIONS.PLAYER);
    expect(ship).toBeDefined();
    if (!ship) return;

    // Move ship near warehouse (<= 14 tiles)
    ship.x = 2;
    ship.y = 8;
    const summaryNear = world.getShipSummaries().find((s) => s.id === ship.id);
    expect(summaryNear?.nearWarehouseId).toBe(whId);
    expect(summaryNear?.capacity).toBeGreaterThan(0);

    const whSummary = world.getWarehouseSummaries().find((w) => w.id === whId);
    const initialBoards = whSummary?.resources?.[RES.BOARDS] ?? 0;
    expect(initialBoards).toBeGreaterThanOrEqual(10);

    // Load 10 boards onto ship
    const loadRes = world.transferShipCargo(ship.id, whId, RES.BOARDS, 10);
    expect(loadRes.ok).toBe(true);
    if (loadRes.ok) {
      expect(loadRes.moved).toBe(10);
      expect(loadRes.direction).toBe('load');
    }
    expect(ship.getCargo(RES.BOARDS)).toBe(10);
    expect(world.getWarehouseSummaries().find((w) => w.id === whId)?.resources?.[RES.BOARDS]).toBe(
      initialBoards - 10,
    );

    // Load 5 tools as well
    const initialTools = world.getWarehouseSummaries().find((w) => w.id === whId)?.resources?.[RES.TOOLS] ?? 0;
    expect(world.transferShipCargo(ship.id, whId, RES.TOOLS, 5).ok).toBe(true);
    expect(ship.getCargo(RES.TOOLS)).toBe(5);

    // Unload 4 boards back into warehouse
    const unloadPart = world.transferShipCargo(ship.id, whId, RES.BOARDS, -4);
    expect(unloadPart.ok).toBe(true);
    expect(ship.getCargo(RES.BOARDS)).toBe(6);

    // Unload ALL remaining cargo (6 boards + 5 tools = 11) in one click
    const unloadAll = world.transferShipCargo(ship.id, whId, 0, -999);
    expect(unloadAll.ok).toBe(true);
    if (unloadAll.ok) {
      expect(unloadAll.moved).toBe(11);
      expect(unloadAll.direction).toBe('unload');
    }
    expect(ship.getTotalCargo()).toBe(0);
    expect(world.getWarehouseSummaries().find((w) => w.id === whId)?.resources?.[RES.BOARDS]).toBe(initialBoards);
    expect(world.getWarehouseSummaries().find((w) => w.id === whId)?.resources?.[RES.TOOLS]).toBe(initialTools);

    // Move ship far away (> 14 tiles) -> transfer must be rejected cleanly
    ship.x = 25;
    ship.y = 25;
    const farRes = world.transferShipCargo(ship.id, whId, RES.BOARDS, 5);
    expect(farRes.ok).toBe(false);
    expect(world.getShipSummaries().find((s) => s.id === ship.id)?.nearWarehouseId).toBeUndefined();
  });
});


