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
} from '@fps/shared';
import type { Transport } from './transport.js';

export type ScreenStatus = 'empty' | 'loading' | 'error' | 'success' | 'disconnected';

export type LastAction =
  | { readonly kind: 'create_room'; readonly nickname: string }
  | { readonly kind: 'join_room'; readonly roomCode: string; readonly nickname: string };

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
}

export type StateListener = (state: AppState) => void;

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
  };

  private lastShotAtMs = -Infinity;
  private hitMarkerTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<StateListener>();
  private readonly unsubMessage: () => void;
  private readonly unsubDisconnect: () => void;

  constructor(private readonly transport: Transport) {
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
    this.setState({ ...this.state, pointerLocked: locked });
  }

  setScoreboardOpen(open: boolean): void {
    if (this.state.scoreboardOpen === open) return;
    this.setState({ ...this.state, scoreboardOpen: open });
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

  sendInput(moveForward: number, moveRight: number): void {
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
      });
    } catch {
      // Bağlantı koptuysa onDisconnect durumu yönetir
    }
  }

  shoot(nowMs: number = Date.now()): void {
    if (this.state.status !== 'success') return;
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

  stepVisualRecoil(elapsedMs: number, nowMs: number = Date.now()): void {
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
  }

  private getSelfPlayer() {
    if (!this.state.room || !this.state.playerId) return null;
    return this.state.room.players.find((p) => p.id === this.state.playerId) ?? null;
  }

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
    };
  }

  private clearHitMarkerTimer(): void {
    if (this.hitMarkerTimer !== null) {
      clearTimeout(this.hitMarkerTimer);
      this.hitMarkerTimer = null;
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
