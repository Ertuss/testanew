// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ERROR_MESSAGES_TR, type ClientMessage, type RoomSnapshot, type ServerMessage } from '@fps/shared';
import { AppStateStore } from '../state.js';
import type { Transport } from '../transport.js';
import { AppView } from './app-view.js';

class MockTransport implements Transport {
  readonly sent: ClientMessage[] = [];
  connectShouldFail = false;
  deferConnect = false;
  disconnectedCount = 0;

  private pendingConnectResolve: (() => void) | null = null;
  private readonly messageHandlers = new Set<(msg: ServerMessage) => void>();
  private readonly disconnectHandlers = new Set<(reason: string) => void>();

  connect(): Promise<void> {
    if (this.connectShouldFail) {
      return Promise.reject(new Error('Connection refused'));
    }
    if (this.deferConnect) {
      return new Promise<void>((resolve) => {
        this.pendingConnectResolve = resolve;
      });
    }
    return Promise.resolve();
  }

  resolvePendingConnect(): void {
    this.pendingConnectResolve?.();
    this.pendingConnectResolve = null;
  }

  send(message: ClientMessage): void {
    this.sent.push(message);
  }

  disconnect(): void {
    this.disconnectedCount += 1;
  }

  onMessage(handler: (msg: ServerMessage) => void): () => void {
    this.messageHandlers.add(handler);
    return () => this.messageHandlers.delete(handler);
  }

  onDisconnect(handler: (reason: string) => void): () => void {
    this.disconnectHandlers.add(handler);
    return () => this.disconnectHandlers.delete(handler);
  }

  emitMessage(msg: ServerMessage): void {
    for (const h of this.messageHandlers) h(msg);
  }

  emitDisconnect(reason = 'connection_lost'): void {
    for (const h of this.disconnectHandlers) h(reason);
  }
}

describe('AppView lobby & HUD states (AC-1..AC-6, AC-8, AC-9)', () => {
  let root: HTMLElement;
  let transport: MockTransport;
  let store: AppStateStore;
  let view: AppView;

  beforeEach(() => {
    document.body.replaceChildren();
    root = document.createElement('main');
    document.body.appendChild(root);
    transport = new MockTransport();
    store = new AppStateStore(transport);
    view = new AppView(root, store);
  });

  afterEach(() => {
    view.dispose();
    store.dispose();
  });

  it('renders accessible empty lobby with labeled inputs and keyboard-submittable forms (AC-1)', () => {
    const nickInput = root.querySelector<HTMLInputElement>('#nickname-input');
    const codeInput = root.querySelector<HTMLInputElement>('#room-code-input');
    const nickLabel = root.querySelector<HTMLLabelElement>('label[for="nickname-input"]');
    const codeLabel = root.querySelector<HTMLLabelElement>('label[for="room-code-input"]');
    const createBtn = root.querySelector<HTMLButtonElement>('#create-room-btn');
    const joinBtn = root.querySelector<HTMLButtonElement>('#join-room-btn');

    expect(nickInput?.value).toBe('');
    expect(codeInput?.value).toBe('');
    expect(nickLabel?.textContent).toBe('Takma Ad');
    expect(codeLabel?.textContent).toBe('Oda Kodu');
    expect(createBtn?.type).toBe('submit');
    expect(joinBtn?.type).toBe('submit');
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('rejects invalid nicknames with role="alert" Turkish error and stays in lobby (AC-2)', async () => {
    const nickInput = root.querySelector<HTMLInputElement>('#nickname-input')!;
    const createForm = root.querySelector<HTMLFormElement>('#create-room-form')!;

    nickInput.value = 'A';
    createForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await Promise.resolve();

    const alert = root.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(ERROR_MESSAGES_TR.INVALID_NICKNAME);
    expect(transport.sent).toHaveLength(0);
    expect(root.querySelector('.hud-screen')).toBeNull();
  });

  it('transitions empty -> loading -> success HUD and updates live team lists (AC-3, AC-4)', async () => {
    transport.deferConnect = true;
    const nickInput = root.querySelector<HTMLInputElement>('#nickname-input')!;
    const createForm = root.querySelector<HTMLFormElement>('#create-room-form')!;

    nickInput.value = 'Kaptan';
    createForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    // Loading state
    expect(root.querySelector('[role="status"]')?.textContent).toBe('Sunucuya bağlanılıyor…');
    expect(root.querySelector<HTMLButtonElement>('#create-room-btn')?.disabled).toBe(true);

    transport.resolvePendingConnect();
    await Promise.resolve();
    expect(transport.sent).toEqual([{ type: 'create_room', nickname: 'Kaptan' }]);

    const initialRoom: RoomSnapshot = {
      roomCode: 'AB23CD',
      maxPlayers: 10,
      players: [
        {
          id: 'p-1',
          nickname: 'Kaptan',
          team: 'red',
          weapon: 'AK-47',
          health: 100,
          position: { x: -14, y: 0, z: -6 },
        },
      ],
    };
    transport.emitMessage({ type: 'room_joined', playerId: 'p-1', room: initialRoom });

    expect(root.querySelector('#hud-room-code')?.textContent).toBe('AB23CD');
    expect(root.querySelector('#hud-team')?.textContent).toBe('Kırmızı');
    expect(root.querySelector('#hud-weapon')?.textContent).toBe('AK-47');
    expect(root.querySelector('#hud-health')?.textContent).toBe('100');
    expect(root.querySelectorAll('#team-list-red li')).toHaveLength(1);
    expect(root.querySelectorAll('#team-list-blue li')).toHaveLength(0);

    // Second player joins blue team
    transport.emitMessage({
      type: 'room_state',
      room: {
        ...initialRoom,
        players: [
          ...initialRoom.players,
          {
            id: 'p-2',
            nickname: 'MaviKartal',
            team: 'blue',
            weapon: 'M4',
            health: 100,
            position: { x: 14, y: 0, z: -6 },
          },
        ],
      },
    });

    expect(root.querySelectorAll('#team-list-red li')).toHaveLength(1);
    expect(root.querySelectorAll('#team-list-blue li')).toHaveLength(1);
    expect(root.querySelector('#team-list-blue li')?.textContent).toContain('MaviKartal');
  });

  it('displays server ROOM_FULL and ROOM_NOT_FOUND errors in lobby (AC-5, AC-6)', async () => {
    await store.joinRoom('AB23CD', 'Oyuncu11');
    transport.emitMessage({
      type: 'error',
      code: 'ROOM_FULL',
      message: ERROR_MESSAGES_TR.ROOM_FULL,
    });
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(ERROR_MESSAGES_TR.ROOM_FULL);

    await store.joinRoom('ZZZZZZ', 'Oyuncu11');
    transport.emitMessage({
      type: 'error',
      code: 'ROOM_NOT_FOUND',
      message: ERROR_MESSAGES_TR.ROOM_NOT_FOUND,
    });
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(ERROR_MESSAGES_TR.ROOM_NOT_FOUND);
  });

  it('handles connection failure and mid-game disconnect with retry and back-to-lobby (AC-6)', async () => {
    transport.connectShouldFail = true;
    await store.createRoom('Deneme');
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(ERROR_MESSAGES_TR.CONNECTION_ERROR);

    // Connect succeeds, enter room, then disconnect mid-game
    transport.connectShouldFail = false;
    await store.createRoom('Deneme');
    transport.emitMessage({
      type: 'room_joined',
      playerId: 'p-1',
      room: {
        roomCode: 'XY45ZW',
        maxPlayers: 10,
        players: [
          {
            id: 'p-1',
            nickname: 'Deneme',
            team: 'red',
            weapon: 'AK-47',
            health: 100,
            position: { x: -14, y: 0, z: -6 },
          },
        ],
      },
    });

    transport.emitDisconnect();
    expect(root.querySelector('.disconnect-banner[role="alert"]')).not.toBeNull();
    expect(root.querySelector('#retry-btn')).not.toBeNull();

    // Return to lobby
    root.querySelector<HTMLButtonElement>('#back-to-lobby-btn')!.click();
    expect(root.querySelector('.lobby-screen')).not.toBeNull();
  });

  it('renders HTML/script payloads in nicknames strictly as plain text via textContent (AC-8 defense-in-depth)', async () => {
    await store.createRoom('Normal');
    const maliciousImg = '<img src=x onerror="window.__xss=1">';
    const maliciousScript = '<script>window.__xss=2</script>';

    transport.emitMessage({
      type: 'room_joined',
      playerId: 'p-1',
      room: {
        roomCode: 'SAFE22',
        maxPlayers: 10,
        players: [
          {
            id: 'p-1',
            nickname: maliciousImg,
            team: 'red',
            weapon: 'AK-47',
            health: 100,
            position: { x: -14, y: 0, z: -6 },
          },
          {
            id: 'p-2',
            nickname: maliciousScript,
            team: 'blue',
            weapon: 'M4',
            health: 100,
            position: { x: 14, y: 0, z: -6 },
          },
        ],
      },
    });

    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('script')).toBeNull();
    expect(root.querySelector('#team-list-red li')?.textContent).toContain(maliciousImg);
    expect(root.querySelector('#team-list-blue li')?.textContent).toContain(maliciousScript);
  });

  it('sends leave_room and returns to lobby when clicking Odadan Ayrıl (AC-9)', async () => {
    await store.createRoom('Ayrilan');
    transport.emitMessage({
      type: 'room_joined',
      playerId: 'p-1',
      room: {
        roomCode: 'EXIT99',
        maxPlayers: 10,
        players: [
          {
            id: 'p-1',
            nickname: 'Ayrilan',
            team: 'red',
            weapon: 'AK-47',
            health: 100,
            position: { x: -14, y: 0, z: -6 },
          },
        ],
      },
    });

    root.querySelector<HTMLButtonElement>('#leave-room-btn')!.click();
    // Second rapid click while leaving is ignored and button is disabled (M-3)
    expect(root.querySelector<HTMLButtonElement>('#leave-room-btn')?.disabled).toBe(true);
    store.leaveRoom();
    expect(transport.sent.filter((m) => m.type === 'leave_room')).toHaveLength(1);

    transport.emitMessage({ type: 'room_left' });
    expect(root.querySelector('.lobby-screen')).not.toBeNull();
  });

  it('disconnects transport on in-room server error so client never gets stuck in ALREADY_IN_ROOM (M-3)', async () => {
    await store.createRoom('Oyuncu1');
    transport.emitMessage({
      type: 'room_joined',
      playerId: 'p-1',
      room: {
        roomCode: 'SYNC44',
        maxPlayers: 10,
        players: [
          {
            id: 'p-1',
            nickname: 'Oyuncu1',
            team: 'red',
            weapon: 'AK-47',
            health: 100,
            position: { x: -14, y: 0, z: -6 },
          },
        ],
      },
    });

    const disconnectsBefore = transport.disconnectedCount;
    transport.emitMessage({
      type: 'error',
      code: 'RATE_LIMITED',
      message: ERROR_MESSAGES_TR.RATE_LIMITED,
    });

    expect(transport.disconnectedCount).toBe(disconnectsBefore + 1);
    expect(root.querySelector('.lobby-screen')).not.toBeNull();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(ERROR_MESSAGES_TR.RATE_LIMITED);
  });
});
