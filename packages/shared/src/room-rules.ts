import type { Team } from './weapons.js';

export const MAX_PLAYERS_PER_ROOM = 10;
export const MAX_PLAYERS_PER_TEAM = 5;
export const INITIAL_HEALTH = 100;
export const RESPAWN_DELAY_MS = 3000;
export const MATCH_SCORE_LIMIT = 30;
export const MATCH_RESET_DELAY_MS = 5000;
export const KILL_FEED_MAX_ENTRIES = 5;
export const NICKNAME_MIN_LENGTH = 2;
export const NICKNAME_MAX_LENGTH = 16;
export const ROOM_CODE_LENGTH = 6;

/** Karışan 0, O, 1, I karakterleri hariç 32 karakterli alfabe. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export type DomainErrorCode =
  | 'INVALID_NICKNAME'
  | 'INVALID_ROOM_CODE'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'ALREADY_IN_ROOM'
  | 'NOT_IN_ROOM'
  | 'INVALID_MESSAGE'
  | 'MESSAGE_TOO_LARGE'
  | 'RATE_LIMITED'
  | 'CONNECTION_ERROR';

export interface DomainError {
  readonly code: DomainErrorCode;
  readonly message: string;
}

export type Result<T, E = DomainError> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export const ERROR_MESSAGES_TR: Readonly<Record<DomainErrorCode, string>> = Object.freeze({
  INVALID_NICKNAME:
    'Takma ad 2–16 karakter olmalı; yalnızca harf, rakam, boşluk, "-" ve "_" içermelidir.',
  INVALID_ROOM_CODE: 'Oda kodu 6 karakterli geçerli bir kod olmalıdır (0, O, 1, I hariç).',
  ROOM_NOT_FOUND: 'Oda bulunamadı. Oda kodunu kontrol edip tekrar deneyin.',
  ROOM_FULL: 'Oda dolu (en fazla 10 oyuncu / 5v5).',
  ALREADY_IN_ROOM: 'Zaten bir odadasınız. Önce mevcut odadan ayrılın.',
  NOT_IN_ROOM: 'Herhangi bir odada değilsiniz.',
  INVALID_MESSAGE: 'Geçersiz istek biçimi.',
  MESSAGE_TOO_LARGE: 'Gönderilen mesaj izin verilen boyut sınırını aşıyor.',
  RATE_LIMITED: 'Çok fazla istek gönderildi. Lütfen kısa bir süre bekleyin.',
  CONNECTION_ERROR: 'Sunucu bağlantısı kurulamadı veya koptu. Tekrar deneyin.',
});

export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

export function err<E = DomainError>(error: E): Result<never, E> {
  return { ok: false, error };
}

export function domainError(code: DomainErrorCode): DomainError {
  return { code, message: ERROR_MESSAGES_TR[code] };
}

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Metre cinsinden basit 3B arena doğma noktaları (5 Kırmızı, 5 Mavi).
 */
export const TEAM_SPAWN_POINTS: Readonly<Record<Team, readonly Vec3[]>> = Object.freeze({
  red: Object.freeze([
    { x: -14, y: 0, z: -6 },
    { x: -14, y: 0, z: -3 },
    { x: -14, y: 0, z: 0 },
    { x: -14, y: 0, z: 3 },
    { x: -14, y: 0, z: 6 },
  ]),
  blue: Object.freeze([
    { x: 14, y: 0, z: -6 },
    { x: 14, y: 0, z: -3 },
    { x: 14, y: 0, z: 0 },
    { x: 14, y: 0, z: 3 },
    { x: 14, y: 0, z: 6 },
  ]),
});

const ALLOWED_NICKNAME_RE = /^[\p{L}\p{N} _-]+$/u;
const CONTROL_CHAR_RE = /\p{Cc}/u;

/**
 * Spec 0001 + docs/security.md: baş/son boşluk kırpılır, 2–16 karakter,
 * yalnızca görünür UTF-8 harfler/rakamlar (Türkçe dahil), boşluk ve -_.
 */
export function validateNickname(raw: unknown): Result<string> {
  if (typeof raw !== 'string') {
    return err(domainError('INVALID_NICKNAME'));
  }

  if (CONTROL_CHAR_RE.test(raw)) {
    return err(domainError('INVALID_NICKNAME'));
  }

  const trimmed = raw.trim();
  const charCount = [...trimmed].length;
  if (charCount < NICKNAME_MIN_LENGTH || charCount > NICKNAME_MAX_LENGTH) {
    return err(domainError('INVALID_NICKNAME'));
  }

  if (!ALLOWED_NICKNAME_RE.test(trimmed)) {
    return err(domainError('INVALID_NICKNAME'));
  }

  return ok(trimmed);
}

const VALID_ROOM_CODE_RE = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

export function normalizeRoomCode(raw: string): string {
  return raw.trim().toUpperCase();
}

export function validateRoomCode(raw: unknown): Result<string> {
  if (typeof raw !== 'string') {
    return err(domainError('INVALID_ROOM_CODE'));
  }

  const normalized = normalizeRoomCode(raw);
  if (!VALID_ROOM_CODE_RE.test(normalized)) {
    return err(domainError('INVALID_ROOM_CODE'));
  }

  return ok(normalized);
}

export type Rng = () => number;

export function generateRoomCode(rng: Rng = Math.random): string {
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    const sample = Math.abs(rng()) % 1;
    const index = Math.floor(sample * ROOM_CODE_ALPHABET.length);
    code += ROOM_CODE_ALPHABET[index] ?? 'A';
  }
  return code;
}

export interface TeamCounts {
  readonly red: number;
  readonly blue: number;
}

/**
 * BR-2: Yeni katılan oyuncu daha az oyuncusu olan takıma atanır; eşitlikte Kırmızı (red).
 */
export function assignBalancedTeam(counts: TeamCounts): Result<Team> {
  if (counts.red + counts.blue >= MAX_PLAYERS_PER_ROOM) {
    return err(domainError('ROOM_FULL'));
  }

  if (counts.red <= counts.blue) {
    return ok('red');
  }

  return ok('blue');
}

export function getSpawnPoint(team: Team, slotIndex: number): Vec3 {
  const spawns = TEAM_SPAWN_POINTS[team];
  const safeIndex = Math.abs(slotIndex) % spawns.length;
  return spawns[safeIndex] ?? { x: team === 'red' ? -14 : 14, y: 0, z: 0 };
}
