import { DEFAULT_TEAM_YAW, type PlayerSnapshot, type RoomSnapshot } from '@fps/shared';

/**
 * Spec 0005 AC-10: `?perfScene=1` ölçüm sahnesi. Sunucu olmadan 10 sahte uzak oyuncu (iki takım)
 * arenada daire yörüngelerinde koşar / yürür / durur; izleyici kırmızı doğma noktasından bakar.
 */
export const PERF_PLAYER_COUNT = 10;
export const PERF_VIEWER_ID = 'perf-viewer';
export const PERF_MEASURE_MS = 10_000;
export const PERF_WARMUP_MS = 1_000;

/** Oyuncu `i`'nin yörünge hızı (m/s): koşu, sessiz yürüme ve duran karışımı. */
export function perfPlayerSpeed(i: number): number {
  return [6.5, 3.25, 6.5, 0, 6.5][i % 5]!;
}

function perfPlayer(i: number, timeSec: number): PlayerSnapshot {
  const team = i % 2 === 0 ? 'red' : 'blue';
  const radius = 3 + (i % 5) * 1.4;
  const speed = perfPlayerSpeed(i);
  const angle = (i / PERF_PLAYER_COUNT) * Math.PI * 2 + (speed / radius) * timeSec;
  const cx = team === 'red' ? -5 : 5;
  const x = cx + Math.cos(angle) * radius;
  const z = Math.max(-9, Math.min(9, Math.sin(angle) * radius * 0.8));
  // Hareket yönü (açının türevi); yaw 0 = -Z
  const dx = -Math.sin(angle);
  const dz = Math.cos(angle);
  return {
    id: `perf-${i}`,
    nickname: `Perf ${i}`,
    team,
    weapon: team === 'red' ? 'AK-47' : 'M4',
    health: 100,
    position: { x, y: 0, z },
    yawRad: speed > 0 ? Math.atan2(-dx, -dz) : DEFAULT_TEAM_YAW[team],
    pitchRad: 0,
    ammo: 30,
    maxAmmo: 30,
    reloading: false,
    alive: true,
    respawnAtMs: null,
    kills: 0,
    deaths: 0,
  };
}

/** `timeSec` anındaki 10 sahte oyuncu + izleyici içeren oda. */
export function createPerfRoom(timeSec: number): RoomSnapshot {
  const players = Array.from({ length: PERF_PLAYER_COUNT }, (_, i) => perfPlayer(i, timeSec));
  const viewer: PlayerSnapshot = {
    ...perfPlayer(0, 0),
    id: PERF_VIEWER_ID,
    nickname: 'Ölçüm',
    team: 'red',
    weapon: 'AK-47',
    position: { x: -16, y: 0, z: 0 },
    yawRad: DEFAULT_TEAM_YAW.red,
  };
  return {
    roomCode: 'PERF00',
    maxPlayers: PERF_PLAYER_COUNT + 1,
    players: [viewer, ...players],
    scores: { red: 0, blue: 0 },
    scoreLimit: 30,
    matchStatus: 'active',
    winnerTeam: null,
    matchResetAtMs: null,
    serverTimeMs: Math.round(timeSec * 1000),
    killFeed: [],
  };
}

export interface PerfResult {
  readonly averageFps: number;
  readonly frames: number;
  readonly measuredMs: number;
}

/** Isınmadan sonra 10 s boyunca çizilen kareleri sayar; ortalama FPS = kare / süre. */
export class FpsAverager {
  private elapsedMs = 0;
  private frames = 0;
  private measuredMs = 0;
  private result: PerfResult | null = null;

  constructor(
    private readonly warmupMs = PERF_WARMUP_MS,
    private readonly measureMs = PERF_MEASURE_MS,
  ) {}

  /** Bir çizilen kare; ölçüm bitince sonucu döndürür (bir kez). */
  addFrame(dtMs: number): PerfResult | null {
    if (this.result || !Number.isFinite(dtMs) || dtMs <= 0) return null;
    this.elapsedMs += dtMs;
    if (this.elapsedMs <= this.warmupMs) return null;
    this.frames += 1;
    this.measuredMs += dtMs;
    if (this.measuredMs < this.measureMs) return null;
    this.result = {
      averageFps: Math.round((this.frames / (this.measuredMs / 1000)) * 10) / 10,
      frames: this.frames,
      measuredMs: Math.round(this.measuredMs),
    };
    return this.result;
  }

  getResult(): PerfResult | null {
    return this.result;
  }
}
