import { TilemapPipe } from '@pixi/tilemap';
import { Matrix } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { patchTilemapPipeUniforms } from '../src/render/layers/patchTilemapPipe';
import { extractTerritoryBorderSegments } from '../src/render/TerritoryBorderOverlay';
import { BUILDINGS, FACTIONS, GROUND_ID, RES, TIER } from '../src/shared/constants';
import { getBuildingRadiusInfo, getRequiredBuildingTier } from '../src/shared/progression';
import type { BuildingDef, GameData, MapData, MapTileTuple } from '../src/shared/types';
import { SimWorld } from '../src/sim/world/SimWorld';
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
        cost: 5,
        productionLines: [
          { id: 'fish', time: 30, consumes: [[RES.FISH, -1]], produces: [[RES.FOOD, 1]] },
        ],
      }),
      [BUILDINGS.LUMBERJACK]: createMinimalBuildingDef(BUILDINGS.LUMBERJACK, 'lumberjack', {
        sizeX: 2,
        sizeY: 2,
        cost: 5,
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
});
