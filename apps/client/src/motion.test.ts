import { describe, expect, it } from 'vitest';
import {
  ARENA_HALF_WIDTH,
  DEFAULT_TEAM_YAW,
  PLAYER_RADIUS,
  resolveMovement,
  type PlayerSnapshot,
  type Vec3,
} from '@fps/shared';
import {
  canLocalPlayerMove,
  classifyPing,
  FramePacer,
  LocalMotionPredictor,
  MAX_FPS,
  RemotePlayerInterpolator,
  selectRenderFrame,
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

  it.each([
    [60, 58, 61],
    [120, 115, 121],
    [144, 110, 121],
    [165, 110, 121],
  ])('renders %i Hz rAF callbacks near min(refresh, 120) FPS without halving (M-1)', (hz, min, max) => {
    const pacer = new FramePacer(MAX_FPS);
    let rendered = 0;
    for (let i = 0; i <= hz; i += 1) {
      if (pacer.tryConsumeFrame(i * (1000 / hz)).render) rendered += 1;
    }
    expect(rendered).toBeGreaterThanOrEqual(min);
    expect(rendered).toBeLessThanOrEqual(max);
    expect(pacer.getFps()).toBeLessThanOrEqual(MAX_FPS);
  });

  it('tolerates rAF timestamp jitter on a 120 Hz display without dropping to 60 FPS (M-1)', () => {
    const pacer = new FramePacer(MAX_FPS);
    let rendered = 0;
    let t = 0;
    for (let i = 0; i <= 120; i += 1) {
      // 120 Hz aralığı etrafında ±0,3 ms titreme
      t += 1000 / 120 + (i % 2 === 0 ? -0.3 : 0.3);
      if (pacer.tryConsumeFrame(t).render) rendered += 1;
    }
    expect(rendered).toBeGreaterThanOrEqual(115);
    expect(rendered).toBeLessThanOrEqual(122);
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
  it('predicts WASD movement immediately, reconciles small drift, snaps on respawn, and emits footsteps', () => {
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

describe('RemotePlayerInterpolator distance snap (VERIFY L-2, AC-3)', () => {
  it('snaps a living remote player instantly on a >= 3 m jump (match reset) but glides below the threshold', () => {
    const interpolator = new RemotePlayerInterpolator();
    interpolator.ingestSnapshot([makeRemote('enemy', 0, 0)], 'self');

    // Maç sıfırlama: oyuncu ölmeden doğma noktasına ışınlanır (canlı -> canlı, 12 m)
    interpolator.ingestSnapshot([makeRemote('enemy', 12, 0, 0.5)], 'self');
    const snapped = interpolator.applyToPlayers([makeRemote('enemy', 12, 0, 0.5)], 'self')[0]!;
    expect(snapped.position.x).toBe(12);
    expect(snapped.yawRad).toBe(0.5);

    // Eşiğin hemen altı (2,9 m): anında atlamaz, kareler boyunca yumuşakça yaklaşır
    interpolator.ingestSnapshot([makeRemote('enemy', 14.9, 0, 0.5)], 'self');
    const beforeStep = interpolator.applyToPlayers([makeRemote('enemy', 14.9, 0, 0.5)], 'self')[0]!;
    expect(beforeStep.position.x).toBe(12);
    interpolator.step(1 / 120);
    const afterStep = interpolator.applyToPlayers([makeRemote('enemy', 14.9, 0, 0.5)], 'self')[0]!;
    expect(afterStep.position.x).toBeGreaterThan(12);
    expect(afterStep.position.x).toBeLessThan(14.9);
  });
});

describe('LocalMotionPredictor shared collision (VERIFY L-3, AC-2)', () => {
  it('stops predicted movement at the arena wall exactly as the shared resolveMovement does', () => {
    const predictor = new LocalMotionPredictor();
    const start: Vec3 = { x: -16, y: 0, z: -8 };
    predictor.syncFromServer(start, true);
    const input = { moveForward: -1, moveRight: 0, yawRad: DEFAULT_TEAM_YAW.red };

    // 1 saniye geri yürü: çarpışma olmasa ~6,5 m (x ~ -22,5) giderdi
    let reference = start;
    for (let i = 0; i < 120; i += 1) {
      predictor.step(input, 1 / 120, true);
      reference = resolveMovement(reference, input, 1 / 120);
    }
    const pos = predictor.getPosition()!;
    expect(pos.x).toBeCloseTo(-(ARENA_HALF_WIDTH - PLAYER_RADIUS), 6);
    expect(pos).toEqual(reference);
  });
});

describe('selectRenderFrame (H-1: rAF kapalı statik mod)', () => {
  it('draws raw server positions when the frame loop is off, so small server moves are never frozen', () => {
    const predictor = new LocalMotionPredictor();
    const interpolator = new RemotePlayerInterpolator();
    const self0 = makeRemote('self', -14, -6);
    const enemy0 = makeRemote('enemy', 10, 4, 0);
    predictor.syncFromServer(self0.position, true);
    interpolator.ingestSnapshot([self0, enemy0], 'self');

    // Sunucu küçük adımlarla ilerler (< 2,5 m / < 3 m eşik); döngü kapalıyken step() hiç çağrılmaz
    const self1 = makeRemote('self', -13.4, -6);
    const enemy1 = makeRemote('enemy', 9.5, 4, 0.8);
    predictor.syncFromServer(self1.position, false);
    interpolator.ingestSnapshot([self1, enemy1], 'self');

    const staticFrame = selectRenderFrame([self1, enemy1], 'self', false, predictor, interpolator);
    expect(staticFrame.predictedPosition).toBeNull();
    const staticEnemy = staticFrame.players.find((p) => p.id === 'enemy');
    expect(staticEnemy?.position.x).toBeCloseTo(9.5, 6);
    expect(staticEnemy?.yawRad).toBeCloseTo(0.8, 6);
    expect(staticFrame.players.find((p) => p.id === 'self')?.position.x).toBeCloseTo(-13.4, 6);

    // Döngü açıkken öngörülmüş/enterpole edilmiş konumlar kullanılır
    const loopFrame = selectRenderFrame([self1, enemy1], 'self', true, predictor, interpolator);
    expect(loopFrame.predictedPosition).toEqual(predictor.getPosition());
    expect(loopFrame.players.find((p) => p.id === 'enemy')?.position.x).toBeCloseTo(10, 6);
  });

  it('gives no predicted camera position for a dead local player while the loop runs', () => {
    const predictor = new LocalMotionPredictor();
    const interpolator = new RemotePlayerInterpolator();
    const deadSelf = makeRemote('self', 0, 0, 0, false);
    predictor.syncFromServer(deadSelf.position, true);
    const frame = selectRenderFrame([deadSelf], 'self', true, predictor, interpolator);
    expect(frame.predictedPosition).toBeNull();
  });
});

describe('canLocalPlayerMove (L-3, AC-6)', () => {
  it('allows movement and footsteps only when pointer-locked, alive and the match is active', () => {
    expect(canLocalPlayerMove(true, true, 'active')).toBe(true);
    // paused (imleç kilidi yok)
    expect(canLocalPlayerMove(false, true, 'active')).toBe(false);
    // ölü
    expect(canLocalPlayerMove(true, false, 'active')).toBe(false);
    // match_end
    expect(canLocalPlayerMove(true, true, 'match_end')).toBe(false);
    // oda yok
    expect(canLocalPlayerMove(true, true, null)).toBe(false);
  });

  it('emits no footstep when the derived canMove is false even with movement input', () => {
    const predictor = new LocalMotionPredictor();
    predictor.syncFromServer({ x: 0, y: 0, z: 0 }, true);
    const canMove = canLocalPlayerMove(true, true, 'match_end');
    let footsteps = 0;
    for (let i = 0; i < 240; i += 1) {
      if (predictor.step({ moveForward: 1, moveRight: 0, yawRad: 0 }, 1 / 120, canMove).footstepTriggered) {
        footsteps += 1;
      }
    }
    expect(footsteps).toBe(0);
    expect(predictor.getPosition()).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe('LocalMotionPredictor jump, crates and quiet walk (spec 0004)', () => {
  const H = 1 / 120;
  const IDLE = { moveForward: 0, moveRight: 0, yawRad: DEFAULT_TEAM_YAW.red };
  const FORWARD = { moveForward: 1, moveRight: 0, yawRad: DEFAULT_TEAM_YAW.red };

  function runJump(feed?: (frame: number, p: LocalMotionPredictor) => void) {
    const predictor = new LocalMotionPredictor();
    predictor.syncFromServer({ x: -14, y: 0, z: -8 }, true);
    expect(predictor.tryJump()).toBe(true);
    const ys: number[] = [];
    const grounded: boolean[] = [];
    let landedFrame = -1;
    for (let i = 0; i < 120; i += 1) {
      feed?.(i, predictor);
      const res = predictor.step(IDLE, H, true);
      ys.push(res.position.y);
      grounded.push(predictor.isGrounded());
      if (res.landed && landedFrame < 0) landedFrame = i;
    }
    return { ys, grounded, landedFrame, predictor };
  }

  it('rises on the very first frame (no server wait), peaks at 1,0 ± 0,05 m and reports one audible landing', () => {
    const { ys, landedFrame, predictor } = runJump();
    expect(ys[0]!).toBeGreaterThan(0);
    const peak = Math.max(...ys);
    expect(peak).toBeGreaterThanOrEqual(0.95);
    expect(peak).toBeLessThanOrEqual(1.05);
    expect(landedFrame).toBeGreaterThan(0);
    expect(ys[ys.length - 1]).toBe(0);
    expect(predictor.isGrounded()).toBe(true);
  });

  it('keeps the local arc (peak >= 0,95 m) and landing time with 100 ms delayed server snapshots', () => {
    const reference = runJump();
    // Sunucu yörüngesi yereldekinin 100 ms gerisinde, paketler de 100 ms (ve kötü ağda 200 ms)
    // gecikmeli: t anında t-200 ms / t-300 ms sunucu durumu görülür
    for (const lagFrames of [24, 36]) {
      const delayed = runJump((frame, p) => {
        if (frame % 4 !== 0) return;
        const src = frame - lagFrames;
        const y = src < 0 ? 0 : reference.ys[src]!;
        const g = src < 0 ? true : reference.grounded[src]!;
        p.syncFromServer({ x: -14, y, z: -8 }, false, g);
      });
      expect(Math.max(...delayed.ys)).toBeGreaterThanOrEqual(0.95);
      expect(Math.abs(delayed.landedFrame - reference.landedFrame)).toBeLessThanOrEqual(1);
    }
  });

  it('accepts a jump only while grounded', () => {
    const predictor = new LocalMotionPredictor();
    expect(predictor.tryJump()).toBe(false); // henüz sunucu konumu yok
    predictor.syncFromServer({ x: -14, y: 0, z: -8 }, true);
    expect(predictor.tryJump()).toBe(true);
    predictor.step(IDLE, H, true);
    expect(predictor.tryJump()).toBe(false);
  });

  it('jumps onto a crate silently (small drop) and walking off its edge reports one landing', () => {
    // Batı kasası: x -10,8..-9,2, z 0,2..1,8
    const predictor = new LocalMotionPredictor();
    predictor.syncFromServer({ x: -11.55, y: 0, z: 1 }, true);
    expect(predictor.tryJump()).toBe(true);
    let landings = 0;
    for (let i = 0; i < 100 && !(predictor.isGrounded() && (predictor.getPosition()?.y ?? 0) > 0.5); i += 1) {
      if (predictor.step(FORWARD, H, true).landed) landings += 1;
    }
    for (let i = 0; i < 30; i += 1) predictor.step(IDLE, H, true);
    expect(predictor.getPosition()!.y).toBeCloseTo(0.9, 6);
    expect(landings).toBe(0);

    for (let i = 0; i < 90; i += 1) {
      if (predictor.step(FORWARD, H, true).landed) landings += 1;
    }
    expect(predictor.getPosition()!.y).toBe(0);
    expect(landings).toBe(1);
  });

  it('corrects the height when the server says it stands on a crate while the client stands on the floor', () => {
    const predictor = new LocalMotionPredictor();
    predictor.syncFromServer({ x: -11.25, y: 0, z: 1 }, true);
    predictor.syncFromServer({ x: -10, y: 0.9, z: 1 }, false, true);
    for (let i = 0; i < 60; i += 1) predictor.step(IDLE, H, true);
    expect(predictor.getPosition()!.y).toBeCloseTo(0.9, 6);
    expect(predictor.isGrounded()).toBe(true);
  });

  it('falls back to the ground while paused in mid-air (gravity continues without input)', () => {
    const predictor = new LocalMotionPredictor();
    predictor.syncFromServer({ x: -14, y: 0, z: -8 }, true);
    predictor.tryJump();
    for (let i = 0; i < 10; i += 1) predictor.step(IDLE, H, true);
    expect(predictor.getPosition()!.y).toBeGreaterThan(0.3);
    let landed = false;
    for (let i = 0; i < 120; i += 1) {
      if (predictor.step(FORWARD, H, false).landed) landed = true;
    }
    expect(predictor.getPosition()!.y).toBe(0);
    expect(landed).toBe(false); // paused dinleyici iniş sesi duymaz
  });

  it('makes no local footstep while quiet-walking with Shift', () => {
    const predictor = new LocalMotionPredictor();
    predictor.syncFromServer({ x: -14, y: 0, z: -8 }, true);
    let footsteps = 0;
    for (let i = 0; i < 240; i += 1) {
      if (predictor.step({ ...FORWARD, quietWalk: true }, H, true).footstepTriggered) footsteps += 1;
    }
    expect(footsteps).toBe(0);
    expect(predictor.getPosition()!.x).toBeCloseTo(-14 + 3.25 * 2, 0);
  });
});

describe('RemotePlayerInterpolator height (spec 0004 AC-5)', () => {
  it('interpolates a jumping remote player smoothly in y', () => {
    const interp = new RemotePlayerInterpolator();
    interp.ingestSnapshot([makeRemote('enemy', 10, -6)], 'local');
    const airborne = { ...makeRemote('enemy', 10, -6), position: { x: 10, y: 0.8, z: -6 } };
    interp.ingestSnapshot([airborne], 'local');
    interp.step(1 / 120);
    const mid = interp.applyToPlayers([airborne], 'local')[0]!;
    expect(mid.position.y).toBeGreaterThan(0);
    expect(mid.position.y).toBeLessThan(0.8);
    for (let i = 0; i < 120; i += 1) interp.step(1 / 120);
    expect(interp.applyToPlayers([airborne], 'local')[0]!.position.y).toBeCloseTo(0.8, 3);
  });
});
