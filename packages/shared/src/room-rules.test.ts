import { describe, expect, it } from 'vitest';
import {
  assignBalancedTeam,
  generateRoomCode,
  MAX_PLAYERS_PER_ROOM,
  normalizeRoomCode,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  validateNickname,
  validateRoomCode,
} from './room-rules.js';
import { MAX_MESSAGE_BYTES, parseClientMessage, parseServerMessage, utf8ByteLength } from './protocol.js';

describe('validateNickname (AC-2 / AC-8 input layer)', () => {
  it('accepts trimmed 2-16 char nicknames including Turkish UTF-8, spaces, - and _', () => {
    const res1 = validateNickname('  Şahin_01  ');
    expect(res1).toEqual({ ok: true, value: 'Şahin_01' });

    const res2 = validateNickname('ÇğİöşÜ-99');
    expect(res2).toEqual({ ok: true, value: 'ÇğİöşÜ-99' });

    const exactMin = validateNickname('Al');
    expect(exactMin).toEqual({ ok: true, value: 'Al' });

    const exactMax = validateNickname('Abcdefgh12345678');
    expect(exactMax).toEqual({ ok: true, value: 'Abcdefgh12345678' });
  });

  it('rejects empty, whitespace-only, too short, too long, control chars, and HTML brackets', () => {
    for (const invalid of [
      '',
      '   ',
      'A',
      ' A ',
      '12345678901234567',
      'Ali\nVeli',
      'Ali\u0000',
      '<script>alert(1)</script>',
      '<img src=x>',
    ]) {
      const result = validateNickname(invalid);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_NICKNAME');
      }
    }
  });
});

describe('room code & balanced team assignment (BR-1, BR-2 / AC-3, AC-4, AC-5)', () => {
  it('generates 6-char room codes excluding ambiguous 0, O, 1, I', () => {
    let seed = 0.13;
    const rng = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };

    for (let i = 0; i < 50; i += 1) {
      const code = generateRoomCode(rng);
      expect(code).toHaveLength(ROOM_CODE_LENGTH);
      expect(code).not.toMatch(/[0O1I]/);
      for (const ch of code) {
        expect(ROOM_CODE_ALPHABET.includes(ch)).toBe(true);
      }
      expect(validateRoomCode(code.toLowerCase())).toEqual({ ok: true, value: code });
    }
    expect(normalizeRoomCode('  ab23cd ')).toBe('AB23CD');
  });

  it('assigns 10 sequential players evenly and rejects the 11th with ROOM_FULL', () => {
    let red = 0;
    let blue = 0;

    for (let i = 0; i < MAX_PLAYERS_PER_ROOM; i += 1) {
      const assigned = assignBalancedTeam({ red, blue });
      expect(assigned.ok).toBe(true);
      if (assigned.ok) {
        if (assigned.value === 'red') red += 1;
        else blue += 1;
      }
      expect(Math.abs(red - blue)).toBeLessThanOrEqual(1);
    }

    expect(red).toBe(5);
    expect(blue).toBe(5);

    const eleventh = assignBalancedTeam({ red, blue });
    expect(eleventh.ok).toBe(false);
    if (!eleventh.ok) {
      expect(eleventh.error.code).toBe('ROOM_FULL');
    }
  });
});

describe('protocol boundary validation (docs/security.md)', () => {
  it('rejects oversized payloads above 4 KB and malformed JSON', () => {
    const oversized = JSON.stringify({
      type: 'create_room',
      nickname: 'a'.repeat(MAX_MESSAGE_BYTES + 10),
    });
    expect(utf8ByteLength(oversized)).toBeGreaterThan(MAX_MESSAGE_BYTES);

    const tooLarge = parseClientMessage(oversized);
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) {
      expect(tooLarge.error.code).toBe('MESSAGE_TOO_LARGE');
    }

    const malformed = parseClientMessage('{not-json');
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) {
      expect(malformed.error.code).toBe('INVALID_MESSAGE');
    }
  });

  it('validates combat messages, clamps axes, rejects non-finite numbers and spoofed authority fields (AC-9)', () => {
    const validInput = parseClientMessage(
      JSON.stringify({ type: 'player_input', moveForward: 5, moveRight: -5, yawRad: 0.5, pitchRad: 3 }),
    );
    expect(validInput.ok).toBe(true);
    if (validInput.ok && validInput.value.type === 'player_input') {
      expect(validInput.value.moveForward).toBe(1);
      expect(validInput.value.moveRight).toBe(-1);
      expect(validInput.value.pitchRad).toBeLessThan(Math.PI / 2);
    }

    expect(parseClientMessage(JSON.stringify({ type: 'shoot' }))).toEqual({
      ok: true,
      value: { type: 'shoot' },
    });
    expect(parseClientMessage(JSON.stringify({ type: 'reload' }))).toEqual({
      ok: true,
      value: { type: 'reload' },
    });

    // Non-finite numbers rejected (JSON.stringify turns NaN/Infinity into null)
    const badInput = parseClientMessage(
      JSON.stringify({ type: 'player_input', moveForward: null, moveRight: 0, yawRad: 0, pitchRad: 0 }),
    );
    expect(badInput.ok).toBe(false);

    // Spoofed health/damage/score fields rejected at boundary
    for (const spoof of [
      { type: 'shoot', damage: 999 },
      { type: 'player_input', moveForward: 0, moveRight: 0, yawRad: 0, pitchRad: 0, health: 100 },
      { type: 'create_room', nickname: 'Hacker', score: 30 },
    ]) {
      const res = parseClientMessage(JSON.stringify(spoof));
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe('INVALID_MESSAGE');
      }
    }

    // Spec 0003: ping / pong / player_shot parsing & non-finite rejection
    expect(parseClientMessage(JSON.stringify({ type: 'ping', clientTimeMs: 12345 }))).toEqual({
      ok: true,
      value: { type: 'ping', clientTimeMs: 12345 },
    });
    expect(parseClientMessage(JSON.stringify({ type: 'ping', clientTimeMs: null })).ok).toBe(false);

    expect(parseServerMessage(JSON.stringify({ type: 'pong', clientTimeMs: 12345 }))).toEqual({
      ok: true,
      value: { type: 'pong', clientTimeMs: 12345 },
    });
    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'player_shot',
          shooterId: 's-1',
          weapon: 'AK-47',
          origin: { x: -10, y: 0, z: -6 },
        }),
      ),
    ).toEqual({
      ok: true,
      value: {
        type: 'player_shot',
        shooterId: 's-1',
        weapon: 'AK-47',
        origin: { x: -10, y: 0, z: -6 },
      },
    });
  });
});

describe('Spec 0004 protocol: jump, quietWalk, grounded and player_sound', () => {
  it('parses jump and optional quietWalk (missing -> false, true kept, non-boolean rejected)', () => {
    expect(parseClientMessage(JSON.stringify({ type: 'jump' }))).toEqual({
      ok: true,
      value: { type: 'jump' },
    });

    const base = { type: 'player_input', moveForward: 1, moveRight: 0, yawRad: 0, pitchRad: 0 };
    const missing = parseClientMessage(JSON.stringify(base));
    expect(missing.ok && missing.value.type === 'player_input' && missing.value.quietWalk).toBe(false);

    const quiet = parseClientMessage(JSON.stringify({ ...base, quietWalk: true }));
    expect(quiet.ok && quiet.value.type === 'player_input' && quiet.value.quietWalk).toBe(true);

    for (const bad of ['yes', 1, null, {}]) {
      const res = parseClientMessage(JSON.stringify({ ...base, quietWalk: bad }));
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe('INVALID_MESSAGE');
    }
  });

  it('parses player_sound (footstep / land) and rejects unknown sounds or bad origins', () => {
    const msg = { type: 'player_sound', playerId: 'p-2', sound: 'land', origin: { x: 1, y: 0.9, z: -2 } };
    expect(parseServerMessage(JSON.stringify(msg))).toEqual({ ok: true, value: msg });
    expect(parseServerMessage(JSON.stringify({ ...msg, sound: 'footstep' })).ok).toBe(true);
    expect(parseServerMessage(JSON.stringify({ ...msg, sound: 'gunshot' })).ok).toBe(false);
    expect(parseServerMessage(JSON.stringify({ ...msg, origin: { x: 1, y: null, z: 0 } })).ok).toBe(false);
    expect(parseServerMessage(JSON.stringify({ ...msg, playerId: 5 })).ok).toBe(false);
  });

  it('accepts a real height and grounded flag in player snapshots, rejects a non-boolean grounded', () => {
    const player = {
      id: 'p-1',
      nickname: 'Zipla',
      team: 'red',
      weapon: 'AK-47',
      health: 100,
      position: { x: -10, y: 0.9737, z: 1 },
      grounded: false,
      yawRad: 0,
      pitchRad: 0,
      ammo: 30,
      maxAmmo: 30,
      reloading: false,
      alive: true,
      respawnAtMs: null,
      kills: 0,
      deaths: 0,
    };
    const room = {
      roomCode: 'ABC123',
      maxPlayers: 10,
      players: [player],
      scores: { red: 0, blue: 0 },
      scoreLimit: 30,
      matchStatus: 'active',
      winnerTeam: null,
      matchResetAtMs: null,
      serverTimeMs: 1,
      killFeed: [],
    };
    const ok = parseServerMessage(JSON.stringify({ type: 'room_state', room }));
    expect(ok.ok).toBe(true);
    if (ok.ok && ok.value.type === 'room_state') {
      expect(ok.value.room.players[0]!.position.y).toBe(0.9737);
      expect(ok.value.room.players[0]!.grounded).toBe(false);
    }
    const bad = parseServerMessage(
      JSON.stringify({ type: 'room_state', room: { ...room, players: [{ ...player, grounded: 'no' }] } }),
    );
    expect(bad.ok).toBe(false);
  });
});
