import {
  createPlayerMotionState,
  isAudibleLanding,
  JUMP_SPEED_MPS,
  normalizeYaw,
  roundPosition,
  stepPlayerMotion,
  type MatchStatus,
  type PlayerMotionInput,
  type PlayerMotionState,
  type PlayerSnapshot,
  type Vec3,
} from '@fps/shared';

export { FOOTSTEP_STRIDE_M } from '@fps/shared';

export const MAX_FPS = 120;
export const MIN_FRAME_INTERVAL_MS = 1000 / MAX_FPS;
/** rAF zaman damgası titremesi için tolerans (ms). */
export const FRAME_JITTER_TOLERANCE_MS = 1;
export const RECONCILE_SNAP_DISTANCE_M = 2.5;
export const REMOTE_SNAP_DISTANCE_M = 3.0;
/** Dikey sapma bu değeri aşarsa (ışınlanma, maç sıfırlama) anında snap. */
export const RECONCILE_VERTICAL_SNAP_M = 1.5;
/** Her iki taraf da yerdeyken süren yükseklik uyuşmazlığı bu süreden sonra düzeltilir (s). */
export const VERTICAL_MISMATCH_SNAP_SEC = 0.25;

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
  /** Bu karede en az LANDING_SOUND_MIN_DROP_M düşüşten sonra inildi (AC-6). */
  readonly landed: boolean;
}

/**
 * Yerel oyuncu için istemci hareket öngörüsü (ortak `stepPlayerMotion` fiziği), yumuşak sunucu
 * mutabakatı, adım ve iniş olayları.
 *
 * - Yatay mutabakat: hareket ederken ya da havadayken gevşek eşik, dururken sıkı eşik.
 * - Dikey mutabakat yalnızca hem yerel hem sunucu yerdeyken (havadayken yok; gecikmeli
 *   paketler zıplama yayını bastırmaz); `|Δy| ≥ 1,5 m` anında snap.
 */
export class LocalMotionPredictor {
  private motion: PlayerMotionState = createPlayerMotionState({ x: 0, y: 0, z: 0 });
  private serverTarget: Vec3 | null = null;
  private serverGrounded = true;
  private verticalMismatchSec = 0;
  private initialized = false;

  getPosition(): Vec3 | null {
    return this.initialized ? roundPosition(this.motion.position) : null;
  }

  isGrounded(): boolean {
    return this.initialized && this.motion.grounded;
  }

  reset(): void {
    this.initialized = false;
    this.serverTarget = null;
    this.serverGrounded = true;
    this.verticalMismatchSec = 0;
  }

  syncFromServer(serverPosition: Vec3, forceSnap = false, serverGrounded = true): void {
    this.serverGrounded = serverGrounded;
    if (!this.initialized || forceSnap) {
      this.snapTo(serverPosition);
      this.initialized = true;
      return;
    }

    const drift = Math.hypot(
      serverPosition.x - this.motion.position.x,
      serverPosition.z - this.motion.position.z,
    );
    const verticalDrift = Math.abs(serverPosition.y - this.motion.position.y);
    if (drift >= RECONCILE_SNAP_DISTANCE_M || verticalDrift >= RECONCILE_VERTICAL_SNAP_M) {
      this.snapTo(serverPosition);
      return;
    }

    this.serverTarget = { ...serverPosition };
  }

  /**
   * Zıplama isteği: yalnızca yerel öngörücü yerdeyken kabul edilir ve aynı anda yerelde uygulanır
   * (havadaki basış sunucuya hiç gönderilmez — sunucu istemcinin yapmadığı zıplamayı yapmaz).
   */
  tryJump(): boolean {
    if (!this.initialized || !this.motion.grounded) return false;
    this.motion = {
      ...this.motion,
      vy: JUMP_SPEED_MPS,
      grounded: false,
      fallStartY: this.motion.position.y,
    };
    this.verticalMismatchSec = 0;
    return true;
  }

  step(input: PlayerMotionInput, dtSec: number, canMove: boolean): LocalStepResult {
    if (!this.initialized || !Number.isFinite(dtSec) || dtSec <= 0) {
      return { position: this.position(), footstepTriggered: false, landed: false };
    }

    // canMove=false (paused / ölü / match_end): girdi yok ama yer çekimi sürer (havada asılı kalmaz).
    // Yerde ve duran oyuncu için hiç adım atılmaz (konum olduğu gibi kalır).
    if (!canMove && this.motion.grounded && this.motion.vx === 0 && this.motion.vz === 0) {
      return { position: this.position(), footstepTriggered: false, landed: false };
    }
    const effectiveInput: PlayerMotionInput = canMove
      ? { ...input, jump: false }
      : { moveForward: 0, moveRight: 0, yawRad: input.yawRad };
    const res = stepPlayerMotion(this.motion, effectiveInput, dtSec);
    let motion = res.state;

    if (this.serverTarget) {
      const isMoving = input.moveForward !== 0 || input.moveRight !== 0 || !motion.grounded;
      let { x, y, z } = motion.position;
      const errX = this.serverTarget.x - x;
      const errZ = this.serverTarget.z - z;
      const errDist = Math.hypot(errX, errZ);
      const reconcileThreshold = isMoving && canMove ? 0.5 : 0.005;
      if (errDist > reconcileThreshold && errDist < RECONCILE_SNAP_DISTANCE_M) {
        const blend = Math.min(1, 1 - Math.exp(-(isMoving && canMove ? 4 : 12) * dtSec));
        x += errX * blend;
        z += errZ * blend;
      } else if (!isMoving && errDist <= 0.005) {
        x = this.serverTarget.x;
        z = this.serverTarget.z;
      }

      // Dikey: yalnızca iki taraf da yerdeyken; kısa geçişleri (kenardan düşme gecikmesi) yok saymak
      // için uyuşmazlık VERTICAL_MISMATCH_SNAP_SEC sürerse sunucu konumuna geçilir.
      const bothGrounded = motion.grounded && this.serverGrounded;
      if (bothGrounded && Math.abs(this.serverTarget.y - y) > 0.01) {
        this.verticalMismatchSec += dtSec;
        if (this.verticalMismatchSec >= VERTICAL_MISMATCH_SNAP_SEC) {
          x = this.serverTarget.x;
          y = this.serverTarget.y;
          z = this.serverTarget.z;
          this.verticalMismatchSec = 0;
          motion = { ...createPlayerMotionState({ x, y, z }) };
        }
      } else {
        this.verticalMismatchSec = 0;
      }

      motion = { ...motion, position: { x, y, z } };
      if (!isMoving && x === this.serverTarget.x && z === this.serverTarget.z && y === this.serverTarget.y) {
        this.serverTarget = null;
      }
    }

    this.motion = motion;
    return {
      position: this.position(),
      footstepTriggered: canMove && res.footsteps > 0,
      landed: canMove && isAudibleLanding(res.landedDropM),
    };
  }

  private position(): Vec3 {
    return roundPosition(this.motion.position);
  }

  private snapTo(serverPosition: Vec3): void {
    this.motion = createPlayerMotionState(serverPosition);
    if (!this.serverGrounded && serverPosition.y > 0) {
      this.motion = { ...this.motion, grounded: false, vy: 0, fallStartY: serverPosition.y };
    }
    this.serverTarget = null;
    this.verticalMismatchSec = 0;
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
        y: track.currentPos.y + (track.targetPos.y - track.currentPos.y) * alpha,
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
