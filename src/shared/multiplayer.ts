import type {
  ArmyStance,
  DifficultyLevel,
  DiplomaticStance,
  MatchSettings,
  RandomMapConfig,
  SaveGameSnapshot,
  TradeRouteConfig,
} from './types';

export const MP_TURN_TICKS = 2; // 2 ticks @ 16 Hz = 125 ms per lockstep turn (snappy input & smooth ship motion)
export const MP_HASH_INTERVAL_TURNS = 32; // Verify determinism every 64 ticks (~4 s)
export const MP_DISCONNECT_AI_TIMEOUT_MS = 60_000; // Auto AI takeover after 60 s disconnect
export const MP_MAX_PLAYERS = 4;

export interface MultiplayerPlayerSlot {
  readonly peerId: string;
  readonly factionId: number;
  readonly name: string;
  readonly color: string;
  readonly ready: boolean;
  readonly connected: boolean;
  readonly aiTakeover: boolean;
  readonly isHost: boolean;
  readonly disconnectDeadlineMs?: number;
}

export interface MultiplayerRoomSettings {
  readonly mapId: string;
  readonly mapLabel: string;
  readonly randomMap?: RandomMapConfig;
  readonly seed: number;
  readonly difficulty: DifficultyLevel;
  readonly matchSettings: MatchSettings;
}

export interface MultiplayerRoomState {
  readonly roomCode: string;
  readonly phase: 'lobby' | 'playing';
  readonly hostPeerId: string;
  readonly settings: MultiplayerRoomSettings;
  readonly players: MultiplayerPlayerSlot[];
  readonly paused: boolean;
  readonly pauseReason?: string;
  readonly speedMultiplier: 1 | 2 | 4;
  readonly waitingForPeerId?: string;
  readonly waitingForName?: string;
  readonly disconnectDeadlineMs?: number;
}

/**
 * Deterministic gameplay commands synchronized via lockstep turns.
 * Each command is executed for `actorPlayerId` at the exact same simulation tick on every peer.
 */
export type MultiplayerCommand =
  | { type: 'PLACE_BUILDING'; buildingId: number; x: number; y: number; rotation: number }
  | { type: 'MOVE_BUILDING'; buildingInstanceId: number; targetX: number; targetY: number; rotation: number }
  | {
      type: 'PLACE_ROAD_LINE';
      startX: number;
      startY: number;
      endX: number;
      endY: number;
      clockwise: boolean;
      roadBuildingId?: number;
    }
  | { type: 'DEMOLISH'; x: number; y: number }
  | { type: 'UPGRADE_BUILDING'; buildingInstanceId: number }
  | { type: 'UPGRADE_ALL_HOUSES'; islandId?: number }
  | { type: 'REPAIR_BUILDING'; buildingInstanceId: number }
  | { type: 'TOGGLE_PAUSE_BUILDING'; buildingInstanceId: number }
  | { type: 'SET_TAX_RATE'; taxRate: number }
  | { type: 'SET_UPGRADE_LOCK'; locked: boolean }
  | { type: 'SET_ARMY_STANCE'; stance: ArmyStance }
  | { type: 'RECRUIT_SOLDIER'; barracksId: number; unitTypeId?: number }
  | { type: 'MOVE_GROUND_UNIT'; unitId: number; targetX: number; targetY: number }
  | { type: 'ATTACK_WITH_GROUND_UNIT'; unitId: number; targetUnitId?: number; targetBuildingId?: number }
  | {
      type: 'COMMAND_ALL_SOLDIERS';
      targetX: number;
      targetY: number;
      targetUnitId?: number;
      targetBuildingId?: number;
    }
  | { type: 'EMBARK_SOLDIERS'; shipId: number }
  | { type: 'DISEMBARK_SOLDIERS'; shipId: number }
  | { type: 'BUILD_SHIP'; boatBuilderId?: number; unitTypeId?: number }
  | { type: 'MOVE_SHIP'; shipId: number; targetX: number; targetY: number }
  | { type: 'ATTACK_SHIP'; attackerShipId: number; targetShipId: number }
  | { type: 'ATTACK_BUILDING'; attackerShipId: number; targetBuildingId: number }
  | { type: 'SET_SHIP_ESCORT'; shipId: number; targetShipId: number | null }
  | { type: 'SET_SHIP_PATROL'; shipId: number; targetX?: number; targetY?: number; cancel?: boolean }
  | { type: 'REPAIR_SHIP'; shipId: number }
  | { type: 'SET_TRADE_ROUTE'; shipId: number; route: TradeRouteConfig }
  | { type: 'TRANSFER_SHIP_CARGO'; shipId: number; warehouseId: number; resourceId: number; amount: number }
  | {
      type: 'TRADE_SHIP_WITH_PARTNER';
      shipId: number;
      partnerKind: 'trader' | 'ai';
      partnerId: number;
      resourceId: number;
      amount: number;
    }
  | {
      type: 'SET_WAREHOUSE_TRADE';
      warehouseId: number;
      resourceId: number;
      mode: 'none' | 'buy' | 'sell';
      limit: number;
    }
  | { type: 'SET_DIPLOMACY'; factionId: number; action: 'war' | 'peace' | 'trade' | 'alliance' | 'tribute' }
  | { type: 'RESPOND_DIPLOMACY_PROPOSAL'; proposalId: number; accept: boolean }
  | { type: 'RENAME_ISLAND'; islandId: number; name: string }
  | { type: 'RENAME_WAREHOUSE'; warehouseId: number; name: string }
  | {
      type: 'SET_ISLAND_SPECIALIZATION';
      islandId: number;
      specialization: import('./expansion').IslandSpecializationId;
    }
  | {
      type: 'START_EXPEDITION';
      shipId: number;
      kind: import('./expansion').ExpeditionKind;
    }
  | {
      type: 'RESOLVE_EXPEDITION_CHOICE';
      expeditionId: number;
      choiceIndex: 0 | 1;
    }
  | {
      type: 'EQUIP_SHIP_ITEM';
      shipId: number;
      itemId: import('./expansion').ExpansionItemId | null;
    }
  | {
      type: 'EQUIP_ISLAND_ITEM';
      islandId: number;
      itemId: import('./expansion').ExpansionItemId | null;
    }
  | { type: 'SET_PLAYER_AI_TAKEOVER'; targetFactionId: number; enabled: boolean };

export interface LockstepTurnBatch {
  readonly factionId: number;
  readonly commands: MultiplayerCommand[];
}

export interface CommittedTurn {
  readonly turn: number;
  readonly batches: LockstepTurnBatch[];
}

export interface ChatMessageEntry {
  readonly id: number;
  readonly factionId: number;
  readonly senderName: string;
  readonly color: string;
  readonly text: string;
  readonly timestampMs: number;
  readonly isSystem?: boolean;
}

export interface MapPingEvent {
  readonly factionId: number;
  readonly senderName: string;
  readonly color: string;
  readonly x: number;
  readonly y: number;
  readonly timestampMs: number;
}

export type ClientToRoomMessage =
  | { type: 'JOIN_ROOM'; peerId: string; playerName: string }
  | { type: 'SET_READY'; ready: boolean }
  | { type: 'UPDATE_SETTINGS'; settings: MultiplayerRoomSettings }
  | { type: 'START_MATCH' }
  | {
      type: 'SUBMIT_TURN';
      turn: number;
      commands: MultiplayerCommand[];
      stateHash?: number;
      stateHashTurn?: number;
    }
  | { type: 'SET_PAUSE'; paused: boolean }
  | { type: 'SET_SPEED'; multiplier: 1 | 2 | 4 }
  | { type: 'FORCE_AI_TAKEOVER'; targetPeerId: string }
  | { type: 'CHAT_SEND'; text: string }
  | { type: 'MAP_PING'; x: number; y: number }
  | { type: 'PROVIDE_SNAPSHOT'; targetPeerId: string; turn: number; snapshot: SaveGameSnapshot }
  | { type: 'PING'; sentAt: number };

export type RoomToClientMessage =
  | { type: 'WELCOME'; peerId: string; factionId: number; room: MultiplayerRoomState }
  | { type: 'ROOM_STATE'; room: MultiplayerRoomState }
  | { type: 'MATCH_STARTED'; room: MultiplayerRoomState; startTurn: number }
  | { type: 'COMMIT_TURN'; turn: number; batches: LockstepTurnBatch[] }
  | { type: 'CHAT_EVENT'; entry: ChatMessageEntry }
  | { type: 'MAP_PING_EVENT'; ping: MapPingEvent }
  | { type: 'REQUEST_SNAPSHOT'; targetPeerId: string; reason: 'reconnect' | 'desync' }
  | { type: 'SYNC_SNAPSHOT'; turn: number; snapshot: SaveGameSnapshot; reason: 'reconnect' | 'desync' }
  | { type: 'ERROR'; message: string }
  | { type: 'PONG'; sentAt: number; serverTime: number };

export type DiplomaticAction = 'war' | 'peace' | 'trade' | 'alliance' | 'tribute' | DiplomaticStance;
