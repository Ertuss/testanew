// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_TEAM_YAW,
  ERROR_MESSAGES_TR,
  type ClientMessage,
  type PlayerSnapshot,
  type RoomSnapshot,
  type ServerMessage,
} from '@fps/shared';
import { AppStateStore } from '../state.js';
import type { Transport } from '../transport.js';
import { AppView } from './app-view.js';

function makePlayer(
  overrides: Partial<PlayerSnapshot> & Pick<PlayerSnapshot, 'id' | 'nickname' | 'team'>,
): PlayerSnapshot {
  return {
    weapon: overrides.team === 'red' ? 'AK-47' : 'M4',
    health: 100,
    position: { x: overrides.team === 'red' ? -14 : 14, y: 0, z: -6 },
    yawRad: DEFAULT_TEAM_YAW[overrides.team],
    pitchRad: 0,
    ammo: 30,
    maxAmmo: 30,
    reloading: false,
    alive: true,
    respawnAtMs: null,
    kills: 0,
    deaths: 0,
    ...overrides,
  };
}

function makeRoom(
  roomCode: string,
  players: readonly PlayerSnapshot[],
  overrides: Partial<RoomSnapshot> = {},
): RoomSnapshot {
  return {
    roomCode,
    maxPlayers: 10,
    players,
    scores: { red: 0, blue: 0 },
    scoreLimit: 30,
    matchStatus: 'active',
    winnerTeam: null,
    matchResetAtMs: null,
    serverTimeMs: 10_000,
    killFeed: [],
    ...overrides,
  };
}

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

describe('AppView lobby & HUD states (Spec 0001 AC-1..AC-6, AC-8, AC-9)', () => {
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

    const initialRoom = makeRoom('AB23CD', [
      makePlayer({ id: 'p-1', nickname: 'Kaptan', team: 'red' }),
    ]);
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
      room: makeRoom('AB23CD', [
        ...initialRoom.players,
        makePlayer({ id: 'p-2', nickname: 'MaviKartal', team: 'blue' }),
      ]),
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

    transport.connectShouldFail = false;
    await store.createRoom('Deneme');
    transport.emitMessage({
      type: 'room_joined',
      playerId: 'p-1',
      room: makeRoom('XY45ZW', [makePlayer({ id: 'p-1', nickname: 'Deneme', team: 'red' })]),
    });

    transport.emitDisconnect();
    expect(root.querySelector('.disconnect-banner[role="alert"]')).not.toBeNull();
    expect(root.querySelector('#retry-btn')).not.toBeNull();

    root.querySelector<HTMLButtonElement>('#back-to-lobby-btn')!.click();
    expect(root.querySelector('.lobby-screen')).not.toBeNull();
  });

  it('renders HTML/script payloads in nicknames and kill-feed strictly as plain text (AC-8, Spec 0002 AC-9)', async () => {
    await store.createRoom('Normal');
    const maliciousImg = '<img src=x onerror="window.__xss=1">';
    const maliciousScript = '<script>window.__xss=2</script>';

    transport.emitMessage({
      type: 'room_joined',
      playerId: 'p-1',
      room: makeRoom(
        'SAFE22',
        [
          makePlayer({ id: 'p-1', nickname: maliciousImg, team: 'red' }),
          makePlayer({ id: 'p-2', nickname: maliciousScript, team: 'blue' }),
        ],
        {
          killFeed: [
            {
              id: 1,
              killerNickname: maliciousImg,
              killerTeam: 'red',
              victimNickname: maliciousScript,
              victimTeam: 'blue',
              weapon: 'AK-47',
              atMs: 10_000,
            },
          ],
        },
      ),
    });

    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('script')).toBeNull();
    expect(root.querySelector('#team-list-red li')?.textContent).toContain(maliciousImg);
    expect(root.querySelector('#team-list-blue li')?.textContent).toContain(maliciousScript);
    expect(root.querySelector('#kill-feed li')?.textContent).toContain(maliciousImg);
    expect(root.querySelector('#kill-feed li')?.textContent).toContain(maliciousScript);
  });

  it('sends leave_room and returns to lobby when clicking Odadan Ayrıl (AC-9)', async () => {
    await store.createRoom('Ayrilan');
    transport.emitMessage({
      type: 'room_joined',
      playerId: 'p-1',
      room: makeRoom('EXIT99', [makePlayer({ id: 'p-1', nickname: 'Ayrilan', team: 'red' })]),
    });

    root.querySelector<HTMLButtonElement>('#leave-room-btn')!.click();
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
      room: makeRoom('SYNC44', [makePlayer({ id: 'p-1', nickname: 'Oyuncu1', team: 'red' })]),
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

describe('AppView tactical FPS HUD & combat states (Spec 0002 AC-7, AC-8)', () => {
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

  it('renders paused -> playing HUD with crosshair, ammo, reload, hit-marker, kill-feed, and Tab scoreboard (AC-7)', async () => {
    await store.createRoom('Kaptan');
    transport.emitMessage({
      type: 'room_joined',
      playerId: 'p-1',
      room: makeRoom(
        'FPS777',
        [
          makePlayer({ id: 'p-1', nickname: 'Kaptan', team: 'red', ammo: 24, kills: 3, deaths: 1 }),
          makePlayer({ id: 'p-2', nickname: 'Rakip', team: 'blue', kills: 1, deaths: 3 }),
        ],
        {
          scores: { red: 3, blue: 1 },
          killFeed: [
            {
              id: 1,
              killerNickname: 'Kaptan',
              killerTeam: 'red',
              victimNickname: 'Rakip',
              victimTeam: 'blue',
              weapon: 'AK-47',
              atMs: 10_000,
            },
          ],
        },
      ),
    });

    // Initially paused (pointer lock not active)
    expect(root.querySelector('#paused-overlay')).not.toBeNull();
    expect(root.querySelector('#hud-score-red')?.textContent).toBe('3');
    expect(root.querySelector('#hud-score-blue')?.textContent).toBe('1');
    expect(root.querySelector('#hud-ammo')?.textContent).toBe('24 / 30');
    expect(root.querySelector('#crosshair')).not.toBeNull();
    expect(root.querySelector('#kill-feed li')?.textContent).toBe('Kaptan [AK-47] Rakip');

    // Enter playing state
    store.setPointerLocked(true);
    expect(root.querySelector('#paused-overlay')).toBeNull();

    // Hit confirm shows hit-marker
    transport.emitMessage({ type: 'hit_confirm', targetId: 'p-2', damage: 36, eliminated: true });
    expect(root.querySelector('#hit-marker.eliminated')).not.toBeNull();

    // Tab opens scoreboard overlay
    expect(root.querySelector('#scoreboard-overlay')?.classList.contains('is-hidden')).toBe(true);
    store.setScoreboardOpen(true);
    expect(root.querySelector('#scoreboard-overlay')?.classList.contains('is-hidden')).toBe(false);
    expect(root.querySelector('#scoreboard-overlay')?.getAttribute('aria-hidden')).toBe('false');
  });

  it('shows eliminated countdown overlay and match_end winner/scores overlay, then clears on reset (AC-8)', async () => {
    await store.createRoom('Kaptan');
    transport.emitMessage({
      type: 'room_joined',
      playerId: 'p-1',
      room: makeRoom('TDM300', [
        makePlayer({ id: 'p-1', nickname: 'Kaptan', team: 'red' }),
        makePlayer({ id: 'p-2', nickname: 'Mavi', team: 'blue' }),
      ]),
    });
    store.setPointerLocked(true);

    // Player eliminated -> countdown overlay shown
    transport.emitMessage({
      type: 'room_state',
      room: makeRoom(
        'TDM300',
        [
          makePlayer({
            id: 'p-1',
            nickname: 'Kaptan',
            team: 'red',
            alive: false,
            health: 0,
            respawnAtMs: 13_000,
            deaths: 1,
          }),
          makePlayer({ id: 'p-2', nickname: 'Mavi', team: 'blue', kills: 1 }),
        ],
        {
          scores: { red: 0, blue: 1 },
          serverTimeMs: 10_000,
          killFeed: [
            {
              id: 1,
              killerNickname: 'Mavi',
              killerTeam: 'blue',
              victimNickname: 'Kaptan',
              victimTeam: 'red',
              weapon: 'M4',
              atMs: 10_000,
            },
          ],
        },
      ),
    });

    expect(root.querySelector('#eliminated-overlay')).not.toBeNull();
    expect(root.querySelector('#respawn-countdown')?.textContent).toContain('3 sn');

    // Match ends at 30 -> match_end overlay shown
    transport.emitMessage({
      type: 'room_state',
      room: makeRoom(
        'TDM300',
        [
          makePlayer({ id: 'p-1', nickname: 'Kaptan', team: 'red', kills: 12, deaths: 30 }),
          makePlayer({ id: 'p-2', nickname: 'Mavi', team: 'blue', kills: 30, deaths: 12 }),
        ],
        {
          scores: { red: 12, blue: 30 },
          matchStatus: 'match_end',
          winnerTeam: 'blue',
          matchResetAtMs: 15_000,
          serverTimeMs: 10_000,
        },
      ),
    });

    expect(root.querySelector('#match-end-overlay')).not.toBeNull();
    expect(root.querySelector('#match-end-overlay h2')?.textContent).toBe('MAVİ TAKIM KAZANDI!');
    expect(root.querySelector('#match-reset-countdown')?.textContent).toContain('5 sn');

    // Match resets -> overlays clear
    transport.emitMessage({
      type: 'room_state',
      room: makeRoom('TDM300', [
        makePlayer({ id: 'p-1', nickname: 'Kaptan', team: 'red' }),
        makePlayer({ id: 'p-2', nickname: 'Mavi', team: 'blue' }),
      ]),
    });
    expect(root.querySelector('#match-end-overlay')).toBeNull();
    expect(root.querySelector('#eliminated-overlay')).toBeNull();
  });

  it('preserves button DOM identity and focus across 30Hz room_state snapshots and mouse look updates (H-1)', async () => {
    await store.createRoom('Odak');
    const basePlayers = [
      makePlayer({ id: 'p-1', nickname: 'Odak', team: 'red' }),
      makePlayer({ id: 'p-2', nickname: 'Hareketli', team: 'blue' }),
    ];
    transport.emitMessage({
      type: 'room_joined',
      playerId: 'p-1',
      room: makeRoom('KEEP01', basePlayers),
    });

    const resumeBtnBefore = root.querySelector<HTMLButtonElement>('#resume-play-btn')!;
    const leaveBtnBefore = root.querySelector<HTMLButtonElement>('#leave-room-btn')!;
    resumeBtnBefore.focus();
    expect(document.activeElement).toBe(resumeBtnBefore);

    // 30Hz movement snapshot from another player + local mouse look update must NOT recreate paused buttons
    transport.emitMessage({
      type: 'room_state',
      room: makeRoom('KEEP01', [
        basePlayers[0]!,
        { ...basePlayers[1]!, position: { x: 12, y: 0, z: -6 } },
      ]),
    });
    store.updateLocalLook(0.1, -0.05);

    expect(root.querySelector('#resume-play-btn')).toBe(resumeBtnBefore);
    expect(root.querySelector('#leave-room-btn')).toBe(leaveBtnBefore);
    expect(document.activeElement).toBe(resumeBtnBefore);

    // Copy room code button is keyboard-accessible inside paused overlay (L-1)
    let copied = '';
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: (text: string) => {
          copied = text;
          return Promise.resolve();
        },
      },
    });
    const copyBtn = root.querySelector<HTMLButtonElement>('#copy-room-code-btn')!;
    expect(copyBtn).not.toBeNull();
    copyBtn.click();
    await Promise.resolve();
    expect(copied).toBe('KEEP01');
    expect(root.querySelector('#copy-room-status')?.textContent).toBe('Oda kodu kopyalandı: KEEP01');
  });
});

describe('AppView 120 FPS telemetry, colored Ping, and audio controls (Spec 0003 AC-1, AC-7, AC-8)', () => {
  let root: HTMLElement;
  let transport: MockTransport;
  let store: AppStateStore;
  let view: AppView;
  let nowMs: number;

  beforeEach(() => {
    document.body.replaceChildren();
    root = document.createElement('main');
    document.body.appendChild(root);
    nowMs = 10_000;
    transport = new MockTransport();
    store = new AppStateStore(transport, () => nowMs);
    view = new AppView(root, store);
  });

  afterEach(() => {
    view.dispose();
    store.dispose();
  });

  it('renders live FPS counter and green/yellow/red Ping color classes based on RTT thresholds (AC-1)', async () => {
    await store.createRoom('Telemetri');
    transport.emitMessage({
      type: 'room_joined',
      playerId: 'p-1',
      room: makeRoom('FPS120', [makePlayer({ id: 'p-1', nickname: 'Telemetri', team: 'red' })]),
    });

    const fpsEl = root.querySelector('#hud-fps')!;
    const pingEl = root.querySelector('#hud-ping')!;
    expect(fpsEl.textContent).toBe('— FPS');
    expect(pingEl.textContent).toBe('Ping: — ms');
    expect(pingEl.classList.contains('ping-unknown')).toBe(true);

    // FPS update (capped at 120)
    store.setFps(120);
    expect(fpsEl.textContent).toBe('120 FPS');

    // < 60 ms -> green (ping-good)
    nowMs = 10_042;
    transport.emitMessage({ type: 'pong', clientTimeMs: 10_000 });
    expect(pingEl.textContent).toBe('Ping: 42 ms');
    expect(pingEl.classList.contains('ping-good')).toBe(true);

    // 60–120 ms -> yellow (ping-warn)
    nowMs = 10_095;
    transport.emitMessage({ type: 'pong', clientTimeMs: 10_000 });
    expect(pingEl.textContent).toBe('Ping: 95 ms');
    expect(pingEl.classList.contains('ping-warn')).toBe(true);

    // > 120 ms -> red (ping-bad)
    nowMs = 10_180;
    transport.emitMessage({ type: 'pong', clientTimeMs: 10_000 });
    expect(pingEl.textContent).toBe('Ping: 180 ms');
    expect(pingEl.classList.contains('ping-bad')).toBe(true);
  });

  it('renders accessible paused volume slider (label + aria-valuetext), mute button (aria-pressed), and playing audio status (AC-7)', async () => {
    await store.createRoom('SesTest');
    transport.emitMessage({
      type: 'room_joined',
      playerId: 'p-1',
      room: makeRoom('AUD001', [makePlayer({ id: 'p-1', nickname: 'SesTest', team: 'blue' })]),
    });

    const sliderLabel = root.querySelector<HTMLLabelElement>('label[for="volume-slider"]');
    const slider = root.querySelector<HTMLInputElement>('#volume-slider')!;
    const muteBtn = root.querySelector<HTMLButtonElement>('#mute-toggle-btn')!;
    const audioStatus = root.querySelector('#hud-audio-status')!;

    expect(sliderLabel?.textContent).toBe('Ses Düzeyi');
    expect(slider.value).toBe('70');
    expect(slider.getAttribute('aria-valuetext')).toBe('%70');
    expect(muteBtn.getAttribute('aria-pressed')).toBe('false');
    expect(audioStatus.textContent).toBe('Ses: %70');

    // Adjust slider to 35%
    slider.value = '35';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    expect(store.getState().audioVolume).toBeCloseTo(0.35, 5);
    expect(slider.getAttribute('aria-valuetext')).toBe('%35');
    expect(audioStatus.textContent).toBe('Ses: %35');

    // Toggle mute via button -> aria-pressed="true", playing audio status shows muted
    muteBtn.click();
    expect(store.getState().audioMuted).toBe(true);
    expect(muteBtn.getAttribute('aria-pressed')).toBe('true');
    expect(audioStatus.textContent).toBe('Ses: Sessiz (M)');
    expect(audioStatus.classList.contains('audio-muted')).toBe(true);

    // Enter playing mode -> #hud-audio-status stays visible in HUD while paused overlay hides
    store.setPointerLocked(true);
    expect(root.querySelector('#paused-overlay')).toBeNull();
    expect(root.querySelector('#hud-audio-status')?.textContent).toBe('Ses: Sessiz (M)');

    // Unmute via store (as M shortcut does) -> playing audio status updates immediately
    store.toggleAudioMuted();
    expect(root.querySelector('#hud-audio-status')?.textContent).toBe('Ses: %35');
  });

  it('shows Space (jump) and Shift (quiet walk) in the paused controls without changing the Tab focus order (spec 0004 AC-9)', async () => {
    await store.createRoom('Kontrol');
    transport.emitMessage({
      type: 'room_joined',
      playerId: 'p-1',
      room: makeRoom('CTRL01', [makePlayer({ id: 'p-1', nickname: 'Kontrol', team: 'red' })]),
    });

    const paused = root.querySelector<HTMLElement>('#paused-overlay')!;
    const list = paused.querySelector<HTMLElement>('#movement-controls')!;
    expect(list).not.toBeNull();
    expect(list.getAttribute('aria-label')).toBe('Hareket kontrolleri');
    const items = [...list.querySelectorAll('li')].map((li) => li.textContent);
    expect(items).toEqual(['Space: Zıpla', 'Shift (basılı tut): Sessiz yürü']);
    // Mevcut kontrol şeridi korunur
    expect(paused.querySelector('.controls-strip')?.textContent).toContain('WASD: Hareket');

    // Odaklanabilir öğeler: liste hiçbir odak durağı eklemez, mevcut sıra korunur
    const focusable = [
      ...paused.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]'),
    ].filter((el) => el.tabIndex >= 0);
    expect(focusable.some((el) => list.contains(el))).toBe(false);
    const ids = focusable.map((el) => el.id);
    expect(ids.indexOf('resume-play-btn')).toBeGreaterThan(-1);
    expect(ids.indexOf('resume-play-btn')).toBeLessThan(ids.indexOf('copy-room-code-btn'));
  });
});

describe('AppView asset loading and error screens (spec 0005 AC-7, AC-8)', () => {
  let root: HTMLElement;
  let transport: MockTransport;
  let store: AppStateStore;
  let view: AppView;

  beforeEach(async () => {
    document.body.replaceChildren();
    root = document.createElement('main');
    document.body.appendChild(root);
    transport = new MockTransport();
    store = new AppStateStore(transport, () => 10_000);
    view = new AppView(root, store);
    await store.createRoom('Asset');
    transport.emitMessage({
      type: 'room_joined',
      playerId: 'p-1',
      room: makeRoom('ASSET1', [makePlayer({ id: 'p-1', nickname: 'Asset', team: 'red' })]),
    });
  });

  afterEach(() => {
    view.dispose();
    store.dispose();
  });

  it('shows the paused screen in the default idle state (testMode: no asset loading)', () => {
    expect(store.getState().assetStatus).toEqual({ phase: 'idle' });
    expect(root.querySelector('#paused-overlay')).not.toBeNull();
    expect(root.querySelector('#asset-loading-overlay')).toBeNull();
    expect(root.querySelector('#asset-error-overlay')).toBeNull();
  });

  it('covers the room with an accessible progress screen while loading, then opens the paused screen when ready', () => {
    store.setAssetStatus({ phase: 'loading', progress: 0 });
    expect(root.querySelector('#paused-overlay')).toBeNull();
    const bar = root.querySelector<HTMLElement>('#asset-progress')!;
    expect(bar.getAttribute('role')).toBe('progressbar');
    expect(bar.getAttribute('aria-valuemin')).toBe('0');
    expect(bar.getAttribute('aria-valuemax')).toBe('100');
    expect(bar.getAttribute('aria-valuenow')).toBe('0');
    const text = root.querySelector<HTMLElement>('#asset-progress-text')!;
    expect(text.getAttribute('aria-live')).toBe('polite');
    expect(text.textContent).toBe('Yükleniyor… %0');

    store.setAssetStatus({ phase: 'loading', progress: 57 });
    expect(bar.getAttribute('aria-valuenow')).toBe('57');
    expect(text.textContent).toBe('Yükleniyor… %57');
    store.setAssetStatus({ phase: 'loading', progress: 100 });
    expect(bar.getAttribute('aria-valuenow')).toBe('100');

    store.setAssetStatus({ phase: 'ready' });
    expect(root.querySelector('#asset-loading-overlay')).toBeNull();
    expect(root.querySelector('#paused-overlay')).not.toBeNull();
  });

  it('shows the failed asset name with a keyboard-usable "Yeniden dene" button; a successful retry opens the paused screen', () => {
    let retries = 0;
    store.setAssetRetryHandler(() => {
      retries += 1;
      store.setAssetStatus({ phase: 'loading', progress: 80 });
      store.setAssetStatus({ phase: 'ready' });
    });
    store.setAssetStatus({ phase: 'error', failedAsset: 'Gökyüzü' });

    expect(root.querySelector('#paused-overlay')).toBeNull();
    const overlay = root.querySelector<HTMLElement>('#asset-error-overlay')!;
    expect(overlay.getAttribute('role')).toBe('alert');
    expect(overlay.querySelector('#asset-error-message')?.textContent).toContain('Gökyüzü');
    const retry = overlay.querySelector<HTMLButtonElement>('#asset-retry-btn')!;
    expect(retry.tagName).toBe('BUTTON');
    expect(retry.type).toBe('button');
    expect(retry.tabIndex).toBeGreaterThanOrEqual(0);
    expect(retry.textContent).toBe('Yeniden dene');

    retry.focus();
    expect(document.activeElement).toBe(retry);
    retry.click(); // klavyede Enter/Space bir <button>'da click olayını tetikler
    expect(retries).toBe(1);
    expect(root.querySelector('#asset-error-overlay')).toBeNull();
    expect(root.querySelector('#paused-overlay')).not.toBeNull();
  });
});
