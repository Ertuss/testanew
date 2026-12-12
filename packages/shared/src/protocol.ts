import { clampPitch, normalizeYaw } from './arena.js';
import {
  domainError,
  err,
  ok,
  type DomainErrorCode,
  type Result,
  type Vec3,
} from './room-rules.js';
import type { Team, WeaponId } from './weapons.js';

export const MAX_MESSAGE_BYTES = 4096;

export type MatchStatus = 'active' | 'match_end';

export interface KillFeedEntry {
  readonly id: number;
  readonly killerNickname: string;
  readonly killerTeam: Team;
  readonly victimNickname: string;
  readonly victimTeam: Team;
  readonly weapon: WeaponId;
  readonly atMs: number;
}

export interface TeamScores {
  readonly red: number;
  readonly blue: number;
}

export interface PlayerSnapshot {
  readonly id: string;
  readonly nickname: string;
  readonly team: Team;
  readonly weapon: WeaponId;
  readonly health: number;
  /** Gerçek yükseklik dahil konum (y: ayak seviyesi; zıplama, kasa üstü, düşme). */
  readonly position: Vec3;
  /** Sunucuya göre oyuncu yerde ya da kasa üstünde mi (eski istemci/fikstürlerde yok = yerde). */
  readonly grounded?: boolean;
  readonly yawRad: number;
  readonly pitchRad: number;
  readonly ammo: number;
  readonly maxAmmo: number;
  readonly reloading: boolean;
  readonly alive: boolean;
  readonly respawnAtMs: number | null;
  readonly kills: number;
  readonly deaths: number;
}

export interface RoomSnapshot {
  readonly roomCode: string;
  readonly maxPlayers: number;
  readonly players: readonly PlayerSnapshot[];
  readonly scores: TeamScores;
  readonly scoreLimit: number;
  readonly matchStatus: MatchStatus;
  readonly winnerTeam: Team | null;
  readonly matchResetAtMs: number | null;
  readonly serverTimeMs: number;
  readonly killFeed: readonly KillFeedEntry[];
}

/** Sunucunun yetkili hareketten ürettiği uzak oyuncu sesleri (spec 0004). */
export type PlayerSoundKind = 'footstep' | 'land';

export type ClientMessage =
  | { readonly type: 'create_room'; readonly nickname: string }
  | { readonly type: 'join_room'; readonly roomCode: string; readonly nickname: string }
  | { readonly type: 'leave_room' }
  | {
      readonly type: 'player_input';
      readonly moveForward: number;
      readonly moveRight: number;
      readonly yawRad: number;
      readonly pitchRad: number;
      /** `Shift` basılı: yarı hız, adım sesi yok. Gönderilmezse false. */
      readonly quietWalk?: boolean;
    }
  | { readonly type: 'jump' }
  | { readonly type: 'shoot' }
  | { readonly type: 'reload' }
  | { readonly type: 'ping'; readonly clientTimeMs: number };

export type ServerMessage =
  | { readonly type: 'room_joined'; readonly playerId: string; readonly room: RoomSnapshot }
  | { readonly type: 'room_state'; readonly room: RoomSnapshot }
  | { readonly type: 'room_left' }
  | {
      readonly type: 'hit_confirm';
      readonly targetId: string;
      readonly damage: number;
      readonly eliminated: boolean;
    }
  | {
      readonly type: 'player_shot';
      readonly shooterId: string;
      readonly weapon: WeaponId;
      readonly origin: Vec3;
    }
  | {
      readonly type: 'player_sound';
      readonly playerId: string;
      readonly sound: PlayerSoundKind;
      readonly origin: Vec3;
    }
  | { readonly type: 'pong'; readonly clientTimeMs: number }
  | { readonly type: 'error'; readonly code: DomainErrorCode; readonly message: string };

const FORBIDDEN_CLIENT_FIELDS = new Set([
  'health',
  'damage',
  'score',
  'scores',
  'kills',
  'deaths',
  'alive',
  'team',
  'weapon',
  'winnerTeam',
  'matchStatus',
]);

/**
 * DOM veya Node globali kullanmadan UTF-8 byte uzunluğu hesaplar (packages/shared saf TS).
 */
export function utf8ByteLength(input: string): number {
  let bytes = 0;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function hasForbiddenClientFields(obj: Record<string, unknown>): boolean {
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_CLIENT_FIELDS.has(key)) {
      return true;
    }
  }
  return false;
}

export function parseClientMessage(raw: string): Result<ClientMessage> {
  if (utf8ByteLength(raw) > MAX_MESSAGE_BYTES) {
    return err(domainError('MESSAGE_TOO_LARGE'));
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return err(domainError('INVALID_MESSAGE'));
  }

  if (!isRecord(parsed) || typeof parsed['type'] !== 'string') {
    return err(domainError('INVALID_MESSAGE'));
  }

  if (hasForbiddenClientFields(parsed)) {
    return err(domainError('INVALID_MESSAGE'));
  }

  switch (parsed['type']) {
    case 'create_room': {
      if (typeof parsed['nickname'] !== 'string') {
        return err(domainError('INVALID_MESSAGE'));
      }
      return ok({ type: 'create_room', nickname: parsed['nickname'] });
    }
    case 'join_room': {
      if (typeof parsed['roomCode'] !== 'string' || typeof parsed['nickname'] !== 'string') {
        return err(domainError('INVALID_MESSAGE'));
      }
      return ok({
        type: 'join_room',
        roomCode: parsed['roomCode'],
        nickname: parsed['nickname'],
      });
    }
    case 'leave_room':
      return ok({ type: 'leave_room' });
    case 'player_input': {
      if (
        !isFiniteNumber(parsed['moveForward']) ||
        !isFiniteNumber(parsed['moveRight']) ||
        !isFiniteNumber(parsed['yawRad']) ||
        !isFiniteNumber(parsed['pitchRad'])
      ) {
        return err(domainError('INVALID_MESSAGE'));
      }
      const quietWalk = parsed['quietWalk'];
      if (quietWalk !== undefined && typeof quietWalk !== 'boolean') {
        return err(domainError('INVALID_MESSAGE'));
      }
      return ok({
        type: 'player_input',
        moveForward: Math.max(-1, Math.min(1, parsed['moveForward'])),
        moveRight: Math.max(-1, Math.min(1, parsed['moveRight'])),
        yawRad: normalizeYaw(parsed['yawRad']),
        pitchRad: clampPitch(parsed['pitchRad']),
        quietWalk: quietWalk === true,
      });
    }
    case 'jump':
      return ok({ type: 'jump' });
    case 'shoot':
      return ok({ type: 'shoot' });
    case 'reload':
      return ok({ type: 'reload' });
    case 'ping': {
      if (!isFiniteNumber(parsed['clientTimeMs'])) {
        return err(domainError('INVALID_MESSAGE'));
      }
      return ok({ type: 'ping', clientTimeMs: parsed['clientTimeMs'] });
    }
    default:
      return err(domainError('INVALID_MESSAGE'));
  }
}

function isValidVec3(value: unknown): value is Vec3 {
  return (
    isRecord(value) &&
    isFiniteNumber(value['x']) &&
    isFiniteNumber(value['y']) &&
    isFiniteNumber(value['z'])
  );
}

function isValidKillFeedEntry(value: unknown): value is KillFeedEntry {
  if (!isRecord(value)) return false;
  const kt = value['killerTeam'];
  const vt = value['victimTeam'];
  const w = value['weapon'];
  return (
    isFiniteNumber(value['id']) &&
    typeof value['killerNickname'] === 'string' &&
    (kt === 'red' || kt === 'blue') &&
    typeof value['victimNickname'] === 'string' &&
    (vt === 'red' || vt === 'blue') &&
    (w === 'AK-47' || w === 'M4') &&
    isFiniteNumber(value['atMs'])
  );
}

function isValidPlayerSnapshot(value: unknown): value is PlayerSnapshot {
  if (!isRecord(value)) {
    return false;
  }
  const team = value['team'];
  const weapon = value['weapon'];
  const respawnAt = value['respawnAtMs'];
  return (
    typeof value['id'] === 'string' &&
    typeof value['nickname'] === 'string' &&
    (team === 'red' || team === 'blue') &&
    (weapon === 'AK-47' || weapon === 'M4') &&
    isFiniteNumber(value['health']) &&
    isValidVec3(value['position']) &&
    (value['grounded'] === undefined || typeof value['grounded'] === 'boolean') &&
    isFiniteNumber(value['yawRad']) &&
    isFiniteNumber(value['pitchRad']) &&
    isFiniteNumber(value['ammo']) &&
    isFiniteNumber(value['maxAmmo']) &&
    typeof value['reloading'] === 'boolean' &&
    typeof value['alive'] === 'boolean' &&
    (respawnAt === null || isFiniteNumber(respawnAt)) &&
    isFiniteNumber(value['kills']) &&
    isFiniteNumber(value['deaths'])
  );
}

function isValidRoomSnapshot(value: unknown): value is RoomSnapshot {
  if (!isRecord(value)) return false;
  const scores = value['scores'];
  const status = value['matchStatus'];
  const winner = value['winnerTeam'];
  const resetAt = value['matchResetAtMs'];
  return (
    typeof value['roomCode'] === 'string' &&
    isFiniteNumber(value['maxPlayers']) &&
    Array.isArray(value['players']) &&
    value['players'].every(isValidPlayerSnapshot) &&
    isRecord(scores) &&
    isFiniteNumber(scores['red']) &&
    isFiniteNumber(scores['blue']) &&
    isFiniteNumber(value['scoreLimit']) &&
    (status === 'active' || status === 'match_end') &&
    (winner === null || winner === 'red' || winner === 'blue') &&
    (resetAt === null || isFiniteNumber(resetAt)) &&
    isFiniteNumber(value['serverTimeMs']) &&
    Array.isArray(value['killFeed']) &&
    value['killFeed'].every(isValidKillFeedEntry)
  );
}

export function parseServerMessage(raw: string): Result<ServerMessage> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return err(domainError('INVALID_MESSAGE'));
  }

  if (!isRecord(parsed) || typeof parsed['type'] !== 'string') {
    return err(domainError('INVALID_MESSAGE'));
  }

  switch (parsed['type']) {
    case 'room_joined': {
      if (typeof parsed['playerId'] !== 'string' || !isValidRoomSnapshot(parsed['room'])) {
        return err(domainError('INVALID_MESSAGE'));
      }
      return ok({
        type: 'room_joined',
        playerId: parsed['playerId'],
        room: parsed['room'],
      });
    }
    case 'room_state': {
      if (!isValidRoomSnapshot(parsed['room'])) {
        return err(domainError('INVALID_MESSAGE'));
      }
      return ok({ type: 'room_state', room: parsed['room'] });
    }
    case 'room_left':
      return ok({ type: 'room_left' });
    case 'hit_confirm': {
      if (
        typeof parsed['targetId'] !== 'string' ||
        !isFiniteNumber(parsed['damage']) ||
        typeof parsed['eliminated'] !== 'boolean'
      ) {
        return err(domainError('INVALID_MESSAGE'));
      }
      return ok({
        type: 'hit_confirm',
        targetId: parsed['targetId'],
        damage: parsed['damage'],
        eliminated: parsed['eliminated'],
      });
    }
    case 'player_shot': {
      const weapon = parsed['weapon'];
      if (
        typeof parsed['shooterId'] !== 'string' ||
        (weapon !== 'AK-47' && weapon !== 'M4') ||
        !isValidVec3(parsed['origin'])
      ) {
        return err(domainError('INVALID_MESSAGE'));
      }
      return ok({
        type: 'player_shot',
        shooterId: parsed['shooterId'],
        weapon,
        origin: parsed['origin'],
      });
    }
    case 'player_sound': {
      const sound = parsed['sound'];
      if (
        typeof parsed['playerId'] !== 'string' ||
        (sound !== 'footstep' && sound !== 'land') ||
        !isValidVec3(parsed['origin'])
      ) {
        return err(domainError('INVALID_MESSAGE'));
      }
      return ok({
        type: 'player_sound',
        playerId: parsed['playerId'],
        sound,
        origin: parsed['origin'],
      });
    }
    case 'pong': {
      if (!isFiniteNumber(parsed['clientTimeMs'])) {
        return err(domainError('INVALID_MESSAGE'));
      }
      return ok({ type: 'pong', clientTimeMs: parsed['clientTimeMs'] });
    }
    case 'error': {
      if (typeof parsed['code'] !== 'string' || typeof parsed['message'] !== 'string') {
        return err(domainError('INVALID_MESSAGE'));
      }
      return ok({
        type: 'error',
        code: parsed['code'] as DomainErrorCode,
        message: parsed['message'],
      });
    }
    default:
      return err(domainError('INVALID_MESSAGE'));
  }
}
