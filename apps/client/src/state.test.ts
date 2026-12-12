import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TEAM_YAW,
  type ClientMessage,
  type PlayerSnapshot,
  type RoomSnapshot,
  type ServerMessage,
} from '@fps/shared';
import {
  AppStateStore,
  isAssetGateBlocking,
  shouldSendInput,
  type AssetStatus,
  type SoundEvent,
} from './state.js';
import type { Transport } from './transport.js';

function makePlayer(
  overrides: Partial<PlayerSnapshot> & Pick<PlayerSnapshot, 'id' | 'team'>,
): PlayerSnapshot {
  return {
    nickname: overrides.id,
    weapon: overrides.team === 'red' ? 'AK-47' : 'M4',
    health: 100,
    position: { x: overrides.team === 'red' ? -14 : 14, y: 0, z: -6 },
    yawRad: DEFAULT_TEAM_YAW[overrides.team],
    pitchRad: 0,
    ammo: 30,
    maxAmmo: 30,
    reloading: false,
    alive: true,
    respawnAtMs: null,
    kills: 0,
    deaths: 0,
    ...overrides,
  };
}

function makeRoom(
  players: readonly PlayerSnapshot[],
  overrides: Partial<RoomSnapshot> = {},
): RoomSnapshot {
  return {
    roomCode: 'SND123',
    maxPlayers: 10,
    players,
    scores: { red: 0, blue: 0 },
    scoreLimit: 30,
    matchStatus: 'active',
    winnerTeam: null,
    matchResetAtMs: null,
    serverTimeMs: 10_000,
    killFeed: [],
    ...overrides,
  };
}

class StubTransport implements Transport {
  readonly sent: ClientMessage[] = [];
  private readonly msgHandlers = new Set<(m: ServerMessage) => void>();

  connect(): Promise<void> {
    return Promise.resolve();
  }
  send(m: ClientMessage): void {
    this.sent.push(m);
  }
  disconnect(): void {}
  onMessage(h: (m: ServerMessage) => void): () => void {
    this.msgHandlers.add(h);
    return () => this.msgHandlers.delete(h);
  }
  onDisconnect(): () => void {
    return () => {};
  }
  emit(m: ServerMessage): void {
    for (const h of this.msgHandlers) h(m);
  }
}

describe('AppStateStore audio triggers, RTT ping, and session audio persistence (AC-1, AC-5, AC-7)', () => {
  it('emits weapon, empty-click, manual/auto reload, hit/kill, damage, and remote shot sounds with suppression when paused/dead/match_end', async () => {
    let now = 5000;
    const transport = new StubTransport();
    const store = new AppStateStore(transport, () => now);
    const events: SoundEvent[] = [];
    store.onSound((e) => events.push(e));

    await store.createRoom('Atici');
    const red = makePlayer({ id: 'p-1', team: 'red', ammo: 1 });
    const blue = makePlayer({ id: 'p-2', team: 'blue' });
    transport.emit({ type: 'room_joined', playerId: 'p-1', room: makeRoom([red, blue]) });

    // Paused (pointerLocked = false): shooting and remote shots are suppressed
    store.shoot(now);
    transport.emit({
      type: 'player_shot',
      shooterId: 'p-2',
      weapon: 'M4',
      origin: { x: 10, y: 0, z: -6 },
    });
    expect(events).toHaveLength(0);

    // Enter playing mode -> AK-47 shot emits ak47_shot
    store.setPointerLocked(true);
    store.shoot(now);
    expect(events).toEqual([{ kind: 'local', sound: 'ak47_shot' }]);

    // Ammo becomes 0 -> next shot emits empty_click, server auto-reload emits reload
    transport.emit({
      type: 'room_state',
      room: makeRoom([{ ...red, ammo: 0 }, blue]),
    });
    now += 200;
    store.shoot(now);
    expect(events[1]).toEqual({ kind: 'local', sound: 'empty_click' });

    transport.emit({
      type: 'room_state',
      room: makeRoom([{ ...red, ammo: 0, reloading: true }, blue]),
    });
    expect(events[2]).toEqual({ kind: 'local', sound: 'reload' });

    // Hit confirm and kill confirm
    transport.emit({ type: 'hit_confirm', targetId: 'p-2', damage: 36, eliminated: false });
    transport.emit({ type: 'hit_confirm', targetId: 'p-2', damage: 36, eliminated: true });
    expect(events[3]).toEqual({ kind: 'local', sound: 'hit_marker' });
    expect(events[4]).toEqual({ kind: 'local', sound: 'kill' });

    // Remote M4 shot while alive & playing emits remote sound with origin
    transport.emit({
      type: 'player_shot',
      shooterId: 'p-2',
      weapon: 'M4',
      origin: { x: 12, y: 0, z: -6 },
    });
    expect(events[5]).toEqual({
      kind: 'remote',
      sound: 'm4_shot',
      origin: { x: 12, y: 0, z: -6 },
    });

    // Taking damage emits damage_taken
    transport.emit({
      type: 'room_state',
      room: makeRoom([{ ...red, ammo: 30, health: 71 }, blue]),
    });
    expect(events[6]).toEqual({ kind: 'local', sound: 'damage_taken' });

    // Dead or match_end suppresses local & remote shots
    const countBeforeDead = events.length;
    transport.emit({
      type: 'room_state',
      room: makeRoom([{ ...red, health: 0, alive: false }, blue]),
    });
    // One damage_taken on lethal hit (71 -> 0), then dead shots stay silent
    expect(events).toHaveLength(countBeforeDead + 1);
    now += 500;
    store.shoot(now);
    transport.emit({
      type: 'player_shot',
      shooterId: 'p-2',
      weapon: 'M4',
      origin: { x: 12, y: 0, z: -6 },
    });
    expect(events).toHaveLength(countBeforeDead + 1);

    store.dispose();
  });

  it('plays m4_shot for a local M4 shooter and silences local and remote shots at match_end (L-1, AC-5)', async () => {
    let now = 5000;
    const transport = new StubTransport();
    const store = new AppStateStore(transport, () => now);
    const events: SoundEvent[] = [];
    store.onSound((e) => events.push(e));

    await store.createRoom('Mavi');
    const blue = makePlayer({ id: 'p-1', team: 'blue' });
    const red = makePlayer({ id: 'p-2', team: 'red' });
    transport.emit({ type: 'room_joined', playerId: 'p-1', room: makeRoom([blue, red]) });
    store.setPointerLocked(true);

    // Yerel M4 atışı m4_shot çalar (ak47_shot değil)
    store.shoot(now);
    expect(events).toEqual([{ kind: 'local', sound: 'm4_shot' }]);

    // Canlı ve kilitli oyuncu match_end'e geçer: yerel ve uzak atış sesleri susar
    transport.emit({
      type: 'room_state',
      room: makeRoom([blue, red], { matchStatus: 'match_end', winnerTeam: 'red' }),
    });
    const countAtMatchEnd = events.length;
    now += 1000;
    store.shoot(now);
    transport.emit({
      type: 'player_shot',
      shooterId: 'p-2',
      weapon: 'AK-47',
      origin: { x: -12, y: 0, z: -6 },
    });
    expect(events).toHaveLength(countAtMatchEnd);

    store.dispose();
  });

  it('measures ping RTT via ping/pong, ignores stale pong outside room, and preserves audio preferences across room leave (AC-1, AC-7)', async () => {
    let now = 1000;
    const transport = new StubTransport();
    const store = new AppStateStore(transport, () => now);

    // Pong outside room is ignored
    transport.emit({ type: 'pong', clientTimeMs: 950 });
    expect(store.getState().pingMs).toBeNull();

    // Set audio prefs
    store.setAudioVolume(0.35);
    store.setAudioMuted(true);

    await store.createRoom('Pingci');
    transport.emit({
      type: 'room_joined',
      playerId: 'p-1',
      room: makeRoom([makePlayer({ id: 'p-1', team: 'red' })]),
    });

    store.sendPing(now);
    expect(transport.sent[transport.sent.length - 1]).toEqual({ type: 'ping', clientTimeMs: 1000 });
    now += 42;
    transport.emit({ type: 'pong', clientTimeMs: 1000 });
    expect(store.getState().pingMs).toBe(42);

    // Leaving room resets pingMs/fps but preserves session audioVolume and audioMuted (L-2)
    store.returnToLobby();
    expect(store.getState().pingMs).toBeNull();
    expect(store.getState().audioVolume).toBe(0.35);
    expect(store.getState().audioMuted).toBe(true);

    store.dispose();
  });
});

describe('AppStateStore jump, quiet walk and remote movement sounds (spec 0004)', () => {
  async function joined() {
    const transport = new StubTransport();
    const store = new AppStateStore(transport, () => 1000);
    const red = makePlayer({ id: 'p-1', team: 'red' });
    const blue = makePlayer({ id: 'p-2', team: 'blue' });
    await store.createRoom('Kirmizi');
    transport.emit({ type: 'room_joined', playerId: 'p-1', room: makeRoom([red, blue]) });
    transport.sent.length = 0;
    return { transport, store, red, blue };
  }

  it('sends jump only while playing, alive, active and locally grounded — input first, then jump (AC-1)', async () => {
    const { transport, store, red, blue } = await joined();
    const order: string[] = [];
    const flush = () => order.push('input');

    // paused
    expect(store.jump(true, flush)).toBe(false);
    store.setPointerLocked(true);
    // havada (yerel öngörücü yerde değil): mesaj yok
    expect(store.jump(false, flush)).toBe(false);
    expect(transport.sent).toHaveLength(0);

    expect(store.jump(true, () => {
      flush();
      order.push(`sent:${transport.sent.length}`);
    })).toBe(true);
    expect(order).toEqual(['input', 'sent:0']);
    expect(transport.sent).toEqual([{ type: 'jump' }]);

    // ölü ve match_end: mesaj yok
    transport.emit({ type: 'room_state', room: makeRoom([{ ...red, alive: false, health: 0 }, blue]) });
    expect(store.jump(true)).toBe(false);
    transport.emit({ type: 'room_state', room: makeRoom([red, blue], { matchStatus: 'match_end' }) });
    expect(store.jump(true)).toBe(false);
    expect(transport.sent).toHaveLength(1);
    store.dispose();
  });

  it('sends quietWalk with player_input and re-sends when only Shift changes (AC-7)', async () => {
    const { transport, store } = await joined();
    store.sendInput(1, 0, true);
    expect(transport.sent[0]).toMatchObject({ type: 'player_input', moveForward: 1, quietWalk: true });
    store.sendInput(1, 0);
    expect(transport.sent[1]).not.toHaveProperty('quietWalk');

    const base = { moveForward: 0, moveRight: 0, yawRad: 0.5, pitchRad: 0, quietWalk: false };
    expect(shouldSendInput(base, { ...base }, false)).toBe(false);
    expect(shouldSendInput(base, { ...base, quietWalk: true }, false)).toBe(true);
    expect(shouldSendInput(base, { ...base, yawRad: 0.6 }, false)).toBe(true);
    expect(shouldSendInput(base, { ...base, moveForward: 1 }, true)).toBe(true);
    expect(shouldSendInput({ ...base, moveForward: 1 }, { ...base, moveForward: 1 }, false)).toBe(false);
    expect(shouldSendInput(null, base, false)).toBe(true);
    store.dispose();
  });

  it('turns player_sound into remote footstep/land events, ignores own sounds, and stays silent when paused/dead/match_end (AC-6, AC-8)', async () => {
    const { transport, store, red, blue } = await joined();
    const events: SoundEvent[] = [];
    store.onSound((e) => events.push(e));
    const step = { type: 'player_sound', playerId: 'p-2', sound: 'footstep', origin: { x: 10, y: 0, z: -6 } } as const;
    const land = { type: 'player_sound', playerId: 'p-2', sound: 'land', origin: { x: 10, y: 0.9, z: -6 } } as const;

    transport.emit(step); // paused
    expect(events).toHaveLength(0);

    store.setPointerLocked(true);
    transport.emit(step);
    transport.emit(land);
    transport.emit({ ...land, playerId: 'p-1' }); // kendi sesi sunucudan gelmez; gelirse yok sayılır
    expect(events).toEqual([
      { kind: 'remote', sound: 'footstep', origin: { x: 10, y: 0, z: -6 } },
      { kind: 'remote', sound: 'land', origin: { x: 10, y: 0.9, z: -6 } },
    ]);

    transport.emit({ type: 'room_state', room: makeRoom([{ ...red, alive: false, health: 0 }, blue]) });
    const afterDeath = events.length;
    transport.emit(step);
    transport.emit({ type: 'room_state', room: makeRoom([red, blue], { matchStatus: 'match_end' }) });
    transport.emit(land);
    expect(events.filter((e) => e.kind === 'remote')).toHaveLength(2);
    expect(events.length).toBeGreaterThanOrEqual(afterDeath);
    store.dispose();
  });
});

describe('AppStateStore asset loading status (spec 0005 AC-7, AC-8)', () => {
  it('starts idle (non-blocking), tracks clamped loading progress, error with asset name, and ready', () => {
    const store = new AppStateStore(new StubTransport(), () => 1000);
    const seen: AssetStatus[] = [];
    store.subscribe((s) => seen.push(s.assetStatus));
    expect(store.getState().assetStatus).toEqual({ phase: 'idle' });
    expect(isAssetGateBlocking(store.getState().assetStatus)).toBe(false);

    store.setAssetStatus({ phase: 'loading', progress: 0 });
    store.setAssetStatus({ phase: 'loading', progress: 42.4 });
    store.setAssetStatus({ phase: 'loading', progress: 42.4 }); // değişmedi → yayın yok
    store.setAssetStatus({ phase: 'loading', progress: 140 });
    expect(store.getState().assetStatus).toEqual({ phase: 'loading', progress: 100 });
    expect(isAssetGateBlocking(store.getState().assetStatus)).toBe(true);

    store.setAssetStatus({ phase: 'error', failedAsset: 'Gökyüzü' });
    expect(isAssetGateBlocking(store.getState().assetStatus)).toBe(true);
    store.setAssetStatus({ phase: 'ready' });
    expect(isAssetGateBlocking(store.getState().assetStatus)).toBe(false);

    expect(seen.map((s) => (s.phase === 'loading' ? `loading:${s.progress}` : s.phase))).toEqual([
      'idle',
      'loading:0',
      'loading:42',
      'loading:100',
      'error',
      'ready',
    ]);
    store.dispose();
  });

  it('calls the retry handler only from the error state and keeps the asset status across leaving a room', async () => {
    const transport = new StubTransport();
    const store = new AppStateStore(transport, () => 1000);
    await store.createRoom('Kirmizi');
    transport.emit({
      type: 'room_joined',
      playerId: 'p-1',
      room: makeRoom([makePlayer({ id: 'p-1', team: 'red' })]),
    });
    expect(store.getState().status).toBe('success');
    let retries = 0;
    store.setAssetRetryHandler(() => {
      retries += 1;
    });
    store.setAssetStatus({ phase: 'loading', progress: 10 });
    store.retryAssets();
    expect(retries).toBe(0);
    store.setAssetStatus({ phase: 'error', failedAsset: 'Karakter modeli' });
    store.retryAssets();
    expect(retries).toBe(1);

    store.setAssetStatus({ phase: 'ready' });
    store.returnToLobby();
    expect(store.getState().assetStatus).toEqual({ phase: 'ready' });
    store.dispose();
  });
});
