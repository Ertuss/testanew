import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TEAM_YAW,
  type ClientMessage,
  type PlayerSnapshot,
  type RoomSnapshot,
  type ServerMessage,
} from '@fps/shared';
import { AppStateStore, type SoundEvent } from './state.js';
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
