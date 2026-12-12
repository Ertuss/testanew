import type { Vec3 } from './room-rules.js';
import type { Team } from './weapons.js';

export const ARENA_HALF_WIDTH = 18; // 36 m toplam genişlik (X)
export const ARENA_HALF_DEPTH = 10; // 20 m toplam derinlik (Z)
export const ARENA_WALL_HEIGHT = 3.5;

export const PLAYER_RADIUS = 0.45;
export const PLAYER_EYE_HEIGHT = 1.65;
export const PLAYER_HITBOX_HALF_WIDTH = 0.42;
export const PLAYER_HITBOX_HEIGHT = 1.84;
export const PLAYER_MOVE_SPEED = 6.5; // metre / saniye
export const MAX_PITCH_RAD = Math.PI / 2 - 0.05; // ~1.52 rad
export const SERVER_TICK_HZ = 30;
export const SERVER_TICK_MS = 1000 / SERVER_TICK_HZ;

// Zıplama ve hareket fiziği (spec 0004) — istemci ve sunucu aynı sabitleri kullanır.
export const GRAVITY_MPS2 = 20;
/** Tepe yüksekliği ~1,0 m: v0 = √(2·g·h). */
export const JUMP_SPEED_MPS = Math.sqrt(2 * GRAVITY_MPS2 * 1.0);
/** Yerde ~33 ms'de tam hıza ulaşılır (mevcut "anında" hareket hissi korunur). */
export const GROUND_ACCEL_MPS2 = 200;
/** Havada yön düzeltme yerdeki ivmenin %15'i. */
export const AIR_ACCEL_MPS2 = 0.15 * GROUND_ACCEL_MPS2;
export const QUIET_WALK_SPEED = PLAYER_MOVE_SPEED / 2;
export const LANDING_SOUND_MIN_DROP_M = 0.3;
/** Kasa üstüne basma toleransı: ayak `üst − tolerans` üstündeyken kasa zemin sayılır. */
export const CRATE_STEP_TOLERANCE_M = 0.15;
export const JUMP_BUFFER_MS = 100;
export const FOOTSTEP_STRIDE_M = 2.15;
/** Sabit fizik alt adımı (s); istemci ve sunucu aynı alt adım dizisini üretir. */
export const MOTION_SUBSTEP_SEC = 1 / 120;
/** Tek çağrıda işlenecek en uzun süre (sekme arka plandan dönünce aşırı döngüyü önler). */
export const MOTION_MAX_STEP_SEC = 1;

export const DEFAULT_TEAM_YAW: Readonly<Record<Team, number>> = Object.freeze({
  red: -Math.PI / 2, // +X yönüne (Mavi üssüne) bakar
  blue: Math.PI / 2, // -X yönüne (Kırmızı üssüne) bakar
});

export interface ArenaBox {
  readonly id: string;
  readonly center: Vec3;
  readonly size: Vec3;
  /** Üstünde durulabilen alçak kasa; `standable` olmayan kutu her yükseklikte duvardır. */
  readonly standable?: boolean;
}

const CRATE_HEIGHT_M = 0.9;
const CRATE_FOOTPRINT_M = 1.6;

function crate(id: string, x: number, z: number): ArenaBox {
  return Object.freeze({
    id,
    center: { x, y: CRATE_HEIGHT_M / 2, z },
    size: { x: CRATE_FOOTPRINT_M, y: CRATE_HEIGHT_M, z: CRATE_FOOTPRINT_M },
    standable: true,
  });
}

/**
 * Hem yetkili sunucu çarpışma/raycast hem de istemci 3B sahnesi için tek geometri kaynağı.
 */
export const ARENA_OBSTACLES: readonly ArenaBox[] = Object.freeze([
  Object.freeze({
    id: 'arena-cover-center',
    center: { x: 0, y: 1.1, z: 0 },
    size: { x: 2.2, y: 2.2, z: 5.0 },
  }),
  Object.freeze({
    id: 'arena-cover-left',
    center: { x: -6, y: 0.9, z: -4 },
    size: { x: 2.0, y: 1.8, z: 3.0 },
  }),
  Object.freeze({
    id: 'arena-cover-right',
    center: { x: 6, y: 0.9, z: 4 },
    size: { x: 2.0, y: 1.8, z: 3.0 },
  }),
  Object.freeze({
    id: 'arena-cover-north',
    center: { x: 5, y: 0.9, z: -5.5 },
    size: { x: 2.4, y: 1.8, z: 1.6 },
  }),
  Object.freeze({
    id: 'arena-cover-south',
    center: { x: -5, y: 0.9, z: 5.5 },
    size: { x: 2.4, y: 1.8, z: 1.6 },
  }),
  // Alçak kasalar (0,9 m): siperlerden ve doğma noktalarından >= 3 m uzak, iki takım için
  // 180° dönme simetrisinde yerleşim; z ≈ ±8 koridorları açık kalır.
  crate('arena-crate-north', 0, -6.5),
  crate('arena-crate-south', 0, 6.5),
  crate('arena-crate-east', 10, -1),
  crate('arena-crate-west', -10, 1),
]);

export interface Aabb {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export function boxToAabb(box: ArenaBox): Aabb {
  return {
    minX: box.center.x - box.size.x / 2,
    maxX: box.center.x + box.size.x / 2,
    minY: box.center.y - box.size.y / 2,
    maxY: box.center.y + box.size.y / 2,
    minZ: box.center.z - box.size.z / 2,
    maxZ: box.center.z + box.size.z / 2,
  };
}

export function playerHitboxAabb(position: Vec3): Aabb {
  return {
    minX: position.x - PLAYER_HITBOX_HALF_WIDTH,
    maxX: position.x + PLAYER_HITBOX_HALF_WIDTH,
    minY: position.y,
    maxY: position.y + PLAYER_HITBOX_HEIGHT,
    minZ: position.z - PLAYER_HITBOX_HALF_WIDTH,
    maxZ: position.z + PLAYER_HITBOX_HALF_WIDTH,
  };
}

export function clampPitch(pitchRad: number): number {
  if (!Number.isFinite(pitchRad)) return 0;
  return Math.max(-MAX_PITCH_RAD, Math.min(MAX_PITCH_RAD, pitchRad));
}

export function normalizeYaw(yawRad: number): number {
  if (!Number.isFinite(yawRad)) return 0;
  let y = yawRad % (Math.PI * 2);
  if (y > Math.PI) y -= Math.PI * 2;
  if (y < -Math.PI) y += Math.PI * 2;
  return y;
}

/**
 * Three.js Euler(pitchRad, yawRad, 0, 'YXZ') ile (0, 0, -1) ileri birim vektörü.
 */
export function aimDirectionFromAngles(yawRad: number, pitchRad: number): Vec3 {
  const cosPitch = Math.cos(pitchRad);
  return {
    x: -Math.sin(yawRad) * cosPitch,
    y: Math.sin(pitchRad),
    z: -Math.cos(yawRad) * cosPitch,
  };
}

export interface MovementInput {
  readonly moveForward: number;
  readonly moveRight: number;
  readonly yawRad: number;
}

/**
 * Yatay düzlemde (y = 0) hız sınırını zorlayarak hareketi hesaplar ve
 * harita duvarları + ARENA_OBSTACLES ile çarpışmayı çözer.
 */
export function resolveMovement(position: Vec3, input: MovementInput, dtSec: number): Vec3 {
  if (!Number.isFinite(dtSec) || dtSec <= 0) {
    return position;
  }

  const fwd = clampUnit(input.moveForward);
  const right = clampUnit(input.moveRight);

  let vx = -Math.sin(input.yawRad) * fwd + Math.cos(input.yawRad) * right;
  let vz = -Math.cos(input.yawRad) * fwd - Math.sin(input.yawRad) * right;

  const mag = Math.hypot(vx, vz);
  if (mag > 1) {
    vx /= mag;
    vz /= mag;
  }

  const resolved = resolveHorizontalCollision(
    position.x + vx * PLAYER_MOVE_SPEED * dtSec,
    position.z + vz * PLAYER_MOVE_SPEED * dtSec,
    null,
  );
  const nextX = resolved.x;
  const nextZ = resolved.z;

  return {
    x: roundCoord(nextX),
    y: 0,
    z: roundCoord(nextZ),
  };
}

/**
 * Standart slab ışın–AABB kesişimi. Kesişim yoksa null, varsa t >= 0 mesafesini döner.
 */
export function intersectRayAabb(origin: Vec3, dir: Vec3, aabb: Aabb): number | null {
  let tMin = 0;
  let tMax = 1000;

  const axes: readonly [number, number, number, number][] = [
    [origin.x, dir.x, aabb.minX, aabb.maxX],
    [origin.y, dir.y, aabb.minY, aabb.maxY],
    [origin.z, dir.z, aabb.minZ, aabb.maxZ],
  ];

  for (const [o, d, minB, maxB] of axes) {
    if (Math.abs(d) < 1e-8) {
      if (o < minB || o > maxB) return null;
      continue;
    }
    let t1 = (minB - o) / d;
    let t2 = (maxB - o) / d;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  return tMin >= 0 ? tMin : null;
}

export interface CombatRayTarget {
  readonly id: string;
  readonly team: Team;
  readonly alive: boolean;
  readonly position: Vec3;
}

export interface CombatRayHit {
  readonly targetId: string;
  readonly team: Team;
  readonly distance: number;
}

/**
 * Atış ışınını harita sınırları, tüm siper kutuları ve hayattaki oyuncularla test eder.
 * Bir duvar/siper hedeften daha yakınsa isabet engellenir (null).
 */
export function castCombatRay(
  origin: Vec3,
  dir: Vec3,
  targets: readonly CombatRayTarget[],
  shooterId: string,
): CombatRayHit | null {
  let maxDist = distanceToArenaBounds(origin, dir);

  for (const obstacle of ARENA_OBSTACLES) {
    const t = intersectRayAabb(origin, dir, boxToAabb(obstacle));
    if (t !== null && t < maxDist) {
      maxDist = t;
    }
  }

  let bestHit: CombatRayHit | null = null;
  for (const target of targets) {
    if (target.id === shooterId || !target.alive) continue;
    const t = intersectRayAabb(origin, dir, playerHitboxAabb(target.position));
    if (t !== null && t < maxDist && (!bestHit || t < bestHit.distance)) {
      bestHit = { targetId: target.id, team: target.team, distance: t };
    }
  }

  return bestHit;
}

function distanceToArenaBounds(origin: Vec3, dir: Vec3): number {
  let minDist = 1000;
  if (dir.x > 1e-8) minDist = Math.min(minDist, (ARENA_HALF_WIDTH - origin.x) / dir.x);
  else if (dir.x < -1e-8) minDist = Math.min(minDist, (-ARENA_HALF_WIDTH - origin.x) / dir.x);

  if (dir.z > 1e-8) minDist = Math.min(minDist, (ARENA_HALF_DEPTH - origin.z) / dir.z);
  else if (dir.z < -1e-8) minDist = Math.min(minDist, (-ARENA_HALF_DEPTH - origin.z) / dir.z);

  // Zemin aşağı yönde sınırdır; haritanın tavanı yoktur (kasadan zıplayan oyuncunun gözü
  // 3,55 m'ye, isabet kutusu 3,71 m'ye çıkabilir), yukarı ışın x/z sınırlarıyla sınırlanır.
  if (dir.y < -1e-8) minDist = Math.min(minDist, (0 - origin.y) / dir.y);

  return Math.max(0, minDist);
}

/**
 * Daire (oyuncu) ile harita duvarları ve kutular arasındaki yatay itme çözümü.
 * `feetY` null ise tüm kutular duvardır; değilse `standable` kasa, ayak üst − tolerans
 * seviyesinde ya da üstündeyken engel değildir (üstüne basılır).
 */
function resolveHorizontalCollision(
  x: number,
  z: number,
  feetY: number | null,
): { x: number; z: number } {
  let nextX = x;
  let nextZ = z;
  const limitX = ARENA_HALF_WIDTH - PLAYER_RADIUS;
  const limitZ = ARENA_HALF_DEPTH - PLAYER_RADIUS;
  nextX = Math.max(-limitX, Math.min(limitX, nextX));
  nextZ = Math.max(-limitZ, Math.min(limitZ, nextZ));

  // Siper kutularıyla daire–AABB itme çözümü (2 geçiş köşelerde sıkışmayı önler)
  for (let pass = 0; pass < 2; pass += 1) {
    for (const box of ARENA_OBSTACLES) {
      if (feetY !== null && !isBoxBlocking(box, feetY)) continue;
      const aabb = boxToAabb(box);
      const closestX = Math.max(aabb.minX, Math.min(nextX, aabb.maxX));
      const closestZ = Math.max(aabb.minZ, Math.min(nextZ, aabb.maxZ));
      const dx = nextX - closestX;
      const dz = nextZ - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < PLAYER_RADIUS * PLAYER_RADIUS) {
        if (distSq > 1e-10) {
          const dist = Math.sqrt(distSq);
          const overlap = PLAYER_RADIUS - dist;
          nextX += (dx / dist) * overlap;
          nextZ += (dz / dist) * overlap;
        } else {
          // Merkez kutunun içindeyse en yakın yüzeye it
          const penLeft = Math.abs(nextX - aabb.minX);
          const penRight = Math.abs(aabb.maxX - nextX);
          const penTop = Math.abs(nextZ - aabb.minZ);
          const penBottom = Math.abs(aabb.maxZ - nextZ);
          const minPen = Math.min(penLeft, penRight, penTop, penBottom);
          if (minPen === penLeft) nextX = aabb.minX - PLAYER_RADIUS;
          else if (minPen === penRight) nextX = aabb.maxX + PLAYER_RADIUS;
          else if (minPen === penTop) nextZ = aabb.minZ - PLAYER_RADIUS;
          else nextZ = aabb.maxZ + PLAYER_RADIUS;
        }
      }
    }
    nextX = Math.max(-limitX, Math.min(limitX, nextX));
    nextZ = Math.max(-limitZ, Math.min(limitZ, nextZ));
  }
  return { x: nextX, z: nextZ };
}

function boxTop(box: ArenaBox): number {
  return box.center.y + box.size.y / 2;
}

function isBoxBlocking(box: ArenaBox, feetY: number): boolean {
  return !box.standable || feetY < boxTop(box) - CRATE_STEP_TOLERANCE_M;
}

function circleOverlapsBoxXZ(x: number, z: number, box: ArenaBox): boolean {
  const aabb = boxToAabb(box);
  const dx = x - Math.max(aabb.minX, Math.min(x, aabb.maxX));
  const dz = z - Math.max(aabb.minZ, Math.min(z, aabb.maxZ));
  return dx * dx + dz * dz < PLAYER_RADIUS * PLAYER_RADIUS;
}

/**
 * Verilen konumda ayağın basabileceği en yüksek yüzey (zemin 0 ya da kasa üstü).
 */
export function supportHeightAt(x: number, z: number, feetY: number): number {
  let support = 0;
  for (const box of ARENA_OBSTACLES) {
    if (!box.standable) continue;
    const top = boxTop(box);
    if (feetY >= top - CRATE_STEP_TOLERANCE_M && top > support && circleOverlapsBoxXZ(x, z, box)) {
      support = top;
    }
  }
  return support;
}

export interface PlayerMotionState {
  readonly position: Vec3;
  readonly vx: number;
  readonly vz: number;
  readonly vy: number;
  readonly grounded: boolean;
  /** Havadayken ulaşılan en yüksek ayak seviyesi (iniş düşüş yüksekliği için). */
  readonly fallStartY: number;
  readonly strideAccumM: number;
  readonly substepRemainderSec: number;
}

export interface PlayerMotionInput extends MovementInput {
  /** `Shift`: yerde yarı hız ve adım sesi yok. */
  readonly quietWalk?: boolean;
  /** Bekleyen zıplama isteği; ilk yerde olunan alt adımda uygulanır. */
  readonly jump?: boolean;
}

export interface PlayerMotionStepResult {
  readonly state: PlayerMotionState;
  /** Bu çağrıda zıplama uygulandı mı (bekleyen istek tüketildi). */
  readonly jumped: boolean;
  /** Bu çağrıda tamamlanan adım sayısı (sessiz yürümede hiç). */
  readonly footsteps: number;
  /** Bu çağrıdaki en büyük iniş düşüşü (m); iniş yoksa null. */
  readonly landedDropM: number | null;
}

export function createPlayerMotionState(position: Vec3): PlayerMotionState {
  const support = supportHeightAt(position.x, position.z, position.y);
  const grounded = position.y <= support + 1e-6;
  return {
    position: { x: position.x, y: grounded ? support : position.y, z: position.z },
    vx: 0,
    vz: 0,
    vy: 0,
    grounded,
    fallStartY: position.y,
    strideAccumM: 0,
    substepRemainderSec: 0,
  };
}

/** Konumu ağ/çizim için 0,1 mm'ye yuvarlar (iç fizik durumu tam hassasiyetle tutulur). */
export function roundPosition(position: Vec3): Vec3 {
  return { x: roundCoord(position.x), y: roundCoord(position.y), z: roundCoord(position.z) };
}

/** İniş sesi yalnızca en az LANDING_SOUND_MIN_DROP_M düşüşte çalar (AC-6). */
export function isAudibleLanding(dropM: number | null): boolean {
  return dropM !== null && dropM >= LANDING_SOUND_MIN_DROP_M - 1e-9;
}

/**
 * Saf oyuncu hareket adımı: yer çekimi, zıplama, yerde ivme, havada momentum + %15 hava kontrolü,
 * sessiz yürüme, kasa üstünde durma ve duvar/siper çarpışması. Sabit 1/120 s alt adımlarla
 * (artık bir sonraki çağrıya taşınır) çalışır; böylece 30 Hz sunucu ve 120 Hz istemci aynı
 * yörüngeyi üretir. Entegrasyon semi-implicit Euler'dir (önce hız, sonra konum).
 */
export function stepPlayerMotion(
  state: PlayerMotionState,
  input: PlayerMotionInput,
  dtSec: number,
): PlayerMotionStepResult {
  if (!Number.isFinite(dtSec) || dtSec <= 0) {
    return { state, jumped: false, footsteps: 0, landedDropM: null };
  }

  const fwd = clampUnit(input.moveForward);
  const right = clampUnit(input.moveRight);
  const yaw = Number.isFinite(input.yawRad) ? input.yawRad : 0;
  let wishX = -Math.sin(yaw) * fwd + Math.cos(yaw) * right;
  let wishZ = -Math.cos(yaw) * fwd - Math.sin(yaw) * right;
  const wishMag = Math.hypot(wishX, wishZ);
  if (wishMag > 1) {
    wishX /= wishMag;
    wishZ /= wishMag;
  }
  const hasWish = wishMag > 1e-9;
  const quiet = input.quietWalk === true;

  let x = state.position.x;
  let y = state.position.y;
  let z = state.position.z;
  let { vx, vz, vy, grounded, fallStartY, strideAccumM } = state;
  let remainder = state.substepRemainderSec + Math.min(dtSec, MOTION_MAX_STEP_SEC);
  let jumpPending = input.jump === true;
  let jumped = false;
  let footsteps = 0;
  let landedDropM: number | null = null;
  const h = MOTION_SUBSTEP_SEC;

  while (remainder >= h - 1e-9) {
    remainder -= h;

    // Zıplama: yalnızca yerdeyken; kalkış anındaki yatay hız korunur.
    if (jumpPending && grounded) {
      vy = JUMP_SPEED_MPS;
      grounded = false;
      fallStartY = y;
      jumpPending = false;
      jumped = true;
    }

    // Yatay hız (önce hız)
    if (grounded) {
      const speed = quiet ? QUIET_WALK_SPEED : PLAYER_MOVE_SPEED;
      [vx, vz] = approach(vx, vz, wishX * speed, wishZ * speed, GROUND_ACCEL_MPS2 * h);
    } else if (hasWish) {
      // Havada: girdi yönüne %15 ivmeyle düzeltme; Shift havada hızı düşürmez.
      [vx, vz] = approach(
        vx,
        vz,
        wishX * PLAYER_MOVE_SPEED,
        wishZ * PLAYER_MOVE_SPEED,
        AIR_ACCEL_MPS2 * h,
      );
    }
    // Havada girdi yoksa yatay hız değişmez (sürtünme yok).

    if (!grounded) {
      vy -= GRAVITY_MPS2 * h;
    }

    // Sonra konum
    const prevX = x;
    const prevZ = z;
    y += vy * h;
    const resolved = resolveHorizontalCollision(x + vx * h, z + vz * h, y);
    x = resolved.x;
    z = resolved.z;

    // Zemin / kasa desteği
    const support = supportHeightAt(x, z, y);
    if (grounded) {
      if (y > support + 1e-6) {
        // Kasa kenarından yürüyerek düşme
        grounded = false;
        vy = 0;
        fallStartY = y;
      } else {
        y = support;
      }
    } else {
      fallStartY = Math.max(fallStartY, y);
      if (vy <= 0 && y <= support) {
        const drop = fallStartY - support;
        y = support;
        vy = 0;
        grounded = true;
        landedDropM = landedDropM === null ? drop : Math.max(landedDropM, drop);
      }
    }

    // Adım sesi: yalnızca yerde, normal yürüyüşte ve gerçekten hareket edilirken.
    const movedM = Math.hypot(x - prevX, z - prevZ);
    if (grounded && !quiet && movedM > 1e-6) {
      strideAccumM += movedM;
      if (strideAccumM >= FOOTSTEP_STRIDE_M) {
        strideAccumM -= FOOTSTEP_STRIDE_M;
        footsteps += 1;
      }
    } else if (grounded) {
      strideAccumM = 0;
    }
  }

  return {
    state: {
      position: { x, y, z },
      vx,
      vz,
      vy,
      grounded,
      fallStartY,
      strideAccumM,
      substepRemainderSec: Math.max(0, remainder),
    },
    jumped,
    footsteps,
    landedDropM,
  };
}

function approach(
  vx: number,
  vz: number,
  targetX: number,
  targetZ: number,
  maxDelta: number,
): [number, number] {
  const dx = targetX - vx;
  const dz = targetZ - vz;
  const dist = Math.hypot(dx, dz);
  if (dist <= maxDelta || dist < 1e-12) return [targetX, targetZ];
  return [vx + (dx / dist) * maxDelta, vz + (dz / dist) * maxDelta];
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value));
}

function roundCoord(value: number): number {
  const rounded = Math.round(value * 10_000) / 10_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}
