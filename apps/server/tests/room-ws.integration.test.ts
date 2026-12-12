import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { parseServerMessage, type ClientMessage, type ServerMessage } from '@fps/shared';
import { startGameServer, type RunningGameServer } from '../src/net/ws-server.js';

class TestClient {
  private readonly queue: ServerMessage[] = [];
  private readonly waiters: Array<(msg: ServerMessage) => void> = [];

  private constructor(private readonly ws: WebSocket) {
    ws.on('message', (data) => {
      const text = typeof data === 'string' ? data : data.toString('utf8');
      const parsed = parseServerMessage(text);
      if (!parsed.ok) return;
      const waiter = this.waiters.shift();
      if (waiter) waiter(parsed.value);
      else this.queue.push(parsed.value);
    });
  }

  static async connect(url: string, headers?: Record<string, string>): Promise<TestClient> {
    const ws = headers ? new WebSocket(url, { headers }) : new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', (err) => reject(err));
    });
    return new TestClient(ws);
  }

  send(msg: ClientMessage): void {
    this.ws.send(JSON.stringify(msg));
  }

  sendRaw(payload: string): void {
    this.ws.send(payload);
  }

  nextMessage(timeoutMs = 2000): Promise<ServerMessage> {
    const queued = this.queue.shift();
    if (queued) {
      return Promise.resolve(queued);
    }
    return new Promise<ServerMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(onMsg);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error('Timed out waiting for WebSocket message'));
      }, timeoutMs);

      const onMsg = (msg: ServerMessage) => {
        clearTimeout(timer);
        resolve(msg);
      };
      this.waiters.push(onMsg);
    });
  }

  expectNoMessage(waitMs = 120): Promise<void> {
    if (this.queue.length > 0) {
      return Promise.reject(new Error(`Unexpected queued message: ${JSON.stringify(this.queue[0])}`));
    }
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(onMsg);
        if (idx >= 0) this.waiters.splice(idx, 1);
        resolve();
      }, waitMs);

      const onMsg = (msg: ServerMessage) => {
        clearTimeout(timer);
        reject(new Error(`Unexpected message received: ${JSON.stringify(msg)}`));
      };
      this.waiters.push(onMsg);
    });
  }

  async close(): Promise<void> {
    if (this.ws.readyState === WebSocket.CLOSED) return;
    await new Promise<void>((resolve) => {
      this.ws.once('close', () => resolve());
      this.ws.close();
    });
  }
}

describe('WebSocket room integration (AC-3, AC-4, AC-5, AC-6, AC-8, AC-9)', () => {
  let server: RunningGameServer | null = null;
  const openClients: TestClient[] = [];

  afterEach(async () => {
    while (openClients.length > 0) {
      const client = openClients.pop();
      if (client) await client.close();
    }
    if (server) {
      await server.close();
      server = null;
    }
  });

  async function connectClient(url: string): Promise<TestClient> {
    const c = await TestClient.connect(url);
    openClients.push(c);
    return c;
  }

  it('creates a room, balances 10 players (5v5) with case-insensitive code, and rejects 11th with ROOM_FULL', async () => {
    server = await startGameServer({ port: 0 });
    const host = await connectClient(server.url);
    host.send({ type: 'create_room', nickname: 'Kaptan' });

    const created = await host.nextMessage();
    expect(created.type).toBe('room_joined');
    if (created.type !== 'room_joined') return;

    const roomCode = created.room.roomCode;
    expect(roomCode).toHaveLength(6);
    expect(roomCode).not.toMatch(/[0O1I]/);
    expect(created.room.players[0]).toMatchObject({
      nickname: 'Kaptan',
      team: 'red',
      weapon: 'AK-47',
      health: 100,
    });

    const peers: TestClient[] = [host];
    for (let i = 2; i <= 10; i += 1) {
      const peer = await connectClient(server.url);
      peer.send({ type: 'join_room', roomCode: roomCode.toLowerCase(), nickname: `Oyuncu${i}` });
      const joined = await peer.nextMessage();
      expect(joined.type).toBe('room_joined');
      if (joined.type === 'room_joined') {
        const reds = joined.room.players.filter((p) => p.team === 'red').length;
        const blues = joined.room.players.filter((p) => p.team === 'blue').length;
        expect(Math.abs(reds - blues)).toBeLessThanOrEqual(1);
      }
      // Drain broadcast room_state on existing peers
      for (const existing of peers) {
        const update = await existing.nextMessage();
        expect(update.type).toBe('room_state');
      }
      peers.push(peer);
    }

    const eleventh = await connectClient(server.url);
    eleventh.send({ type: 'join_room', roomCode, nickname: 'Oyuncu11' });
    const errMsg = await eleventh.nextMessage();
    expect(errMsg).toMatchObject({ type: 'error', code: 'ROOM_FULL' });

    // Existing room players should receive no mutation after rejected join
    await host.expectNoMessage();
  });

  it('rejects non-existent or malformed room codes with ROOM_NOT_FOUND (AC-6)', async () => {
    server = await startGameServer({ port: 0 });
    const client = await connectClient(server.url);

    client.send({ type: 'join_room', roomCode: 'ZZZZZZ', nickname: 'Deneme' });
    expect(await client.nextMessage()).toMatchObject({ type: 'error', code: 'ROOM_NOT_FOUND' });

    client.send({ type: 'join_room', roomCode: '0O1I', nickname: 'Deneme' });
    expect(await client.nextMessage()).toMatchObject({ type: 'error', code: 'ROOM_NOT_FOUND' });
  });

  it('isolates rooms so Room B never receives updates from Room A (AC-8)', async () => {
    server = await startGameServer({ port: 0 });
    const a1 = await connectClient(server.url);
    const b1 = await connectClient(server.url);

    a1.send({ type: 'create_room', nickname: 'Alfa1' });
    const aJoined = await a1.nextMessage();
    expect(aJoined.type).toBe('room_joined');
    if (aJoined.type !== 'room_joined') return;

    b1.send({ type: 'create_room', nickname: 'Beta1' });
    const bJoined = await b1.nextMessage();
    expect(bJoined.type).toBe('room_joined');

    const a2 = await connectClient(server.url);
    a2.send({ type: 'join_room', roomCode: aJoined.room.roomCode, nickname: 'Alfa2' });
    expect((await a2.nextMessage()).type).toBe('room_joined');
    expect((await a1.nextMessage()).type).toBe('room_state');

    await b1.expectNoMessage();
  });

  it('removes disconnected player, preserves remaining teams, and closes empty room (AC-9)', async () => {
    server = await startGameServer({ port: 0 });
    const p1 = await connectClient(server.url);
    const p2 = await connectClient(server.url);

    p1.send({ type: 'create_room', nickname: 'Birinci' });
    const j1 = await p1.nextMessage();
    if (j1.type !== 'room_joined') throw new Error('expected room_joined');
    const code = j1.room.roomCode;

    p2.send({ type: 'join_room', roomCode: code, nickname: 'Ikinci' });
    expect((await p2.nextMessage()).type).toBe('room_joined');
    expect((await p1.nextMessage()).type).toBe('room_state');

    // p1 disconnects unexpectedly -> p2 stays blue and sees only itself
    await p1.close();
    const afterP1Drop = await p2.nextMessage();
    expect(afterP1Drop.type).toBe('room_state');
    if (afterP1Drop.type === 'room_state') {
      expect(afterP1Drop.room.players).toHaveLength(1);
      expect(afterP1Drop.room.players[0]).toMatchObject({ nickname: 'Ikinci', team: 'blue' });
    }

    // p2 leaves explicitly -> room closes
    p2.send({ type: 'leave_room' });
    expect(await p2.nextMessage()).toEqual({ type: 'room_left' });

    const p3 = await connectClient(server.url);
    p3.send({ type: 'join_room', roomCode: code, nickname: 'Ucuncu' });
    expect(await p3.nextMessage()).toMatchObject({ type: 'error', code: 'ROOM_NOT_FOUND' });
  });

  it('enforces per-IP message and room-create rate limits across reconnects (M-1 / docs/security.md)', async () => {
    server = await startGameServer({
      port: 0,
      maxMessagesPerWindow: 4,
      maxRoomCreatesPerWindow: 2,
      rateWindowMs: 10_000,
    });

    // Create 2 rooms from same IP, then 3rd create_room hits per-IP room-create limit even on new socket
    const c1 = await connectClient(server.url);
    c1.send({ type: 'create_room', nickname: 'Oda1' });
    expect((await c1.nextMessage()).type).toBe('room_joined');
    await c1.close();

    const c2 = await connectClient(server.url);
    c2.send({ type: 'create_room', nickname: 'Oda2' });
    expect((await c2.nextMessage()).type).toBe('room_joined');
    await c2.close();

    const c3 = await connectClient(server.url);
    c3.send({ type: 'create_room', nickname: 'Oda3' });
    expect(await c3.nextMessage()).toMatchObject({ type: 'error', code: 'RATE_LIMITED' });

    // 4th message on same IP succeeds (leave_room -> NOT_IN_ROOM), 5th hits per-IP message limit
    c3.send({ type: 'leave_room' });
    expect(await c3.nextMessage()).toMatchObject({ type: 'error', code: 'NOT_IN_ROOM' });

    const c4 = await connectClient(server.url);
    c4.send({ type: 'leave_room' });
    expect(await c4.nextMessage()).toMatchObject({ type: 'error', code: 'RATE_LIMITED' });
  });

  it('enforces per-IP concurrent connection limit (429) and allowedOrigins (403) (M-1 / docs/security.md)', async () => {
    server = await startGameServer({
      port: 0,
      maxConnectionsPerIp: 2,
      allowedOrigins: ['https://allowed.example'],
    });

    // Disallowed origin rejected with 403
    await expect(
      TestClient.connect(server.url, { Origin: 'https://evil.example' }),
    ).rejects.toThrow(/403/);

    // Allowed origin succeeds up to maxConnectionsPerIp = 2
    const ok1 = await TestClient.connect(server.url, { Origin: 'https://allowed.example' });
    openClients.push(ok1);
    const ok2 = await TestClient.connect(server.url, { Origin: 'https://allowed.example' });
    openClients.push(ok2);

    // 3rd concurrent connection from same IP rejected with 429
    await expect(
      TestClient.connect(server.url, { Origin: 'https://allowed.example' }),
    ).rejects.toThrow(/429/);
  });

  it('processes WebSocket movement, shooting, hit_confirm, room isolation, and rejects spoofed fields (Spec 0002 AC-4, AC-5, AC-9)', async () => {
    server = await startGameServer({ port: 0, tickIntervalMs: 20 });
    const red = await connectClient(server.url);
    const blue = await connectClient(server.url);
    const isolated = await connectClient(server.url);

    // Room A: red + blue
    red.send({ type: 'create_room', nickname: 'Kirmizi' });
    const rJoin = await red.nextMessage();
    if (rJoin.type !== 'room_joined') throw new Error('expected room_joined');
    const codeA = rJoin.room.roomCode;

    blue.send({ type: 'join_room', roomCode: codeA, nickname: 'Mavi' });
    expect((await blue.nextMessage()).type).toBe('room_joined');
    expect((await red.nextMessage()).type).toBe('room_state');

    // Room B: isolated player must never receive Room A combat updates
    isolated.send({ type: 'create_room', nickname: 'Izole' });
    expect((await isolated.nextMessage()).type).toBe('room_joined');

    // Spoofed damage payload is rejected with INVALID_MESSAGE and does not hurt blue
    red.sendRaw(JSON.stringify({ type: 'shoot', damage: 999 }));
    expect(await red.nextMessage()).toMatchObject({ type: 'error', code: 'INVALID_MESSAGE' });

    // Move both red and blue north (-Z) into clear corridor z ~ -8 (no cover-north between them)
    red.send({ type: 'player_input', moveForward: 0, moveRight: -1, yawRad: -Math.PI / 2, pitchRad: 0 });
    blue.send({ type: 'player_input', moveForward: 0, moveRight: 1, yawRad: Math.PI / 2, pitchRad: 0 });

    // Wait until both reach z < -7.5 via real 30Hz ticks
    let aligned = false;
    for (let i = 0; i < 60; i += 1) {
      const msg = await red.nextMessage();
      if (msg.type === 'room_state') {
        const rPos = msg.room.players.find((p) => p.team === 'red')!.position;
        const bPos = msg.room.players.find((p) => p.team === 'blue')!.position;
        if (rPos.z < -7.5 && bPos.z < -7.5 && Math.abs(rPos.z - bPos.z) < 0.35) {
          aligned = true;
          break;
        }
      }
    }
    expect(aligned).toBe(true);

    // Stop moving
    red.send({ type: 'player_input', moveForward: 0, moveRight: 0, yawRad: -Math.PI / 2, pitchRad: 0 });
    blue.send({ type: 'player_input', moveForward: 0, moveRight: 0, yawRad: Math.PI / 2, pitchRad: 0 });

    // Shoot straight at blue -> expect hit_confirm (36 damage) and updated health=64
    red.send({ type: 'shoot' });
    let gotHitConfirm = false;
    let blueHealthAfter = 100;
    for (let i = 0; i < 20; i += 1) {
      const m = await red.nextMessage();
      if (m.type === 'hit_confirm') {
        expect(m.damage).toBe(36);
        expect(m.eliminated).toBe(false);
        gotHitConfirm = true;
      } else if (m.type === 'room_state') {
        blueHealthAfter = m.room.players.find((p) => p.team === 'blue')!.health;
      }
      if (gotHitConfirm && blueHealthAfter === 64) break;
    }
    expect(gotHitConfirm).toBe(true);
    expect(blueHealthAfter).toBe(64);

    // Isolated Room B received zero combat messages from Room A
    await isolated.expectNoMessage();
  });

  it('replies pong to ping and broadcasts room-isolated player_shot to peers (Spec 0003 AC-1, AC-5)', async () => {
    server = await startGameServer({ port: 0 });
    const p1 = await connectClient(server.url);
    const p2 = await connectClient(server.url);
    const roomB = await connectClient(server.url);

    // Ping/pong RTT echo works directly for the requester
    p1.send({ type: 'ping', clientTimeMs: 42_000 });
    expect(await p1.nextMessage()).toEqual({ type: 'pong', clientTimeMs: 42_000 });
    await p2.expectNoMessage(60);

    // Join Room A (p1 + p2) and Room B (roomB)
    p1.send({ type: 'create_room', nickname: 'Kirmizi' });
    const j1 = await p1.nextMessage();
    if (j1.type !== 'room_joined') throw new Error('expected room_joined');

    p2.send({ type: 'join_room', roomCode: j1.room.roomCode, nickname: 'Mavi' });
    expect((await p2.nextMessage()).type).toBe('room_joined');
    expect((await p1.nextMessage()).type).toBe('room_state');

    roomB.send({ type: 'create_room', nickname: 'BaskaOda' });
    expect((await roomB.nextMessage()).type).toBe('room_joined');

    // p1 shoots -> p2 receives player_shot (with AK-47 & origin) and room_state; roomB gets nothing
    p1.send({ type: 'shoot' });
    const p2Msg1 = await p2.nextMessage();
    const p2Msg2 = await p2.nextMessage();
    const shotMsg = p2Msg1.type === 'player_shot' ? p2Msg1 : p2Msg2;
    expect(shotMsg.type).toBe('player_shot');
    if (shotMsg.type === 'player_shot') {
      expect(shotMsg.weapon).toBe('AK-47');
      expect(shotMsg.shooterId).toBe(j1.playerId);
    }
    await roomB.expectNoMessage();
  });

  it('jumps over a real WebSocket (height in server state) and sends room-isolated player_sound only to others (Spec 0004 AC-5, AC-6, AC-8)', async () => {
    server = await startGameServer({ port: 0 });
    const p1 = await connectClient(server.url);
    const p2 = await connectClient(server.url);
    const roomB = await connectClient(server.url);

    p1.send({ type: 'create_room', nickname: 'Ziplayan' });
    const j1 = await p1.nextMessage();
    if (j1.type !== 'room_joined') throw new Error('expected room_joined');
    p2.send({ type: 'join_room', roomCode: j1.room.roomCode, nickname: 'Dinleyen' });
    expect((await p2.nextMessage()).type).toBe('room_joined');
    expect((await p1.nextMessage()).type).toBe('room_state');
    roomB.send({ type: 'create_room', nickname: 'BaskaOda' });
    expect((await roomB.nextMessage()).type).toBe('room_joined');

    const collect = async (client: TestClient, ms: number): Promise<ServerMessage[]> => {
      const out: ServerMessage[] = [];
      const until = Date.now() + ms;
      while (Date.now() < until) {
        try {
          out.push(await client.nextMessage(Math.max(1, until - Date.now())));
        } catch {
          break;
        }
      }
      return out;
    };

    // Zıplama: p2 p1'i havada görür ve iniş sesini alır
    p1.send({ type: 'jump' });
    const [p1Msgs, p2Msgs] = await Promise.all([collect(p1, 1200), collect(p2, 1200)]);
    const p1Heights = p2Msgs.flatMap((m) =>
      m.type === 'room_state' ? m.room.players.filter((p) => p.id === j1.playerId).map((p) => p.position.y) : [],
    );
    expect(Math.max(...p1Heights)).toBeGreaterThan(0.5);
    const lands = p2Msgs.filter((m) => m.type === 'player_sound' && m.sound === 'land');
    expect(lands).toHaveLength(1);
    expect(lands[0]).toMatchObject({ type: 'player_sound', playerId: j1.playerId, sound: 'land' });
    expect(p1Msgs.some((m) => m.type === 'player_sound')).toBe(false);

    // Normal yürüyüş: p2 adım sesi alır; sessiz yürüyüş: hiç almaz
    p1.send({ type: 'player_input', moveForward: 1, moveRight: 0, yawRad: -Math.PI / 2, pitchRad: 0, quietWalk: true });
    const quiet = await collect(p2, 900);
    expect(quiet.some((m) => m.type === 'player_sound')).toBe(false);
    p1.send({ type: 'player_input', moveForward: -1, moveRight: 0, yawRad: -Math.PI / 2, pitchRad: 0 });
    const loud = await collect(p2, 900);
    expect(loud.filter((m) => m.type === 'player_sound' && m.sound === 'footstep').length).toBeGreaterThanOrEqual(1);

    await roomB.expectNoMessage();
  });
});
