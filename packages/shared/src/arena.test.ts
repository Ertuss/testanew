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
  QUIET_WALK_SPEED,
  resolveMovement,
  ARENA_OBSTACLES,
  createPlayerMotionState,
  isAudibleLanding,
  stepPlayerMotion,
  supportHeightAt,
  type ArenaBox,
  type PlayerMotionInput,
  type PlayerMotionState,
} from './arena.js';
import { TEAM_SPAWN_POINTS } from './room-rules.js';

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

const RED_YAW = DEFAULT_TEAM_YAW.red; // +X yönüne bakar
const H = 1 / 120;

function runFor(
  start: PlayerMotionState,
  input: PlayerMotionInput,
  seconds: number,
  dt = H,
): { state: PlayerMotionState; footsteps: number; landings: number[] } {
  let state = start;
  let footsteps = 0;
  const landings: number[] = [];
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i += 1) {
    const res = stepPlayerMotion(state, input, dt);
    state = res.state;
    footsteps += res.footsteps;
    if (res.landedDropM !== null) landings.push(res.landedDropM);
  }
  return { state, footsteps, landings };
}

const IDLE: PlayerMotionInput = { moveForward: 0, moveRight: 0, yawRad: RED_YAW };
const FORWARD: PlayerMotionInput = { moveForward: 1, moveRight: 0, yawRad: RED_YAW };

function horizontalSpeed(state: PlayerMotionState): number {
  return Math.hypot(state.vx, state.vz);
}

describe('stepPlayerMotion — gravity jump (spec 0004 AC-2)', () => {
  it('follows a gravity curve (not linear): rising slows, falling speeds up, peak 1,0 ± 0,05 m, lands back', () => {
    let state = createPlayerMotionState({ x: -14, y: 0, z: -8 });
    expect(state.grounded).toBe(true);

    const first = stepPlayerMotion(state, { ...IDLE, jump: true }, H);
    expect(first.jumped).toBe(true);
    state = first.state;

    const ys: number[] = [state.position.y];
    const vys: number[] = [state.vy];
    let landedDrop: number | null = null;
    for (let i = 0; i < 200 && landedDrop === null; i += 1) {
      const res = stepPlayerMotion(state, IDLE, H);
      state = res.state;
      ys.push(state.position.y);
      if (!state.grounded) vys.push(state.vy);
      landedDrop = res.landedDropM;
    }

    // Dikey hız her alt adımda aynı miktarda azalır (sabit yer çekimi) — doğrusal konum değil
    for (let i = 1; i < vys.length; i += 1) {
      expect(vys[i]!).toBeLessThan(vys[i - 1]!);
    }
    const peak = Math.max(...ys);
    const peakIdx = ys.indexOf(peak);
    expect(peak).toBeGreaterThanOrEqual(0.95);
    expect(peak).toBeLessThanOrEqual(1.05);
    // Yükselirken adım büyüklüğü azalır, düşerken artar
    const riseFirst = ys[1]! - ys[0]!;
    const riseNearPeak = ys[peakIdx]! - ys[peakIdx - 1]!;
    expect(riseNearPeak).toBeLessThan(riseFirst);
    const fallEarly = ys[peakIdx + 1]! - ys[peakIdx + 2]!;
    const fallLate = ys[ys.length - 3]! - ys[ys.length - 2]!;
    expect(fallLate).toBeGreaterThan(fallEarly);

    expect(state.grounded).toBe(true);
    expect(state.position.y).toBe(0);
    expect(landedDrop).toBeCloseTo(peak, 6);
    expect(isAudibleLanding(landedDrop)).toBe(true);
  });

  it('ignores a jump request while airborne and does not re-jump without a new request', () => {
    let state = stepPlayerMotion(createPlayerMotionState({ x: -14, y: 0, z: -8 }), { ...IDLE, jump: true }, H).state;
    const airborne = stepPlayerMotion(state, { ...IDLE, jump: true }, H);
    expect(airborne.jumped).toBe(false);
    state = runFor(airborne.state, IDLE, 1).state;
    expect(state.grounded).toBe(true);
    expect(state.position.y).toBe(0);
  });
});

describe('stepPlayerMotion — air momentum and control (spec 0004 AC-3)', () => {
  it('air control changes horizontal speed by 15 % ± 3 % of the ground change in the same time', () => {
    const t = 0.025; // 3 alt adım; yerdeki hız sınıra (~0,0325 s) ulaşmadan ölçülür
    const ground = stepPlayerMotion(createPlayerMotionState({ x: -14, y: 0, z: -8 }), FORWARD, t).state;
    const air = stepPlayerMotion(createPlayerMotionState({ x: -14, y: 5, z: -8 }), FORWARD, t).state;
    expect(ground.grounded).toBe(true);
    expect(air.grounded).toBe(false);
    const dvGround = horizontalSpeed(ground);
    const dvAir = horizontalSpeed(air);
    expect(dvGround).toBeLessThan(PLAYER_MOVE_SPEED);
    expect(dvAir / dvGround).toBeGreaterThanOrEqual(0.12);
    expect(dvAir / dvGround).toBeLessThanOrEqual(0.18);
  });

  it('keeps the take-off horizontal velocity in the air when keys are released (± 1e-9) and Shift does not slow it', () => {
    let state = runFor(createPlayerMotionState({ x: -14, y: 0, z: -8 }), FORWARD, 0.2).state;
    state = stepPlayerMotion(state, { ...FORWARD, jump: true }, H).state;
    expect(state.grounded).toBe(false);
    const takeoffVx = state.vx;
    const takeoffVz = state.vz;
    expect(Math.hypot(takeoffVx, takeoffVz)).toBeCloseTo(PLAYER_MOVE_SPEED, 9);

    let steps = 0;
    while (!state.grounded && steps < 200) {
      const input = steps % 2 === 0 ? IDLE : { ...IDLE, quietWalk: true };
      state = stepPlayerMotion(state, input, H).state;
      if (!state.grounded) {
        expect(Math.abs(state.vx - takeoffVx)).toBeLessThanOrEqual(1e-9);
        expect(Math.abs(state.vz - takeoffVz)).toBeLessThanOrEqual(1e-9);
      }
      steps += 1;
    }
    expect(state.grounded).toBe(true);

    // Havada Shift + ileri: hız düşmez
    let air = stepPlayerMotion(
      runFor(createPlayerMotionState({ x: -14, y: 0, z: -8 }), FORWARD, 0.2).state,
      { ...FORWARD, jump: true },
      H,
    ).state;
    air = runFor(air, { ...FORWARD, quietWalk: true }, 0.2).state;
    expect(air.grounded).toBe(false);
    expect(horizontalSpeed(air)).toBeCloseTo(PLAYER_MOVE_SPEED, 9);
  });

  it('applies wall collision in the air', () => {
    const backward: PlayerMotionInput = { moveForward: -1, moveRight: 0, yawRad: RED_YAW };
    let state = runFor(createPlayerMotionState({ x: -16.5, y: 0, z: -8 }), backward, 0.05).state;
    state = stepPlayerMotion(state, { ...backward, jump: true }, H).state;
    for (let i = 0; i < 80; i += 1) {
      state = stepPlayerMotion(state, backward, H).state;
      expect(state.position.x).toBeGreaterThanOrEqual(-(ARENA_HALF_WIDTH - PLAYER_RADIUS) - 1e-9);
    }
  });
});

describe('stepPlayerMotion — low crates and covers (spec 0004 AC-4)', () => {
  const crates = ARENA_OBSTACLES.filter((b) => b.standable);
  const covers = ARENA_OBSTACLES.filter((b) => !b.standable);

  it('has low standable crates of 0,9–1,0 m; all covers stay walls', () => {
    expect(crates.length).toBeGreaterThanOrEqual(3);
    for (const box of crates) {
      const top = box.center.y + box.size.y / 2;
      expect(top).toBeGreaterThanOrEqual(0.9);
      expect(top).toBeLessThanOrEqual(1.0);
      expect(box.center.y - box.size.y / 2).toBe(0);
    }
    for (const box of covers) {
      expect(box.center.y + box.size.y / 2).toBeGreaterThanOrEqual(1.8);
    }
  });

  it.each(crates.map((c) => [c.id, c] as const))('reaches the top of %s with a single forward jump from the ground', (_id, box) => {
    const startX = box.center.x - box.size.x / 2 - PLAYER_RADIUS - 0.3;
    let state = createPlayerMotionState({ x: startX, y: 0, z: box.center.z });
    state = stepPlayerMotion(state, { ...FORWARD, jump: true }, H).state;
    let landed = false;
    for (let i = 0; i < 120 && !landed; i += 1) {
      const res = stepPlayerMotion(state, FORWARD, H);
      state = res.state;
      landed = res.landedDropM !== null;
    }
    state = runFor(state, IDLE, 0.3).state;
    expect(state.grounded).toBe(true);
    expect(state.position.y).toBeCloseTo(0.9, 9);
    // Oyuncu kasanın x/z tabanının içinde durmalı (kenara sürtünerek dışarıda değil)
    expect(Math.abs(state.position.x - box.center.x)).toBeLessThanOrEqual(box.size.x / 2);
    expect(Math.abs(state.position.z - box.center.z)).toBeLessThanOrEqual(box.size.z / 2);
    expect(supportHeightAt(state.position.x, state.position.z, state.position.y)).toBeCloseTo(0.9, 9);
  });

  it('cannot walk into a crate from the ground; walking off its edge falls with gravity (audible landing)', () => {
    const box = crates[0]!;
    // Yerden yürüyerek kasaya giremez
    const startX = box.center.x - box.size.x / 2 - PLAYER_RADIUS - 1;
    const walked = runFor(createPlayerMotionState({ x: startX, y: 0, z: box.center.z }), FORWARD, 1).state;
    expect(walked.position.y).toBe(0);
    expect(walked.position.x).toBeLessThanOrEqual(box.center.x - box.size.x / 2 - PLAYER_RADIUS + 1e-6);

    // Kasa üstünden kenara yürüyüp düşme
    let state = createPlayerMotionState({ x: box.center.x, y: 0.9, z: box.center.z });
    expect(state.grounded).toBe(true);
    const drops: number[] = [];
    let sawFalling = false;
    for (let i = 0; i < 240; i += 1) {
      const res = stepPlayerMotion(state, FORWARD, H);
      state = res.state;
      if (!state.grounded && state.vy < 0) sawFalling = true;
      if (res.landedDropM !== null) drops.push(res.landedDropM);
    }
    expect(sawFalling).toBe(true);
    expect(state.position.y).toBe(0);
    expect(drops).toHaveLength(1);
    expect(drops[0]!).toBeCloseTo(0.9, 6);
    expect(isAudibleLanding(drops[0]!)).toBe(true);
  });

  it('never lets a player stand on a cover, even above its top (covers are walls at any height)', () => {
    for (const cover of covers) {
      const top = cover.center.y + cover.size.y / 2;
      // Siper üstünün üzerinde, siperin hemen yanında, siper yönünde hareket eden havadaki oyuncu
      let state = createPlayerMotionState({
        x: cover.center.x - cover.size.x / 2 - PLAYER_RADIUS - 0.05,
        y: top + 0.2,
        z: cover.center.z,
      });
      state = { ...state, vx: PLAYER_MOVE_SPEED, vz: 0 };
      for (let i = 0; i < 120; i += 1) {
        state = stepPlayerMotion(state, FORWARD, H).state;
        expect(state.position.x).toBeLessThanOrEqual(cover.center.x - cover.size.x / 2 - PLAYER_RADIUS + 1e-6);
      }
      expect(state.position.y).toBe(0);
    }
  });

  it('keeps crates >= 3 m from covers and from every spawn point (spawn safety)', () => {
    const distToBox = (x: number, z: number, b: ArenaBox) => {
      const dx = Math.max(b.center.x - b.size.x / 2 - x, 0, x - (b.center.x + b.size.x / 2));
      const dz = Math.max(b.center.z - b.size.z / 2 - z, 0, z - (b.center.z + b.size.z / 2));
      return Math.hypot(dx, dz);
    };
    for (const c of crates) {
      for (const team of ['red', 'blue'] as const) {
        for (const spawn of TEAM_SPAWN_POINTS[team]) {
          expect(distToBox(spawn.x, spawn.z, c)).toBeGreaterThanOrEqual(3);
          expect(createPlayerMotionState(spawn).position).toEqual(spawn);
        }
      }
      for (const cover of covers) {
        const gapX = Math.max(
          0,
          Math.abs(c.center.x - cover.center.x) - (c.size.x + cover.size.x) / 2,
        );
        const gapZ = Math.max(
          0,
          Math.abs(c.center.z - cover.center.z) - (c.size.z + cover.size.z) / 2,
        );
        expect(Math.hypot(gapX, gapZ)).toBeGreaterThanOrEqual(3 - 1e-9);
      }
    }
  });
});

describe('stepPlayerMotion — landing sound threshold (spec 0004 AC-6)', () => {
  function dropFrom(height: number): number | null {
    let state = createPlayerMotionState({ x: -14, y: height, z: -8 });
    expect(state.grounded).toBe(false);
    for (let i = 0; i < 240; i += 1) {
      const res = stepPlayerMotion(state, IDLE, H);
      state = res.state;
      if (res.landedDropM !== null) return res.landedDropM;
    }
    return null;
  }

  it('is silent below 0,3 m and audible from 0,3 m (isAudibleLanding and real falls)', () => {
    expect(isAudibleLanding(0.29)).toBe(false);
    expect(isAudibleLanding(0.3)).toBe(true);
    expect(isAudibleLanding(null)).toBe(false);

    const low = dropFrom(0.25);
    expect(low).toBeCloseTo(0.25, 6);
    expect(isAudibleLanding(low)).toBe(false);

    const high = dropFrom(0.35);
    expect(high).toBeCloseTo(0.35, 6);
    expect(isAudibleLanding(high)).toBe(true);
  });
});

describe('stepPlayerMotion — quiet walk and footsteps (spec 0004 AC-7)', () => {
  it('walks at 3,25 m/s with Shift and 6,5 m/s without; Shift produces no footsteps', () => {
    const quiet = runFor(createPlayerMotionState({ x: -14, y: 0, z: -8 }), { ...FORWARD, quietWalk: true }, 2);
    expect(horizontalSpeed(quiet.state)).toBeCloseTo(QUIET_WALK_SPEED, 9);
    expect(QUIET_WALK_SPEED).toBe(3.25);
    expect(quiet.footsteps).toBe(0);

    const normal = runFor(createPlayerMotionState({ x: -14, y: 0, z: -8 }), FORWARD, 1);
    expect(horizontalSpeed(normal.state)).toBeCloseTo(6.5, 9);
    expect(normal.footsteps).toBeGreaterThanOrEqual(2);
  });
});

describe('stepPlayerMotion — fixed substeps (30 Hz server == 120 Hz client)', () => {
  it('produces the same trajectory at 30 Hz and 120 Hz call rates', () => {
    const start = createPlayerMotionState({ x: -14, y: 0, z: -3 });
    const input: PlayerMotionInput = { moveForward: 1, moveRight: 0.4, yawRad: RED_YAW + 0.3 };
    let server = stepPlayerMotion(start, { ...input, jump: true }, 1 / 30).state;
    let client = start;
    for (let i = 0; i < 4; i += 1) {
      client = stepPlayerMotion(client, { ...input, jump: i === 0 }, 1 / 120).state;
    }
    for (let tick = 0; tick < 45; tick += 1) {
      server = stepPlayerMotion(server, input, 1 / 30).state;
      for (let i = 0; i < 4; i += 1) client = stepPlayerMotion(client, input, 1 / 120).state;
      expect(client.position.x).toBeCloseTo(server.position.x, 9);
      expect(client.position.y).toBeCloseTo(server.position.y, 9);
      expect(client.position.z).toBeCloseTo(server.position.z, 9);
      expect(client.grounded).toBe(server.grounded);
    }
  });
});

describe('castCombatRay — airborne heights (spec 0004 AC-5)', () => {
  it('hits from a 3,55 m eye height aiming slightly up, and hits a head at 3,6 m from the ground', () => {
    const highOrigin = { x: -10, y: 3.55, z: -8 };
    const upDir = aimDirectionFromAngles(RED_YAW, 0.02);
    const hitHigh = castCombatRay(
      highOrigin,
      upDir,
      [{ id: 'enemy', team: 'blue', alive: true, position: { x: -5, y: 2, z: -8 } }],
      'shooter',
    );
    expect(hitHigh?.targetId).toBe('enemy');

    // Kasadan zıplayan hedef: ayak 1,8 m -> isabet kutusu 1,8–3,64 m; yerden yukarı nişanla 3,6 m'ye
    const groundOrigin = { x: -10, y: PLAYER_EYE_HEIGHT, z: -8 };
    const targetX = -2;
    const pitch = Math.atan2(3.6 - PLAYER_EYE_HEIGHT, targetX - groundOrigin.x);
    const hitHead = castCombatRay(
      groundOrigin,
      aimDirectionFromAngles(RED_YAW, pitch),
      [{ id: 'enemy', team: 'blue', alive: true, position: { x: targetX, y: 1.8, z: -8 } }],
      'shooter',
    );
    expect(hitHead?.targetId).toBe('enemy');
  });
});
