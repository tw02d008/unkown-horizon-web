import { describe, expect, it } from 'vitest';
import { InMemoryMultiplayerHub, MultiplayerClient } from '../src/net/MultiplayerClient';
import { LockstepController } from '../src/net/LockstepController';
import { BUILDINGS, FACTIONS, GROUND_ID, RES } from '../src/shared/constants';
import {
  MP_DISCONNECT_AI_TIMEOUT_MS,
  type ChatMessageEntry,
  type MapPingEvent,
} from '../src/shared/multiplayer';
import { ensureSyntheticBuildingDefs } from '../src/shared/syntheticBuildings';
import type { BuildingDef, GameData, MapData, MapTileTuple } from '../src/shared/types';
import { SimWorld } from '../src/sim/world/SimWorld';
import { parseInviteRoomCodeFromHash } from '../src/ui/MultiplayerOverlay';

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
    tooltipText: null,
    tier: 0,
    buildingCosts: opts.buildingCosts ?? { [RES.GOLD]: 50 },
    showStatusIcons: false,
    translucent: false,
    health: opts.health ?? 200,
    storage: { type: 'PositiveTotalNumSlotsStorage', limit: 10, slotNum: 4 },
    productionLines: [],
    collectors: {},
    fieldBuilder: null,
    depositResources: {},
    actionsets: { 0: [{ setId: 'as_test', weight: 1 }] },
  };
}

function createFixture(): { gameData: GameData; mapData: MapData } {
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
    id: 'lockstep-test-map',
    name: 'Lockstep Test',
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
    tiers: [{ level: 0, name: 'Sailors', taxIncome: 2, inhabitantsMax: 4 }],
    tileSets: {},
    tileSetIndex: {},
    buildMenuPerTier: [],
    buildMenuPerType: [],
    groundClasses: {
      [GROUND_ID.DEEP_WATER]: ['water'],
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
      startResources: { [RES.BOARDS]: 40, [RES.TOOLS]: 25, [RES.FOOD]: 25, [RES.BRICKS]: 20 },
      playerStartRes: { [RES.GOLD]: 5000 },
      storageBuildingCapacity: { [BUILDINGS.WAREHOUSE]: 60 },
    },
    buildings: {
      [BUILDINGS.WAREHOUSE]: makeBuildingDef(BUILDINGS.WAREHOUSE, 'Warehouse', {
        baseclass: 'storage',
        sizeX: 3,
        sizeY: 3,
        radius: 14,
        buildingCosts: { [RES.GOLD]: 300, [RES.BOARDS]: 10, [RES.TOOLS]: 2 },
      }),
      [BUILDINGS.RESIDENTIAL]: makeBuildingDef(BUILDINGS.RESIDENTIAL, 'Residential', {
        baseclass: 'inhabitant',
        sizeX: 2,
        sizeY: 2,
        inhabitants: 3,
        buildingCosts: { [RES.GOLD]: 50, [RES.BOARDS]: 2 },
      }),
      [BUILDINGS.TRAIL]: makeBuildingDef(BUILDINGS.TRAIL, 'Trail', {
        baseclass: 'road',
        sizeX: 1,
        sizeY: 1,
        buildingCosts: { [RES.GOLD]: 5 },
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

interface PeerHarness {
  client: MultiplayerClient;
  lockstep: LockstepController;
  world: SimWorld | null;
  chats: ChatMessageEntry[];
  pings: MapPingEvent[];
  executedTurns: number;
  resyncCount: number;
}

function createPeerHarness(
  peerId: string,
  fixture: { gameData: GameData; mapData: MapData },
): PeerHarness {
  const harness: PeerHarness = {
    client: null as unknown as MultiplayerClient,
    lockstep: null as unknown as LockstepController,
    world: null,
    chats: [],
    pings: [],
    executedTurns: 0,
    resyncCount: 0,
  };

  const client = new MultiplayerClient(
    {
      onMatchStarted: (room, startTurn) => {
        harness.world = new SimWorld(room.settings.seed, fixture.mapData, fixture.gameData, false, null, false, {
          humanPlayers: room.players.map((p) => ({
            factionId: p.factionId,
            name: p.name,
            color: p.color,
            aiTakeover: p.aiTakeover,
          })),
          localPlayerId: client.getFactionId(),
          matchSettings: room.settings.matchSettings,
        });
        harness.lockstep.start(startTurn);
      },
      onRoomState: (room) => {
        if (room.phase === 'playing') {
          harness.lockstep.setPaused(room.paused);
          harness.lockstep.setSpeedMultiplier(room.speedMultiplier);
        }
      },
      onCommitTurn: (turn, batches) => {
        harness.lockstep.onCommitTurn(turn, batches);
      },
      onChatEvent: (entry) => harness.chats.push(entry),
      onMapPing: (ping) => harness.pings.push(ping),
      onRequestSnapshot: (targetPeerId) => {
        if (harness.world) {
          client.provideSnapshot(
            targetPeerId,
            harness.lockstep.getNextExecuteTurn(),
            harness.world.exportSnapshot(fixture.mapData.id),
          );
        }
      },
      onSyncSnapshot: (turn, snapshot) => {
        harness.world = SimWorld.fromSnapshot(
          snapshot,
          fixture.mapData,
          fixture.gameData,
          client.getFactionId(),
        );
        harness.resyncCount++;
        harness.lockstep.resetToTurn(turn);
      },
    },
    { peerId, autoReconnect: false },
  );

  const lockstep = new LockstepController(
    {
      submitTurn: (turn, cmds, stateHash, stateHashTurn) =>
        client.submitTurn(turn, cmds, stateHash, stateHashTurn),
      executeTurn: (turn, batches, ticksPerTurn) => {
        if (!harness.world) return;
        for (const batch of batches) {
          for (const cmd of batch.commands) {
            harness.world.executeMultiplayerCommand(batch.factionId, cmd);
          }
        }
        for (let i = 0; i < ticksPerTurn; i++) {
          harness.world.stepTick();
        }
        harness.executedTurns++;
        lockstep.onTurnExecuted(turn, harness.world.computeStateHash());
      },
    },
    { lookahead: 1, manualPacing: true },
  );

  harness.client = client;
  harness.lockstep = lockstep;
  return harness;
}

describe('Multiplayer Lockstep & Room Coordinator End-to-End (Etappe 2 & 3)', () => {
  it('syncs 2 clients over latency transport, handles chat/pings, and recovers from desync via host snapshot', () => {
    const fixture = createFixture();
    const hub = new InMemoryMultiplayerHub('ABCD', { latencyMs: 40 });

    const p1 = createPeerHarness('peer-1', fixture);
    const p2 = createPeerHarness('peer-2', fixture);

    p1.client.connectWithTransportFactory(() => hub.createTransport('peer-1'), 'Anna');
    p2.client.connectWithTransportFactory(() => hub.createTransport('peer-2'), 'Ben');
    hub.flush();

    expect(p1.client.isHost()).toBe(true);
    expect(p2.client.isHost()).toBe(false);
    expect(p1.client.getFactionId()).toBe(FACTIONS.PLAYER);
    expect(p2.client.getFactionId()).toBe(FACTIONS.PLAYER_2);

    // Ready & start match
    p2.client.setReady(true);
    hub.flush();
    p1.client.startMatch();
    hub.advanceTime(120);

    // Enqueue simultaneous buildings from both peers
    p1.lockstep.enqueueCommand({
      type: 'PLACE_BUILDING',
      buildingId: BUILDINGS.WAREHOUSE,
      x: 4,
      y: 10,
      rotation: 45,
    });
    p2.lockstep.enqueueCommand({
      type: 'PLACE_BUILDING',
      buildingId: BUILDINGS.WAREHOUSE,
      x: 32,
      y: 38,
      rotation: 45,
    });
    p1.client.sendChat('Ahoi Ben!');
    p2.client.sendMapPing(35, 40);

    hub.advanceTime(3200);

    expect(p1.executedTurns).toBeGreaterThanOrEqual(36);
    expect(p1.world!.computeStateHash()).toBe(p2.world!.computeStateHash());
    expect(p2.resyncCount).toBe(0);
    expect(p1.world!.warehouses.size).toBe(2);
    expect(p2.world!.warehouses.size).toBe(2);
    expect(p2.chats.some((c) => c.text === 'Ahoi Ben!' && c.senderName === 'Anna')).toBe(true);
    expect(p1.pings.some((p) => p.x === 35 && p.y === 40 && p.senderName === 'Ben')).toBe(true);

    // Simulate a real state desync on peer 2 -> next checkpoint triggers exactly one host snapshot resync
    p2.world!.getWallet(FACTIONS.PLAYER_2)!.gold += 9999;
    expect(p1.world!.computeStateHash()).not.toBe(p2.world!.computeStateHash());

    hub.advanceTime(4500);
    expect(p2.resyncCount).toBe(1);
    expect(p1.world!.computeStateHash()).toBe(p2.world!.computeStateHash());

    // Continue running past multiple subsequent hash checkpoints -> zero repeat/false-positive desyncs!
    hub.advanceTime(8000);
    expect(p2.resyncCount).toBe(1);
    expect(p1.world!.computeStateHash()).toBe(p2.world!.computeStateHash());
  });

  it('produces zero false-positive desyncs when peers report checkpoint hashes with staggered lookahead', () => {
    const fixture = createFixture();
    const hub = new InMemoryMultiplayerHub('SYNC', { latencyMs: 35 });

    // Peer 1 uses lookahead=1, Peer 2 uses lookahead=2 (intentionally staggered turn submissions!)
    const p1 = createPeerHarness('peer-1', fixture);
    const p2 = createPeerHarness('peer-2', fixture);
    p2.lockstep = new LockstepController(
      {
        submitTurn: (turn, cmds, stateHash, stateHashTurn) =>
          p2.client.submitTurn(turn, cmds, stateHash, stateHashTurn),
        executeTurn: (turn, batches, ticksPerTurn) => {
          if (!p2.world) return;
          for (const batch of batches) {
            for (const cmd of batch.commands) {
              p2.world.executeMultiplayerCommand(batch.factionId, cmd);
            }
          }
          for (let i = 0; i < ticksPerTurn; i++) {
            p2.world.stepTick();
          }
          p2.executedTurns++;
          p2.lockstep.onTurnExecuted(turn, p2.world.computeStateHash());
        },
      },
      { lookahead: 2, manualPacing: true },
    );

    p1.client.connectWithTransportFactory(() => hub.createTransport('peer-1'), 'Host');
    p2.client.connectWithTransportFactory(() => hub.createTransport('peer-2'), 'Gast');
    hub.flush();
    p2.client.setReady(true);
    hub.flush();
    p1.client.startMatch();

    // Advance across > 100 turns (3+ hash checkpoints)
    hub.advanceTime(9000);
    expect(p1.executedTurns).toBeGreaterThanOrEqual(96);
    expect(p2.executedTurns).toBeGreaterThanOrEqual(96);
    expect(p1.resyncCount).toBe(0);
    expect(p2.resyncCount).toBe(0);
    expect(p1.world!.computeStateHash()).toBe(p2.world!.computeStateHash());
  });

  it('auto-pauses on disconnect, hands faction to AI after 60s alarm, and lets player reclaim on reconnect', () => {
    const fixture = createFixture();
    const hub = new InMemoryMultiplayerHub('WXYZ', { latencyMs: 25 });

    const p1 = createPeerHarness('peer-1', fixture);
    const p2 = createPeerHarness('peer-2', fixture);

    p1.client.connectWithTransportFactory(() => hub.createTransport('peer-1'), 'Host Anna');
    p2.client.connectWithTransportFactory(() => hub.createTransport('peer-2'), 'Gast Ben');
    hub.flush();
    p2.client.setReady(true);
    hub.flush();
    p1.client.startMatch();
    hub.advanceTime(250);

    const turnsBeforeDrop = p1.executedTurns;
    expect(turnsBeforeDrop).toBeGreaterThan(0);

    // Peer 2 disconnects!
    p2.client.disconnect();
    hub.flush();

    const pausedState = p1.client.getRoomState()!;
    expect(pausedState.paused).toBe(true);
    expect(pausedState.waitingForName).toBe('Gast Ben');
    expect(pausedState.disconnectDeadlineMs).toBeDefined();

    // Advance 30 seconds — still waiting, NOT yet AI takeover
    hub.advanceTime(30_000);
    expect(p1.client.getRoomState()!.paused).toBe(true);
    expect(p1.world!.getPlayerState(FACTIONS.PLAYER_2).aiTakeover).toBe(false);

    // Advance past the 60s timeout -> alarm fires -> AI automatically takes over and game resumes!
    hub.advanceTime(MP_DISCONNECT_AI_TIMEOUT_MS);
    expect(p1.client.getRoomState()!.paused).toBe(false);
    expect(p1.client.getRoomState()!.players.find((p) => p.peerId === 'peer-2')?.aiTakeover).toBe(true);
    expect(p1.world!.getPlayerState(FACTIONS.PLAYER_2).aiTakeover).toBe(true);
    expect(p1.executedTurns).toBeGreaterThan(turnsBeforeDrop + 3);

    // Peer 2 reconnects later -> receives snapshot & reclaims control from AI!
    p2.client.connectWithTransportFactory(() => hub.createTransport('peer-2'), 'Gast Ben');
    hub.advanceTime(500);

    expect(p2.resyncCount).toBeGreaterThanOrEqual(1);
    expect(p1.world!.getPlayerState(FACTIONS.PLAYER_2).aiTakeover).toBe(false);
    expect(p2.world!.getPlayerState(FACTIONS.PLAYER_2).aiTakeover).toBe(false);
    expect(p1.world!.computeStateHash()).toBe(p2.world!.computeStateHash());
  });

  it('parses multiplayer invite room codes reliably from both hash and query URLs', () => {
    expect(parseInviteRoomCodeFromHash('#room=ab12', '')).toBe('AB12');
    expect(parseInviteRoomCodeFromHash('#mp=wxyz', '')).toBe('WXYZ');
    expect(parseInviteRoomCodeFromHash('', '?room=7x6e')).toBe('7X6E');
    expect(parseInviteRoomCodeFromHash('', '?foo=1&room=Q9K2')).toBe('Q9K2');
    expect(parseInviteRoomCodeFromHash('#other=1234', '')).toBeNull();
    expect(parseInviteRoomCodeFromHash('', '')).toBeNull();
  });
});
