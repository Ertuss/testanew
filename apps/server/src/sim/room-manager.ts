import {
  assignBalancedTeam,
  domainError,
  err,
  generateRoomCode,
  getSpawnPoint,
  getTeamWeapon,
  INITIAL_HEALTH,
  MAX_PLAYERS_PER_ROOM,
  ok,
  validateNickname,
  validateRoomCode,
  type PlayerSnapshot,
  type Result,
  type Rng,
  type RoomSnapshot,
  type Team,
} from '@fps/shared';

interface InternalPlayer {
  readonly id: string;
  readonly nickname: string;
  readonly team: Team;
  readonly health: number;
  readonly slotIndex: number;
}

interface InternalRoom {
  readonly code: string;
  readonly players: Map<string, InternalPlayer>;
  nextRedSlot: number;
  nextBlueSlot: number;
}

export interface RoomJoinOutcome {
  readonly room: RoomSnapshot;
  readonly recipientSessionIds: readonly string[];
}

export interface RoomLeaveOutcome {
  readonly roomCode: string;
  readonly roomClosed: boolean;
  readonly room: RoomSnapshot | null;
  readonly remainingSessionIds: readonly string[];
}

export interface RoomManagerOptions {
  readonly rng?: Rng;
}

export class RoomManager {
  private readonly rooms = new Map<string, InternalRoom>();
  private readonly sessionToRoom = new Map<string, string>();
  private readonly rng: Rng;

  constructor(options: RoomManagerOptions = {}) {
    this.rng = options.rng ?? Math.random;
  }

  createRoom(sessionId: string, rawNickname: unknown): Result<RoomJoinOutcome> {
    if (this.sessionToRoom.has(sessionId)) {
      return err(domainError('ALREADY_IN_ROOM'));
    }

    const nickRes = validateNickname(rawNickname);
    if (!nickRes.ok) {
      return nickRes;
    }

    const roomCode = this.allocateUniqueCode();
    if (!roomCode) {
      return err({
        code: 'ROOM_FULL',
        message: 'Yeni oda kodu üretilemedi. Lütfen kısa süre sonra tekrar deneyin.',
      });
    }
    const room: InternalRoom = {
      code: roomCode,
      players: new Map(),
      nextRedSlot: 0,
      nextBlueSlot: 0,
    };
    this.rooms.set(roomCode, room);

    const added = this.addPlayerToRoom(room, sessionId, nickRes.value);
    if (!added.ok) {
      this.rooms.delete(roomCode);
      return added;
    }

    return ok({
      room: this.toSnapshot(room),
      recipientSessionIds: [...room.players.keys()],
    });
  }

  joinRoom(
    sessionId: string,
    rawRoomCode: unknown,
    rawNickname: unknown,
  ): Result<RoomJoinOutcome> {
    if (this.sessionToRoom.has(sessionId)) {
      return err(domainError('ALREADY_IN_ROOM'));
    }

    const nickRes = validateNickname(rawNickname);
    if (!nickRes.ok) {
      return nickRes;
    }

    const codeRes = validateRoomCode(rawRoomCode);
    if (!codeRes.ok) {
      // AC-6: Var olmayan veya geçersiz biçimli oda kodu ROOM_NOT_FOUND döner.
      return err(domainError('ROOM_NOT_FOUND'));
    }

    const room = this.rooms.get(codeRes.value);
    if (!room) {
      return err(domainError('ROOM_NOT_FOUND'));
    }

    const added = this.addPlayerToRoom(room, sessionId, nickRes.value);
    if (!added.ok) {
      return added;
    }

    return ok({
      room: this.toSnapshot(room),
      recipientSessionIds: [...room.players.keys()],
    });
  }

  leaveRoom(sessionId: string): Result<RoomLeaveOutcome> {
    const roomCode = this.sessionToRoom.get(sessionId);
    if (!roomCode) {
      return err(domainError('NOT_IN_ROOM'));
    }

    this.sessionToRoom.delete(sessionId);
    const room = this.rooms.get(roomCode);
    if (!room) {
      return err(domainError('NOT_IN_ROOM'));
    }

    room.players.delete(sessionId);

    if (room.players.size === 0) {
      this.rooms.delete(roomCode);
      return ok({
        roomCode,
        roomClosed: true,
        room: null,
        remainingSessionIds: [],
      });
    }

    return ok({
      roomCode,
      roomClosed: false,
      room: this.toSnapshot(room),
      remainingSessionIds: [...room.players.keys()],
    });
  }

  getRoomForSession(sessionId: string): RoomSnapshot | null {
    const roomCode = this.sessionToRoom.get(sessionId);
    if (!roomCode) {
      return null;
    }
    const room = this.rooms.get(roomCode);
    return room ? this.toSnapshot(room) : null;
  }

  getActiveRoomCount(): number {
    return this.rooms.size;
  }

  private addPlayerToRoom(
    room: InternalRoom,
    sessionId: string,
    nickname: string,
  ): Result<InternalPlayer> {
    let red = 0;
    let blue = 0;
    for (const p of room.players.values()) {
      if (p.team === 'red') red += 1;
      else blue += 1;
    }

    const teamRes = assignBalancedTeam({ red, blue });
    if (!teamRes.ok) {
      return teamRes;
    }

    const team = teamRes.value;
    const slotIndex = team === 'red' ? room.nextRedSlot++ : room.nextBlueSlot++;
    const player: InternalPlayer = {
      id: sessionId,
      nickname,
      team,
      health: INITIAL_HEALTH,
      slotIndex,
    };

    room.players.set(sessionId, player);
    this.sessionToRoom.set(sessionId, room.code);
    return ok(player);
  }

  private allocateUniqueCode(): string | null {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const candidate = generateRoomCode(this.rng);
      if (!this.rooms.has(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  private toSnapshot(room: InternalRoom): RoomSnapshot {
    const players: PlayerSnapshot[] = [];
    for (const p of room.players.values()) {
      players.push({
        id: p.id,
        nickname: p.nickname,
        team: p.team,
        weapon: getTeamWeapon(p.team).id,
        health: p.health,
        position: getSpawnPoint(p.team, p.slotIndex),
      });
    }

    return {
      roomCode: room.code,
      maxPlayers: MAX_PLAYERS_PER_ROOM,
      players,
    };
  }
}
