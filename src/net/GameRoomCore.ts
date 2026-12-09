import { FACTION_COLORS, HUMAN_PLAYER_SLOTS } from '../shared/constants';
import {
  MP_DISCONNECT_AI_TIMEOUT_MS,
  MP_HASH_INTERVAL_TURNS,
  MP_MAX_PLAYERS,
  type ChatMessageEntry,
  type ClientToRoomMessage,
  type LockstepTurnBatch,
  type MapPingEvent,
  type MultiplayerCommand,
  type MultiplayerPlayerSlot,
  type MultiplayerRoomSettings,
  type MultiplayerRoomState,
  type RoomToClientMessage,
} from '../shared/multiplayer';

export interface RoomHostAdapter {
  send(peerId: string, msg: RoomToClientMessage): void;
  now(): number;
  scheduleAlarm?(delayMs: number): void;
  clearAlarm?(): void;
}

interface MutableSlot {
  peerId: string;
  factionId: number;
  name: string;
  color: string;
  ready: boolean;
  connected: boolean;
  aiTakeover: boolean;
  isHost: boolean;
  disconnectDeadlineMs?: number;
}

interface PendingTurnSubmission {
  factionId: number;
  commands: MultiplayerCommand[];
  stateHash?: number;
  stateHashTurn?: number;
}

const DEFAULT_SETTINGS: MultiplayerRoomSettings = {
  mapId: 'random',
  mapLabel: 'Zufallskarte · Mittel (4 Inseln)',
  randomMap: { seed: 1337, size: 'medium', islandCount: 4, richness: 'normal' },
  seed: 1337,
  difficulty: 'normal',
  matchSettings: {
    aiCount: 0,
    enablePirates: true,
    enableDisasters: true,
    startResources: 'standard',
  },
};

export class GameRoomCore {
  readonly roomCode: string;
  private readonly adapter: RoomHostAdapter;
  private phase: 'lobby' | 'playing' = 'lobby';
  private hostPeerId = '';
  private settings: MultiplayerRoomSettings;
  private readonly slots: MutableSlot[] = [];
  private paused = false;
  private pauseReason: string | undefined;
  private speedMultiplier: 1 | 2 | 4 = 1;
  private waitingForPeerId: string | undefined;
  private waitingForName: string | undefined;
  private disconnectDeadlineMs: number | undefined;

  private currentTurn = 0;
  private readonly turnBuffer = new Map<number, Map<string, PendingTurnSubmission>>();
  private readonly hashConsensusByTurn = new Map<number, Map<string, number>>();
  private readonly pendingSystemCommands: MultiplayerCommand[] = [];
  private nextChatId = 1;
  private lastDesyncRequestTurn = -MP_HASH_INTERVAL_TURNS;
  private resyncingTargetPeerId: string | null = null;

  constructor(roomCode: string, adapter: RoomHostAdapter, initialSettings?: Partial<MultiplayerRoomSettings>) {
    this.roomCode = roomCode.toUpperCase();
    this.adapter = adapter;
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...initialSettings,
      matchSettings: {
        ...DEFAULT_SETTINGS.matchSettings,
        ...(initialSettings?.matchSettings ?? {}),
      },
    };
  }

  getRoomState(): MultiplayerRoomState {
    return {
      roomCode: this.roomCode,
      phase: this.phase,
      hostPeerId: this.hostPeerId,
      settings: {
        ...this.settings,
        matchSettings: { ...this.settings.matchSettings },
        ...(this.settings.randomMap ? { randomMap: { ...this.settings.randomMap } } : {}),
      },
      players: this.slots.map((s): MultiplayerPlayerSlot => ({
        peerId: s.peerId,
        factionId: s.factionId,
        name: s.name,
        color: s.color,
        ready: s.ready,
        connected: s.connected,
        aiTakeover: s.aiTakeover,
        isHost: s.isHost,
        ...(s.disconnectDeadlineMs !== undefined ? { disconnectDeadlineMs: s.disconnectDeadlineMs } : {}),
      })),
      paused: this.paused,
      ...(this.pauseReason ? { pauseReason: this.pauseReason } : {}),
      speedMultiplier: this.speedMultiplier,
      ...(this.waitingForPeerId ? { waitingForPeerId: this.waitingForPeerId } : {}),
      ...(this.waitingForName ? { waitingForName: this.waitingForName } : {}),
      ...(this.disconnectDeadlineMs !== undefined ? { disconnectDeadlineMs: this.disconnectDeadlineMs } : {}),
    };
  }

  getCurrentTurn(): number {
    return this.currentTurn;
  }

  handleMessage(peerId: string, msg: ClientToRoomMessage): void {
    switch (msg.type) {
      case 'JOIN_ROOM':
        this.handleJoin(peerId, msg.playerName);
        break;
      case 'SET_READY':
        this.handleSetReady(peerId, msg.ready);
        break;
      case 'UPDATE_SETTINGS':
        this.handleUpdateSettings(peerId, msg.settings);
        break;
      case 'START_MATCH':
        this.handleStartMatch(peerId);
        break;
      case 'SUBMIT_TURN':
        this.handleSubmitTurn(peerId, msg.turn, msg.commands, msg.stateHash, msg.stateHashTurn);
        break;
      case 'SET_PAUSE':
        this.handleSetPause(peerId, msg.paused);
        break;
      case 'SET_SPEED':
        this.handleSetSpeed(peerId, msg.multiplier);
        break;
      case 'FORCE_AI_TAKEOVER':
        this.handleForceAiTakeover(peerId, msg.targetPeerId);
        break;
      case 'CHAT_SEND':
        this.handleChatSend(peerId, msg.text);
        break;
      case 'MAP_PING':
        this.handleMapPing(peerId, msg.x, msg.y);
        break;
      case 'PROVIDE_SNAPSHOT':
        this.handleProvideSnapshot(peerId, msg.targetPeerId, msg.turn, msg.snapshot);
        break;
      case 'PING':
        this.adapter.send(peerId, { type: 'PONG', sentAt: msg.sentAt, serverTime: this.adapter.now() });
        break;
    }
  }

  handleDisconnect(peerId: string): void {
    const slotIdx = this.slots.findIndex((s) => s.peerId === peerId);
    if (slotIdx < 0) return;
    const slot = this.slots[slotIdx]!;

    if (this.resyncingTargetPeerId === peerId) {
      this.resyncingTargetPeerId = null;
    }

    if (this.phase === 'lobby') {
      this.slots.splice(slotIdx, 1);
      if (this.hostPeerId === peerId) {
        const nextHost = this.slots.find((s) => s.connected) ?? this.slots[0];
        this.hostPeerId = nextHost?.peerId ?? '';
        for (const s of this.slots) s.isHost = s.peerId === this.hostPeerId;
      }
      this.broadcastSystemChat(`${slot.name} hat die Lobby verlassen.`);
      this.broadcastRoomState();
      return;
    }

    // Playing phase: pause and start 60s countdown before automatic AI takeover
    if (!slot.connected) return;
    slot.connected = false;

    if (this.hostPeerId === peerId) {
      this.resyncingTargetPeerId = null;
      const nextHost = this.slots.find((s) => s.connected);
      if (nextHost) {
        this.hostPeerId = nextHost.peerId;
        for (const s of this.slots) s.isHost = s.peerId === this.hostPeerId;
      }
    }

    if (!slot.aiTakeover) {
      const deadline = this.adapter.now() + MP_DISCONNECT_AI_TIMEOUT_MS;
      slot.disconnectDeadlineMs = deadline;
      this.paused = true;
      this.pauseReason = `Warte auf ${slot.name}…`;
      this.waitingForPeerId = slot.peerId;
      this.waitingForName = slot.name;
      this.disconnectDeadlineMs = deadline;
      this.adapter.scheduleAlarm?.(MP_DISCONNECT_AI_TIMEOUT_MS);
      this.broadcastSystemChat(
        `⚠ ${slot.name} hat die Verbindung verloren — Spiel pausiert. In 60s übernimmt automatisch die KI.`,
      );
    } else {
      this.broadcastSystemChat(`⚠ ${slot.name} getrennt (wird bereits von der KI gesteuert).`);
    }

    this.broadcastRoomState();
  }

  handleAlarm(): void {
    if (this.phase !== 'playing') return;
    const now = this.adapter.now();
    let changed = false;
    let earliestRemainingDeadline: number | undefined;

    for (const slot of this.slots) {
      if (slot.connected || slot.aiTakeover) continue;
      if (slot.disconnectDeadlineMs !== undefined && slot.disconnectDeadlineMs <= now + 50) {
        this.activateAiTakeoverForSlot(slot, true);
        changed = true;
      } else if (slot.disconnectDeadlineMs !== undefined) {
        if (earliestRemainingDeadline === undefined || slot.disconnectDeadlineMs < earliestRemainingDeadline) {
          earliestRemainingDeadline = slot.disconnectDeadlineMs;
        }
      }
    }

    if (changed) {
      this.refreshDisconnectWaitState();
      if (earliestRemainingDeadline !== undefined) {
        this.adapter.scheduleAlarm?.(Math.max(500, earliestRemainingDeadline - now));
      }
      this.broadcastRoomState();
      this.tryCommitTurns();
    }
  }

  private handleJoin(peerId: string, rawName: string): void {
    const cleanName = rawName.trim().replace(/\s+/g, ' ').slice(0, 24) || 'Kapitän';
    const existing = this.slots.find((s) => s.peerId === peerId);

    if (existing) {
      existing.connected = true;
      existing.disconnectDeadlineMs = undefined;
      if (cleanName && this.phase === 'lobby') {
        existing.name = cleanName;
      }

      if (this.phase === 'playing') {
        const wasAi = existing.aiTakeover;
        if (wasAi) {
          existing.aiTakeover = false;
          this.pendingSystemCommands.push({
            type: 'SET_PLAYER_AI_TAKEOVER',
            targetFactionId: existing.factionId,
            enabled: false,
          });
        }
        this.refreshDisconnectWaitState();
        this.adapter.send(peerId, {
          type: 'WELCOME',
          peerId,
          factionId: existing.factionId,
          room: this.getRoomState(),
        });
        this.broadcastSystemChat(
          wasAi
            ? `🎉 ${existing.name} ist zurück und übernimmt wieder von der KI!`
            : `✅ ${existing.name} ist wieder verbunden!`,
        );
        this.broadcastRoomState();
        // Ask host for a fresh authoritative snapshot so reconnecting client catches up cleanly
        if (this.hostPeerId && this.hostPeerId !== peerId) {
          this.resyncingTargetPeerId = peerId;
          this.adapter.send(this.hostPeerId, {
            type: 'REQUEST_SNAPSHOT',
            targetPeerId: peerId,
            reason: 'reconnect',
          });
        } else {
          this.tryCommitTurns();
        }
        return;
      }

      this.adapter.send(peerId, {
        type: 'WELCOME',
        peerId,
        factionId: existing.factionId,
        room: this.getRoomState(),
      });
      this.broadcastRoomState();
      return;
    }

    if (this.phase !== 'lobby') {
      this.adapter.send(peerId, {
        type: 'ERROR',
        message: 'Diese Partie läuft bereits — ein neuer Beitritt ist nicht möglich.',
      });
      return;
    }

    if (this.slots.length >= MP_MAX_PLAYERS) {
      this.adapter.send(peerId, {
        type: 'ERROR',
        message: `Der Raum ${this.roomCode} ist bereits voll (max. ${MP_MAX_PLAYERS} Spieler).`,
      });
      return;
    }

    const usedFactions = new Set(this.slots.map((s) => s.factionId));
    const nextFactionId = HUMAN_PLAYER_SLOTS.find((fid) => !usedFactions.has(fid));
    if (nextFactionId === undefined) {
      this.adapter.send(peerId, { type: 'ERROR', message: 'Keine freien Spielerplätze mehr.' });
      return;
    }

    const isFirst = this.slots.length === 0;
    if (isFirst) this.hostPeerId = peerId;
    const color = FACTION_COLORS[nextFactionId]?.hex ?? '#3a86ff';
    const slot: MutableSlot = {
      peerId,
      factionId: nextFactionId,
      name: cleanName,
      color,
      ready: isFirst,
      connected: true,
      aiTakeover: false,
      isHost: isFirst,
    };
    this.slots.push(slot);

    this.adapter.send(peerId, {
      type: 'WELCOME',
      peerId,
      factionId: nextFactionId,
      room: this.getRoomState(),
    });
    this.broadcastSystemChat(`${cleanName} ist Raum ${this.roomCode} beigetreten.`);
    this.broadcastRoomState();
  }

  private handleSetReady(peerId: string, ready: boolean): void {
    if (this.phase !== 'lobby') return;
    const slot = this.slots.find((s) => s.peerId === peerId);
    if (!slot) return;
    slot.ready = ready;
    this.broadcastRoomState();
  }

  private handleUpdateSettings(peerId: string, settings: MultiplayerRoomSettings): void {
    if (this.phase !== 'lobby' || peerId !== this.hostPeerId) return;
    this.settings = {
      ...settings,
      matchSettings: { ...settings.matchSettings },
      ...(settings.randomMap ? { randomMap: { ...settings.randomMap } } : {}),
    };
    this.broadcastRoomState();
  }

  private handleStartMatch(peerId: string): void {
    if (this.phase !== 'lobby' || peerId !== this.hostPeerId) return;
    const connectedPlayers = this.slots.filter((s) => s.connected);
    if (connectedPlayers.length < 2) {
      this.adapter.send(peerId, {
        type: 'ERROR',
        message: 'Mindestens 2 Spieler werden benötigt, um das Multiplayer-Spiel zu starten.',
      });
      return;
    }
    const unready = connectedPlayers.find((s) => !s.isHost && !s.ready);
    if (unready) {
      this.adapter.send(peerId, {
        type: 'ERROR',
        message: `${unready.name} ist noch nicht bereit.`,
      });
      return;
    }

    this.phase = 'playing';
    this.paused = false;
    this.pauseReason = undefined;
    this.currentTurn = 0;
    this.resyncingTargetPeerId = null;
    this.lastDesyncRequestTurn = -MP_HASH_INTERVAL_TURNS;
    this.turnBuffer.clear();
    this.hashConsensusByTurn.clear();
    this.pendingSystemCommands.length = 0;
    const state = this.getRoomState();
    this.broadcast({ type: 'MATCH_STARTED', room: state, startTurn: 0 });
    this.broadcastSystemChat('⛵ Alle Leinen los — die Partie beginnt!');
  }

  private handleSubmitTurn(
    peerId: string,
    turn: number,
    commands: MultiplayerCommand[],
    stateHash?: number,
    stateHashTurn?: number,
  ): void {
    if (this.phase !== 'playing') return;
    const slot = this.slots.find((s) => s.peerId === peerId);
    if (!slot || !slot.connected || slot.aiTakeover) return;

    // Record checkpoint state hashes tagged with their exact executed turn number
    if (stateHash !== undefined) {
      const hashTurn = stateHashTurn !== undefined ? stateHashTurn : Math.max(0, turn - 1);
      if (this.recordAndVerifyStateHash(peerId, hashTurn, stateHash)) {
        // Desync detected and snapshot requested; still buffer this turn's commands if relevant
      }
    }

    if (turn < this.currentTurn) return;

    let turnMap = this.turnBuffer.get(turn);
    if (!turnMap) {
      turnMap = new Map<string, PendingTurnSubmission>();
      this.turnBuffer.set(turn, turnMap);
    }
    if (!turnMap.has(peerId)) {
      turnMap.set(peerId, {
        factionId: slot.factionId,
        commands: Array.isArray(commands) ? commands : [],
        ...(stateHash !== undefined ? { stateHash } : {}),
        ...(stateHashTurn !== undefined ? { stateHashTurn } : {}),
      });
    }

    this.tryCommitTurns();
  }

  private tryCommitTurns(): void {
    if (this.phase !== 'playing') return;
    // Never advance lockstep turns while waiting for a disconnected player or mid-snapshot resync
    if (this.waitingForPeerId !== undefined || this.resyncingTargetPeerId !== null) return;

    while (true) {
      const requiredPeers = this.slots.filter((s) => s.connected && !s.aiTakeover);
      if (requiredPeers.length === 0) break;

      const turnMap = this.turnBuffer.get(this.currentTurn);
      if (!turnMap) break;

      let allSubmitted = true;
      for (const req of requiredPeers) {
        if (!turnMap.has(req.peerId)) {
          allSubmitted = false;
          break;
        }
      }
      if (!allSubmitted) break;

      const batches: LockstepTurnBatch[] = [];
      for (const sub of turnMap.values()) {
        if (sub.commands.length > 0) {
          batches.push({ factionId: sub.factionId, commands: sub.commands });
        }
      }

      if (this.pendingSystemCommands.length > 0) {
        const hostSlot = this.slots.find((s) => s.peerId === this.hostPeerId) ?? this.slots[0];
        const sysFactionId = hostSlot?.factionId ?? HUMAN_PLAYER_SLOTS[0] ?? 1;
        batches.push({
          factionId: sysFactionId,
          commands: this.pendingSystemCommands.splice(0, this.pendingSystemCommands.length),
        });
      }

      // Deterministic canonical order by factionId ascending
      batches.sort((a, b) => a.factionId - b.factionId);

      const committedTurn = this.currentTurn;
      this.turnBuffer.delete(committedTurn);
      this.currentTurn++;

      this.broadcast({
        type: 'COMMIT_TURN',
        turn: committedTurn,
        batches,
      });
    }
  }

  /**
   * Stores a peer's state hash for an exact executed `hashTurn` and compares against the host's
   * hash for that SAME `hashTurn`. Comparing strictly by `hashTurn` prevents false-positive
   * desyncs caused by lockstep pipelining (`lookahead`) or network latency jitter.
   */
  private recordAndVerifyStateHash(peerId: string, hashTurn: number, stateHash: number): boolean {
    if (this.resyncingTargetPeerId !== null) return false;
    let peerHashes = this.hashConsensusByTurn.get(hashTurn);
    if (!peerHashes) {
      peerHashes = new Map<string, number>();
      this.hashConsensusByTurn.set(hashTurn, peerHashes);
    }
    peerHashes.set(peerId, stateHash);

    // Prune stale checkpoint buckets
    if (this.hashConsensusByTurn.size > 12) {
      const cutoff = hashTurn - MP_HASH_INTERVAL_TURNS * 4;
      for (const k of this.hashConsensusByTurn.keys()) {
        if (k < cutoff) this.hashConsensusByTurn.delete(k);
      }
    }

    if (hashTurn - this.lastDesyncRequestTurn < MP_HASH_INTERVAL_TURNS) return false;
    const hostHash = peerHashes.get(this.hostPeerId);
    if (hostHash === undefined) return false;

    for (const [pid, hash] of peerHashes) {
      if (pid === this.hostPeerId) continue;
      if (hash !== hostHash) {
        this.lastDesyncRequestTurn = hashTurn;
        this.resyncingTargetPeerId = pid;
        this.broadcastSystemChat(
          `🔄 Synchronisations-Abweichung bei Zug ${hashTurn} erkannt — lade aktuellen Stand vom Host…`,
        );
        this.adapter.send(this.hostPeerId, {
          type: 'REQUEST_SNAPSHOT',
          targetPeerId: pid,
          reason: 'desync',
        });
        return true;
      }
    }
    return false;
  }

  private handleSetPause(peerId: string, paused: boolean): void {
    if (this.phase !== 'playing') return;
    const slot = this.slots.find((s) => s.peerId === peerId);
    if (!slot) return;
    if (this.waitingForPeerId && !paused) return; // Cannot unpause while waiting for disconnect unless host forces AI takeover
    this.paused = paused;
    this.pauseReason = paused ? `Pausiert von ${slot.name}` : undefined;
    this.broadcastSystemChat(paused ? `⏸ ${slot.name} hat das Spiel pausiert.` : `▶ ${slot.name} setzt das Spiel fort.`);
    this.broadcastRoomState();
  }

  private handleSetSpeed(peerId: string, multiplier: 1 | 2 | 4): void {
    if (this.phase !== 'playing') return;
    const slot = this.slots.find((s) => s.peerId === peerId);
    if (!slot) return;
    if (multiplier !== 1 && multiplier !== 2 && multiplier !== 4) return;
    if (this.speedMultiplier === multiplier) return;
    this.speedMultiplier = multiplier;
    this.broadcastSystemChat(`⏩ ${slot.name} stellt Spielgeschwindigkeit auf ${multiplier}×.`);
    this.broadcastRoomState();
  }

  private handleForceAiTakeover(requesterPeerId: string, targetPeerId: string): void {
    if (this.phase !== 'playing' || requesterPeerId !== this.hostPeerId) return;
    const target = this.slots.find((s) => s.peerId === targetPeerId);
    if (!target || target.connected || target.aiTakeover) return;
    this.activateAiTakeoverForSlot(target, false);
    this.refreshDisconnectWaitState();
    this.broadcastRoomState();
    this.tryCommitTurns();
  }

  private activateAiTakeoverForSlot(slot: MutableSlot, automatic: boolean): void {
    slot.aiTakeover = true;
    slot.disconnectDeadlineMs = undefined;
    this.pendingSystemCommands.push({
      type: 'SET_PLAYER_AI_TAKEOVER',
      targetFactionId: slot.factionId,
      enabled: true,
    });
    this.broadcastSystemChat(
      automatic
        ? `🤖 60s abgelaufen — die KI übernimmt automatisch für ${slot.name}! Spiel läuft weiter.`
        : `🤖 Host hat die KI für ${slot.name} aktiviert! Spiel läuft weiter.`,
    );
  }

  private refreshDisconnectWaitState(): void {
    const waitingSlot = this.slots.find((s) => !s.connected && !s.aiTakeover);
    if (waitingSlot) {
      this.waitingForPeerId = waitingSlot.peerId;
      this.waitingForName = waitingSlot.name;
      this.disconnectDeadlineMs = waitingSlot.disconnectDeadlineMs;
      this.paused = true;
      this.pauseReason = `Warte auf ${waitingSlot.name}…`;
    } else {
      this.waitingForPeerId = undefined;
      this.waitingForName = undefined;
      this.disconnectDeadlineMs = undefined;
      this.paused = false;
      this.pauseReason = undefined;
      this.adapter.clearAlarm?.();
    }
  }

  private handleChatSend(peerId: string, rawText: string): void {
    const slot = this.slots.find((s) => s.peerId === peerId);
    if (!slot) return;
    const text = rawText.trim().slice(0, 240);
    if (!text) return;
    const entry: ChatMessageEntry = {
      id: this.nextChatId++,
      factionId: slot.factionId,
      senderName: slot.name,
      color: slot.color,
      text,
      timestampMs: this.adapter.now(),
    };
    this.broadcast({ type: 'CHAT_EVENT', entry });
  }

  private handleMapPing(peerId: string, x: number, y: number): void {
    const slot = this.slots.find((s) => s.peerId === peerId);
    if (!slot || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const ping: MapPingEvent = {
      factionId: slot.factionId,
      senderName: slot.name,
      color: slot.color,
      x: Math.round(x),
      y: Math.round(y),
      timestampMs: this.adapter.now(),
    };
    this.broadcast({ type: 'MAP_PING_EVENT', ping });
  }

  private handleProvideSnapshot(
    peerId: string,
    targetPeerId: string,
    turn: number,
    snapshot: import('../shared/types').SaveGameSnapshot,
  ): void {
    if (this.phase !== 'playing' || peerId !== this.hostPeerId) return;
    if (this.resyncingTargetPeerId === targetPeerId) {
      this.resyncingTargetPeerId = null;
    }
    const target = this.slots.find((s) => s.peerId === targetPeerId && s.connected);
    if (!target) {
      this.tryCommitTurns();
      return;
    }
    // Align target peer to the exact turn of the host snapshot and clear stale target submissions & hashes
    for (const [bufferedTurn, turnMap] of this.turnBuffer) {
      if (bufferedTurn < turn) {
        this.turnBuffer.delete(bufferedTurn);
      } else {
        turnMap.delete(targetPeerId);
      }
    }
    for (const [hTurn, peerHashes] of this.hashConsensusByTurn) {
      if (hTurn <= turn) {
        this.hashConsensusByTurn.delete(hTurn);
      } else {
        peerHashes.delete(targetPeerId);
      }
    }
    this.currentTurn = Math.max(this.currentTurn, turn);
    this.adapter.send(targetPeerId, {
      type: 'SYNC_SNAPSHOT',
      turn: this.currentTurn,
      snapshot,
      reason: 'desync',
    });
    this.tryCommitTurns();
  }

  private broadcastSystemChat(text: string): void {
    const entry: ChatMessageEntry = {
      id: this.nextChatId++,
      factionId: 0,
      senderName: 'System',
      color: '#c9a96e',
      text,
      timestampMs: this.adapter.now(),
      isSystem: true,
    };
    this.broadcast({ type: 'CHAT_EVENT', entry });
  }

  private broadcastRoomState(): void {
    this.broadcast({ type: 'ROOM_STATE', room: this.getRoomState() });
  }

  private broadcast(msg: RoomToClientMessage): void {
    for (const slot of this.slots) {
      if (slot.connected) {
        this.adapter.send(slot.peerId, msg);
      }
    }
  }
}
