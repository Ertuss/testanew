import {
  aimDirectionFromAngles,
  applyRecoilShot,
  assignBalancedTeam,
  castCombatRay,
  clampPitch,
  createPlayerMotionState,
  createRecoilState,
  DEFAULT_TEAM_YAW,
  domainError,
  err,
  generateRoomCode,
  getSpawnPoint,
  getTeamWeapon,
  INITIAL_HEALTH,
  isAudibleLanding,
  JUMP_BUFFER_MS,
  KILL_FEED_MAX_ENTRIES,
  MATCH_RESET_DELAY_MS,
  MATCH_SCORE_LIMIT,
  MAX_PLAYERS_PER_ROOM,
  normalizeYaw,
  ok,
  PLAYER_EYE_HEIGHT,
  recoverRecoil,
  RESPAWN_DELAY_MS,
  roundPosition,
  stepPlayerMotion,
  validateNickname,
  validateRoomCode,
  type KillFeedEntry,
  type MatchStatus,
  type PlayerMotionState,
  type PlayerSnapshot,
  type PlayerSoundKind,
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
  /** Yetkili konum (0,1 mm'ye yuvarlanmış; y gerçek yükseklik). */
  position: Vec3;
  /** Ortak fizik durumu: hız, yerde/havada, alt adım artığı (spec 0004). */
  motion: PlayerMotionState;
  yawRad: number;
  pitchRad: number;
  moveForward: number;
  moveRight: number;
  quietWalk: boolean;
  /** Bekleyen zıplama isteğinin geliş zamanı; JUMP_BUFFER_MS içinde ilk yerde olunan anda uygulanır. */
  jumpRequestedAtMs: number | null;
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
  readonly quietWalk?: boolean;
}

/** Yetkili hareketten üretilen uzak oyuncu sesi; yalnızca aynı odadaki diğer oyunculara gider. */
export interface RoomSoundEvent {
  readonly playerId: string;
  readonly sound: PlayerSoundKind;
  readonly origin: Vec3;
  readonly recipientSessionIds: readonly string[];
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
  private pendingSounds: RoomSoundEvent[] = [];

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
      player.quietWalk = false;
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
    player.quietWalk = input.quietWalk === true;
    return ok(undefined);
  }

  /**
   * Zıplama isteği (AC-1): yalnızca canlı oyuncu ve aktif maçta kabul edilir. İstek
   * JUMP_BUFFER_MS boyunca saklanır ve tick alt adımlarında ilk yerde olunan anda uygulanır;
   * süresi geçen istek düşer (havada basılan Space sonradan zıplatmaz).
   */
  requestJump(sessionId: string, nowMs: number = this.clock()): Result<{ readonly accepted: boolean }> {
    const found = this.findPlayer(sessionId);
    if (!found) {
      return err(domainError('NOT_IN_ROOM'));
    }
    const { room, player } = found;
    if (room.matchStatus !== 'active' || !player.alive) {
      return ok({ accepted: false });
    }
    player.jumpRequestedAtMs = nowMs;
    return ok({ accepted: true });
  }

  /** Son tick'lerde üretilen adım/iniş seslerini döndürür ve kuyruğu boşaltır. */
  drainSoundEvents(): readonly RoomSoundEvent[] {
    const events = this.pendingSounds;
    this.pendingSounds = [];
    return events;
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

    // Işın oyuncunun gerçek göz yüksekliğinden çıkar (havada / kasa üstünde de doğru).
    const origin: Vec3 = {
      x: player.position.x,
      y: player.position.y + PLAYER_EYE_HEIGHT,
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
          target.quietWalk = false;
          target.jumpRequestedAtMs = null;
          // Ölü beden yatay kaymaz; havadaysa yer çekimiyle düşer.
          target.motion = { ...target.motion, vx: 0, vz: 0 };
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
              p.quietWalk = false;
              p.jumpRequestedAtMs = null;
              // match_end: yatay hareket yok; havadaki oyuncu yer çekimiyle iner.
              p.motion = { ...p.motion, vx: 0, vz: 0 };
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
        for (const player of room.players.values()) {
          if (this.advanceMotion(room, player, elapsedMs, nowMs, false)) changed = true;
        }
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
              this.placeAtSpawn(player);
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
            if (this.advanceMotion(room, player, elapsedMs, nowMs, false)) changed = true;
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

          // Ortak fizik: yer çekimi, zıplama tamponu, yatay hareket ve çarpışma (girdi sıfırken de)
          if (this.advanceMotion(room, player, elapsedMs, nowMs, true)) changed = true;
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

  /**
   * Oyuncunun hareket durumunu bir tick ilerletir; konum ya da yerde/havada durumu değiştiyse true.
   * `active` false iken (ölü / match_end) girdi ve zıplama yok, yalnızca yer çekimi.
   */
  private advanceMotion(
    room: InternalRoom,
    player: InternalPlayer,
    elapsedMs: number,
    nowMs: number,
    active: boolean,
  ): boolean {
    if (elapsedMs <= 0) return false;

    if (player.jumpRequestedAtMs !== null && nowMs - player.jumpRequestedAtMs > JUMP_BUFFER_MS) {
      player.jumpRequestedAtMs = null;
    }
    const wantsJump = active && player.jumpRequestedAtMs !== null;

    const res = stepPlayerMotion(
      player.motion,
      {
        moveForward: active ? player.moveForward : 0,
        moveRight: active ? player.moveRight : 0,
        yawRad: player.yawRad,
        quietWalk: active && player.quietWalk,
        jump: wantsJump,
      },
      elapsedMs / 1000,
    );
    const wasGrounded = player.motion.grounded;
    player.motion = res.state;
    if (res.jumped) {
      player.jumpRequestedAtMs = null;
    }

    const next = roundPosition(res.state.position);
    const moved =
      next.x !== player.position.x || next.y !== player.position.y || next.z !== player.position.z;
    if (moved) {
      player.position = next;
    }

    if (active && player.alive) {
      const others = [...room.players.keys()].filter((id) => id !== player.id);
      for (let i = 0; i < res.footsteps; i += 1) {
        this.pendingSounds.push({
          playerId: player.id,
          sound: 'footstep',
          origin: player.position,
          recipientSessionIds: others,
        });
      }
      if (isAudibleLanding(res.landedDropM)) {
        this.pendingSounds.push({
          playerId: player.id,
          sound: 'land',
          origin: player.position,
          recipientSessionIds: others,
        });
      }
    }

    return moved || wasGrounded !== res.state.grounded;
  }

  private placeAtSpawn(player: InternalPlayer): void {
    const spawn = getSpawnPoint(player.team, player.slotIndex);
    player.position = spawn;
    player.motion = createPlayerMotionState(spawn);
    player.jumpRequestedAtMs = null;
    player.quietWalk = false;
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
      this.placeAtSpawn(player);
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
    const spawn = getSpawnPoint(team, slotIndex);
    const player: InternalPlayer = {
      id: sessionId,
      nickname,
      team,
      slotIndex,
      health: INITIAL_HEALTH,
      alive: true,
      respawnAtMs: null,
      lastRespawnCountdownSec: null,
      position: spawn,
      motion: createPlayerMotionState(spawn),
      yawRad: DEFAULT_TEAM_YAW[team],
      pitchRad: 0,
      moveForward: 0,
      moveRight: 0,
      quietWalk: false,
      jumpRequestedAtMs: null,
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
        grounded: p.motion.grounded,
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
