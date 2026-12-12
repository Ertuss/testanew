import {
  applyRecoilShot,
  clampPitch,
  createRecoilState,
  ERROR_MESSAGES_TR,
  getTeamWeapon,
  normalizeYaw,
  recoverRecoil,
  validateNickname,
  type RecoilState,
  type RoomSnapshot,
  type ServerMessage,
  type Vec3,
} from '@fps/shared';
import type { SoundId } from './audio.js';
import type { Transport } from './transport.js';

export type ScreenStatus = 'empty' | 'loading' | 'error' | 'success' | 'disconnected';

export type LastAction =
  | { readonly kind: 'create_room'; readonly nickname: string }
  | { readonly kind: 'join_room'; readonly roomCode: string; readonly nickname: string };

export type SoundEvent =
  | { readonly kind: 'local'; readonly sound: SoundId }
  | { readonly kind: 'remote'; readonly sound: SoundId; readonly origin: Vec3 };

/**
 * Spec 0005: oyun asset'lerinin yükleme durumu. `idle`: yükleme hiç başlamadı (ör. `?testMode=1`) —
 * oyun ekranını engellemez; yalnızca `loading` ve `error` oda ekranını örter.
 */
export type AssetStatus =
  | { readonly phase: 'idle' }
  | { readonly phase: 'loading'; readonly progress: number }
  | { readonly phase: 'error'; readonly failedAsset: string }
  | { readonly phase: 'ready' };

/** Yükleme veya hata ekranı oda ekranını örtüyor mu (spec 0005 AC-7, AC-8). */
export function isAssetGateBlocking(status: AssetStatus): boolean {
  return status.phase === 'loading' || status.phase === 'error';
}

export interface AppState {
  readonly status: ScreenStatus;
  readonly playerId: string | null;
  readonly room: RoomSnapshot | null;
  readonly errorMessage: string | null;
  readonly lastAction: LastAction | null;
  readonly isLeaving: boolean;
  readonly pointerLocked: boolean;
  readonly scoreboardOpen: boolean;
  readonly hitMarkerActive: boolean;
  readonly hitMarkerEliminated: boolean;
  readonly localYawRad: number;
  readonly localPitchRad: number;
  readonly recoil: RecoilState;
  readonly fps: number;
  readonly pingMs: number | null;
  readonly audioVolume: number;
  readonly audioMuted: boolean;
  readonly assetStatus: AssetStatus;
}

/** Sunucuya en son gönderilen hareket/nişan girdisi. */
export interface SentInput {
  readonly moveForward: number;
  readonly moveRight: number;
  readonly yawRad: number;
  readonly pitchRad: number;
  readonly quietWalk: boolean;
}

/**
 * Girdi gönderim kararı: hareket ederken (30 Hz zorunlu gönderimde) ya da herhangi bir alan
 * değiştiğinde — yalnızca `Shift` değişse bile (spec 0004 AC-7) — gönderilir.
 */
export function shouldSendInput(
  last: SentInput | null,
  next: SentInput,
  forceWhenMoving: boolean,
): boolean {
  if (forceWhenMoving && (next.moveForward !== 0 || next.moveRight !== 0)) return true;
  if (!last) return true;
  return (
    next.moveForward !== last.moveForward ||
    next.moveRight !== last.moveRight ||
    next.yawRad !== last.yawRad ||
    next.pitchRad !== last.pitchRad ||
    next.quietWalk !== last.quietWalk
  );
}

export type StateListener = (state: AppState) => void;
export type SoundListener = (event: SoundEvent) => void;

const HIT_MARKER_DURATION_MS = 180;

export class AppStateStore {
  private state: AppState = {
    status: 'empty',
    playerId: null,
    room: null,
    errorMessage: null,
    lastAction: null,
    isLeaving: false,
    pointerLocked: false,
    scoreboardOpen: false,
    hitMarkerActive: false,
    hitMarkerEliminated: false,
    localYawRad: 0,
    localPitchRad: 0,
    recoil: createRecoilState(),
    fps: 0,
    pingMs: null,
    audioVolume: 0.7,
    audioMuted: false,
    assetStatus: { phase: 'idle' },
  };

  private lastShotAtMs = -Infinity;
  private hitMarkerTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<StateListener>();
  private readonly soundListeners = new Set<SoundListener>();
  private readonly unsubMessage: () => void;
  private readonly unsubDisconnect: () => void;
  private readonly clock: () => number;
  private assetRetryHandler: (() => void) | null = null;

  constructor(
    private readonly transport: Transport,
    clock: () => number = Date.now,
  ) {
    this.clock = clock;
    this.unsubMessage = transport.onMessage((msg) => this.handleServerMessage(msg));
    this.unsubDisconnect = transport.onDisconnect(() => this.handleDisconnect());
  }

  getState(): AppState {
    return this.state;
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onSound(listener: SoundListener): () => void {
    this.soundListeners.add(listener);
    return () => {
      this.soundListeners.delete(listener);
    };
  }

  async createRoom(rawNickname: string): Promise<void> {
    const nick = validateNickname(rawNickname);
    if (!nick.ok) {
      this.setState({
        ...this.emptyBaseState(),
        status: 'error',
        errorMessage: nick.error.message,
      });
      return;
    }

    const action: LastAction = { kind: 'create_room', nickname: nick.value };
    this.setState({
      ...this.emptyBaseState(),
      status: 'loading',
      lastAction: action,
    });

    try {
      await this.transport.connect();
      this.transport.send({ type: 'create_room', nickname: nick.value });
    } catch {
      this.setState({
        ...this.emptyBaseState(),
        status: 'error',
        errorMessage: ERROR_MESSAGES_TR.CONNECTION_ERROR,
        lastAction: action,
      });
    }
  }

  async joinRoom(rawRoomCode: string, rawNickname: string): Promise<void> {
    const nick = validateNickname(rawNickname);
    if (!nick.ok) {
      this.setState({
        ...this.emptyBaseState(),
        status: 'error',
        errorMessage: nick.error.message,
      });
      return;
    }

    const trimmedCode = rawRoomCode.trim();
    const action: LastAction = {
      kind: 'join_room',
      roomCode: trimmedCode,
      nickname: nick.value,
    };

    this.setState({
      ...this.emptyBaseState(),
      status: 'loading',
      lastAction: action,
    });

    try {
      await this.transport.connect();
      this.transport.send({
        type: 'join_room',
        roomCode: trimmedCode,
        nickname: nick.value,
      });
    } catch {
      this.setState({
        ...this.emptyBaseState(),
        status: 'error',
        errorMessage: ERROR_MESSAGES_TR.CONNECTION_ERROR,
        lastAction: action,
      });
    }
  }

  leaveRoom(): void {
    if (this.state.status === 'success') {
      if (this.state.isLeaving) {
        return;
      }
      this.setState({ ...this.state, isLeaving: true, pointerLocked: false });
      try {
        this.transport.send({ type: 'leave_room' });
      } catch {
        this.returnToLobby();
      }
      return;
    }
    this.returnToLobby();
  }

  returnToLobby(): void {
    this.clearHitMarkerTimer();
    this.transport.disconnect();
    this.setState(this.emptyBaseState());
  }

  async retryLastAction(): Promise<void> {
    const action = this.state.lastAction;
    if (!action) {
      this.returnToLobby();
      return;
    }
    if (action.kind === 'create_room') {
      await this.createRoom(action.nickname);
    } else {
      await this.joinRoom(action.roomCode, action.nickname);
    }
  }

  setPointerLocked(locked: boolean): void {
    if (this.state.pointerLocked === locked) return;
    this.setState({
      ...this.state,
      pointerLocked: locked,
      scoreboardOpen: locked ? this.state.scoreboardOpen : false,
    });
  }

  setScoreboardOpen(open: boolean): void {
    if (this.state.scoreboardOpen === open) return;
    this.setState({ ...this.state, scoreboardOpen: open });
  }

  setFps(fps: number): void {
    const safe = Number.isFinite(fps) ? Math.max(0, Math.min(120, Math.round(fps))) : 0;
    if (this.state.fps === safe) return;
    this.setState({ ...this.state, fps: safe });
  }

  setAudioVolume(volume: number): void {
    const clamped = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 0;
    if (this.state.audioVolume === clamped) return;
    this.setState({ ...this.state, audioVolume: clamped });
  }

  setAssetStatus(status: AssetStatus): void {
    const prev = this.state.assetStatus;
    const next: AssetStatus =
      status.phase === 'loading'
        ? { phase: 'loading', progress: Math.max(0, Math.min(100, Math.round(status.progress))) }
        : status;
    if (
      prev.phase === next.phase &&
      (next.phase !== 'loading' || (prev.phase === 'loading' && prev.progress === next.progress)) &&
      (next.phase !== 'error' || (prev.phase === 'error' && prev.failedAsset === next.failedAsset))
    ) {
      return;
    }
    this.setState({ ...this.state, assetStatus: next });
  }

  /** Hata ekranındaki "Yeniden dene" düğmesinin çağıracağı işlem (main.ts bağlar). */
  setAssetRetryHandler(handler: (() => void) | null): void {
    this.assetRetryHandler = handler;
  }

  retryAssets(): void {
    if (this.state.assetStatus.phase !== 'error') return;
    this.assetRetryHandler?.();
  }

  setAudioMuted(muted: boolean): void {
    if (this.state.audioMuted === muted) return;
    this.setState({ ...this.state, audioMuted: muted });
  }

  toggleAudioMuted(): void {
    this.setAudioMuted(!this.state.audioMuted);
  }

  sendPing(nowMs: number = this.clock()): void {
    if (this.state.status !== 'success') return;
    try {
      this.transport.send({ type: 'ping', clientTimeMs: nowMs });
    } catch {
      // Bağlantı koptuysa onDisconnect durumu yönetir
    }
  }

  updateLocalLook(deltaYawRad: number, deltaPitchRad: number): void {
    if (this.state.status !== 'success') return;
    const self = this.getSelfPlayer();
    if (!self || !self.alive || this.state.room?.matchStatus !== 'active') return;

    const nextYaw = normalizeYaw(this.state.localYawRad + deltaYawRad);
    const nextPitch = clampPitch(this.state.localPitchRad + deltaPitchRad);
    if (nextYaw !== this.state.localYawRad || nextPitch !== this.state.localPitchRad) {
      this.setState({
        ...this.state,
        localYawRad: nextYaw,
        localPitchRad: nextPitch,
      });
    }
  }

  sendInput(moveForward: number, moveRight: number, quietWalk = false): void {
    if (this.state.status !== 'success') return;
    const self = this.getSelfPlayer();
    if (!self || !self.alive || this.state.room?.matchStatus !== 'active') return;

    try {
      this.transport.send({
        type: 'player_input',
        moveForward,
        moveRight,
        yawRad: this.state.localYawRad,
        pitchRad: this.state.localPitchRad,
        // Sunucu alan yoksa false sayar
        ...(quietWalk ? { quietWalk: true } : {}),
      });
    } catch {
      // Bağlantı koptuysa onDisconnect durumu yönetir
    }
  }

  /**
   * Zıplama (spec 0004 AC-1): yalnızca oyun içinde (pointerLocked), canlı, aktif maçta ve yerel
   * öngörücü yerdeyken gönderilir. Önce güncel girdi (`flushInput`), sonra `jump` gider; böylece
   * sunucu kalkış momentumunu güncel yönle hesaplar. Gönderildiyse true.
   */
  jump(localGrounded: boolean, flushInput?: () => void): boolean {
    if (this.state.status !== 'success' || !this.state.pointerLocked || !localGrounded) return false;
    const self = this.getSelfPlayer();
    if (!self || !self.alive || this.state.room?.matchStatus !== 'active') return false;

    flushInput?.();
    try {
      this.transport.send({ type: 'jump' });
    } catch {
      // Bağlantı koptuysa onDisconnect durumu yönetir
    }
    return true;
  }

  shoot(nowMs: number = this.clock()): void {
    if (this.state.status !== 'success' || !this.state.pointerLocked) return;
    const self = this.getSelfPlayer();
    if (!self || !self.alive || this.state.room?.matchStatus !== 'active' || self.reloading) {
      return;
    }

    const weapon = getTeamWeapon(self.team);
    if (nowMs - this.lastShotAtMs < weapon.fireIntervalMs) {
      return;
    }

    this.lastShotAtMs = nowMs;
    if (self.ammo > 0) {
      const nextRecoil = applyRecoilShot(weapon.id, this.state.recoil);
      this.setState({ ...this.state, recoil: nextRecoil });
      this.emitSound({
        kind: 'local',
        sound: weapon.id === 'AK-47' ? 'ak47_shot' : 'm4_shot',
      });
    } else {
      this.emitSound({ kind: 'local', sound: 'empty_click' });
    }

    try {
      this.transport.send({ type: 'shoot' });
    } catch {
      // Bağlantı koptuysa onDisconnect durumu yönetir
    }
  }

  reload(): void {
    if (this.state.status !== 'success') return;
    const self = this.getSelfPlayer();
    if (!self || !self.alive || this.state.room?.matchStatus !== 'active' || self.reloading) {
      return;
    }
    if (self.ammo >= self.maxAmmo) return;

    try {
      this.transport.send({ type: 'reload' });
    } catch {
      // Bağlantı koptuysa onDisconnect durumu yönetir
    }
  }

  stepVisualRecoil(elapsedMs: number, nowMs: number = this.clock()): void {
    if (this.state.status !== 'success') return;
    if (this.state.recoil.pitchRad === 0 && this.state.recoil.yawRad === 0) return;

    const self = this.getSelfPlayer();
    if (!self) return;
    const weapon = getTeamWeapon(self.team);
    if (nowMs - this.lastShotAtMs < weapon.fireIntervalMs) return;

    const nextRecoil = recoverRecoil(weapon.id, this.state.recoil, elapsedMs);
    if (
      nextRecoil.pitchRad !== this.state.recoil.pitchRad ||
      nextRecoil.yawRad !== this.state.recoil.yawRad ||
      nextRecoil.shotIndex !== this.state.recoil.shotIndex
    ) {
      this.setState({ ...this.state, recoil: nextRecoil });
    }
  }

  dispose(): void {
    this.clearHitMarkerTimer();
    this.unsubMessage();
    this.unsubDisconnect();
    this.listeners.clear();
    this.soundListeners.clear();
  }

  private getSelfPlayer() {
    if (!this.state.room || !this.state.playerId) return null;
    return this.state.room.players.find((p) => p.id === this.state.playerId) ?? null;
  }

  /**
   * L-2: Oturum boyu ses tercihleri (audioVolume, audioMuted) oda çıkış/girişinde korunur.
   */
  private emptyBaseState(): AppState {
    return {
      status: 'empty',
      playerId: null,
      room: null,
      errorMessage: null,
      lastAction: null,
      isLeaving: false,
      pointerLocked: false,
      scoreboardOpen: false,
      hitMarkerActive: false,
      hitMarkerEliminated: false,
      localYawRad: 0,
      localPitchRad: 0,
      recoil: createRecoilState(),
      fps: 0,
      pingMs: null,
      audioVolume: this.state.audioVolume,
      audioMuted: this.state.audioMuted,
      // Spec 0005: asset'ler oturum boyunca bir kez yüklenir; oda çıkış/girişinde durum korunur
      assetStatus: this.state.assetStatus,
    };
  }

  private clearHitMarkerTimer(): void {
    if (this.hitMarkerTimer !== null) {
      clearTimeout(this.hitMarkerTimer);
      this.hitMarkerTimer = null;
    }
  }

  private emitSound(event: SoundEvent): void {
    for (const listener of this.soundListeners) {
      listener(event);
    }
  }

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'room_joined': {
        const self = msg.room.players.find((p) => p.id === msg.playerId);
        this.lastShotAtMs = -Infinity;
        this.setState({
          ...this.state,
          status: 'success',
          playerId: msg.playerId,
          room: msg.room,
          errorMessage: null,
          isLeaving: false,
          pointerLocked: false,
          scoreboardOpen: false,
          localYawRad: self?.yawRad ?? 0,
          localPitchRad: self?.pitchRad ?? 0,
          recoil: createRecoilState(),
          pingMs: null,
        });
        break;
      }
      case 'room_state': {
        if (this.state.status !== 'success') break;
        const prevSelf = this.getSelfPlayer();
        const nextSelf = msg.room.players.find((p) => p.id === this.state.playerId);
        const justRespawned = prevSelf !== null && !prevSelf.alive && Boolean(nextSelf?.alive);
        const matchJustReset =
          this.state.room?.matchStatus === 'match_end' && msg.room.matchStatus === 'active';

        // Manuel R veya boş şarjör otomatik doldurma başlangıcında doldurma sesi
        if (
          prevSelf &&
          nextSelf &&
          !prevSelf.reloading &&
          nextSelf.reloading &&
          nextSelf.alive &&
          msg.room.matchStatus === 'active'
        ) {
          this.emitSound({ kind: 'local', sound: 'reload' });
        }

        // Can düşüşünde hasar alma sesi
        if (prevSelf && nextSelf && prevSelf.alive && nextSelf.health < prevSelf.health) {
          this.emitSound({ kind: 'local', sound: 'damage_taken' });
        }

        this.setState({
          ...this.state,
          room: msg.room,
          localYawRad:
            justRespawned || matchJustReset ? (nextSelf?.yawRad ?? 0) : this.state.localYawRad,
          localPitchRad:
            justRespawned || matchJustReset ? (nextSelf?.pitchRad ?? 0) : this.state.localPitchRad,
          recoil:
            justRespawned || matchJustReset || !nextSelf?.alive
              ? createRecoilState()
              : this.state.recoil,
        });
        break;
      }
      case 'hit_confirm': {
        if (this.state.status !== 'success') break;
        this.clearHitMarkerTimer();
        this.emitSound({
          kind: 'local',
          sound: msg.eliminated ? 'kill' : 'hit_marker',
        });
        this.setState({
          ...this.state,
          hitMarkerActive: true,
          hitMarkerEliminated: msg.eliminated,
        });
        this.hitMarkerTimer = setTimeout(() => {
          this.hitMarkerTimer = null;
          if (this.state.hitMarkerActive) {
            this.setState({
              ...this.state,
              hitMarkerActive: false,
              hitMarkerEliminated: false,
            });
          }
        }, HIT_MARKER_DURATION_MS);
        break;
      }
      case 'player_shot': {
        if (this.state.status !== 'success' || !this.state.pointerLocked) break;
        const self = this.getSelfPlayer();
        if (!self || !self.alive || this.state.room?.matchStatus !== 'active') break;
        if (msg.shooterId === this.state.playerId) break;
        this.emitSound({
          kind: 'remote',
          sound: msg.weapon === 'AK-47' ? 'ak47_shot' : 'm4_shot',
          origin: msg.origin,
        });
        break;
      }
      case 'player_sound': {
        // Spec 0004 AC-8: uzak adım/iniş sesleri; dinleyen ölü, paused ya da match_end iken çalmaz
        if (this.state.status !== 'success' || !this.state.pointerLocked) break;
        const self = this.getSelfPlayer();
        if (!self || !self.alive || this.state.room?.matchStatus !== 'active') break;
        if (msg.playerId === this.state.playerId) break;
        this.emitSound({ kind: 'remote', sound: msg.sound, origin: msg.origin });
        break;
      }
      case 'pong': {
        if (this.state.status !== 'success') break;
        const rtt = Math.max(0, Math.round(this.clock() - msg.clientTimeMs));
        if (this.state.pingMs !== rtt) {
          this.setState({ ...this.state, pingMs: rtt });
        }
        break;
      }
      case 'room_left':
        this.clearHitMarkerTimer();
        this.setState(this.emptyBaseState());
        break;
      case 'error':
        // Aktif odadayken sunucu hatası gelirse soketi kapatarak sunucu oturumuyla uyumsuzluk (ALREADY_IN_ROOM) önlenir.
        if (this.state.status === 'success') {
          this.transport.disconnect();
        }
        this.clearHitMarkerTimer();
        this.setState({
          ...this.emptyBaseState(),
          status: 'error',
          errorMessage: msg.message,
          lastAction: this.state.lastAction,
        });
        break;
    }
  }

  private handleDisconnect(): void {
    this.clearHitMarkerTimer();
    if (this.state.status === 'success') {
      this.setState({
        ...this.state,
        status: 'disconnected',
        errorMessage: ERROR_MESSAGES_TR.CONNECTION_ERROR,
        isLeaving: false,
        pointerLocked: false,
        scoreboardOpen: false,
        hitMarkerActive: false,
        hitMarkerEliminated: false,
      });
    } else if (this.state.status === 'loading') {
      this.setState({
        ...this.emptyBaseState(),
        status: 'error',
        errorMessage: ERROR_MESSAGES_TR.CONNECTION_ERROR,
        lastAction: this.state.lastAction,
      });
    }
  }

  private setState(next: AppState): void {
    this.state = next;
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}
