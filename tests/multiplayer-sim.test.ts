import { describe, expect, it } from 'vitest';
import { BUILDINGS, FACTIONS, FACTION_COLORS, GROUND_ID, RES } from '../src/shared/constants';
import type { MultiplayerCommand } from '../src/shared/multiplayer';
import { ensureSyntheticBuildingDefs } from '../src/shared/syntheticBuildings';
import type { BuildingDef, GameData, MapData, MapTileTuple, MatchSettings } from '../src/shared/types';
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

function createMultiplayerFixtures(): { gameData: GameData; mapData: MapData } {
  const tiles: MapTileTuple[] = [];
  for (let y = 0; y < 56; y++) {
    for (let x = 0; x < 56; x++) {
      const inIsl0 = x >= 4 && x <= 21 && y >= 4 && y <= 21;
      const inIsl1 = x >= 32 && x <= 49 && y >= 32 && y <= 49;
      if (inIsl0) {
        const edge = x === 4 || x === 21 || y === 4 || y === 21;
        tiles.push([x, y, edge ? GROUND_ID.BEACH_SHALLOW : GROUND_ID.GRASS, 'straight', 45, 0]);
      } else if (inIsl1) {
        const edge = x === 32 || x === 49 || y === 32 || y === 49;
        tiles.push([x, y, edge ? GROUND_ID.BEACH_SHALLOW : GROUND_ID.GRASS, 'straight', 45, 1]);
      } else {
        tiles.push([x, y, GROUND_ID.DEEP_WATER, 'straight', 45, -1]);
      }
    }
  }

  const mapData: MapData = {
    id: 'mp-two-island-test',
    name: 'Multiplayer Test Archipel',
    properties: {},
    bounds: { minX: 0, minY: 0, maxX: 55, maxY: 55, width: 56, height: 56 },
    islands: [
      { id: 0, minX: 4, minY: 4, maxX: 21, maxY: 21, tileCount: 18 * 18 },
      { id: 1, minX: 32, minY: 32, maxX: 49, maxY: 49, tileCount: 18 * 18 },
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
        [RES.BOARDS]: 40,
        [RES.TOOLS]: 25,
        [RES.FOOD]: 25,
        [RES.BRICKS]: 20,
      },
      playerStartRes: { [RES.GOLD]: 5000 },
      storageBuildingCapacity: { [BUILDINGS.WAREHOUSE]: 60 },
    },
    buildings: {
      [BUILDINGS.WAREHOUSE]: makeBuildingDef(BUILDINGS.WAREHOUSE, 'Warehouse', {
        baseclass: 'storage',
        sizeX: 3,
        sizeY: 3,
        radius: 14,
        health: 600,
        buildingCosts: { [RES.GOLD]: 300, [RES.BOARDS]: 10, [RES.TOOLS]: 2 },
      }),
      [BUILDINGS.MAIN_SQUARE]: makeBuildingDef(BUILDINGS.MAIN_SQUARE, 'MainSquare', {
        baseclass: 'storage',
        sizeX: 4,
        sizeY: 4,
        radius: 12,
        buildingCosts: { [RES.GOLD]: 200, [RES.BOARDS]: 6 },
      }),
      [BUILDINGS.RESIDENTIAL]: makeBuildingDef(BUILDINGS.RESIDENTIAL, 'Residential', {
        baseclass: 'inhabitant',
        sizeX: 2,
        sizeY: 2,
        inhabitants: 3,
        buildingCosts: { [RES.GOLD]: 50, [RES.BOARDS]: 2 },
      }),
      [BUILDINGS.LUMBERJACK]: makeBuildingDef(BUILDINGS.LUMBERJACK, 'Lumberjack', {
        sizeX: 2,
        sizeY: 2,
        radius: 8,
        cost: 5,
        buildingCosts: { [RES.GOLD]: 100, [RES.BOARDS]: 3 },
      }),
      [BUILDINGS.TRAIL]: makeBuildingDef(BUILDINGS.TRAIL, 'Trail', {
        baseclass: 'road',
        sizeX: 1,
        sizeY: 1,
        buildingCosts: { [RES.GOLD]: 5 },
      }),
      [BUILDINGS.GRAVEL_PATH]: makeBuildingDef(BUILDINGS.GRAVEL_PATH, 'GravelPath', {
        baseclass: 'road',
        sizeX: 1,
        sizeY: 1,
        buildingCosts: { [RES.GOLD]: 15 },
      }),
      [BUILDINGS.TREE]: makeBuildingDef(BUILDINGS.TREE, 'Tree', {
        baseclass: 'nature',
        sizeX: 1,
        sizeY: 1,
        buildingCosts: {},
      }),
    },
    units: {},
    actionSetIndex: {},
  };
  ensureSyntheticBuildingDefs(gameData);
  return { gameData, mapData };
}

const TWO_PLAYERS: HumanPlayerInit[] = [
  { factionId: FACTIONS.PLAYER, name: 'Kapitän Anna', color: FACTION_COLORS[FACTIONS.PLAYER]!.hex },
  { factionId: FACTIONS.PLAYER_2, name: 'Admiral Ben', color: FACTION_COLORS[FACTIONS.PLAYER_2]!.hex },
];

const MP_MATCH_SETTINGS: MatchSettings = {
  aiCount: 0,
  enablePirates: false,
  enableDisasters: false,
  enableFogOfWar: true,
  startResources: 'standard',
};

describe('Multiplayer SimWorld Determinism & Isolation (Etappe 1)', () => {
  it('spawns separate starter ships, separate wallets, and separate Fog of War for each human player', () => {
    const { gameData, mapData } = createMultiplayerFixtures();
    const worldP1 = new SimWorld(4242, mapData, gameData, false, null, false, {
      humanPlayers: TWO_PLAYERS,
      localPlayerId: FACTIONS.PLAYER,
      matchSettings: MP_MATCH_SETTINGS,
    });

    const p1Ships = [...worldP1.ships.values()].filter((s) => s.ownerId === FACTIONS.PLAYER);
    const p2Ships = [...worldP1.ships.values()].filter((s) => s.ownerId === FACTIONS.PLAYER_2);
    expect(p1Ships.length).toBe(1);
    expect(p2Ships.length).toBe(1);

    // Separate wallets
    const w1 = worldP1.getWallet(FACTIONS.PLAYER)!;
    const w2 = worldP1.getWallet(FACTIONS.PLAYER_2)!;
    expect(w1).not.toBe(w2);
    expect(w1.gold).toBe(w2.gold);

    // Separate Fog of War (P1 cannot see P2's distant island initially)
    const fog1 = worldP1.getPlayerState(FACTIONS.PLAYER).fog;
    const fog2 = worldP1.getPlayerState(FACTIONS.PLAYER_2).fog;
    expect(fog1.isExplored(16, 12)).toBe(true);
    expect(fog1.isExplored(44, 40)).toBe(false);
    expect(fog2.isExplored(44, 40)).toBe(true);
    expect(fog2.isExplored(16, 12)).toBe(false);
  });

  it('produces bit-identical computeStateHash() across two independent SimWorlds executing identical lockstep commands', () => {
    const { gameData, mapData } = createMultiplayerFixtures();

    const peer1 = new SimWorld(7777, mapData, gameData, false, null, false, {
      humanPlayers: TWO_PLAYERS,
      localPlayerId: FACTIONS.PLAYER,
      matchSettings: MP_MATCH_SETTINGS,
    });
    const peer2 = new SimWorld(7777, mapData, gameData, false, null, false, {
      humanPlayers: TWO_PLAYERS,
      localPlayerId: FACTIONS.PLAYER_2,
      matchSettings: MP_MATCH_SETTINGS,
    });

    expect(peer1.computeStateHash()).toBe(peer2.computeStateHash());

    const schedule: Record<number, Array<{ actorId: number; cmd: MultiplayerCommand }>> = {
      4: [
        { actorId: FACTIONS.PLAYER, cmd: { type: 'PLACE_BUILDING', buildingId: BUILDINGS.WAREHOUSE, x: 4, y: 10, rotation: 45 } },
        { actorId: FACTIONS.PLAYER_2, cmd: { type: 'PLACE_BUILDING', buildingId: BUILDINGS.WAREHOUSE, x: 32, y: 38, rotation: 45 } },
      ],
      12: [
        { actorId: FACTIONS.PLAYER, cmd: { type: 'PLACE_BUILDING', buildingId: BUILDINGS.RESIDENTIAL, x: 8, y: 10, rotation: 45 } },
        { actorId: FACTIONS.PLAYER_2, cmd: { type: 'PLACE_BUILDING', buildingId: BUILDINGS.RESIDENTIAL, x: 36, y: 38, rotation: 45 } },
        { actorId: FACTIONS.PLAYER, cmd: { type: 'SET_TAX_RATE', taxRate: 1.25 } },
        { actorId: FACTIONS.PLAYER_2, cmd: { type: 'SET_TAX_RATE', taxRate: 0.75 } },
      ],
      24: [
        { actorId: FACTIONS.PLAYER, cmd: { type: 'RENAME_ISLAND', islandId: 0, name: 'Annas Hafen' } },
        { actorId: FACTIONS.PLAYER_2, cmd: { type: 'RENAME_ISLAND', islandId: 1, name: 'Bens Bucht' } },
        { actorId: FACTIONS.PLAYER, cmd: { type: 'PLACE_BUILDING', buildingId: BUILDINGS.LUMBERJACK, x: 11, y: 10, rotation: 45 } },
      ],
    };

    for (let tick = 1; tick <= 520; tick++) {
      const batch = schedule[tick];
      if (batch) {
        for (const item of batch) {
          const r1 = peer1.executeMultiplayerCommand(item.actorId, item.cmd);
          const r2 = peer2.executeMultiplayerCommand(item.actorId, item.cmd);
          expect(r1.ok).toBe(r2.ok);
        }
      }
      peer1.stepTick();
      peer2.stepTick();
      if (tick % 32 === 0) {
        expect(peer1.computeStateHash()).toBe(peer2.computeStateHash());
      }
    }

    expect(peer1.computeStateHash()).toBe(peer2.computeStateHash());
    expect(peer1.getWallet(FACTIONS.PLAYER)!.gold).toBe(peer2.getWallet(FACTIONS.PLAYER)!.gold);
    expect(peer1.getWallet(FACTIONS.PLAYER_2)!.gold).toBe(peer2.getWallet(FACTIONS.PLAYER_2)!.gold);
    // Independent economies: P1 built lumberjack + paid upkeep + different tax rate
    expect(peer1.getWallet(FACTIONS.PLAYER)!.gold).not.toBe(peer1.getWallet(FACTIONS.PLAYER_2)!.gold);
  });

  it('enforces cross-player ownership isolation, human-to-human alliance proposals with shared Fog, and AI takeover/reclaim', () => {
    const { gameData, mapData } = createMultiplayerFixtures();
    const world = new SimWorld(999, mapData, gameData, false, null, false, {
      humanPlayers: TWO_PLAYERS,
      localPlayerId: FACTIONS.PLAYER,
      matchSettings: MP_MATCH_SETTINGS,
    });

    // Both settle
    expect(
      world.executeMultiplayerCommand(FACTIONS.PLAYER, {
        type: 'PLACE_BUILDING',
        buildingId: BUILDINGS.WAREHOUSE,
        x: 4,
        y: 10,
        rotation: 45,
      }).ok,
    ).toBe(true);
    expect(
      world.executeMultiplayerCommand(FACTIONS.PLAYER, {
        type: 'PLACE_BUILDING',
        buildingId: BUILDINGS.RESIDENTIAL,
        x: 8,
        y: 10,
        rotation: 45,
      }).ok,
    ).toBe(true);
    expect(
      world.executeMultiplayerCommand(FACTIONS.PLAYER_2, {
        type: 'PLACE_BUILDING',
        buildingId: BUILDINGS.WAREHOUSE,
        x: 32,
        y: 38,
        rotation: 45,
      }).ok,
    ).toBe(true);

    // P2 MUST NOT be able to demolish or move P1's house or rename P1's island
    const p1House = [...world.buildings.values()].find(
      (b) => b.ownerId === FACTIONS.PLAYER && b.buildingId === BUILDINGS.RESIDENTIAL,
    )!;
    expect(world.executeMultiplayerCommand(FACTIONS.PLAYER_2, { type: 'DEMOLISH', x: p1House.x, y: p1House.y }).ok).toBe(
      false,
    );
    expect(
      world.executeMultiplayerCommand(FACTIONS.PLAYER_2, {
        type: 'MOVE_BUILDING',
        buildingInstanceId: p1House.id,
        targetX: 11,
        targetY: 11,
        rotation: 45,
      }).ok,
    ).toBe(false);
    expect(
      world.executeMultiplayerCommand(FACTIONS.PLAYER_2, {
        type: 'RENAME_ISLAND',
        islandId: 0,
        name: 'Hijacked',
      }).ok,
    ).toBe(false);

    // Inspecting P2's warehouse as P1 marks it foreign with P2's player name
    const p2Wh = [...world.buildings.values()].find(
      (b) => b.ownerId === FACTIONS.PLAYER_2 && b.buildingId === BUILDINGS.WAREHOUSE,
    )!;
    const inspectP2FromP1 = world.inspectBuilding(p2Wh.id, FACTIONS.PLAYER);
    expect(inspectP2FromP1?.isForeign).toBe(true);
    expect(inspectP2FromP1?.ownerName).toBe('Admiral Ben');

    // Human-to-Human alliance proposal -> creates targeted proposal for P2 -> accepting shares Fog of War!
    expect(
      world.executeMultiplayerCommand(FACTIONS.PLAYER, {
        type: 'SET_DIPLOMACY',
        factionId: FACTIONS.PLAYER_2,
        action: 'alliance',
      }).ok,
    ).toBe(true);
    expect(world.getDiplomaticProposals(FACTIONS.PLAYER).length).toBe(0);
    const p2Proposals = world.getDiplomaticProposals(FACTIONS.PLAYER_2);
    expect(p2Proposals.length).toBe(1);
    expect(p2Proposals[0]?.kind).toBe('alliance');

    // P1 cannot see P2's island before acceptance
    expect(world.getPlayerState(FACTIONS.PLAYER).fog.isExplored(33, 39)).toBe(false);

    // P2 accepts alliance
    expect(
      world.executeMultiplayerCommand(FACTIONS.PLAYER_2, {
        type: 'RESPOND_DIPLOMACY_PROPOSAL',
        proposalId: p2Proposals[0]!.id,
        accept: true,
      }).ok,
    ).toBe(true);
    expect(world.diplomacy.areAllies(FACTIONS.PLAYER, FACTIONS.PLAYER_2)).toBe(true);
    // Shared Fog of War immediately reveals P2's island to P1!
    expect(world.getPlayerState(FACTIONS.PLAYER).fog.isExplored(33, 39)).toBe(true);

    // AI takeover after disconnect & clean reclaim on reconnect
    expect(
      world.executeMultiplayerCommand(FACTIONS.PLAYER, {
        type: 'SET_PLAYER_AI_TAKEOVER',
        targetFactionId: FACTIONS.PLAYER_2,
        enabled: true,
      }).ok,
    ).toBe(true);
    expect(world.getPlayerState(FACTIONS.PLAYER_2).aiTakeover).toBe(true);
    expect(world.getDiplomacyEntries(FACTIONS.PLAYER).find((d) => d.factionId === FACTIONS.PLAYER_2)?.name).toContain(
      'KI',
    );

    // Step simulation while AI controls P2
    for (let i = 0; i < 64; i++) world.stepTick();

    // Player 2 reconnects and reclaims control
    expect(
      world.executeMultiplayerCommand(FACTIONS.PLAYER, {
        type: 'SET_PLAYER_AI_TAKEOVER',
        targetFactionId: FACTIONS.PLAYER_2,
        enabled: false,
      }).ok,
    ).toBe(true);
    expect(world.getPlayerState(FACTIONS.PLAYER_2).aiTakeover).toBe(false);
    expect(world.getDiplomacyEntries(FACTIONS.PLAYER).find((d) => d.factionId === FACTIONS.PLAYER_2)?.name).toBe(
      'Admiral Ben',
    );
  });
});
