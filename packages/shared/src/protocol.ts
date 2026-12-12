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

export interface PlayerSnapshot {
  readonly id: string;
  readonly nickname: string;
  readonly team: Team;
  readonly weapon: WeaponId;
  readonly health: number;
  readonly position: Vec3;
}

export interface RoomSnapshot {
  readonly roomCode: string;
  readonly maxPlayers: number;
  readonly players: readonly PlayerSnapshot[];
}

export type ClientMessage =
  | { readonly type: 'create_room'; readonly nickname: string }
  | { readonly type: 'join_room'; readonly roomCode: string; readonly nickname: string }
  | { readonly type: 'leave_room' };

export type ServerMessage =
  | { readonly type: 'room_joined'; readonly playerId: string; readonly room: RoomSnapshot }
  | { readonly type: 'room_state'; readonly room: RoomSnapshot }
  | { readonly type: 'room_left' }
  | { readonly type: 'error'; readonly code: DomainErrorCode; readonly message: string };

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
    default:
      return err(domainError('INVALID_MESSAGE'));
  }
}

function isValidVec3(value: unknown): value is Vec3 {
  return (
    isRecord(value) &&
    typeof value['x'] === 'number' &&
    typeof value['y'] === 'number' &&
    typeof value['z'] === 'number'
  );
}

function isValidPlayerSnapshot(value: unknown): value is PlayerSnapshot {
  if (!isRecord(value)) {
    return false;
  }
  const team = value['team'];
  const weapon = value['weapon'];
  return (
    typeof value['id'] === 'string' &&
    typeof value['nickname'] === 'string' &&
    (team === 'red' || team === 'blue') &&
    (weapon === 'AK-47' || weapon === 'M4') &&
    typeof value['health'] === 'number' &&
    isValidVec3(value['position'])
  );
}

function isValidRoomSnapshot(value: unknown): value is RoomSnapshot {
  return (
    isRecord(value) &&
    typeof value['roomCode'] === 'string' &&
    typeof value['maxPlayers'] === 'number' &&
    Array.isArray(value['players']) &&
    value['players'].every(isValidPlayerSnapshot)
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
