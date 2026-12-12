// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_TEAM_YAW, type RoomSnapshot, type ServerMessage } from '@fps/shared';
import { bindGameControls } from './input.js';
import { AppStateStore } from './state.js';
import type { Transport } from './transport.js';

class DummyTransport implements Transport {
  private readonly handlers = new Set<(m: ServerMessage) => void>();
  connect(): Promise<void> {
    return Promise.resolve();
  }
  send(): void {}
  disconnect(): void {}
  onMessage(h: (m: ServerMessage) => void): () => void {
    this.handlers.add(h);
    return () => this.handlers.delete(h);
  }
  onDisconnect(): () => void {
    return () => {};
  }
  emit(m: ServerMessage): void {
    for (const h of this.handlers) h(m);
  }
}

function makeRoom(): RoomSnapshot {
  return {
    roomCode: 'INP123',
    maxPlayers: 10,
    players: [
      {
        id: 'p-1',
        nickname: 'Oyuncu',
        team: 'red',
        weapon: 'AK-47',
        health: 100,
        position: { x: -14, y: 0, z: -6 },
        yawRad: DEFAULT_TEAM_YAW.red,
        pitchRad: 0,
        ammo: 30,
        maxAmmo: 30,
        reloading: false,
        alive: true,
        respawnAtMs: null,
        kills: 0,
        deaths: 0,
      },
    ],
    scores: { red: 0, blue: 0 },
    scoreLimit: 30,
    matchStatus: 'active',
    winnerTeam: null,
    matchResetAtMs: null,
    serverTimeMs: 1000,
    killFeed: [],
  };
}

describe('bindGameControls (B-3 blur, B-5 paused Tab, AC-7 M shortcut)', () => {
  let cleanup: (() => void) | null = null;

  afterEach(() => {
    cleanup?.();
    cleanup = null;
  });

  it('allows normal Tab focus cycling in paused state, opens scoreboard only while playing, resets on blur, and toggles mute on M', async () => {
    const transport = new DummyTransport();
    const store = new AppStateStore(transport);
    const controls = bindGameControls({ store });
    cleanup = () => {
      controls.dispose();
      store.dispose();
    };

    await store.createRoom('Oyuncu');
    transport.emit({ type: 'room_joined', playerId: 'p-1', room: makeRoom() });

    // B-5: In paused state (!pointerLocked), Tab must NOT call preventDefault or open scoreboard
    const pausedTab = new KeyboardEvent('keydown', { code: 'Tab', cancelable: true });
    window.dispatchEvent(pausedTab);
    expect(pausedTab.defaultPrevented).toBe(false);
    expect(store.getState().scoreboardOpen).toBe(false);

    // AC-7: M toggles mute (repeat events ignored)
    expect(store.getState().audioMuted).toBe(false);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM', repeat: false }));
    expect(store.getState().audioMuted).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM', repeat: true }));
    expect(store.getState().audioMuted).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM', repeat: false }));
    expect(store.getState().audioMuted).toBe(false);

    // While playing (pointerLocked = true), Tab opens scoreboard and prevents default
    store.setPointerLocked(true);
    const playingTab = new KeyboardEvent('keydown', { code: 'Tab', cancelable: true });
    window.dispatchEvent(playingTab);
    expect(playingTab.defaultPrevented).toBe(true);
    expect(store.getState().scoreboardOpen).toBe(true);

    // Hold W key, then lose window focus (B-3) -> scoreboard & movement keys cleared
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    expect(controls.getMovementInput().moveForward).toBe(1);
    window.dispatchEvent(new Event('blur'));
    expect(store.getState().scoreboardOpen).toBe(false);
    expect(controls.getMovementInput()).toEqual({ moveForward: 0, moveRight: 0 });
  });

  it('jumps once per Space press only while playing (no repeat / hold jumps) and tracks Shift quiet walk (spec 0004 AC-1, AC-7)', async () => {
    const transport = new DummyTransport();
    const store = new AppStateStore(transport);
    let jumps = 0;
    const controls = bindGameControls({ store, onJump: () => (jumps += 1) });
    cleanup = () => {
      controls.dispose();
      store.dispose();
    };
    await store.createRoom('Oyuncu');
    transport.emit({ type: 'room_joined', playerId: 'p-1', room: makeRoom() });

    // paused: Space zıplatmaz ve varsayılan eylemi engellemez (odaktaki düğme çalışır)
    const pausedSpace = new KeyboardEvent('keydown', { code: 'Space', cancelable: true });
    window.dispatchEvent(pausedSpace);
    expect(jumps).toBe(0);
    expect(pausedSpace.defaultPrevented).toBe(false);

    store.setPointerLocked(true);
    const press = new KeyboardEvent('keydown', { code: 'Space', cancelable: true });
    window.dispatchEvent(press);
    expect(jumps).toBe(1);
    expect(press.defaultPrevented).toBe(true);

    // Basılı tutma: tuş tekrarı ve bırakılmadan gelen keydown ek zıplama yapmaz
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', repeat: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    expect(jumps).toBe(1);

    // Bırak ve tekrar bas -> ikinci zıplama
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    expect(jumps).toBe(2);

    // Shift tutma / bırakma
    expect(controls.isQuietWalk()).toBe(false);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft' }));
    expect(controls.isQuietWalk()).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ShiftLeft' }));
    expect(controls.isQuietWalk()).toBe(false);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftRight' }));
    expect(controls.isQuietWalk()).toBe(true);

    // blur basılı tuşları sıfırlar (Shift ve Space dahil)
    window.dispatchEvent(new Event('blur'));
    expect(controls.isQuietWalk()).toBe(false);
    store.setPointerLocked(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    expect(jumps).toBe(3);
  });
});
