import './styles.css';
import { SERVER_TICK_MS, type RoomSnapshot } from '@fps/shared';
import { SoundEngine } from './audio.js';
import { bindGameControls, type BoundGameControls } from './input.js';
import {
  canLocalPlayerMove,
  LocalMotionPredictor,
  MAX_FPS,
  RemotePlayerInterpolator,
  selectRenderFrame,
} from './motion.js';
import { ArenaViewport } from './scene.js';
import { AppStateStore } from './state.js';
import { WebSocketTransport } from './transport.js';
import { AppView } from './ui/app-view.js';

const PING_INTERVAL_MS = 2000;

function isTestMode(): boolean {
  const params = new URLSearchParams(window.location.search);
  return params.get('testMode') === '1' || import.meta.env.VITE_TEST_MODE === '1';
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}

function resolveWsUrl(): string {
  const configured = import.meta.env.VITE_WS_URL;
  if (typeof configured === 'string' && configured.length > 0) {
    return configured;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.hostname || '127.0.0.1';
  return `${protocol}//${host}:3001`;
}

const testMode = isTestMode();
const reducedMotion = prefersReducedMotion();
const staticOrSilentMode = testMode || reducedMotion;
if (testMode) {
  document.documentElement.classList.add('test-mode');
}

const appRoot = document.getElementById('app');
const canvasRoot = document.getElementById('arena-canvas-root');

if (!appRoot || !canvasRoot) {
  throw new Error('Required root elements (#app, #arena-canvas-root) not found');
}

const transport = new WebSocketTransport(resolveWsUrl());
const store = new AppStateStore(transport);
const soundEngine = new SoundEngine({
  disabled: staticOrSilentMode,
  volume: store.getState().audioVolume,
  muted: store.getState().audioMuted,
});
const localPredictor = new LocalMotionPredictor();
const remoteInterpolator = new RemotePlayerInterpolator();

let controls: BoundGameControls | null = null;

const unlockAudio = () => {
  void soundEngine.unlock();
};

const viewport = new ArenaViewport({
  container: canvasRoot,
  testMode,
  reducedMotion,
  maxFps: MAX_FPS,
  onFpsChange: (fps) => {
    store.setFps(fps);
  },
  onFrame: (elapsedMs) => {
    store.stepVisualRecoil(elapsedMs);
    const state = store.getState();
    if (state.status !== 'success' || !state.room || !state.playerId) return;

    const dtSec = elapsedMs / 1000;
    const self = state.room.players.find((p) => p.id === state.playerId) ?? null;
    const canMove = canLocalPlayerMove(
      state.pointerLocked,
      Boolean(self?.alive),
      state.room.matchStatus,
    );
    const move = controls?.getMovementInput() ?? { moveForward: 0, moveRight: 0 };

    const step = localPredictor.step(
      {
        moveForward: move.moveForward,
        moveRight: move.moveRight,
        yawRad: state.localYawRad,
      },
      dtSec,
      canMove,
    );

    if (step.footstepTriggered && canMove) {
      soundEngine.play('footstep', 0.55);
    }

    remoteInterpolator.step(dtSec);
    const frame = selectRenderFrame(
      state.room.players,
      state.playerId,
      true,
      localPredictor,
      remoteInterpolator,
    );

    viewport.syncRenderedFrame(frame.players, state.room, {
      localPlayerId: state.playerId,
      yawRad: state.localYawRad,
      pitchRad: state.localPitchRad,
      recoil: state.recoil,
      predictedPosition: frame.predictedPosition,
    });
  },
});

const requestPointerLock = () => {
  unlockAudio();
  const target = viewport.getCanvas() ?? canvasRoot;
  if (typeof target.requestPointerLock === 'function') {
    target.requestPointerLock();
  }
};

const view = new AppView(appRoot, store, {
  onRequestPlay: requestPointerLock,
});

let lastSentForward = 0;
let lastSentRight = 0;
let lastSentYaw = 0;
let lastSentPitch = 0;

const flushInputIfChanged = (forceWhenMoving: boolean) => {
  const state = store.getState();
  if (state.status !== 'success' || !state.pointerLocked || !controls) return;

  const { moveForward, moveRight } = controls.getMovementInput();
  if (
    (forceWhenMoving && (moveForward !== 0 || moveRight !== 0)) ||
    moveForward !== lastSentForward ||
    moveRight !== lastSentRight ||
    state.localYawRad !== lastSentYaw ||
    state.localPitchRad !== lastSentPitch
  ) {
    lastSentForward = moveForward;
    lastSentRight = moveRight;
    lastSentYaw = state.localYawRad;
    lastSentPitch = state.localPitchRad;
    store.sendInput(moveForward, moveRight);
  }
};

controls = bindGameControls({
  store,
  onUserGesture: unlockAudio,
  onBeforeShoot: () => flushInputIfChanged(false),
});

// 30 Hz sabit girdi gönderimi (yalnızca hareket/nişan aktifken veya değiştiğinde)
const inputTimer = window.setInterval(() => {
  const state = store.getState();
  if (state.status !== 'success' || !state.pointerLocked || !controls) return;

  flushInputIfChanged(true);

  if (controls.isMouseDown()) {
    store.shoot();
  }
}, Math.round(SERVER_TICK_MS));

// Periyodik RTT Ping ölçümü (yalnızca testMode altında kapalı; ping hareket/animasyon değildir)
const pingTimer = testMode
  ? null
  : window.setInterval(() => {
      store.sendPing();
    }, PING_INTERVAL_MS);

const unsubscribeSound = store.onSound((event) => {
  if (event.kind === 'local') {
    soundEngine.play(event.sound);
    return;
  }

  const state = store.getState();
  const self = state.room?.players.find((p) => p.id === state.playerId) ?? null;
  const listenerPos = localPredictor.getPosition() ?? self?.position ?? null;
  if (listenerPos) {
    soundEngine.playAtDistance(event.sound, listenerPos, event.origin);
  }
});

let prevRoomRef: RoomSnapshot | null = null;
let prevRoomCode: string | null = null;
let prevSelfAlive = false;
let prevMatchStatus: RoomSnapshot['matchStatus'] | null = null;

const unsubscribeScene = store.subscribe((state) => {
  soundEngine.setVolume(state.audioVolume);
  soundEngine.setMuted(state.audioMuted);

  if (state.status !== 'success' || !state.room || !state.playerId) {
    localPredictor.reset();
    remoteInterpolator.reset();
    prevRoomRef = null;
    prevRoomCode = null;
    prevSelfAlive = false;
    prevMatchStatus = null;
    viewport.syncRenderedFrame([], null, {
      localPlayerId: null,
      yawRad: 0,
      pitchRad: 0,
      recoil: state.recoil,
      predictedPosition: null,
    });
    return;
  }

  const room = state.room;
  const self = room.players.find((p) => p.id === state.playerId) ?? null;

  if (room !== prevRoomRef) {
    const justJoinedRoom = prevRoomCode !== room.roomCode;
    const justRespawned = !prevSelfAlive && Boolean(self?.alive);
    const matchJustReset = prevMatchStatus === 'match_end' && room.matchStatus === 'active';
    const forceSnap = justJoinedRoom || justRespawned || matchJustReset;

    if (self) {
      localPredictor.syncFromServer(self.position, forceSnap);
    }
    remoteInterpolator.ingestSnapshot(room.players, state.playerId);

    prevRoomRef = room;
    prevRoomCode = room.roomCode;
    prevSelfAlive = Boolean(self?.alive);
    prevMatchStatus = room.matchStatus;

    if (justJoinedRoom && !testMode) {
      store.sendPing();
    }
  }

  // Normal 120 FPS modda çizimi startLoop yönetir; rAF kapalıyken ham sunucu durumunu deterministik çiz
  if (!viewport.isLoopRunning()) {
    const frame = selectRenderFrame(
      room.players,
      state.playerId,
      false,
      localPredictor,
      remoteInterpolator,
    );
    viewport.syncRenderedFrame(frame.players, room, {
      localPlayerId: state.playerId,
      yawRad: state.localYawRad,
      pitchRad: state.localPitchRad,
      recoil: state.recoil,
      predictedPosition: frame.predictedPosition,
    });
  }
});

window.addEventListener('beforeunload', () => {
  window.clearInterval(inputTimer);
  if (pingTimer !== null) {
    window.clearInterval(pingTimer);
  }
  controls?.dispose();
  unsubscribeSound();
  unsubscribeScene();
  view.dispose();
  viewport.dispose();
  soundEngine.dispose();
  store.dispose();
  transport.disconnect();
});
