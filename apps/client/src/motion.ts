import {
  normalizeYaw,
  type MatchStatus,
  resolveMovement,
  type MovementInput,
  type PlayerSnapshot,
  type Vec3,
} from '@fps/shared';

export const MAX_FPS = 120;
export const MIN_FRAME_INTERVAL_MS = 1000 / MAX_FPS;
/** rAF zaman damgası titremesi için tolerans (ms). */
export const FRAME_JITTER_TOLERANCE_MS = 1;
export const PING_GOOD_MAX_MS = 59;
export const PING_WARN_MAX_MS = 120;
export const FOOTSTEP_STRIDE_M = 2.15;
export const RECONCILE_SNAP_DISTANCE_M = 2.5;
export const REMOTE_SNAP_DISTANCE_M = 3.0;

export type PingQuality = 'good' | 'warn' | 'bad';

/**
 * Ping renk eşikleri: < 60 ms yeşil (good), 60–120 ms sarı (warn), > 120 ms kırmızı (bad).
 */
export function classifyPing(pingMs: number): PingQuality {
  if (!Number.isFinite(pingMs) || pingMs < 0) return 'bad';
  if (pingMs < 60) return 'good';
  if (pingMs <= 120) return 'warn';
  return 'bad';
}

export interface FrameStepResult {
  readonly render: boolean;
  readonly dtMs: number;
  readonly fps: number;
  readonly fpsChanged: boolean;
}

/**
 * Maksimum 120 FPS kare hızı sınırı uygular ve 500 ms pencerede FPS ölçer.
 */
export class FramePacer {
  /** Kare bütçesinin zamanlama noktası; kalan süre taşınır, `now`'a sıfırlanmaz. */
  private lastRenderMs: number | null = null;
  private lastFrameNowMs: number | null = null;
  private windowStartMs: number | null = null;
  private windowFrames = 0;
  private currentFps = 0;

  constructor(private readonly maxFps: number = MAX_FPS) {}

  getMinIntervalMs(): number {
    return 1000 / this.maxFps;
  }

  getFps(): number {
    return this.currentFps;
  }

  reset(): void {
    this.lastRenderMs = null;
    this.lastFrameNowMs = null;
    this.windowStartMs = null;
    this.windowFrames = 0;
    this.currentFps = 0;
  }

  tryConsumeFrame(nowMs: number): FrameStepResult {
    const minInterval = this.getMinIntervalMs();
    if (this.lastRenderMs === null || this.lastFrameNowMs === null) {
      this.lastRenderMs = nowMs;
      this.lastFrameNowMs = nowMs;
      this.windowStartMs = nowMs;
      this.windowFrames = 1;
      return { render: true, dtMs: minInterval, fps: this.currentFps, fpsChanged: false };
    }

    const sinceBudget = nowMs - this.lastRenderMs;
    if (sinceBudget + FRAME_JITTER_TOLERANCE_MS < minInterval) {
      return { render: false, dtMs: 0, fps: this.currentFps, fpsChanged: false };
    }

    const dtMs = Math.max(0, Math.min(nowMs - this.lastFrameNowMs, 100));
    this.lastFrameNowMs = nowMs;
    // Kalanı taşı: bütçe tam bir aralık ilerler; böylece 120'nin katı olmayan yenileme hızlarında
    // (144/165 Hz) kare hızı yarıya düşmez. Büyük boşlukta (sekme arka planda vb.) yeniden hizalanır.
    this.lastRenderMs += minInterval;
    if (nowMs - this.lastRenderMs > minInterval) {
      this.lastRenderMs = nowMs;
    }
    this.windowFrames += 1;

    let fpsChanged = false;
    if (this.windowStartMs === null) {
      this.windowStartMs = nowMs;
    } else {
      const windowElapsed = nowMs - this.windowStartMs;
      if (windowElapsed >= 500) {
        const measured = Math.min(
          this.maxFps,
          Math.max(1, Math.round((this.windowFrames * 1000) / windowElapsed)),
        );
        if (measured !== this.currentFps) {
          this.currentFps = measured;
          fpsChanged = true;
        }
        this.windowStartMs = nowMs;
        this.windowFrames = 0;
      }
    }

    return { render: true, dtMs, fps: this.currentFps, fpsChanged };
  }
}

export interface LocalStepResult {
  readonly position: Vec3;
  readonly footstepTriggered: boolean;
}

/**
 * Yerel oyuncu için istemci hareket öngörüsü, yumuşak sunucu mutabakatı ve adım mesafesi sayacı.
 */
export class LocalMotionPredictor {
  private position: Vec3 = { x: 0, y: 0, z: 0 };
  private serverTarget: Vec3 | null = null;
  private initialized = false;
  private strideAccumM = 0;

  getPosition(): Vec3 | null {
    return this.initialized ? this.position : null;
  }

  reset(): void {
    this.initialized = false;
    this.serverTarget = null;
    this.strideAccumM = 0;
  }

  syncFromServer(serverPosition: Vec3, forceSnap = false): void {
    if (!this.initialized || forceSnap) {
      this.position = { ...serverPosition };
      this.serverTarget = null;
      this.initialized = true;
      this.strideAccumM = 0;
      return;
    }

    const drift = Math.hypot(
      serverPosition.x - this.position.x,
      serverPosition.z - this.position.z,
    );
    if (drift >= RECONCILE_SNAP_DISTANCE_M) {
      this.position = { ...serverPosition };
      this.serverTarget = null;
      this.strideAccumM = 0;
      return;
    }

    this.serverTarget = { ...serverPosition };
  }

  step(input: MovementInput, dtSec: number, canMove: boolean): LocalStepResult {
    if (!this.initialized) {
      return { position: this.position, footstepTriggered: false };
    }

    if (!canMove || dtSec <= 0) {
      this.strideAccumM = 0;
      return { position: this.position, footstepTriggered: false };
    }

    const prev = this.position;
    let next = resolveMovement(prev, input, dtSec);
    const movedM = Math.hypot(next.x - prev.x, next.z - prev.z);
    const isMoving = input.moveForward !== 0 || input.moveRight !== 0;

    // Küçük sunucu sapmalarını yumuşakça gider (aktif harekette normal ~1-2 tick ağ gecikmesinde geri çekme yapma)
    if (this.serverTarget) {
      const errX = this.serverTarget.x - next.x;
      const errZ = this.serverTarget.z - next.z;
      const errDist = Math.hypot(errX, errZ);
      const reconcileThreshold = isMoving ? 0.5 : 0.005;
      if (errDist > reconcileThreshold && errDist < RECONCILE_SNAP_DISTANCE_M) {
        const blend = Math.min(1, 1 - Math.exp(-(isMoving ? 4 : 12) * dtSec));
        next = {
          x: next.x + errX * blend,
          y: 0,
          z: next.z + errZ * blend,
        };
      } else if (!isMoving && errDist <= 0.005) {
        next = { ...this.serverTarget };
        this.serverTarget = null;
      }
    }

    this.position = next;

    let footstepTriggered = false;
    if (movedM > 0.001) {
      this.strideAccumM += movedM;
      if (this.strideAccumM >= FOOTSTEP_STRIDE_M) {
        this.strideAccumM -= FOOTSTEP_STRIDE_M;
        footstepTriggered = true;
      }
    } else {
      this.strideAccumM = 0;
    }

    return { position: this.position, footstepTriggered };
  }
}

/**
 * Yerel hareket ve adım sesi yalnızca kilitli imleç, canlı oyuncu ve aktif maçta mümkündür
 * (`paused`, ölü veya `match_end` iken yürüme/adım sesi yok — AC-6).
 */
export function canLocalPlayerMove(
  pointerLocked: boolean,
  selfAlive: boolean,
  matchStatus: MatchStatus | null,
): boolean {
  return pointerLocked && selfAlive && matchStatus === 'active';
}

export interface RenderFrameSelection {
  readonly players: readonly PlayerSnapshot[];
  readonly predictedPosition: Vec3 | null;
}

/**
 * Çizilecek oyuncu konumlarını seçer. Öngörü ve enterpolasyon yalnızca kare döngüsünde
 * ilerlediğinden, döngü kapalıyken (`testMode` / `prefers-reduced-motion`) ham sunucu durumu çizilir.
 */
export function selectRenderFrame(
  players: readonly PlayerSnapshot[],
  localPlayerId: string,
  loopRunning: boolean,
  localPredictor: LocalMotionPredictor,
  remoteInterpolator: RemotePlayerInterpolator,
): RenderFrameSelection {
  if (!loopRunning) {
    return { players, predictedPosition: null };
  }
  const self = players.find((p) => p.id === localPlayerId) ?? null;
  return {
    players: remoteInterpolator.applyToPlayers(players, localPlayerId),
    predictedPosition: self?.alive ? localPredictor.getPosition() : null,
  };
}

interface RemoteTrack {
  currentPos: Vec3;
  targetPos: Vec3;
  currentYaw: number;
  targetYaw: number;
  alive: boolean;
}

/**
 * Diğer oyuncuların 30 Hz konum ve bakış açılarını yumuşakça enterpole eder;
 * respawn/büyük sıçramada harita boyunca kayma (warp) yapmaz.
 */
export class RemotePlayerInterpolator {
  private readonly tracks = new Map<string, RemoteTrack>();

  reset(): void {
    this.tracks.clear();
  }

  ingestSnapshot(players: readonly PlayerSnapshot[], localPlayerId: string | null): void {
    const activeIds = new Set<string>();

    for (const player of players) {
      if (player.id === localPlayerId) continue;
      activeIds.add(player.id);

      const existing = this.tracks.get(player.id);
      if (!existing) {
        this.tracks.set(player.id, {
          currentPos: { ...player.position },
          targetPos: { ...player.position },
          currentYaw: player.yawRad,
          targetYaw: player.yawRad,
          alive: player.alive,
        });
        continue;
      }

      const jumpDist = Math.hypot(
        player.position.x - existing.currentPos.x,
        player.position.z - existing.currentPos.z,
      );
      const justRespawned = !existing.alive && player.alive;

      if (justRespawned || jumpDist >= REMOTE_SNAP_DISTANCE_M) {
        existing.currentPos = { ...player.position };
        existing.targetPos = { ...player.position };
        existing.currentYaw = player.yawRad;
        existing.targetYaw = player.yawRad;
      } else {
        existing.targetPos = { ...player.position };
        existing.targetYaw = player.yawRad;
      }
      existing.alive = player.alive;
    }

    for (const id of this.tracks.keys()) {
      if (!activeIds.has(id)) {
        this.tracks.delete(id);
      }
    }
  }

  step(dtSec: number): void {
    if (dtSec <= 0) return;
    const alpha = Math.min(1, 1 - Math.exp(-16 * dtSec));

    for (const track of this.tracks.values()) {
      track.currentPos = {
        x: track.currentPos.x + (track.targetPos.x - track.currentPos.x) * alpha,
        y: 0,
        z: track.currentPos.z + (track.targetPos.z - track.currentPos.z) * alpha,
      };
      const yawDelta = normalizeYaw(track.targetYaw - track.currentYaw);
      track.currentYaw = normalizeYaw(track.currentYaw + yawDelta * alpha);
    }
  }

  applyToPlayers(
    players: readonly PlayerSnapshot[],
    localPlayerId: string | null,
  ): readonly PlayerSnapshot[] {
    return players.map((p) => {
      if (p.id === localPlayerId) return p;
      const track = this.tracks.get(p.id);
      if (!track) return p;
      return {
        ...p,
        position: track.currentPos,
        yawRad: track.currentYaw,
      };
    });
  }
}
