import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import {
  domainError,
  MAX_MESSAGE_BYTES,
  parseClientMessage,
  SERVER_TICK_MS,
  type RoomSnapshot,
  type ServerMessage,
} from '@fps/shared';
import { RoomManager } from '../sim/room-manager.js';

export interface GameServerOptions {
  readonly port: number;
  readonly host?: string;
  readonly allowedOrigins?: readonly string[];
  readonly maxConnectionsPerIp?: number;
  readonly maxMessagesPerWindow?: number;
  readonly maxMessagesPerSessionPerWindow?: number;
  readonly maxRoomCreatesPerWindow?: number;
  readonly rateWindowMs?: number;
  readonly tickIntervalMs?: number;
  readonly roomManager?: RoomManager;
}

export interface RunningGameServer {
  readonly port: number;
  readonly url: string;
  close(): Promise<void>;
}

interface RateBucket {
  windowStartMs: number;
  count: number;
}

class KeyedRateLimiter {
  private readonly buckets = new Map<string, RateBucket>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  consume(key: string, nowMs: number): boolean {
    this.pruneIfNeeded(nowMs);
    const existing = this.buckets.get(key);
    if (!existing || nowMs - existing.windowStartMs >= this.windowMs) {
      this.buckets.set(key, { windowStartMs: nowMs, count: 1 });
      return 1 <= this.limit;
    }
    existing.count += 1;
    return existing.count <= this.limit;
  }

  delete(key: string): void {
    this.buckets.delete(key);
  }

  private pruneIfNeeded(nowMs: number): void {
    if (this.buckets.size < 256) return;
    for (const [key, bucket] of this.buckets.entries()) {
      if (nowMs - bucket.windowStartMs >= this.windowMs) {
        this.buckets.delete(key);
      }
    }
  }
}

function rawDataToString(data: RawData): string {
  if (typeof data === 'string') return data;
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  return data.toString('utf8');
}

function getClientIp(req: IncomingMessage): string {
  return req.socket.remoteAddress ?? 'unknown';
}

function sendJson(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

export async function startGameServer(options: GameServerOptions): Promise<RunningGameServer> {
  const host = options.host ?? '127.0.0.1';
  const maxConnectionsPerIp = options.maxConnectionsPerIp ?? 25;
  // M-2: İki katmanlı hız sınırı (oturum 600/10sn + IP 6000/10sn tam 5v5 NAT için yeterli)
  const maxMessagesPerWindow = options.maxMessagesPerWindow ?? 6000;
  const maxMessagesPerSessionPerWindow = options.maxMessagesPerSessionPerWindow ?? 600;
  const maxRoomCreatesPerWindow = options.maxRoomCreatesPerWindow ?? 10;
  const rateWindowMs = options.rateWindowMs ?? 10_000;
  const tickIntervalMs = options.tickIntervalMs ?? Math.round(SERVER_TICK_MS);
  const allowedOrigins = options.allowedOrigins ?? [];
  const roomManager = options.roomManager ?? new RoomManager();

  const sessions = new Map<string, WebSocket>();
  const ipCounts = new Map<string, number>();
  const ipMessageLimiter = new KeyedRateLimiter(maxMessagesPerWindow, rateWindowMs);
  const sessionMessageLimiter = new KeyedRateLimiter(maxMessagesPerSessionPerWindow, rateWindowMs);
  const ipRoomCreateLimiter = new KeyedRateLimiter(maxRoomCreatesPerWindow, rateWindowMs);

  const broadcastRoomState = (
    recipientIds: readonly string[],
    room: RoomSnapshot,
    excludeSessionId?: string,
  ) => {
    for (const recipientId of recipientIds) {
      if (excludeSessionId && recipientId === excludeSessionId) continue;
      const peer = sessions.get(recipientId);
      if (peer) {
        sendJson(peer, { type: 'room_state', room });
      }
    }
  };

  const wss = new WebSocketServer({
    host,
    port: options.port,
    maxPayload: Math.max(MAX_MESSAGE_BYTES * 4, 16_384),
    verifyClient: (info, done) => {
      if (allowedOrigins.length > 0) {
        const origin = info.origin;
        if (!origin || !allowedOrigins.includes(origin)) {
          done(false, 403, 'Forbidden Origin');
          return;
        }
      }
      const ip = getClientIp(info.req);
      const current = ipCounts.get(ip) ?? 0;
      if (current >= maxConnectionsPerIp) {
        done(false, 429, 'Too Many Connections');
        return;
      }
      done(true);
    },
  });

  await new Promise<void>((resolve, reject) => {
    wss.once('listening', () => resolve());
    wss.once('error', (err) => reject(err));
  });

  const address = wss.address();
  const actualPort = typeof address === 'object' && address !== null ? address.port : options.port;

  // M-1: 30 Hz sabit tick — yalnızca durumu gerçekten değişen (dirty) odalara yayın yapar.
  const tickTimer = setInterval(() => {
    const updates = roomManager.tick();
    for (const update of updates) {
      broadcastRoomState(update.recipientSessionIds, update.room);
    }
    // Spec 0004: adım/iniş sesleri oda dirty olmasa da yalnızca aynı odadaki diğer oyunculara gider.
    for (const sound of roomManager.drainSoundEvents()) {
      for (const recipientId of sound.recipientSessionIds) {
        const peer = sessions.get(recipientId);
        if (peer) {
          sendJson(peer, {
            type: 'player_sound',
            playerId: sound.playerId,
            sound: sound.sound,
            origin: sound.origin,
          });
        }
      }
    }
  }, tickIntervalMs);
  tickTimer.unref();

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const ip = getClientIp(req);
    ipCounts.set(ip, (ipCounts.get(ip) ?? 0) + 1);

    const sessionId = crypto.randomUUID();
    sessions.set(sessionId, ws);

    const cleanupSession = () => {
      if (!sessions.has(sessionId)) {
        return;
      }
      sessions.delete(sessionId);
      sessionMessageLimiter.delete(sessionId);

      const remainingIp = (ipCounts.get(ip) ?? 1) - 1;
      if (remainingIp <= 0) ipCounts.delete(ip);
      else ipCounts.set(ip, remainingIp);

      const left = roomManager.leaveRoom(sessionId);
      if (left.ok && !left.value.roomClosed && left.value.room) {
        broadcastRoomState(left.value.remainingSessionIds, left.value.room);
      }
    };

    ws.on('message', (raw: RawData) => {
      if (!sessions.has(sessionId)) {
        return;
      }
      const now = Date.now();
      if (!ipMessageLimiter.consume(ip, now) || !sessionMessageLimiter.consume(sessionId, now)) {
        const errObj = domainError('RATE_LIMITED');
        sendJson(ws, { type: 'error', code: errObj.code, message: errObj.message });
        return;
      }

      const parsed = parseClientMessage(rawDataToString(raw));
      if (!parsed.ok) {
        sendJson(ws, { type: 'error', code: parsed.error.code, message: parsed.error.message });
        return;
      }

      const msg = parsed.value;
      if (msg.type === 'ping') {
        sendJson(ws, { type: 'pong', clientTimeMs: msg.clientTimeMs });
        return;
      }

      if (msg.type === 'create_room') {
        if (!ipRoomCreateLimiter.consume(ip, now)) {
          const errObj = domainError('RATE_LIMITED');
          sendJson(ws, { type: 'error', code: errObj.code, message: errObj.message });
          return;
        }
        const created = roomManager.createRoom(sessionId, msg.nickname);
        if (!created.ok) {
          sendJson(ws, {
            type: 'error',
            code: created.error.code,
            message: created.error.message,
          });
          return;
        }
        sendJson(ws, {
          type: 'room_joined',
          playerId: sessionId,
          room: created.value.room,
        });
        return;
      }

      if (msg.type === 'join_room') {
        const joined = roomManager.joinRoom(sessionId, msg.roomCode, msg.nickname);
        if (!joined.ok) {
          sendJson(ws, {
            type: 'error',
            code: joined.error.code,
            message: joined.error.message,
          });
          return;
        }

        sendJson(ws, {
          type: 'room_joined',
          playerId: sessionId,
          room: joined.value.room,
        });
        broadcastRoomState(joined.value.recipientSessionIds, joined.value.room, sessionId);
        return;
      }

      if (msg.type === 'leave_room') {
        const left = roomManager.leaveRoom(sessionId);
        if (!left.ok) {
          sendJson(ws, { type: 'error', code: left.error.code, message: left.error.message });
          return;
        }
        sendJson(ws, { type: 'room_left' });
        if (!left.value.roomClosed && left.value.room) {
          broadcastRoomState(left.value.remainingSessionIds, left.value.room);
        }
        return;
      }

      if (msg.type === 'player_input') {
        roomManager.setPlayerInput(sessionId, {
          moveForward: msg.moveForward,
          moveRight: msg.moveRight,
          yawRad: msg.yawRad,
          pitchRad: msg.pitchRad,
          quietWalk: msg.quietWalk === true,
        });
        return;
      }

      if (msg.type === 'jump') {
        const jumped = roomManager.requestJump(sessionId);
        if (!jumped.ok) {
          sendJson(ws, { type: 'error', code: jumped.error.code, message: jumped.error.message });
        }
        return;
      }

      if (msg.type === 'shoot') {
        const shot = roomManager.handleShoot(sessionId);
        if (!shot.ok) {
          sendJson(ws, { type: 'error', code: shot.error.code, message: shot.error.message });
          return;
        }
        if (shot.value.hit) {
          sendJson(ws, {
            type: 'hit_confirm',
            targetId: shot.value.hit.targetId,
            damage: shot.value.hit.damage,
            eliminated: shot.value.hit.eliminated,
          });
        }
        if (shot.value.fired && shot.value.room) {
          const shooter = shot.value.room.players.find((p) => p.id === sessionId);
          if (shooter) {
            for (const recipientId of shot.value.recipientSessionIds) {
              if (recipientId === sessionId) continue;
              const peer = sessions.get(recipientId);
              if (peer) {
                sendJson(peer, {
                  type: 'player_shot',
                  shooterId: sessionId,
                  weapon: shooter.weapon,
                  origin: shooter.position,
                });
              }
            }
          }
        }
        if (shot.value.room) {
          broadcastRoomState(shot.value.recipientSessionIds, shot.value.room);
        }
        return;
      }

      if (msg.type === 'reload') {
        const rel = roomManager.handleReload(sessionId);
        if (!rel.ok) {
          sendJson(ws, { type: 'error', code: rel.error.code, message: rel.error.message });
          return;
        }
        if (rel.value.started && rel.value.room) {
          broadcastRoomState(rel.value.recipientSessionIds, rel.value.room);
        }
      }
    });

    ws.on('close', cleanupSession);
    ws.on('error', () => {
      cleanupSession();
      ws.terminate();
    });
  });

  return {
    port: actualPort,
    url: `ws://${host}:${actualPort}`,
    async close(): Promise<void> {
      clearInterval(tickTimer);
      for (const client of wss.clients) {
        client.terminate();
      }
      await new Promise<void>((resolve) => {
        wss.close(() => resolve());
      });
    },
  };
}
