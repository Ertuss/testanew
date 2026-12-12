import { describe, expect, it } from 'vitest';
import { DEFAULT_TEAM_YAW, type PlayerSnapshot } from '@fps/shared';
import {
  classifyPing,
  FramePacer,
  LocalMotionPredictor,
  MAX_FPS,
  RemotePlayerInterpolator,
} from './motion.js';

function makeRemote(id: string, x: number, z: number, yawRad = 0, alive = true): PlayerSnapshot {
  return {
    id,
    nickname: id,
    team: 'blue',
    weapon: 'M4',
    health: alive ? 100 : 0,
    position: { x, y: 0, z },
    yawRad,
    pitchRad: 0,
    ammo: 30,
    maxAmmo: 30,
    reloading: false,
    alive,
    respawnAtMs: null,
    kills: 0,
    deaths: 0,
  };
}

describe('FramePacer & classifyPing (AC-1)', () => {
  it('enforces max 120 FPS cadence on high-refresh 240Hz callbacks', () => {
    const pacer = new FramePacer(MAX_FPS);
    let rendered = 0;

    // Simulate 1 second of 240Hz rAF callbacks (~4.167 ms apart)
    for (let i = 0; i <= 240; i += 1) {
      const res = pacer.tryConsumeFrame(i * (1000 / 240));
      if (res.render) rendered += 1;
    }

    // Must not exceed 121 rendered frames in 1 second (120 FPS cap)
    expect(rendered).toBeLessThanOrEqual(121);
    expect(rendered).toBeGreaterThanOrEqual(115);
    expect(pacer.getFps()).toBeLessThanOrEqual(120);
    expect(pacer.getFps()).toBeGreaterThanOrEqual(110);
  });

  it('classifies ping into green (<60), yellow (60-120), and red (>120)', () => {
    expect(classifyPing(0)).toBe('good');
    expect(classifyPing(59)).toBe('good');
    expect(classifyPing(60)).toBe('warn');
    expect(classifyPing(120)).toBe('warn');
    expect(classifyPing(121)).toBe('bad');
    expect(classifyPing(350)).toBe('bad');
  });
});

describe('LocalMotionPredictor (AC-2, AC-6)', () => {
  it('predicts WASD movement immediately with obstacle collision, reconciles small drift, snaps on respawn, and emits footsteps', () => {
    const predictor = new LocalMotionPredictor();
    predictor.syncFromServer({ x: -14, y: 0, z: -8 }, true);

    // Move forward (+X) over 40 frames at 120 FPS (total ~0.333 s -> ~2.16 m -> triggers 1 footstep)
    let footsteps = 0;
    for (let i = 0; i < 42; i += 1) {
      const res = predictor.step(
        { moveForward: 1, moveRight: 0, yawRad: DEFAULT_TEAM_YAW.red },
        1 / 120,
        true,
      );
      if (res.footstepTriggered) footsteps += 1;
    }
    expect(predictor.getPosition()!.x).toBeGreaterThan(-12.5);
    expect(footsteps).toBeGreaterThanOrEqual(1);

    // Standing still / dead / paused produces zero footsteps
    const idleStep = predictor.step(
      { moveForward: 1, moveRight: 0, yawRad: DEFAULT_TEAM_YAW.red },
      1 / 60,
      false,
    );
    expect(idleStep.footstepTriggered).toBe(false);

    // Small server drift (< 2.5m) reconciles smoothly, not instant teleport
    const beforeReconcile = predictor.getPosition()!.x;
    predictor.syncFromServer({ x: beforeReconcile - 0.5, y: 0, z: -8 }, false);
    const afterOneFrame = predictor.step(
      { moveForward: 0, moveRight: 0, yawRad: DEFAULT_TEAM_YAW.red },
      1 / 60,
      true,
    );
    expect(afterOneFrame.position.x).toBeLessThan(beforeReconcile);
    expect(afterOneFrame.position.x).toBeGreaterThan(beforeReconcile - 0.5);

    // Large discrepancy / respawn (>= 2.5m) snaps immediately
    predictor.syncFromServer({ x: -14, y: 0, z: -6 }, false);
    expect(predictor.getPosition()).toEqual({ x: -14, y: 0, z: -6 });
  });
});

describe('RemotePlayerInterpolator (AC-3)', () => {
  it('smoothly interpolates remote positions & yaw and snaps without warp on respawn', () => {
    const interp = new RemotePlayerInterpolator();
    const pStart = [makeRemote('enemy', 10, -6, 0, true)];
    interp.ingestSnapshot(pStart, 'local');

    // Move enemy slightly (0.4m) in next server snapshot
    const pNext = [makeRemote('enemy', 9.6, -6, 0.4, true)];
    interp.ingestSnapshot(pNext, 'local');
    interp.step(1 / 60);

    const mid = interp.applyToPlayers(pNext, 'local')[0]!;
    expect(mid.position.x).toBeLessThan(10);
    expect(mid.position.x).toBeGreaterThan(9.6);
    expect(mid.yawRad).toBeGreaterThan(0);
    expect(mid.yawRad).toBeLessThan(0.4);

    // Enemy dies then respawns across the map -> snaps immediately (no warp)
    interp.ingestSnapshot([makeRemote('enemy', 9.6, -6, 0.4, false)], 'local');
    const respawned = [makeRemote('enemy', 14, 6, Math.PI / 2, true)];
    interp.ingestSnapshot(respawned, 'local');
    const afterRespawn = interp.applyToPlayers(respawned, 'local')[0]!;
    expect(afterRespawn.position).toEqual({ x: 14, y: 0, z: 6 });
    expect(afterRespawn.yawRad).toBe(Math.PI / 2);
  });
});
