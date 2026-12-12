import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import {
  domainError,
  MAX_MESSAGE_BYTES,
  parseClientMessage,
  type ServerMessage,
} from '@fps/shared';
import { RoomManager } from '../sim/room-manager.js';

export interface GameServerOptions {
  readonly port: number;
  readonly host?: string;
  readonly allowedOrigins?: readonly string[];
  readonly maxConnectionsPerIp?: number;
  readonly maxMessagesPerWindow?: number;
  readonly maxRoomCreatesPerWindow?: number;
  readonly rateWindowMs?: number;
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

class IpRateLimiter {
  private readonly buckets = new Map<string, RateBucket>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  consume(ip: string, nowMs: number): boolean {
    this.pruneIfNeeded(nowMs);
    const existing = this.buckets.get(ip);
    if (!existing || nowMs - existing.windowStartMs >= this.windowMs) {
      this.buckets.set(ip, { windowStartMs: nowMs, count: 1 });
      return 1 <= this.limit;
    }
    existing.count += 1;
    return existing.count <= this.limit;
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
  const maxMessagesPerWindow = options.maxMessagesPerWindow ?? 120;
  const maxRoomCreatesPerWindow = options.maxRoomCreatesPerWindow ?? 10;
  const rateWindowMs = options.rateWindowMs ?? 10_000;
  const allowedOrigins = options.allowedOrigins ?? [];
  const roomManager = options.roomManager ?? new RoomManager();

  const sessions = new Map<string, WebSocket>();
  const ipCounts = new Map<string, number>();
  const ipMessageLimiter = new IpRateLimiter(maxMessagesPerWindow, rateWindowMs);
  const ipRoomCreateLimiter = new IpRateLimiter(maxRoomCreatesPerWindow, rateWindowMs);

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

      const remainingIp = (ipCounts.get(ip) ?? 1) - 1;
      if (remainingIp <= 0) ipCounts.delete(ip);
      else ipCounts.set(ip, remainingIp);

      const left = roomManager.leaveRoom(sessionId);
      if (left.ok && !left.value.roomClosed && left.value.room) {
        for (const recipientId of left.value.remainingSessionIds) {
          const peer = sessions.get(recipientId);
          if (peer) {
            sendJson(peer, { type: 'room_state', room: left.value.room });
          }
        }
      }
    };

    ws.on('message', (raw: RawData) => {
      if (!sessions.has(sessionId)) {
        return;
      }
      const now = Date.now();
      if (!ipMessageLimiter.consume(ip, now)) {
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

        for (const recipientId of joined.value.recipientSessionIds) {
          if (recipientId === sessionId) continue;
          const peer = sessions.get(recipientId);
          if (peer) {
            sendJson(peer, { type: 'room_state', room: joined.value.room });
          }
        }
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
          for (const recipientId of left.value.remainingSessionIds) {
            const peer = sessions.get(recipientId);
            if (peer) {
              sendJson(peer, { type: 'room_state', room: left.value.room });
            }
          }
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
      for (const client of wss.clients) {
        client.terminate();
      }
      await new Promise<void>((resolve) => {
        wss.close(() => resolve());
      });
    },
  };
}
