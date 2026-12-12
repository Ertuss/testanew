import './styles.css';
import { SERVER_TICK_MS } from '@fps/shared';
import { ArenaViewport } from './scene.js';
import { AppStateStore } from './state.js';
import { WebSocketTransport } from './transport.js';
import { AppView } from './ui/app-view.js';

const MOUSE_SENSITIVITY_RAD_PER_PX = 0.0022;

function isTestMode(): boolean {
  const params = new URLSearchParams(window.location.search);
  return params.get('testMode') === '1' || import.meta.env.VITE_TEST_MODE === '1';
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
const viewport = new ArenaViewport({
  container: canvasRoot,
  testMode,
  onFrame: (elapsedMs) => {
    store.stepVisualRecoil(elapsedMs);
  },
});

const requestPointerLock = () => {
  const target = viewport.getCanvas() ?? canvasRoot;
  if (typeof target.requestPointerLock === 'function') {
    target.requestPointerLock();
  }
};

const view = new AppView(appRoot, store, {
  onRequestPlay: requestPointerLock,
});

const pressedKeys = new Set<string>();
let isMouseDown = false;
let lastSentForward = 0;
let lastSentRight = 0;
let lastSentYaw = 0;
let lastSentPitch = 0;

const handlePointerLockChange = () => {
  const locked = document.pointerLockElement !== null;
  store.setPointerLocked(locked);
  if (!locked) {
    pressedKeys.clear();
    isMouseDown = false;
    store.sendInput(0, 0);
  }
};

const handleMouseMove = (event: MouseEvent) => {
  if (!store.getState().pointerLocked) return;
  const deltaYaw = -event.movementX * MOUSE_SENSITIVITY_RAD_PER_PX;
  const deltaPitch = -event.movementY * MOUSE_SENSITIVITY_RAD_PER_PX;
  store.updateLocalLook(deltaYaw, deltaPitch);
};

const flushInputIfChanged = (forceWhenMoving: boolean) => {
  const state = store.getState();
  if (state.status !== 'success' || !state.pointerLocked) return;

  const fwd = (pressedKeys.has('KeyW') ? 1 : 0) - (pressedKeys.has('KeyS') ? 1 : 0);
  const right = (pressedKeys.has('KeyD') ? 1 : 0) - (pressedKeys.has('KeyA') ? 1 : 0);

  if (
    (forceWhenMoving && (fwd !== 0 || right !== 0)) ||
    fwd !== lastSentForward ||
    right !== lastSentRight ||
    state.localYawRad !== lastSentYaw ||
    state.localPitchRad !== lastSentPitch
  ) {
    lastSentForward = fwd;
    lastSentRight = right;
    lastSentYaw = state.localYawRad;
    lastSentPitch = state.localPitchRad;
    store.sendInput(fwd, right);
  }
};

const handleMouseDown = (event: MouseEvent) => {
  if (event.button !== 0) return;
  if (!store.getState().pointerLocked) return;
  isMouseDown = true;
  // M-2: Ani nişan (flick) atışlarında son nişan açısını ateşten önce sunucuya ilet
  flushInputIfChanged(false);
  store.shoot();
};

const handleMouseUp = (event: MouseEvent) => {
  if (event.button === 0) {
    isMouseDown = false;
  }
};

const handleKeyDown = (event: KeyboardEvent) => {
  const state = store.getState();
  if (state.status !== 'success') return;

  if (event.code === 'Tab') {
    event.preventDefault();
    store.setScoreboardOpen(true);
    return;
  }

  if (!state.pointerLocked) return;

  if (event.code === 'KeyR') {
    store.reload();
    return;
  }

  pressedKeys.add(event.code);
};

const handleKeyUp = (event: KeyboardEvent) => {
  if (event.code === 'Tab') {
    store.setScoreboardOpen(false);
    return;
  }
  pressedKeys.delete(event.code);
};

document.addEventListener('pointerlockchange', handlePointerLockChange);
window.addEventListener('mousemove', handleMouseMove);
window.addEventListener('mousedown', handleMouseDown);
window.addEventListener('mouseup', handleMouseUp);
window.addEventListener('keydown', handleKeyDown);
window.addEventListener('keyup', handleKeyUp);

// 30 Hz sabit girdi gönderimi (yalnızca hareket/nişan aktifken veya değiştiğinde)
const inputTimer = window.setInterval(() => {
  const state = store.getState();
  if (state.status !== 'success' || !state.pointerLocked) return;

  flushInputIfChanged(true);

  if (isMouseDown) {
    store.shoot();
  }
}, Math.round(SERVER_TICK_MS));

const unsubscribeScene = store.subscribe((state) => {
  viewport.updateFromState(state.room, {
    localPlayerId: state.playerId,
    yawRad: state.localYawRad,
    pitchRad: state.localPitchRad,
    recoil: state.recoil,
  });
});

window.addEventListener('beforeunload', () => {
  window.clearInterval(inputTimer);
  document.removeEventListener('pointerlockchange', handlePointerLockChange);
  window.removeEventListener('mousemove', handleMouseMove);
  window.removeEventListener('mousedown', handleMouseDown);
  window.removeEventListener('mouseup', handleMouseUp);
  window.removeEventListener('keydown', handleKeyDown);
  window.removeEventListener('keyup', handleKeyUp);
  unsubscribeScene();
  view.dispose();
  viewport.dispose();
  store.dispose();
  transport.disconnect();
});
