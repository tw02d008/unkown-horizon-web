import { describe, expect, it } from 'vitest';
import { BUILDINGS, FACTIONS, GROUND_ID, RES, TICK_RATE, UNITS } from '../src/shared/constants';
import { computeWindShipSpeedMultiplier, windAngleToCompassDe } from '../src/shared/expansion';
import type { MultiplayerCommand } from '../src/shared/multiplayer';
import { ensureSyntheticBuildingDefs } from '../src/shared/syntheticBuildings';
import type { BuildingDef, GameData, MapData, MapTileTuple, MatchSettings } from '../src/shared/types';
import { ShipEntity } from '../src/sim/entities/ShipEntity';
import type { HumanPlayerInit } from '../src/sim/world/PlayerState';
import { SimWorld } from '../src/sim/world/SimWorld';
import { ControlGroupManager } from '../src/ui/ControlGroups';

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

function createFixtures(): { gameData: GameData; mapData: MapData } {
  const tiles: MapTileTuple[] = [];
  for (let y = 0; y < 44; y++) {
    for (let x = 0; x < 44; x++) {
      const inIsl0 = x >= 4 && x <= 19 && y >= 4 && y <= 19;
      const inIsl1 = x >= 26 && x <= 39 && y >= 26 && y <= 39;
      if (inIsl0) {
        const edge = x === 4 || x === 19 || y === 4 || y === 19;
        tiles.push([x, y, edge ? GROUND_ID.BEACH_SHALLOW : GROUND_ID.GRASS, 'straight', 45, 0]);
      } else if (inIsl1) {
        const edge = x === 26 || x === 39 || y === 26 || y === 39;
        tiles.push([x, y, edge ? GROUND_ID.BEACH_SHALLOW : GROUND_ID.GRASS, 'straight', 45, 1]);
      } else {
        tiles.push([x, y, GROUND_ID.DEEP_WATER, 'straight', 45, -1]);
      }
    }
  }

  const mapData: MapData = {
    id: 'expansion-v2-test',
    name: 'Expansion V2 Test',
    properties: {},
    bounds: { minX: 0, minY: 0, maxX: 43, maxY: 43, width: 44, height: 44 },
    islands: [
      { id: 0, minX: 4, minY: 4, maxX: 19, maxY: 19, tileCount: 16 * 16 },
      { id: 1, minX: 26, minY: 26, maxX: 39, maxY: 39, tileCount: 14 * 14 },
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
        radius: 18,
        sizeX: 3,
        sizeY: 3,
        buildingCosts: { [RES.GOLD]: 500, [RES.BOARDS]: 6 },
      }),
      [BUILDINGS.BOAT_BUILDER]: makeBuildingDef(BUILDINGS.BOAT_BUILDER, 'boat_builder', {
        sizeX: 2,
        sizeY: 2,
        buildingCosts: { [RES.GOLD]: 200, [RES.BOARDS]: 4 },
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
        inhabitants: 2,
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

describe('Paket 2 & 3 Expansion: Wind, Coastal Battery, Island Specializations, Expeditions & Control Groups', () => {
  it('computes realistic tailwind acceleration and headwind slowdown', () => {
    const tailwind = computeWindShipSpeedMultiplier(45, 45, 1.0);
    const headwind = computeWindShipSpeedMultiplier(225, 45, 1.0);
    expect(tailwind).toBeGreaterThan(1.15);
    expect(headwind).toBeLessThan(0.9);
    expect(windAngleToCompassDe(45)).toBe('SO');
    expect(windAngleToCompassDe(270)).toBe('N');

    // Ship sailing with tailwind finishes path in fewer ticks than into headwind
    const shipTail = new ShipEntity(1, 'Tail', 1, 1);
    const shipHead = new ShipEntity(2, 'Head', 1, 1);
    const path: Array<[number, number]> = [
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 1],
      [5, 1],
    ];
    // Moving +X => facingDeg = 315 in isometric grid deltaToWorldFacingDeg(1, 0)
    shipTail.setPath([...path], 315, 1.0);
    shipHead.setPath([...path], 135, 1.0);
    let tailTicks = 0;
    let headTicks = 0;
    for (let i = 0; i < 100; i++) {
      if (shipTail.state === 'SAILING') {
        shipTail.advanceMovement(315, 1.0);
        tailTicks++;
      }
      if (shipHead.state === 'SAILING') {
        shipHead.advanceMovement(135, 1.0);
        headTicks++;
      }
    }
    expect(tailTicks).toBeLessThan(headTicks);
  });

  it('builds Coastal Battery on coastline and fires heavy cannonballs at hostile ships', () => {
    const { gameData, mapData } = createFixtures();
    expect(gameData.buildings[BUILDINGS.COASTAL_BATTERY]).toBeDefined();

    const world = new SimWorld(777, mapData, gameData, false, null, false, {
      enableConstructionSites: false,
      matchSettings: { aiCount: 0, enablePirates: false, enableDisasters: false, startResources: 'abundant' },
    });

    // Place warehouse on island 0 coastline first so island 0 is claimed
    const whRes = world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45);
    expect(whRes.ok).toBe(true);
    const inv = world.settlements.get(0)!;
    inv.add(RES.BOARDS, 40);
    inv.add(RES.BRICKS, 40);
    inv.add(RES.TOOLS, 20);
    inv.add(RES.CANNON, 20);
    world.wallet.gold += 3000;

    // Inland placement must fail with NO_COAST
    const inlandRes = world.placeBuilding(BUILDINGS.COASTAL_BATTERY, 10, 10, 45);
    expect(inlandRes.ok).toBe(false);
    if (!inlandRes.ok) expect(inlandRes.reason).toBe('NO_COAST');

    // Coastline placement succeeds with 420 base HP
    const coastRes = world.placeBuilding(BUILDINGS.COASTAL_BATTERY, 4, 13, 45);
    expect(coastRes.ok).toBe(true);
    if (coastRes.ok) {
      const bat = coastRes.diff.addedBuildings[0]!;
      expect(bat.buildingId).toBe(BUILDINGS.COASTAL_BATTERY);
      expect(bat.maxHp).toBe(420);
    }

    // Spawn a hostile pirate ship 8 tiles away off the coast -> Coastal Battery fires & deals 36 dmg
    const pirate = new ShipEntity(9001, 'Korsar', 1, 13, FACTIONS.PIRATES, UNITS.PIRATE_SHIP);
    const startHp = pirate.hp;
    world.ships.set(pirate.id, pirate);
    for (let t = 0; t < 24; t++) world.stepTick();
    expect(pirate.hp).toBeLessThan(startHp);
  });

  it('applies Island Specializations (trade_hub, granary, shipyard, fortress) and preserves them across Save/Load', () => {
    const { gameData, mapData } = createFixtures();
    const world = new SimWorld(1234, mapData, gameData, false, null, false, {
      enableConstructionSites: false,
      enforceStorageLimits: true,
      matchSettings: { aiCount: 0, enablePirates: false, enableDisasters: false, startResources: 'abundant' },
    });

    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45).ok).toBe(true);
    world.wallet.gold = 5000;
    const inv = world.settlements.get(0)!;
    const baseCap = inv.getCapacity();

    // Trade Hub: +35% storage capacity
    const specRes = world.setIslandSpecialization(0, 'trade_hub');
    expect(specRes.ok).toBe(true);
    expect(inv.getCapacity()).toBe(Math.round(baseCap * 1.35));
    expect(world.wallet.gold).toBe(4600);

    // Granary: +25% production speed on food/farm buildings
    expect(world.setIslandSpecialization(0, 'granary').ok).toBe(true);
    const farmRes = world.placeBuilding(BUILDINGS.FARM, 8, 8, 45);
    expect(farmRes.ok).toBe(true);
    if (farmRes.ok) {
      const mult = world.getProductionSpeedMultiplierForBuilding(farmRes.diff.addedBuildings[0]!, 0);
      expect(mult).toBeCloseTo(1.25, 2);
    }

    // Fortress: +30% maxHp on newly constructed buildings
    expect(world.setIslandSpecialization(0, 'fortress').ok).toBe(true);
    const towerRes = world.placeBuilding(BUILDINGS.WOODEN_TOWER, 10, 10, 45);
    expect(towerRes.ok).toBe(true);
    if (towerRes.ok) {
      expect(towerRes.diff.addedBuildings[0]!.maxHp).toBe(Math.round(260 * 1.3));
    }

    // Save/Load roundtrip preserves specialization and wind state
    const snap = world.exportSnapshot();
    const restored = SimWorld.fromSnapshot(snap, mapData, gameData);
    expect(restored.getIslandSpecializationsSnapshot()[0]).toBe('fortress');
    expect(restored.getWindState().angleDeg).toBe(world.getWindState().angleDeg);
  });

  it('runs overseas expeditions end-to-end with dilemmas, item rewards, and ship/island equipping', () => {
    const { gameData, mapData } = createFixtures();
    const world = new SimWorld(2026, mapData, gameData, false, null, false, {
      enableConstructionSites: false,
      enforceStorageLimits: true,
      matchSettings: { aiCount: 0, enablePirates: false, enableDisasters: false, startResources: 'abundant' },
    });

    expect(world.placeBuilding(BUILDINGS.WAREHOUSE, 4, 8, 45).ok).toBe(true);
    world.wallet.gold = 3000;
    const ship = [...world.ships.values()].find((s) => s.ownerId === FACTIONS.PLAYER)!;
    expect(ship).toBeDefined();

    // Launch spice_route expedition (200G, 45s = 720 ticks)
    const startRes = world.startExpedition(ship.id, 'spice_route');
    expect(startRes.ok).toBe(true);
    expect(ship.onExpedition).toBe(true);
    expect(world.wallet.gold).toBe(2800);

    // Step past 45% so mid-voyage dilemma triggers
    let dilemmaId: number | null = null;
    for (let t = 0; t < 400; t++) {
      world.stepTick();
      const views = world.getExpeditionViews();
      if (views[0]?.dilemma) {
        dilemmaId = views[0].id;
        break;
      }
    }
    expect(dilemmaId).not.toBeNull();

    // Resolve dilemma safely (choice 0)
    const choiceRes = world.resolveExpeditionChoice(dilemmaId!, 0);
    expect(choiceRes.ok).toBe(true);

    // Step until expedition returns
    for (let t = 0; t < 500; t++) {
      world.stepTick();
      if (!ship.onExpedition) break;
    }
    expect(ship.onExpedition).toBe(false);
    expect(world.wallet.gold).toBeGreaterThan(2800);

    // Test direct ship & island item equipping effects
    world.expeditions.grantItem(FACTIONS.PLAYER, 'cargo_sails', 1);
    world.expeditions.grantItem(FACTIONS.PLAYER, 'reinforced_hull', 1);
    world.expeditions.grantItem(FACTIONS.PLAYER, 'trade_charter', 1);

    const baseCap = ship.getEffectiveCapacity();
    expect(world.equipShipItem(ship.id, 'cargo_sails').ok).toBe(true);
    expect(ship.getEffectiveCapacity()).toBe(baseCap + 45);

    const baseMaxHp = ship.maxHp;
    expect(world.equipShipItem(ship.id, 'reinforced_hull').ok).toBe(true);
    expect(ship.getEffectiveMaxHp()).toBe(Math.round(baseMaxHp * 1.35));
    // Previous item returned to inventory!
    expect(world.getOwnedItems().find((i) => i.itemId === 'cargo_sails')?.count).toBe(1);

    const invCapBefore = world.settlements.get(0)!.getCapacity();
    expect(world.equipIslandItem(0, 'trade_charter').ok).toBe(true);
    expect(world.settlements.get(0)!.getCapacity()).toBeGreaterThan(invCapBefore);
  });

  it('maintains bit-identical lockstep hashes across two Multiplayer SimWorlds executing expansion commands', () => {
    const { gameData, mapData } = createFixtures();
    const humanPlayers: HumanPlayerInit[] = [
      { factionId: FACTIONS.PLAYER, name: 'Host', color: '#60a5fa' },
      { factionId: FACTIONS.PLAYER_2, name: 'Gast', color: '#34d399' },
    ];
    const matchSettings: MatchSettings = {
      aiCount: 0,
      enablePirates: false,
      enableDisasters: false,
      startResources: 'abundant',
    };

    const w1 = new SimWorld(9999, mapData, gameData, false, null, false, {
      humanPlayers,
      localPlayerId: FACTIONS.PLAYER,
      matchSettings,
      enableConstructionSites: false,
    });
    const w2 = new SimWorld(9999, mapData, gameData, false, null, false, {
      humanPlayers,
      localPlayerId: FACTIONS.PLAYER_2,
      matchSettings,
      enableConstructionSites: false,
    });

    const p1Ship = [...w1.ships.values()].find((s) => s.ownerId === FACTIONS.PLAYER)!;
    const cmds: Array<{ actor: number; cmd: MultiplayerCommand }> = [
      { actor: FACTIONS.PLAYER, cmd: { type: 'PLACE_BUILDING', buildingId: BUILDINGS.WAREHOUSE, x: 4, y: 8, rotation: 45 } },
      { actor: FACTIONS.PLAYER, cmd: { type: 'SET_ISLAND_SPECIALIZATION', islandId: 0, specialization: 'shipyard' } },
      { actor: FACTIONS.PLAYER, cmd: { type: 'START_EXPEDITION', shipId: p1Ship.id, kind: 'treasure' } },
    ];

    for (const { actor, cmd } of cmds) {
      w1.executeMultiplayerCommand(actor, cmd);
      w2.executeMultiplayerCommand(actor, cmd);
    }

    // Advance across a wind shift (45s * 16 = 720 ticks) + expedition dilemma
    for (let t = 0; t < 45 * TICK_RATE + 40; t++) {
      w1.stepTick();
      w2.stepTick();
    }

    expect(w1.computeStateHash()).toBe(w2.computeStateHash());
    expect(w1.getWindState()).toEqual(w2.getWindState());
  });

  it('manages ControlGroupManager assign, recall double-tap, and stale entity pruning', () => {
    const cg = new ControlGroupManager();
    cg.assign(1, { kind: 'ship', shipId: 100, label: 'Huker #1' });
    cg.assign(2, { kind: 'building', buildingId: 5, label: 'Kontor' });
    cg.assign(3, { kind: 'camera', x: 10, y: 12, label: 'Hauptinsel' });

    expect(cg.get(1)?.label).toBe('Huker #1');
    expect(cg.recordRecall(1, 1000)).toBe(false);
    expect(cg.recordRecall(1, 1250)).toBe(true); // double-tap within 420ms
    expect(cg.recordRecall(1, 2000)).toBe(false); // expired window

    // Prune removes destroyed ship 100 while keeping valid building 5 and camera bookmark 3
    const pruned = cg.prune(new Set<number>(), new Set<number>(), new Set<number>([5]));
    expect(pruned).toBe(true);
    expect(cg.get(1)).toBeNull();
    expect(cg.get(2)?.label).toBe('Kontor');
    expect(cg.get(3)?.label).toBe('Hauptinsel');
  });
});
