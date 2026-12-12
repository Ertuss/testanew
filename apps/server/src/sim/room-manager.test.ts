import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TEAM_YAW,
  JUMP_BUFFER_MS,
  MATCH_RESET_DELAY_MS,
  MATCH_SCORE_LIMIT,
  PLAYER_EYE_HEIGHT,
  RESPAWN_DELAY_MS,
  WEAPON_POOL,
} from '@fps/shared';
import { RoomManager } from './room-manager.js';

function createDeterministicRng(): () => number {
  let state = 42;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

describe('RoomManager simulation (BR-1, BR-2, BR-3 / AC-3..AC-9)', () => {
  it('creates a room with red/AK-47/100 HP and allows duplicate nicknames with distinct session IDs', () => {
    const manager = new RoomManager({ rng: createDeterministicRng() });
    const created = manager.createRoom('sess-1', 'Ertus');
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(created.value.room.players).toHaveLength(1);
    expect(created.value.room.players[0]).toMatchObject({
      id: 'sess-1',
      nickname: 'Ertus',
      team: 'red',
      weapon: 'AK-47',
      health: 100,
    });

    const joined = manager.joinRoom('sess-2', created.value.room.roomCode.toLowerCase(), 'Ertus');
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;

    expect(joined.value.room.players).toHaveLength(2);
    expect(joined.value.room.players[1]).toMatchObject({
      id: 'sess-2',
      nickname: 'Ertus',
      team: 'blue',
      weapon: 'M4',
      health: 100,
    });
  });

  it('caps room at 10 players (5v5) and rejects the 11th with ROOM_FULL without altering existing players', () => {
    const manager = new RoomManager({ rng: createDeterministicRng() });
    const first = manager.createRoom('s-1', 'Oyuncu1');
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const code = first.value.room.roomCode;

    for (let i = 2; i <= 10; i += 1) {
      const res = manager.joinRoom(`s-${i}`, code, `Oyuncu${i}`);
      expect(res.ok).toBe(true);
      if (res.ok) {
        const reds = res.value.room.players.filter((p) => p.team === 'red').length;
        const blues = res.value.room.players.filter((p) => p.team === 'blue').length;
        expect(Math.abs(reds - blues)).toBeLessThanOrEqual(1);
      }
    }

    const beforeSnapshot = manager.getRoomForSession('s-1');
    const eleventh = manager.joinRoom('s-11', code, 'Oyuncu11');
    expect(eleventh.ok).toBe(false);
    if (!eleventh.ok) {
      expect(eleventh.error.code).toBe('ROOM_FULL');
    }
    expect(manager.getRoomForSession('s-1')).toEqual(beforeSnapshot);
  });

  it('keeps remaining players teams unchanged on leave and closes room when last player leaves (AC-9)', () => {
    const manager = new RoomManager({ rng: createDeterministicRng() });
    const first = manager.createRoom('s-1', 'Ali');
    if (!first.ok) throw new Error('expected create ok');
    const code = first.value.room.roomCode;

    manager.joinRoom('s-2', code, 'Veli');
    manager.joinRoom('s-3', code, 'Can');

    // s-1 (red) leaves -> s-2 (blue) and s-3 (red) keep their teams
    const leave1 = manager.leaveRoom('s-1');
    expect(leave1.ok).toBe(true);
    if (!leave1.ok) return;
    expect(leave1.value.roomClosed).toBe(false);
    expect(leave1.value.room?.players.map((p) => [p.id, p.team])).toEqual([
      ['s-2', 'blue'],
      ['s-3', 'red'],
    ]);

    // Last two leave -> room is deleted
    manager.leaveRoom('s-2');
    const leaveLast = manager.leaveRoom('s-3');
    expect(leaveLast.ok).toBe(true);
    if (leaveLast.ok) {
      expect(leaveLast.value.roomClosed).toBe(true);
    }
    expect(manager.getActiveRoomCount()).toBe(0);

    const rejoin = manager.joinRoom('s-4', code, 'Yeni');
    expect(rejoin.ok).toBe(false);
    if (!rejoin.ok) {
      expect(rejoin.error.code).toBe('ROOM_NOT_FOUND');
    }
  });

  it('isolates sessions across rooms (AC-8)', () => {
    const manager = new RoomManager({ rng: createDeterministicRng() });
    const roomA = manager.createRoom('sess-a', 'Alfa');
    const roomB = manager.createRoom('sess-b', 'Beta');
    expect(roomA.ok && roomB.ok).toBe(true);
    if (!roomA.ok || !roomB.ok) return;

    expect(roomA.value.room.roomCode).not.toBe(roomB.value.room.roomCode);
    expect(manager.getRoomForSession('sess-a')?.roomCode).toBe(roomA.value.room.roomCode);
    expect(manager.getRoomForSession('sess-b')?.roomCode).toBe(roomB.value.room.roomCode);
    expect(manager.getRoomForSession('unknown-session')).toBeNull();
  });

  it('refuses to overwrite an existing active room when room code allocation collides (M-2)', () => {
    const constantRng = () => 0; // Always produces "AAAAAA"
    const manager = new RoomManager({ rng: constantRng });

    const first = manager.createRoom('sess-1', 'Kurucu');
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const second = manager.createRoom('sess-2', 'Ikinci');
    expect(second.ok).toBe(false);

    // Original room and session isolation remain completely intact
    expect(manager.getActiveRoomCount()).toBe(1);
    expect(manager.getRoomForSession('sess-1')?.players).toHaveLength(1);
    expect(manager.getRoomForSession('sess-1')?.players[0]?.id).toBe('sess-1');
    expect(manager.getRoomForSession('sess-2')).toBeNull();
  });
});

describe('RoomManager authoritative combat loop (Spec 0002 AC-1..AC-6)', () => {
  it('moves players on fixed tick, keeps idle rooms silent (dirty-only), and blocks obstacles (AC-1)', () => {
    let now = 1000;
    const manager = new RoomManager({ rng: createDeterministicRng(), clock: () => now });
    const created = manager.createRoom('p1', 'Kirmizi');
    if (!created.ok) throw new Error('expected create ok');

    // Idle room emits no tick updates (M-1)
    now += 33;
    expect(manager.tick(now)).toHaveLength(0);

    // Move forward (+X from red spawn at x=-14, z=-6)
    const startX = created.value.room.players[0]!.position.x;
    manager.setPlayerInput('p1', {
      moveForward: 1,
      moveRight: 0,
      yawRad: DEFAULT_TEAM_YAW.red,
      pitchRad: 0,
    });
    now += 100;
    const updates = manager.tick(now);
    expect(updates).toHaveLength(1);
    expect(updates[0]!.room.players[0]!.position.x).toBeGreaterThan(startX);
  });

  it('enforces weapon fireIntervalMs, ammo depletion, reloadMs completion, and recoil recovery (AC-2, AC-3)', () => {
    let now = 10_000;
    const manager = new RoomManager({ rng: createDeterministicRng(), clock: () => now });
    manager.createRoom('p1', 'Atici');

    const ak = WEAPON_POOL['AK-47'];

    // First shot succeeds
    const s1 = manager.handleShoot('p1', now);
    expect(s1.ok && s1.value.fired).toBe(true);
    if (s1.ok) {
      expect(s1.value.room?.players[0]?.ammo).toBe(ak.magazineSize - 1);
      expect(s1.value.recoil.pitchRad).toBeGreaterThan(0);
    }

    // Immediate shot faster than fireIntervalMs is rejected
    const tooFast = manager.handleShoot('p1', now + ak.fireIntervalMs - 10);
    expect(tooFast.ok && tooFast.value.fired).toBe(false);

    // Drain remaining 29 rounds
    for (let i = 1; i < ak.magazineSize; i += 1) {
      now += ak.fireIntervalMs;
      const shot = manager.handleShoot('p1', now);
      expect(shot.ok && shot.value.fired).toBe(true);
    }

    expect(manager.getRoomForSession('p1')?.players[0]?.ammo).toBe(0);

    // Next shot on empty mag triggers reload instead of firing
    now += ak.fireIntervalMs;
    const emptyShot = manager.handleShoot('p1', now);
    expect(emptyShot.ok).toBe(true);
    if (emptyShot.ok) {
      expect(emptyShot.value.fired).toBe(false);
      expect(emptyShot.value.reloadStarted).toBe(true);
      expect(emptyShot.value.room?.players[0]?.reloading).toBe(true);
    }

    // Still reloading before reloadMs elapses
    const midReload = manager.handleShoot('p1', now + ak.reloadMs - 100);
    expect(midReload.ok && midReload.value.fired).toBe(false);

    // Advance ticks past reloadMs -> ammo restored to 30 and recoil recovered to 0
    for (let t = 0; t < ak.reloadMs + 100; t += 50) {
      now += 50;
      manager.tick(now);
    }
    const afterReload = manager.getRoomForSession('p1')?.players[0];
    expect(afterReload?.reloading).toBe(false);
    expect(afterReload?.ammo).toBe(ak.magazineSize);
    expect(manager.getPlayerRecoil('p1')).toEqual({ shotIndex: 0, pitchRad: 0, yawRad: 0 });
  });

  it('applies authoritative damage, blocks friendly fire, eliminates at 0 HP, and respawns after 3000 ms (AC-4, AC-5)', () => {
    let now = 20_000;
    const manager = new RoomManager({ rng: createDeterministicRng(), clock: () => now });
    const c = manager.createRoom('r1', 'Kirmizi1');
    if (!c.ok) throw new Error('expected create ok');
    const code = c.value.room.roomCode;
    manager.joinRoom('b1', code, 'Mavi1'); // spawns at (14, 0, -6) — clear line of sight from r1 (-14, 0, -6)
    manager.joinRoom('r2', code, 'Kirmizi2'); // spawns at (-14, 0, -3)

    // Friendly fire: r1 aims south (+Z, yaw=Math.PI) directly at teammate r2
    manager.setPlayerInput('r1', { moveForward: 0, moveRight: 0, yawRad: Math.PI, pitchRad: 0 });
    const ffShot = manager.handleShoot('r1', now);
    expect(ffShot.ok && ffShot.value.fired).toBe(true);
    if (ffShot.ok) {
      expect(ffShot.value.hit).toBeNull();
    }
    expect(manager.getRoomForSession('r2')?.players.find((p) => p.id === 'r2')?.health).toBe(100);

    // Wait for recoil recovery, verify shot from spawn (-14,-6) is blocked by cover-north (x in [3.8,6.2], z in [-6.3,-4.7])
    for (let t = 0; t < 1000; t += 50) {
      now += 50;
      manager.tick(now);
    }
    manager.setPlayerInput('r1', {
      moveForward: 0,
      moveRight: 0,
      yawRad: DEFAULT_TEAM_YAW.red,
      pitchRad: 0,
    });
    const blockedByCover = manager.handleShoot('r1', now);
    expect(blockedByCover.ok && blockedByCover.value.fired).toBe(true);
    if (blockedByCover.ok) {
      expect(blockedByCover.value.hit).toBeNull();
    }

    // Move r1 around cover-north into clear corridor (z=-8) -> x>8 -> back to z=-6 facing b1 at (14,-6)
    const walkSteps = (fwd: number, right: number, steps: number) => {
      manager.setPlayerInput('r1', {
        moveForward: fwd,
        moveRight: right,
        yawRad: DEFAULT_TEAM_YAW.red,
        pitchRad: 0,
      });
      for (let i = 0; i < steps; i += 1) {
        now += 50;
        manager.tick(now);
      }
      manager.setPlayerInput('r1', {
        moveForward: 0,
        moveRight: 0,
        yawRad: DEFAULT_TEAM_YAW.red,
        pitchRad: 0,
      });
    };
    walkSteps(0, -1, 7); // z: -6 -> ~-8.2 (clear of cover-north)
    walkSteps(1, 0, 70); // x: -14 -> ~+8.7 (past cover-north x<=6.2)
    walkSteps(0, 1, 7); // z: ~-8.2 -> ~-6 (aligned with b1 at (14,0,-6))

    // 3 AK-47 shots (36 * 3 = 108 >= 100), allowing recoil recovery between aimed shots
    for (let s = 0; s < 3; s += 1) {
      for (let t = 0; t < 500; t += 50) {
        now += 50;
        manager.tick(now);
      }
      const res = manager.handleShoot('r1', now);
      expect(res.ok && res.value.fired).toBe(true);
      if (res.ok) {
        expect(res.value.hit?.targetId).toBe('b1');
        expect(res.value.hit?.damage).toBe(36);
        expect(res.value.hit?.eliminated).toBe(s === 2);
      }
    }

    const afterKill = manager.getRoomForSession('r1')!;
    const deadB1 = afterKill.players.find((p) => p.id === 'b1')!;
    const killerR1 = afterKill.players.find((p) => p.id === 'r1')!;
    expect(deadB1.alive).toBe(false);
    expect(deadB1.health).toBe(0);
    expect(deadB1.deaths).toBe(1);
    expect(killerR1.kills).toBe(1);
    expect(afterKill.scores).toEqual({ red: 1, blue: 0 });
    expect(afterKill.killFeed).toHaveLength(1);
    expect(afterKill.killFeed[0]).toMatchObject({
      killerNickname: 'Kirmizi1',
      victimNickname: 'Mavi1',
      weapon: 'AK-47',
    });

    // Dead player cannot shoot or move, and shooting a dead body adds no score/kill-feed (L-2 / AC-5)
    const deadPosBefore = { ...deadB1.position };
    manager.setPlayerInput('b1', {
      moveForward: 1,
      moveRight: 1,
      yawRad: DEFAULT_TEAM_YAW.blue,
      pitchRad: 0,
    });
    const deadShoot = manager.handleShoot('b1', now + 200);
    expect(deadShoot.ok && deadShoot.value.fired).toBe(false);

    // Shooting dead b1 again does not register a hit or increment score/kill-feed
    now += 500;
    manager.tick(now);
    expect(manager.getRoomForSession('b1')?.players.find((p) => p.id === 'b1')?.position).toEqual(
      deadPosBefore,
    );
    const rehitDead = manager.handleShoot('r1', now);
    expect(rehitDead.ok && rehitDead.value.fired).toBe(true);
    if (rehitDead.ok) {
      expect(rehitDead.value.hit).toBeNull();
    }
    expect(manager.getRoomForSession('r1')?.scores).toEqual({ red: 1, blue: 0 });
    expect(manager.getRoomForSession('r1')?.killFeed).toHaveLength(1);

    // Before 3000 ms -> still dead (500 ms already elapsed above; advance remaining - 100 ms)
    now += RESPAWN_DELAY_MS - 600;
    manager.tick(now);
    expect(manager.getRoomForSession('b1')?.players.find((p) => p.id === 'b1')?.alive).toBe(false);

    // At 3000 ms -> respawned with 100 HP and full magazine
    now += 100;
    const respawnUpdates = manager.tick(now);
    expect(respawnUpdates).toHaveLength(1);
    const respawnedB1 = respawnUpdates[0]!.room.players.find((p) => p.id === 'b1')!;
    expect(respawnedB1.alive).toBe(true);
    expect(respawnedB1.health).toBe(100);
    expect(respawnedB1.ammo).toBe(30);
  });

  it('deflects server combat ray during sustained AK-47 burst and deals 29 M4 damage (L-2 / AC-3, AC-4)', () => {
    let now = 35_000;
    const manager = new RoomManager({ rng: createDeterministicRng(), clock: () => now });
    const c = manager.createRoom('r1', 'Kirmizi');
    if (!c.ok) throw new Error('expected create ok');
    manager.joinRoom('b1', c.value.room.roomCode, 'Mavi');

    // Move both r1 and b1 north into unobstructed corridor z ~ -8.2 (distance 28 m)
    manager.setPlayerInput('r1', { moveForward: 0, moveRight: -1, yawRad: DEFAULT_TEAM_YAW.red, pitchRad: 0 });
    manager.setPlayerInput('b1', { moveForward: 0, moveRight: 1, yawRad: DEFAULT_TEAM_YAW.blue, pitchRad: 0 });
    for (let i = 0; i < 7; i += 1) {
      now += 50;
      manager.tick(now);
    }
    manager.setPlayerInput('r1', { moveForward: 0, moveRight: 0, yawRad: DEFAULT_TEAM_YAW.red, pitchRad: 0 });
    manager.setPlayerInput('b1', { moveForward: 0, moveRight: 0, yawRad: DEFAULT_TEAM_YAW.blue, pitchRad: 0 });

    // M4 (blue) single aimed shot hits r1 for exact 29 damage
    const m4Shot = manager.handleShoot('b1', now);
    expect(m4Shot.ok && m4Shot.value.fired).toBe(true);
    if (m4Shot.ok) {
      expect(m4Shot.value.hit?.targetId).toBe('r1');
      expect(m4Shot.value.hit?.damage).toBe(29);
    }
    expect(manager.getRoomForSession('r1')?.players.find((p) => p.id === 'r1')?.health).toBe(71);

    // AK-47 (red) rapid burst at 28 m without recoil recovery:
    // Shot 1 (pitch=0) hits b1; Shot 2 (pitch=+0.032 rad -> +0.9 m at 28 m, above 1.84 m head) misses!
    const ak1 = manager.handleShoot('r1', now);
    expect(ak1.ok && ak1.value.fired).toBe(true);
    if (ak1.ok) {
      expect(ak1.value.hit?.targetId).toBe('b1');
    }

    now += WEAPON_POOL['AK-47'].fireIntervalMs;
    const ak2 = manager.handleShoot('r1', now);
    expect(ak2.ok && ak2.value.fired).toBe(true);
    if (ak2.ok) {
      expect(ak2.value.hit).toBeNull(); // Deflected upward over b1's hitbox by AK-47 recoil
    }
  });

  it('ends match at 30 team score, freezes combat, and resets match after 5000 ms (AC-6)', () => {
    let now = 50_000;
    const manager = new RoomManager({ rng: createDeterministicRng(), clock: () => now });
    const c = manager.createRoom('r1', 'Kirmizi');
    if (!c.ok) throw new Error('expected create ok');
    manager.joinRoom('b1', c.value.room.roomCode, 'Mavi');

    // Move r1 past cover-north into clear line of sight to b1's spawn (14, 0, -6)
    const walkR1 = (fwd: number, right: number, steps: number) => {
      manager.setPlayerInput('r1', {
        moveForward: fwd,
        moveRight: right,
        yawRad: DEFAULT_TEAM_YAW.red,
        pitchRad: 0,
      });
      for (let i = 0; i < steps; i += 1) {
        now += 50;
        manager.tick(now);
      }
      manager.setPlayerInput('r1', {
        moveForward: 0,
        moveRight: 0,
        yawRad: DEFAULT_TEAM_YAW.red,
        pitchRad: 0,
      });
    };
    walkR1(0, -1, 7);
    walkR1(1, 0, 70);
    walkR1(0, 1, 7);

    // Score 30 eliminations deterministically with unobstructed line of sight to b1 (14,0,-6)
    for (let kill = 0; kill < MATCH_SCORE_LIMIT; kill += 1) {
      // Ensure r1 has enough ammo (reload when < 3)
      const r1State = manager.getRoomForSession('r1')!.players.find((p) => p.id === 'r1')!;
      if (r1State.ammo < 3) {
        manager.handleReload('r1', now);
        for (let t = 0; t < WEAPON_POOL['AK-47'].reloadMs + 100; t += 100) {
          now += 100;
          manager.tick(now);
        }
      }

      for (let shot = 0; shot < 3; shot += 1) {
        for (let t = 0; t < 500; t += 100) {
          now += 100;
          manager.tick(now);
        }
        const shotRes = manager.handleShoot('r1', now);
        expect(shotRes.ok && shotRes.value.fired).toBe(true);
      }

      if (kill < MATCH_SCORE_LIMIT - 1) {
        // Wait for b1 respawn (3000 ms)
        for (let t = 0; t < RESPAWN_DELAY_MS; t += 100) {
          now += 100;
          manager.tick(now);
        }
      }
    }

    const endSnap = manager.getRoomForSession('r1')!;
    expect(endSnap.matchStatus).toBe('match_end');
    expect(endSnap.winnerTeam).toBe('red');
    expect(endSnap.scores.red).toBe(MATCH_SCORE_LIMIT);

    // Shooting is frozen during match_end
    const frozenShot = manager.handleShoot('r1', now + 500);
    expect(frozenShot.ok && frozenShot.value.fired).toBe(false);

    // Advance 5000 ms -> countdown ticks emit at each second (4, 3, 2, 1) and match resets cleanly (M-1)
    const countdownTicks: number[] = [];
    for (let t = 0; t < MATCH_RESET_DELAY_MS; t += 100) {
      now += 100;
      const updates = manager.tick(now);
      for (const u of updates) {
        if (u.room.matchStatus === 'match_end' && u.room.matchResetAtMs !== null) {
          countdownTicks.push(Math.ceil((u.room.matchResetAtMs - u.room.serverTimeMs) / 1000));
        }
      }
    }
    expect(countdownTicks).toEqual([4, 3, 2, 1]);

    const resetSnap = manager.getRoomForSession('r1')!;
    expect(resetSnap.matchStatus).toBe('active');
    expect(resetSnap.winnerTeam).toBeNull();
    expect(resetSnap.scores).toEqual({ red: 0, blue: 0 });
    expect(resetSnap.killFeed).toHaveLength(0);
    for (const p of resetSnap.players) {
      expect(p.alive).toBe(true);
      expect(p.health).toBe(100);
      expect(p.ammo).toBe(30);
      expect(p.kills).toBe(0);
      expect(p.deaths).toBe(0);
    }
  });
});

function setupDuel() {
  let now = 10_000;
  const manager = new RoomManager({ rng: createDeterministicRng(), clock: () => now });
  const created = manager.createRoom('r1', 'Kirmizi');
  if (!created.ok) throw new Error('expected create ok');
  manager.joinRoom('b1', created.value.room.roomCode, 'Mavi');
  manager.tick(now);
  const tickFor = (totalMs: number, stepMs = 1000 / 30) => {
    for (let t = 0; t < totalMs - 1e-6; t += stepMs) {
      now += stepMs;
      manager.tick(now);
    }
  };
  const player = (id: string) => manager.getRoomForSession(id)!.players.find((p) => p.id === id)!;
  const input = (id: string, moveForward: number, moveRight: number, extra: { pitchRad?: number; quietWalk?: boolean } = {}) =>
    manager.setPlayerInput(id, {
      moveForward,
      moveRight,
      yawRad: id.startsWith('r') ? DEFAULT_TEAM_YAW.red : DEFAULT_TEAM_YAW.blue,
      pitchRad: extra.pitchRad ?? 0,
      quietWalk: extra.quietWalk ?? false,
    });
  return { manager, tickFor, player, input, now: () => now };
}

describe('RoomManager jump and quiet walk (spec 0004)', () => {
  it('jumps only when alive and active; the jump follows gravity on the server and lands back (AC-1, AC-2, AC-5)', () => {
    const { manager, tickFor, player } = setupDuel();
    expect(player('r1').grounded).toBe(true);
    expect(manager.requestJump('r1')).toEqual({ ok: true, value: { accepted: true } });

    let peak = 0;
    let sawAirborne = false;
    for (let i = 0; i < 30; i += 1) {
      tickFor(1000 / 30);
      const p = player('r1');
      peak = Math.max(peak, p.position.y);
      if (p.grounded === false) sawAirborne = true;
    }
    expect(sawAirborne).toBe(true);
    expect(peak).toBeGreaterThan(0.9);
    expect(peak).toBeLessThanOrEqual(1.05);
    expect(player('r1').position.y).toBe(0);
    expect(player('r1').grounded).toBe(true);

    expect(manager.requestJump('nobody').ok).toBe(false);
  });

  it('rejects jumps of dead players and during match_end', () => {
    const { manager, tickFor, player, input } = setupDuel();
    // b1'i öldür: r1 ve b1 kuzey koridoruna (z ~ -8,2) yürür, r1 üç kez ateş eder
    input('r1', 0, -1);
    input('b1', 0, 1);
    tickFor(350, 50);
    input('r1', 0, 0);
    input('b1', 0, 0);
    for (let s = 0; s < 3; s += 1) {
      tickFor(600, 50);
      manager.handleShoot('r1');
    }
    expect(player('b1').alive).toBe(false);
    expect(manager.requestJump('b1')).toEqual({ ok: true, value: { accepted: false } });
    tickFor(300);
    expect(player('b1').position.y).toBe(0);
  });

  it('rejects jumps during match_end and lets an airborne player land with gravity, without horizontal movement', () => {
    const { manager, tickFor, player, input } = setupDuel();
    // r1, b1'in doğma noktasına (14, -6) açık görüş hattına yürür (mevcut maç sonu testindeki yol)
    input('r1', 0, -1);
    tickFor(350, 50);
    input('r1', 1, 0);
    tickFor(3500, 50);
    input('r1', 0, 1);
    tickFor(350, 50);
    input('r1', 0, 0);

    for (let kill = 0; kill < MATCH_SCORE_LIMIT; kill += 1) {
      if (player('r1').ammo < 3) {
        manager.handleReload('r1');
        tickFor(WEAPON_POOL['AK-47'].reloadMs + 100, 100);
      }
      for (let shot = 0; shot < 3; shot += 1) {
        tickFor(500, 100);
        const last = kill === MATCH_SCORE_LIMIT - 1 && shot === 2;
        if (last) {
          // Son öldürücü atış havadan: aşağı nişan gerçek göz yüksekliğinden
          manager.requestJump('r1');
          tickFor(200, 1000 / 120);
          const shooter = player('r1');
          expect(shooter.grounded).toBe(false);
          const pitch = Math.atan2(
            1.0 - (shooter.position.y + PLAYER_EYE_HEIGHT),
            player('b1').position.x - shooter.position.x,
          );
          input('r1', 0, 0, { pitchRad: pitch });
        }
        const res = manager.handleShoot('r1');
        expect(res.ok && res.value.fired).toBe(true);
      }
      if (kill < MATCH_SCORE_LIMIT - 1) tickFor(RESPAWN_DELAY_MS, 100);
    }

    expect(player('r1').grounded).toBe(false);
    const snap = manager.getRoomForSession('r1')!;
    expect(snap.matchStatus).toBe('match_end');
    expect(manager.requestJump('r1')).toEqual({ ok: true, value: { accepted: false } });

    const airborneX = player('r1').position.x;
    tickFor(1000);
    expect(player('r1').position.y).toBe(0);
    expect(player('r1').grounded).toBe(true);
    expect(player('r1').position.x).toBe(airborneX);
  });

  it('applies a jump requested just before landing (buffer) but drops one older than the buffer', () => {
    const { manager, tickFor, player } = setupDuel();
    manager.requestJump('r1');
    // Havadayken (150 ms) basılan ikinci istek inişe kadar (~625 ms) tampon süresini aşar -> uygulanmaz
    tickFor(150, 1000 / 120);
    manager.requestJump('r1');
    // İlk inişten sonra oyuncu bir daha yükselmemeli (eski istek tampondan düşmüş olmalı)
    let landedAt: number | null = null;
    let roseAfterLanding = false;
    for (let i = 0; i < 300; i += 1) {
      tickFor(1000 / 120, 1000 / 120);
      const y = player('r1').position.y;
      if (landedAt === null && y === 0) landedAt = i;
      else if (landedAt !== null && y > 0) roseAfterLanding = true;
    }
    expect(landedAt).not.toBeNull();
    expect(roseAfterLanding).toBe(false);
    expect(player('r1').position.y).toBe(0);

    // İnişten hemen önce (< JUMP_BUFFER_MS) gelen istek iniş anında uygulanır
    manager.requestJump('r1');
    let prevY = 0;
    let requested = false;
    for (let i = 0; i < 120 && !requested; i += 1) {
      tickFor(1000 / 120, 1000 / 120);
      const y = player('r1').position.y;
      if (y < prevY && y < 0.25 && y > 0) {
        manager.requestJump('r1');
        requested = true;
      }
      prevY = y;
    }
    expect(requested).toBe(true);
    expect(JUMP_BUFFER_MS).toBe(100);
    let secondPeak = 0;
    for (let i = 0; i < 40; i += 1) {
      tickFor(1000 / 120, 1000 / 120);
      secondPeak = Math.max(secondPeak, player('r1').position.y);
    }
    expect(secondPeak).toBeGreaterThan(0.5);
  });

  it('hits an airborne target at its real height and lets an airborne shooter hit a grounded target with a downward aim (AC-5)', () => {
    const { manager, tickFor, player, input } = setupDuel();
    // İki oyuncu da açık kuzey koridoruna (z ~ -8,2) yürür
    input('r1', 0, -1);
    input('b1', 0, 1);
    tickFor(350, 50);
    input('r1', 0, 0);
    input('b1', 0, 0);
    tickFor(1000, 50);
    const r1 = player('r1');
    const b1 = player('b1');
    expect(Math.abs(r1.position.z - b1.position.z)).toBeLessThan(0.05);
    const dist = b1.position.x - r1.position.x;

    // Yerdeki hedefin isabet kutusunun (0–1,84 m) üstüne, 2,3 m'ye nişan: yerdeyken ıska
    const highPitch = Math.atan2(2.3 - PLAYER_EYE_HEIGHT, dist);
    input('r1', 0, 0, { pitchRad: highPitch });
    const miss = manager.handleShoot('r1');
    expect(miss.ok && miss.value.fired).toBe(true);
    expect(miss.ok && miss.value.hit).toBeNull();

    // Hedef zıplarken aynı nişan gerçek yüksekliğinde isabet eder
    tickFor(1000, 50);
    manager.requestJump('b1');
    tickFor(250, 1000 / 120);
    expect(player('b1').position.y).toBeGreaterThan(0.6);
    const airHit = manager.handleShoot('r1');
    expect(airHit.ok && airHit.value.hit?.targetId).toBe('b1');

    // Havadaki atıcı: ışın gerçek göz yüksekliğinden çıkar, aşağı nişanla yerdeki hedefin ayağına (0,3 m) isabet
    tickFor(1500, 50);
    expect(player('b1').grounded).toBe(true);
    manager.requestJump('r1');
    tickFor(250, 1000 / 120);
    const shooter = player('r1');
    expect(shooter.position.y).toBeGreaterThan(0.6);
    const eyeY = shooter.position.y + PLAYER_EYE_HEIGHT;
    const downPitch = Math.atan2(0.3 - eyeY, player('b1').position.x - shooter.position.x);
    input('r1', 0, 0, { pitchRad: downPitch });
    const downHit = manager.handleShoot('r1');
    expect(downHit.ok && downHit.value.hit?.targetId).toBe('b1');
  });

  it('emits footstep sounds only for normal walking and only to the other players (AC-7, AC-8)', () => {
    const { manager, tickFor, input } = setupDuel();
    manager.drainSoundEvents();

    input('r1', 1, 0, { quietWalk: true });
    tickFor(2000);
    expect(manager.drainSoundEvents().filter((e) => e.playerId === 'r1')).toHaveLength(0);

    input('r1', 1, 0);
    tickFor(1000);
    const steps = manager.drainSoundEvents().filter((e) => e.playerId === 'r1');
    expect(steps.length).toBeGreaterThanOrEqual(2);
    for (const e of steps) {
      expect(e.sound).toBe('footstep');
      expect(e.recipientSessionIds).toEqual(['b1']);
    }
  });

  it('lands on a crate (small drop: no landing sound) and steps off it (0,9 m: one landing sound) (AC-4, AC-6)', () => {
    const { manager, tickFor, player, input } = setupDuel();
    const step = 1000 / 120;
    // Kırmızı doğma (-14, -6) -> z ~ 1 (batı kasası: x -10,8..-9,2, z 0,2..1,8)
    input('r1', 0, 1);
    while (player('r1').position.z < 0.9) tickFor(step, step);
    input('r1', 0, 0);
    tickFor(200, step);
    // +x koşusu ve kasaya tek zıplama
    input('r1', 1, 0);
    while (player('r1').position.x < -12.5) tickFor(step, step);
    manager.drainSoundEvents();
    manager.requestJump('r1');
    tickFor(100, step);
    for (let i = 0; i < 100 && !(player('r1').grounded && player('r1').position.y > 0.5); i += 1) {
      tickFor(step, step);
    }
    input('r1', 0, 0);
    tickFor(200, step);
    expect(player('r1').position.y).toBeCloseTo(0.9, 6);
    expect(player('r1').grounded).toBe(true);
    expect(manager.drainSoundEvents().filter((e) => e.sound === 'land')).toHaveLength(0);

    // Kenardan yürüyerek düşme -> tek iniş sesi, diğer oyunculara
    input('r1', 1, 0);
    tickFor(800, step);
    expect(player('r1').position.y).toBe(0);
    const lands = manager.drainSoundEvents().filter((e) => e.sound === 'land');
    expect(lands).toHaveLength(1);
    expect(lands[0]!.recipientSessionIds).toEqual(['b1']);
    expect(lands[0]!.playerId).toBe('r1');
  });
});
