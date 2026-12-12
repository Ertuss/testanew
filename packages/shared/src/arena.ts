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

export const DEFAULT_TEAM_YAW: Readonly<Record<Team, number>> = Object.freeze({
  red: -Math.PI / 2, // +X yönüne (Mavi üssüne) bakar
  blue: Math.PI / 2, // -X yönüne (Kırmızı üssüne) bakar
});

export interface ArenaBox {
  readonly id: string;
  readonly center: Vec3;
  readonly size: Vec3;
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

  let nextX = position.x + vx * PLAYER_MOVE_SPEED * dtSec;
  let nextZ = position.z + vz * PLAYER_MOVE_SPEED * dtSec;

  // Harita sınır duvarları
  const limitX = ARENA_HALF_WIDTH - PLAYER_RADIUS;
  const limitZ = ARENA_HALF_DEPTH - PLAYER_RADIUS;
  nextX = Math.max(-limitX, Math.min(limitX, nextX));
  nextZ = Math.max(-limitZ, Math.min(limitZ, nextZ));

  // Siper kutularıyla daire–AABB itme çözümü (2 geçiş köşelerde sıkışmayı önler)
  for (let pass = 0; pass < 2; pass += 1) {
    for (const box of ARENA_OBSTACLES) {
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

  if (dir.y < -1e-8) minDist = Math.min(minDist, (0 - origin.y) / dir.y);
  else if (dir.y > 1e-8) minDist = Math.min(minDist, (ARENA_WALL_HEIGHT - origin.y) / dir.y);

  return Math.max(0, minDist);
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value));
}

function roundCoord(value: number): number {
  const rounded = Math.round(value * 10_000) / 10_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}
