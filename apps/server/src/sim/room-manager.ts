import {
  aimDirectionFromAngles,
  applyRecoilShot,
  assignBalancedTeam,
  castCombatRay,
  clampPitch,
  createRecoilState,
  DEFAULT_TEAM_YAW,
  domainError,
  err,
  generateRoomCode,
  getSpawnPoint,
  getTeamWeapon,
  INITIAL_HEALTH,
  KILL_FEED_MAX_ENTRIES,
  MATCH_RESET_DELAY_MS,
  MATCH_SCORE_LIMIT,
  MAX_PLAYERS_PER_ROOM,
  normalizeYaw,
  ok,
  PLAYER_EYE_HEIGHT,
  recoverRecoil,
  resolveMovement,
  RESPAWN_DELAY_MS,
  validateNickname,
  validateRoomCode,
  type KillFeedEntry,
  type MatchStatus,
  type PlayerSnapshot,
  type RecoilState,
  type Result,
  type Rng,
  type RoomSnapshot,
  type Team,
  type Vec3,
} from '@fps/shared';

interface InternalPlayer {
  readonly id: string;
  readonly nickname: string;
  readonly team: Team;
  readonly slotIndex: number;
  health: number;
  alive: boolean;
  respawnAtMs: number | null;
  lastRespawnCountdownSec: number | null;
  position: Vec3;
  yawRad: number;
  pitchRad: number;
  moveForward: number;
  moveRight: number;
  ammo: number;
  reloading: boolean;
  reloadEndAtMs: number | null;
  lastShotAtMs: number;
  recoil: RecoilState;
  kills: number;
  deaths: number;
}

interface InternalRoom {
  readonly code: string;
  readonly players: Map<string, InternalPlayer>;
  nextRedSlot: number;
  nextBlueSlot: number;
  scores: { red: number; blue: number };
  matchStatus: MatchStatus;
  winnerTeam: Team | null;
  matchResetAtMs: number | null;
  lastMatchCountdownSec: number | null;
  killFeed: KillFeedEntry[];
  nextKillId: number;
  dirty: boolean;
  lastTickAtMs: number;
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

export interface PlayerInputPayload {
  readonly moveForward: number;
  readonly moveRight: number;
  readonly yawRad: number;
  readonly pitchRad: number;
}

export interface ShootHitOutcome {
  readonly targetId: string;
  readonly damage: number;
  readonly eliminated: boolean;
}

export interface ShootOutcome {
  readonly fired: boolean;
  readonly reloadStarted: boolean;
  readonly hit: ShootHitOutcome | null;
  readonly recoil: RecoilState;
  readonly room: RoomSnapshot | null;
  readonly recipientSessionIds: readonly string[];
}

export interface ReloadOutcome {
  readonly started: boolean;
  readonly room: RoomSnapshot | null;
  readonly recipientSessionIds: readonly string[];
}

export interface RoomTickUpdate {
  readonly room: RoomSnapshot;
  readonly recipientSessionIds: readonly string[];
}

export type Clock = () => number;

export interface RoomManagerOptions {
  readonly rng?: Rng;
  readonly clock?: Clock;
}

export class RoomManager {
  private readonly rooms = new Map<string, InternalRoom>();
  private readonly sessionToRoom = new Map<string, string>();
  private readonly rng: Rng;
  private readonly clock: Clock;

  constructor(options: RoomManagerOptions = {}) {
    this.rng = options.rng ?? Math.random;
    this.clock = options.clock ?? Date.now;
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

    const now = this.clock();
    const room: InternalRoom = {
      code: roomCode,
      players: new Map(),
      nextRedSlot: 0,
      nextBlueSlot: 0,
      scores: { red: 0, blue: 0 },
      matchStatus: 'active',
      winnerTeam: null,
      matchResetAtMs: null,
      lastMatchCountdownSec: null,
      killFeed: [],
      nextKillId: 1,
      dirty: false,
      lastTickAtMs: now,
    };
    this.rooms.set(roomCode, room);

    const added = this.addPlayerToRoom(room, sessionId, nickRes.value);
    if (!added.ok) {
      this.rooms.delete(roomCode);
      return added;
    }

    return ok({
      room: this.toSnapshot(room, now),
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
      room: this.toSnapshot(room, this.clock()),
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
      room: this.toSnapshot(room, this.clock()),
      remainingSessionIds: [...room.players.keys()],
    });
  }

  setPlayerInput(sessionId: string, input: PlayerInputPayload): Result<void> {
    const found = this.findPlayer(sessionId);
    if (!found) {
      return err(domainError('NOT_IN_ROOM'));
    }
    const { room, player } = found;
    if (room.matchStatus !== 'active' || !player.alive) {
      player.moveForward = 0;
      player.moveRight = 0;
      return ok(undefined);
    }

    const nextYaw = normalizeYaw(input.yawRad);
    const nextPitch = clampPitch(input.pitchRad);
    if (nextYaw !== player.yawRad || nextPitch !== player.pitchRad) {
      player.yawRad = nextYaw;
      player.pitchRad = nextPitch;
      room.dirty = true;
    }

    player.moveForward = Math.max(-1, Math.min(1, input.moveForward));
    player.moveRight = Math.max(-1, Math.min(1, input.moveRight));
    return ok(undefined);
  }

  handleShoot(sessionId: string, nowMs: number = this.clock()): Result<ShootOutcome> {
    const found = this.findPlayer(sessionId);
    if (!found) {
      return err(domainError('NOT_IN_ROOM'));
    }
    const { room, player } = found;
    const weapon = getTeamWeapon(player.team);

    if (room.matchStatus !== 'active' || !player.alive || player.reloading) {
      return ok({
        fired: false,
        reloadStarted: false,
        hit: null,
        recoil: player.recoil,
        room: null,
        recipientSessionIds: [],
      });
    }

    if (nowMs - player.lastShotAtMs < weapon.fireIntervalMs) {
      return ok({
        fired: false,
        reloadStarted: false,
        hit: null,
        recoil: player.recoil,
        room: null,
        recipientSessionIds: [],
      });
    }

    // Boş şarjörde otomatik doldurma başlat
    if (player.ammo <= 0) {
      player.reloading = true;
      player.reloadEndAtMs = nowMs + weapon.reloadMs;
      room.dirty = false;
      return ok({
        fired: false,
        reloadStarted: true,
        hit: null,
        recoil: player.recoil,
        room: this.toSnapshot(room, nowMs),
        recipientSessionIds: [...room.players.keys()],
      });
    }

    player.ammo -= 1;
    player.lastShotAtMs = nowMs;

    // Mevcut geri tepme sapmasını atış ışınına uygula, ardından sonraki atış için geri tepmeyi artır
    const effectiveYaw = normalizeYaw(player.yawRad + player.recoil.yawRad);
    const effectivePitch = clampPitch(player.pitchRad + player.recoil.pitchRad);
    player.recoil = applyRecoilShot(weapon.id, player.recoil);

    const origin: Vec3 = {
      x: player.position.x,
      y: PLAYER_EYE_HEIGHT,
      z: player.position.z,
    };
    const dir = aimDirectionFromAngles(effectiveYaw, effectivePitch);

    const targets = [...room.players.values()].map((p) => ({
      id: p.id,
      team: p.team,
      alive: p.alive,
      position: p.position,
    }));

    const rayHit = castCombatRay(origin, dir, targets, player.id);
    let hitOutcome: ShootHitOutcome | null = null;

    // BR-4: Dost ateşi kapalı — yalnızca rakip takıma hasar ve skor işlenir
    if (rayHit && rayHit.team !== player.team) {
      const target = room.players.get(rayHit.targetId);
      if (target && target.alive) {
        target.health = Math.max(0, target.health - weapon.damage);
        const eliminated = target.health === 0;

        if (eliminated) {
          target.alive = false;
          target.respawnAtMs = nowMs + RESPAWN_DELAY_MS;
          target.lastRespawnCountdownSec = Math.ceil(RESPAWN_DELAY_MS / 1000);
          target.moveForward = 0;
          target.moveRight = 0;
          target.reloading = false;
          target.reloadEndAtMs = null;
          target.recoil = createRecoilState();
          target.deaths += 1;

          player.kills += 1;
          room.scores[player.team] += 1;

          room.killFeed.push({
            id: room.nextKillId++,
            killerNickname: player.nickname,
            killerTeam: player.team,
            victimNickname: target.nickname,
            victimTeam: target.team,
            weapon: weapon.id,
            atMs: nowMs,
          });
          if (room.killFeed.length > KILL_FEED_MAX_ENTRIES) {
            room.killFeed.splice(0, room.killFeed.length - KILL_FEED_MAX_ENTRIES);
          }

          // BR-6: İlk 30 takım skorunda maç biter
          if (room.scores[player.team] >= MATCH_SCORE_LIMIT) {
            room.matchStatus = 'match_end';
            room.winnerTeam = player.team;
            room.matchResetAtMs = nowMs + MATCH_RESET_DELAY_MS;
            room.lastMatchCountdownSec = Math.ceil(MATCH_RESET_DELAY_MS / 1000);
            for (const p of room.players.values()) {
              p.moveForward = 0;
              p.moveRight = 0;
              p.reloading = false;
              p.reloadEndAtMs = null;
            }
          }
        }

        hitOutcome = {
          targetId: target.id,
          damage: weapon.damage,
          eliminated,
        };
      }
    }

    room.dirty = false;
    return ok({
      fired: true,
      reloadStarted: false,
      hit: hitOutcome,
      recoil: player.recoil,
      room: this.toSnapshot(room, nowMs),
      recipientSessionIds: [...room.players.keys()],
    });
  }

  handleReload(sessionId: string, nowMs: number = this.clock()): Result<ReloadOutcome> {
    const found = this.findPlayer(sessionId);
    if (!found) {
      return err(domainError('NOT_IN_ROOM'));
    }
    const { room, player } = found;
    const weapon = getTeamWeapon(player.team);

    if (
      room.matchStatus !== 'active' ||
      !player.alive ||
      player.reloading ||
      player.ammo >= weapon.magazineSize
    ) {
      return ok({ started: false, room: null, recipientSessionIds: [] });
    }

    player.reloading = true;
    player.reloadEndAtMs = nowMs + weapon.reloadMs;
    room.dirty = false;
    return ok({
      started: true,
      room: this.toSnapshot(room, nowMs),
      recipientSessionIds: [...room.players.keys()],
    });
  }

  /**
   * Sabit tick adımı: hareket, geri tepme toparlanması, doldurma, 3 sn respawn ve 5 sn maç sıfırlama.
   * M-1: Yalnızca o tick içinde durumu gerçekten değişen (dirty) odaları döndürür.
   */
  tick(nowMs: number = this.clock()): readonly RoomTickUpdate[] {
    const updates: RoomTickUpdate[] = [];

    for (const room of this.rooms.values()) {
      const elapsedMs = Math.max(0, Math.min(nowMs - room.lastTickAtMs, 100));
      room.lastTickAtMs = nowMs;

      let changed = room.dirty;
      room.dirty = false;

      if (room.matchStatus === 'match_end') {
        if (room.matchResetAtMs !== null) {
          if (nowMs >= room.matchResetAtMs) {
            this.resetMatch(room);
            changed = true;
          } else {
            const sec = Math.max(0, Math.ceil((room.matchResetAtMs - nowMs) / 1000));
            if (sec !== room.lastMatchCountdownSec) {
              room.lastMatchCountdownSec = sec;
              changed = true;
            }
          }
        }
      } else {
        for (const player of room.players.values()) {
          const weapon = getTeamWeapon(player.team);

          // BR-5: 3000 ms sonra yeniden doğma (+ saniye geri sayım yayını)
          if (!player.alive && player.respawnAtMs !== null) {
            if (nowMs >= player.respawnAtMs) {
              player.alive = true;
              player.health = INITIAL_HEALTH;
              player.respawnAtMs = null;
              player.lastRespawnCountdownSec = null;
              player.ammo = weapon.magazineSize;
              player.reloading = false;
              player.reloadEndAtMs = null;
              player.recoil = createRecoilState();
              player.position = getSpawnPoint(player.team, player.slotIndex);
              player.yawRad = DEFAULT_TEAM_YAW[player.team];
              player.pitchRad = 0;
              changed = true;
            } else {
              const sec = Math.max(0, Math.ceil((player.respawnAtMs - nowMs) / 1000));
              if (sec !== player.lastRespawnCountdownSec) {
                player.lastRespawnCountdownSec = sec;
                changed = true;
              }
            }
            continue;
          }

          if (!player.alive) {
            continue;
          }

          // Şarjör doldurma tamamlama
          if (player.reloading && player.reloadEndAtMs !== null && nowMs >= player.reloadEndAtMs) {
            player.ammo = weapon.magazineSize;
            player.reloading = false;
            player.reloadEndAtMs = null;
            changed = true;
          }

          // Ateş kesilince deterministik geri tepme toparlanması
          if (
            (player.recoil.pitchRad !== 0 || player.recoil.yawRad !== 0) &&
            nowMs - player.lastShotAtMs >= weapon.fireIntervalMs &&
            elapsedMs > 0
          ) {
            player.recoil = recoverRecoil(weapon.id, player.recoil, elapsedMs);
          }

          // Yatay hareket ve çarpışma çözümü
          if ((player.moveForward !== 0 || player.moveRight !== 0) && elapsedMs > 0) {
            const nextPos = resolveMovement(
              player.position,
              {
                moveForward: player.moveForward,
                moveRight: player.moveRight,
                yawRad: player.yawRad,
              },
              elapsedMs / 1000,
            );
            if (nextPos.x !== player.position.x || nextPos.z !== player.position.z) {
              player.position = nextPos;
              changed = true;
            }
          }
        }
      }

      if (changed) {
        updates.push({
          room: this.toSnapshot(room, nowMs),
          recipientSessionIds: [...room.players.keys()],
        });
      }
    }

    return updates;
  }

  getPlayerRecoil(sessionId: string): RecoilState | null {
    return this.findPlayer(sessionId)?.player.recoil ?? null;
  }

  getRoomForSession(sessionId: string): RoomSnapshot | null {
    const roomCode = this.sessionToRoom.get(sessionId);
    if (!roomCode) {
      return null;
    }
    const room = this.rooms.get(roomCode);
    return room ? this.toSnapshot(room, room.lastTickAtMs) : null;
  }

  getActiveRoomCount(): number {
    return this.rooms.size;
  }

  private findPlayer(
    sessionId: string,
  ): { readonly room: InternalRoom; readonly player: InternalPlayer } | null {
    const roomCode = this.sessionToRoom.get(sessionId);
    if (!roomCode) return null;
    const room = this.rooms.get(roomCode);
    if (!room) return null;
    const player = room.players.get(sessionId);
    if (!player) return null;
    return { room, player };
  }

  private resetMatch(room: InternalRoom): void {
    room.scores = { red: 0, blue: 0 };
    room.matchStatus = 'active';
    room.winnerTeam = null;
    room.matchResetAtMs = null;
    room.lastMatchCountdownSec = null;
    room.killFeed = [];

    for (const player of room.players.values()) {
      const weapon = getTeamWeapon(player.team);
      player.health = INITIAL_HEALTH;
      player.alive = true;
      player.respawnAtMs = null;
      player.lastRespawnCountdownSec = null;
      player.position = getSpawnPoint(player.team, player.slotIndex);
      player.yawRad = DEFAULT_TEAM_YAW[player.team];
      player.pitchRad = 0;
      player.moveForward = 0;
      player.moveRight = 0;
      player.ammo = weapon.magazineSize;
      player.reloading = false;
      player.reloadEndAtMs = null;
      player.lastShotAtMs = -Infinity;
      player.recoil = createRecoilState();
      player.kills = 0;
      player.deaths = 0;
    }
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
    const weapon = getTeamWeapon(team);
    const player: InternalPlayer = {
      id: sessionId,
      nickname,
      team,
      slotIndex,
      health: INITIAL_HEALTH,
      alive: true,
      respawnAtMs: null,
      lastRespawnCountdownSec: null,
      position: getSpawnPoint(team, slotIndex),
      yawRad: DEFAULT_TEAM_YAW[team],
      pitchRad: 0,
      moveForward: 0,
      moveRight: 0,
      ammo: weapon.magazineSize,
      reloading: false,
      reloadEndAtMs: null,
      lastShotAtMs: -Infinity,
      recoil: createRecoilState(),
      kills: 0,
      deaths: 0,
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

  private toSnapshot(room: InternalRoom, nowMs: number): RoomSnapshot {
    const players: PlayerSnapshot[] = [];
    for (const p of room.players.values()) {
      const weapon = getTeamWeapon(p.team);
      players.push({
        id: p.id,
        nickname: p.nickname,
        team: p.team,
        weapon: weapon.id,
        health: p.health,
        position: p.position,
        yawRad: p.yawRad,
        pitchRad: p.pitchRad,
        ammo: p.ammo,
        maxAmmo: weapon.magazineSize,
        reloading: p.reloading,
        alive: p.alive,
        respawnAtMs: p.respawnAtMs,
        kills: p.kills,
        deaths: p.deaths,
      });
    }

    return {
      roomCode: room.code,
      maxPlayers: MAX_PLAYERS_PER_ROOM,
      players,
      scores: { red: room.scores.red, blue: room.scores.blue },
      scoreLimit: MATCH_SCORE_LIMIT,
      matchStatus: room.matchStatus,
      winnerTeam: room.winnerTeam,
      matchResetAtMs: room.matchResetAtMs,
      serverTimeMs: nowMs,
      killFeed: [...room.killFeed],
    };
  }
}
