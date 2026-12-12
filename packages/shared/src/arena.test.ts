import { describe, expect, it } from 'vitest';
import {
  aimDirectionFromAngles,
  ARENA_HALF_DEPTH,
  ARENA_HALF_WIDTH,
  castCombatRay,
  DEFAULT_TEAM_YAW,
  PLAYER_EYE_HEIGHT,
  PLAYER_MOVE_SPEED,
  PLAYER_RADIUS,
  resolveMovement,
} from './arena.js';

describe('Arena movement, collision, and combat raycast (AC-1, AC-4)', () => {
  it('clamps movement speed (including diagonal and spoofed oversized inputs) and blocks arena walls (AC-1)', () => {
    const start = { x: 0, y: 0, z: 0 };

    // Oversized input values must be clamped to max move speed
    const moved = resolveMovement(
      start,
      { moveForward: 99, moveRight: 99, yawRad: 0 },
      1.0,
    );
    const dist = Math.hypot(moved.x - start.x, moved.z - start.z);
    expect(dist).toBeLessThanOrEqual(PLAYER_MOVE_SPEED + 0.01);

    // Walking straight into west wall stops at -ARENA_HALF_WIDTH + PLAYER_RADIUS
    let pos = { x: -17, y: 0, z: 0 };
    for (let i = 0; i < 20; i += 1) {
      pos = resolveMovement(pos, { moveForward: 1, moveRight: 0, yawRad: Math.PI / 2 }, 0.1);
    }
    expect(pos.x).toBeGreaterThanOrEqual(-ARENA_HALF_WIDTH + PLAYER_RADIUS - 0.001);
    expect(Math.abs(pos.z)).toBeLessThanOrEqual(ARENA_HALF_DEPTH - PLAYER_RADIUS + 0.001);
  });

  it('prevents walking through center cover box (AC-1)', () => {
    // Center cover spans x in [-1.1, 1.1], z in [-2.5, 2.5]
    let pos = { x: -3, y: 0, z: 0 };
    for (let i = 0; i < 30; i += 1) {
      pos = resolveMovement(pos, { moveForward: 1, moveRight: 0, yawRad: DEFAULT_TEAM_YAW.red }, 0.05);
    }
    expect(pos.x).toBeLessThanOrEqual(-1.1 - PLAYER_RADIUS + 0.01);
  });

  it('hits unobstructed opponent and blocks ray behind center cover (AC-4)', () => {
    // Unobstructed shot along z = -8 (clear of center cover)
    const openOrigin = { x: -10, y: PLAYER_EYE_HEIGHT, z: -8 };
    const dirPlusX = aimDirectionFromAngles(DEFAULT_TEAM_YAW.red, 0);
    const openHit = castCombatRay(
      openOrigin,
      dirPlusX,
      [{ id: 'enemy-1', team: 'blue', alive: true, position: { x: 10, y: 0, z: -8 } }],
      'shooter-1',
    );
    expect(openHit).not.toBeNull();
    expect(openHit?.targetId).toBe('enemy-1');

    // Shot along z = 0 is blocked by arena-cover-center (x in [-1.1, 1.1], height 2.2 > eye height 1.65)
    const blockedOrigin = { x: -10, y: PLAYER_EYE_HEIGHT, z: 0 };
    const blockedHit = castCombatRay(
      blockedOrigin,
      dirPlusX,
      [{ id: 'enemy-1', team: 'blue', alive: true, position: { x: 10, y: 0, z: 0 } }],
      'shooter-1',
    );
    expect(blockedHit).toBeNull();
  });
});
