import { GameRoomCore } from './GameRoomCore';
import type {
  ChatMessageEntry,
  ClientToRoomMessage,
  LockstepTurnBatch,
  MapPingEvent,
  MultiplayerCommand,
  MultiplayerRoomSettings,
  MultiplayerRoomState,
  RoomToClientMessage,
} from '../shared/multiplayer';
import type { SaveGameSnapshot } from '../shared/types';

export interface MultiplayerTransport {
  send(msg: ClientToRoomMessage): void;
  close(): void;
  setHandlers(handlers: {
    onOpen: () => void;
    onMessage: (msg: RoomToClientMessage) => void;
    onClose: (reason: string) => void;
    onError: (err: string) => void;
  }): void;
}

export class WebSocketMultiplayerTransport implements MultiplayerTransport {
  private ws: WebSocket | null = null;
  private readonly wsUrl: string;
  private handlers: {
    onOpen: () => void;
    onMessage: (msg: RoomToClientMessage) => void;
    onClose: (reason: string) => void;
    onError: (err: string) => void;
  } | null = null;

  constructor(wsUrl: string) {
    this.wsUrl = wsUrl;
  }

  setHandlers(handlers: {
    onOpen: () => void;
    onMessage: (msg: RoomToClientMessage) => void;
    onClose: (reason: string) => void;
    onError: (err: string) => void;
  }): void {
    this.handlers = handlers;
    this.openSocket();
  }

  private openSocket(): void {
    try {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.onopen = () => this.handlers?.onOpen();
      ws.onmessage = (ev) => {
        if (typeof ev.data !== 'string') return;
        try {
          const parsed = JSON.parse(ev.data) as RoomToClientMessage;
          this.handlers?.onMessage(parsed);
        } catch {
          // ignore malformed messages
        }
      };
      ws.onclose = (ev) => {
        this.handlers?.onClose(ev.reason || `Verbindung geschlossen (${ev.code})`);
      };
      ws.onerror = () => {
        this.handlers?.onError('WebSocket-Verbindungsfehler zum Multiplayer-Server.');
      };
    } catch (err) {
      this.handlers?.onError(err instanceof Error ? err.message : String(err));
    }
  }

  send(msg: ClientToRoomMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  close(): void {
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.onmessage = null;
      try {
        this.ws.close(1000, 'Client disconnected');
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}

/**
 * Pure in-memory loopback hub wrapping `GameRoomCore` for deterministic integration tests
 * with virtual clock, alarm triggering, and optional simulated latency.
 */
export class InMemoryMultiplayerHub {
  readonly core: GameRoomCore;
  private virtualNowMs = 1_000_000;
  private scheduledAlarmAtMs: number | null = null;
  private readonly transports = new Map<string, InMemoryMultiplayerTransport>();
  private readonly pendingDeliveries: Array<{ deliverAtMs: number; fn: () => void }> = [];
  private readonly latencyMs: number;

  constructor(
    roomCode = 'TEST',
    opts?: { latencyMs?: number; initialSettings?: Partial<MultiplayerRoomSettings> },
  ) {
    this.latencyMs = opts?.latencyMs ?? 0;
    this.core = new GameRoomCore(
      roomCode,
      {
        send: (peerId, msg) => {
          const cloned = JSON.parse(JSON.stringify(msg)) as RoomToClientMessage;
          this.scheduleDelivery(() => {
            this.transports.get(peerId)?.receiveFromServer(cloned);
          });
        },
        now: () => this.virtualNowMs,
        scheduleAlarm: (delayMs) => {
          this.scheduledAlarmAtMs = this.virtualNowMs + delayMs;
        },
        clearAlarm: () => {
          this.scheduledAlarmAtMs = null;
        },
      },
      opts?.initialSettings,
    );
  }

  now(): number {
    return this.virtualNowMs;
  }

  advanceTime(ms: number): void {
    const target = this.virtualNowMs + Math.max(0, ms);
    while (true) {
      // Process earliest scheduled delivery or alarm before `target`
      this.pendingDeliveries.sort((a, b) => a.deliverAtMs - b.deliverAtMs);
      const nextDelivery = this.pendingDeliveries[0];
      const nextDeliveryAt = nextDelivery ? nextDelivery.deliverAtMs : Infinity;
      const nextAlarmAt = this.scheduledAlarmAtMs ?? Infinity;
      const nextEventAt = Math.min(nextDeliveryAt, nextAlarmAt);
      if (nextEventAt > target) break;

      this.virtualNowMs = nextEventAt;
      if (nextDeliveryAt <= nextAlarmAt && nextDelivery) {
        this.pendingDeliveries.shift();
        nextDelivery.fn();
      } else if (this.scheduledAlarmAtMs !== null) {
        this.scheduledAlarmAtMs = null;
        this.core.handleAlarm();
      }
    }
    this.virtualNowMs = target;
  }

  flush(): void {
    this.advanceTime(this.latencyMs * 4 + 10);
  }

  createTransport(peerId: string): InMemoryMultiplayerTransport {
    const t = new InMemoryMultiplayerTransport(peerId, this);
    this.transports.set(peerId, t);
    return t;
  }

  /** @internal */
  deliverToServer(peerId: string, msg: ClientToRoomMessage): void {
    const cloned = JSON.parse(JSON.stringify(msg)) as ClientToRoomMessage;
    this.scheduleDelivery(() => {
      if (!this.transports.has(peerId)) return;
      this.core.handleMessage(peerId, cloned);
    });
  }

  /** @internal */
  notifyClientDisconnected(peerId: string, transport: InMemoryMultiplayerTransport): void {
    if (this.transports.get(peerId) === transport) {
      this.transports.delete(peerId);
      this.core.handleDisconnect(peerId);
    }
  }

  private scheduleDelivery(fn: () => void): void {
    if (this.latencyMs <= 0) {
      fn();
      return;
    }
    this.pendingDeliveries.push({
      deliverAtMs: this.virtualNowMs + this.latencyMs,
      fn,
    });
  }
}

export class InMemoryMultiplayerTransport implements MultiplayerTransport {
  private readonly peerId: string;
  private readonly hub: InMemoryMultiplayerHub;
  private closed = false;
  private handlers: {
    onOpen: () => void;
    onMessage: (msg: RoomToClientMessage) => void;
    onClose: (reason: string) => void;
    onError: (err: string) => void;
  } | null = null;

  constructor(peerId: string, hub: InMemoryMultiplayerHub) {
    this.peerId = peerId;
    this.hub = hub;
  }

  setHandlers(handlers: {
    onOpen: () => void;
    onMessage: (msg: RoomToClientMessage) => void;
    onClose: (reason: string) => void;
    onError: (err: string) => void;
  }): void {
    this.handlers = handlers;
    this.handlers.onOpen();
  }

  send(msg: ClientToRoomMessage): void {
    if (this.closed) return;
    this.hub.deliverToServer(this.peerId, msg);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.hub.notifyClientDisconnected(this.peerId, this);
    this.handlers?.onClose('Disconnected');
  }

  /** @internal */
  receiveFromServer(msg: RoomToClientMessage): void {
    if (this.closed) return;
    this.handlers?.onMessage(msg);
  }
}

export interface MultiplayerClientCallbacks {
  onConnected?: (factionId: number, room: MultiplayerRoomState) => void;
  onRoomState?: (room: MultiplayerRoomState) => void;
  onMatchStarted?: (room: MultiplayerRoomState, startTurn: number) => void;
  onCommitTurn?: (turn: number, batches: LockstepTurnBatch[]) => void;
  onChatEvent?: (entry: ChatMessageEntry) => void;
  onMapPing?: (ping: MapPingEvent) => void;
  onRequestSnapshot?: (targetPeerId: string, reason: 'reconnect' | 'desync') => void;
  onSyncSnapshot?: (turn: number, snapshot: SaveGameSnapshot, reason: 'reconnect' | 'desync') => void;
  onError?: (message: string) => void;
  onDisconnected?: (reason: string, willRetry: boolean) => void;
  onPingUpdate?: (rttMs: number) => void;
}

export function normalizeHttpBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^wss?:\/\//i.test(trimmed)) {
    return trimmed.replace(/^ws/i, 'http');
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

export function toWebSocketUrl(httpBaseUrl: string, roomCode: string): string {
  const cleanHttp = normalizeHttpBaseUrl(httpBaseUrl);
  const wsBase = cleanHttp.replace(/^http/i, 'ws');
  return `${wsBase}/api/rooms/${encodeURIComponent(roomCode.toUpperCase())}/ws`;
}

export function getOrCreateSessionPeerId(): string {
  try {
    const key = 'uh_web_mp_peer_id';
    const existing = globalThis.sessionStorage?.getItem(key);
    if (existing && existing.length >= 8) return existing;
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `peer_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
    globalThis.sessionStorage?.setItem(key, created);
    return created;
  } catch {
    return `peer_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
  }
}

export class MultiplayerClient {
  readonly peerId: string;
  private transport: MultiplayerTransport | null = null;
  private transportFactory: (() => MultiplayerTransport) | null = null;
  private callbacks: MultiplayerClientCallbacks;
  private playerName = 'Kapitän';
  private factionId = 1;
  private roomState: MultiplayerRoomState | null = null;
  private connected = false;
  private manualDisconnect = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private rttMs = 0;
  private autoReconnect = true;

  constructor(callbacks: MultiplayerClientCallbacks, opts?: { peerId?: string; autoReconnect?: boolean }) {
    this.callbacks = callbacks;
    this.peerId = opts?.peerId ?? getOrCreateSessionPeerId();
    this.autoReconnect = opts?.autoReconnect ?? true;
  }

  static async createRoom(serverUrl: string): Promise<string> {
    const base = normalizeHttpBaseUrl(serverUrl);
    if (!base) throw new Error('Kein Multiplayer-Server konfiguriert.');
    const res = await fetch(`${base}/api/rooms`, { method: 'POST' });
    if (!res.ok) {
      throw new Error(`Raum konnte nicht erstellt werden (HTTP ${res.status}).`);
    }
    const data = (await res.json()) as { roomCode?: string };
    if (!data.roomCode) {
      throw new Error('Ungültige Server-Antwort beim Erstellen des Raums.');
    }
    return data.roomCode.toUpperCase();
  }

  getFactionId(): number {
    return this.factionId;
  }

  getRoomState(): MultiplayerRoomState | null {
    return this.roomState;
  }

  isConnected(): boolean {
    return this.connected;
  }

  isHost(): boolean {
    return this.roomState !== null && this.roomState.hostPeerId === this.peerId;
  }

  getRttMs(): number {
    return this.rttMs;
  }

  connect(serverUrl: string, roomCode: string, playerName: string): void {
    const wsUrl = toWebSocketUrl(serverUrl, roomCode);
    this.connectWithTransportFactory(() => new WebSocketMultiplayerTransport(wsUrl), playerName);
  }

  connectWithTransportFactory(factory: () => MultiplayerTransport, playerName: string): void {
    this.disconnect();
    this.manualDisconnect = false;
    this.reconnectAttempts = 0;
    this.playerName = playerName.trim() || 'Kapitän';
    this.transportFactory = factory;
    this.openTransport();
  }

  private openTransport(): void {
    if (!this.transportFactory) return;
    const transport = this.transportFactory();
    this.transport = transport;
    transport.setHandlers({
      onOpen: () => {
        this.connected = true;
        this.reconnectAttempts = 0;
        transport.send({
          type: 'JOIN_ROOM',
          peerId: this.peerId,
          playerName: this.playerName,
        });
        this.startPingLoop();
      },
      onMessage: (msg) => this.handleServerMessage(msg),
      onClose: (reason) => {
        this.stopPingLoop();
        const wasConnected = this.connected;
        this.connected = false;
        const canRetry =
          !this.manualDisconnect &&
          this.autoReconnect &&
          this.roomState?.phase === 'playing' &&
          this.reconnectAttempts < 6;
        this.callbacks.onDisconnected?.(reason, canRetry);
        if (canRetry) {
          this.reconnectAttempts++;
          const delayMs = Math.min(8000, 1000 * this.reconnectAttempts);
          this.reconnectTimer = setTimeout(() => {
            if (!this.manualDisconnect) this.openTransport();
          }, delayMs);
        } else if (!wasConnected && !this.manualDisconnect) {
          this.callbacks.onError?.('Verbindung zum Multiplayer-Server fehlgeschlagen.');
        }
      },
      onError: (err) => {
        this.callbacks.onError?.(err);
      },
    });
  }

  private handleServerMessage(msg: RoomToClientMessage): void {
    switch (msg.type) {
      case 'WELCOME':
        this.factionId = msg.factionId;
        this.roomState = msg.room;
        this.callbacks.onConnected?.(msg.factionId, msg.room);
        this.callbacks.onRoomState?.(msg.room);
        break;
      case 'ROOM_STATE':
        this.roomState = msg.room;
        this.callbacks.onRoomState?.(msg.room);
        break;
      case 'MATCH_STARTED':
        this.roomState = msg.room;
        this.callbacks.onMatchStarted?.(msg.room, msg.startTurn);
        break;
      case 'COMMIT_TURN':
        this.callbacks.onCommitTurn?.(msg.turn, msg.batches);
        break;
      case 'CHAT_EVENT':
        this.callbacks.onChatEvent?.(msg.entry);
        break;
      case 'MAP_PING_EVENT':
        this.callbacks.onMapPing?.(msg.ping);
        break;
      case 'REQUEST_SNAPSHOT':
        this.callbacks.onRequestSnapshot?.(msg.targetPeerId, msg.reason);
        break;
      case 'SYNC_SNAPSHOT':
        this.callbacks.onSyncSnapshot?.(msg.turn, msg.snapshot, msg.reason);
        break;
      case 'ERROR':
        this.callbacks.onError?.(msg.message);
        break;
      case 'PONG':
        this.rttMs = Math.max(0, Date.now() - msg.sentAt);
        this.callbacks.onPingUpdate?.(this.rttMs);
        break;
    }
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    if (typeof setInterval === 'undefined' || !this.autoReconnect) return;
    this.pingTimer = setInterval(() => {
      if (this.connected) {
        this.send({ type: 'PING', sentAt: Date.now() });
      }
    }, 5000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private send(msg: ClientToRoomMessage): void {
    if (this.transport && this.connected) {
      this.transport.send(msg);
    }
  }

  setReady(ready: boolean): void {
    this.send({ type: 'SET_READY', ready });
  }

  updateSettings(settings: MultiplayerRoomSettings): void {
    this.send({ type: 'UPDATE_SETTINGS', settings });
  }

  startMatch(): void {
    this.send({ type: 'START_MATCH' });
  }

  submitTurn(
    turn: number,
    commands: MultiplayerCommand[],
    stateHash?: number,
    stateHashTurn?: number,
  ): void {
    this.send({
      type: 'SUBMIT_TURN',
      turn,
      commands,
      ...(stateHash !== undefined ? { stateHash } : {}),
      ...(stateHashTurn !== undefined ? { stateHashTurn } : {}),
    });
  }

  setPause(paused: boolean): void {
    this.send({ type: 'SET_PAUSE', paused });
  }

  setSpeed(multiplier: 1 | 2 | 4): void {
    this.send({ type: 'SET_SPEED', multiplier });
  }

  forceAiTakeover(targetPeerId: string): void {
    this.send({ type: 'FORCE_AI_TAKEOVER', targetPeerId });
  }

  sendChat(text: string): void {
    this.send({ type: 'CHAT_SEND', text });
  }

  sendMapPing(x: number, y: number): void {
    this.send({ type: 'MAP_PING', x, y });
  }

  provideSnapshot(targetPeerId: string, turn: number, snapshot: SaveGameSnapshot): void {
    this.send({ type: 'PROVIDE_SNAPSHOT', targetPeerId, turn, snapshot });
  }

  disconnect(): void {
    this.manualDisconnect = true;
    this.stopPingLoop();
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.connected = false;
    this.transport?.close();
    this.transport = null;
  }
}
