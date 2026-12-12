import { describe, expect, it } from 'vitest';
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
