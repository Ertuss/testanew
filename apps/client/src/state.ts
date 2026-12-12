import {
  ERROR_MESSAGES_TR,
  validateNickname,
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
}

export type StateListener = (state: AppState) => void;

export class AppStateStore {
  private state: AppState = {
    status: 'empty',
    playerId: null,
    room: null,
    errorMessage: null,
    lastAction: null,
    isLeaving: false,
  };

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
        status: 'error',
        playerId: null,
        room: null,
        errorMessage: nick.error.message,
        lastAction: null,
        isLeaving: false,
      });
      return;
    }

    const action: LastAction = { kind: 'create_room', nickname: nick.value };
    this.setState({
      status: 'loading',
      playerId: null,
      room: null,
      errorMessage: null,
      lastAction: action,
      isLeaving: false,
    });

    try {
      await this.transport.connect();
      this.transport.send({ type: 'create_room', nickname: nick.value });
    } catch {
      this.setState({
        status: 'error',
        playerId: null,
        room: null,
        errorMessage: ERROR_MESSAGES_TR.CONNECTION_ERROR,
        lastAction: action,
        isLeaving: false,
      });
    }
  }

  async joinRoom(rawRoomCode: string, rawNickname: string): Promise<void> {
    const nick = validateNickname(rawNickname);
    if (!nick.ok) {
      this.setState({
        status: 'error',
        playerId: null,
        room: null,
        errorMessage: nick.error.message,
        lastAction: null,
        isLeaving: false,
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
      status: 'loading',
      playerId: null,
      room: null,
      errorMessage: null,
      lastAction: action,
      isLeaving: false,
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
        status: 'error',
        playerId: null,
        room: null,
        errorMessage: ERROR_MESSAGES_TR.CONNECTION_ERROR,
        lastAction: action,
        isLeaving: false,
      });
    }
  }

  leaveRoom(): void {
    if (this.state.status === 'success') {
      if (this.state.isLeaving) {
        return;
      }
      this.setState({ ...this.state, isLeaving: true });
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
    this.transport.disconnect();
    this.setState({
      status: 'empty',
      playerId: null,
      room: null,
      errorMessage: null,
      lastAction: null,
      isLeaving: false,
    });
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

  dispose(): void {
    this.unsubMessage();
    this.unsubDisconnect();
    this.listeners.clear();
  }

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'room_joined':
        this.setState({
          ...this.state,
          status: 'success',
          playerId: msg.playerId,
          room: msg.room,
          errorMessage: null,
          isLeaving: false,
        });
        break;
      case 'room_state':
        if (this.state.status === 'success') {
          this.setState({
            ...this.state,
            room: msg.room,
          });
        }
        break;
      case 'room_left':
        this.setState({
          status: 'empty',
          playerId: null,
          room: null,
          errorMessage: null,
          lastAction: null,
          isLeaving: false,
        });
        break;
      case 'error':
        // Aktif odadayken sunucu hatası gelirse soketi kapatarak sunucu oturumuyla uyumsuzluk (ALREADY_IN_ROOM) önlenir.
        if (this.state.status === 'success') {
          this.transport.disconnect();
        }
        this.setState({
          ...this.state,
          status: 'error',
          playerId: null,
          room: null,
          errorMessage: msg.message,
          isLeaving: false,
        });
        break;
    }
  }

  private handleDisconnect(): void {
    if (this.state.status === 'success') {
      this.setState({
        ...this.state,
        status: 'disconnected',
        errorMessage: ERROR_MESSAGES_TR.CONNECTION_ERROR,
        isLeaving: false,
      });
    } else if (this.state.status === 'loading') {
      this.setState({
        ...this.state,
        status: 'error',
        playerId: null,
        room: null,
        errorMessage: ERROR_MESSAGES_TR.CONNECTION_ERROR,
        isLeaving: false,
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
