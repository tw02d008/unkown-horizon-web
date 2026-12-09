import { GameRoomCore } from '../../src/net/GameRoomCore';
import type { ClientToRoomMessage, RoomToClientMessage } from '../../src/shared/multiplayer';

interface Env {
  GAME_ROOMS: DurableObjectNamespace;
}

interface DurableObjectNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(req: Request): Promise<Response> };
}

interface DurableObjectState {
  storage: {
    setAlarm(scheduledTime: number | Date): Promise<void>;
    deleteAlarm(): Promise<void>;
  };
  acceptWebSocket(ws: WebSocket, tags?: string[]): void;
  getWebSockets(tag?: string): WebSocket[];
}

interface CfWebSocketPair {
  0: WebSocket;
  1: WebSocket;
}

declare const WebSocketPair: { new (): CfWebSocketPair };

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += ROOM_ALPHABET[(bytes[i] ?? 0) % ROOM_ALPHABET.length]!;
  }
  return out;
}

function sanitizeRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

export class GameRoom {
  private readonly ctx: DurableObjectState;
  private core: GameRoomCore | null = null;
  private readonly socketsByPeer = new Map<string, WebSocket>();
  private readonly peerBySocket = new WeakMap<WebSocket, string>();

  constructor(ctx: DurableObjectState) {
    this.ctx = ctx;
  }

  private ensureCore(roomCode: string): GameRoomCore {
    if (!this.core) {
      this.core = new GameRoomCore(roomCode, {
        send: (peerId: string, msg: RoomToClientMessage) => {
          const ws = this.socketsByPeer.get(peerId);
          if (!ws) return;
          try {
            ws.send(JSON.stringify(msg));
          } catch {
            // Closed socket will be cleaned up on webSocketClose
          }
        },
        now: () => Date.now(),
        scheduleAlarm: (delayMs: number) => {
          void this.ctx.storage.setAlarm(Date.now() + Math.max(500, delayMs));
        },
        clearAlarm: () => {
          void this.ctx.storage.deleteAlarm();
        },
      });
    }
    return this.core;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const roomCode = sanitizeRoomCode(url.searchParams.get('room') ?? 'ROOM') || 'ROOM';
    this.ensureCore(roomCode);

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response(
        JSON.stringify({ ok: true, roomCode, state: this.core?.getRoomState() ?? null }),
        { status: 200, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } },
      );
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);

    return new Response(null, {
      status: 101,
      webSocket: client,
    } as ResponseInit & { webSocket: WebSocket });
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    const core = this.ensureCore('ROOM');
    const text = typeof message === 'string' ? message : new TextDecoder().decode(message);
    let parsed: ClientToRoomMessage;
    try {
      parsed = JSON.parse(text) as ClientToRoomMessage;
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') return;

    let peerId = this.peerBySocket.get(ws);
    if (parsed.type === 'JOIN_ROOM') {
      const candidate = typeof parsed.peerId === 'string' ? parsed.peerId.trim().slice(0, 64) : '';
      peerId = candidate || crypto.randomUUID();
      const prevSocket = this.socketsByPeer.get(peerId);
      if (prevSocket && prevSocket !== ws) {
        try {
          prevSocket.close(1000, 'Replaced by new connection');
        } catch {
          // ignore
        }
      }
      this.socketsByPeer.set(peerId, ws);
      this.peerBySocket.set(ws, peerId);
    }

    if (!peerId) {
      try {
        ws.send(JSON.stringify({ type: 'ERROR', message: 'Bitte zuerst dem Raum beitreten.' }));
      } catch {
        // ignore
      }
      return;
    }

    core.handleMessage(peerId, parsed);
  }

  webSocketClose(ws: WebSocket): void {
    const peerId = this.peerBySocket.get(ws);
    if (!peerId) return;
    if (this.socketsByPeer.get(peerId) === ws) {
      this.socketsByPeer.delete(peerId);
      this.core?.handleDisconnect(peerId);
    }
  }

  webSocketError(ws: WebSocket): void {
    this.webSocketClose(ws);
  }

  alarm(): void {
    this.core?.handleAlarm();
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    if (path === '/api/health' || path === '/') {
      return new Response(
        JSON.stringify({ ok: true, service: 'uh-web-multiplayer', protocol: 'lockstep-v1' }),
        { status: 200, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } },
      );
    }

    if (path === '/api/rooms' && request.method === 'POST') {
      const roomCode = generateRoomCode();
      return new Response(JSON.stringify({ roomCode }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
      });
    }

    const wsMatch = path.match(/^\/api\/rooms\/([A-Za-z0-9_-]{2,12})\/ws$/);
    if (wsMatch) {
      const roomCode = sanitizeRoomCode(wsMatch[1] ?? '');
      if (roomCode.length < 2) {
        return new Response(JSON.stringify({ error: 'Invalid room code' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
        });
      }
      const id = env.GAME_ROOMS.idFromName(roomCode);
      const stub = env.GAME_ROOMS.get(id);
      const forwardUrl = new URL(request.url);
      forwardUrl.searchParams.set('room', roomCode);
      return stub.fetch(new Request(forwardUrl.toString(), request));
    }

    return new Response(JSON.stringify({ error: 'Not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
    });
  },
};
