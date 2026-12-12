import type { AppStateStore } from './state.js';

const MOUSE_SENSITIVITY_RAD_PER_PX = 0.0022;

export interface GameControlsOptions {
  readonly store: AppStateStore;
  readonly onUserGesture?: () => void;
  readonly onBeforeShoot?: () => void;
  /** `Space` basışı (tuş tekrarı ve basılı tutma hariç, yalnızca oyun içindeyken). */
  readonly onJump?: () => void;
  readonly win?: Window;
  readonly doc?: Document;
}

export interface BoundGameControls {
  getMovementInput(): { readonly moveForward: number; readonly moveRight: number };
  /** `Shift` basılı: yavaş ve sessiz yürüme (spec 0004 AC-7). */
  isQuietWalk(): boolean;
  isMouseDown(): boolean;
  dispose(): void;
}

/**
 * Klavye, fare, Pointer Lock ve pencere odağı bağlayıcısı.
 * B-3: window.blur skor tablosu ve basılı tuşları sıfırlar.
 * B-5: Tab skor tablosu yalnızca pointerLocked (playing) iken yakalanır; paused ekranında klavye odak gezinmesi korunur.
 * AC-7: M tuşu (repeat hariç) sesi açıp kapatır.
 * Spec 0004: Space (repeat ve basılı tutma hariç) zıplar, Shift basılıyken sessiz yürür.
 */
export function bindGameControls(options: GameControlsOptions): BoundGameControls {
  const { store, onUserGesture, onBeforeShoot, onJump } = options;
  const win = options.win ?? window;
  const doc = options.doc ?? document;

  const pressedKeys = new Set<string>();
  let mouseDown = false;

  const resetInputs = () => {
    pressedKeys.clear();
    mouseDown = false;
    store.setScoreboardOpen(false);
    store.sendInput(0, 0);
  };

  const handlePointerLockChange = () => {
    const locked = doc.pointerLockElement !== null;
    store.setPointerLocked(locked);
    if (!locked) {
      resetInputs();
    }
  };

  const handleWindowBlur = () => {
    resetInputs();
  };

  const handleMouseMove = (event: MouseEvent) => {
    if (!store.getState().pointerLocked) return;
    const deltaYaw = -event.movementX * MOUSE_SENSITIVITY_RAD_PER_PX;
    const deltaPitch = -event.movementY * MOUSE_SENSITIVITY_RAD_PER_PX;
    store.updateLocalLook(deltaYaw, deltaPitch);
  };

  const handleMouseDown = (event: MouseEvent) => {
    onUserGesture?.();
    if (event.button !== 0) return;
    if (!store.getState().pointerLocked) return;
    mouseDown = true;
    onBeforeShoot?.();
    store.shoot();
  };

  const handleMouseUp = (event: MouseEvent) => {
    if (event.button === 0) {
      mouseDown = false;
    }
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    onUserGesture?.();
    const state = store.getState();
    if (state.status !== 'success') return;

    // AC-7: M kısayolu (repeat yoksayılarak) oyun içi ve paused ekranında sesi açıp kapatır
    if (event.code === 'KeyM' && !event.repeat) {
      store.toggleAudioMuted();
      return;
    }

    // B-5: Tab skor tablosu yalnızca aktif oyun (pointerLocked) sırasında yakalanır; paused buton gezinmesini bozmaz
    if (event.code === 'Tab') {
      if (state.pointerLocked) {
        event.preventDefault();
        store.setScoreboardOpen(true);
      }
      return;
    }

    if (!state.pointerLocked) return;

    if (event.code === 'KeyR') {
      store.reload();
      return;
    }

    // Spec 0004 AC-1: basılı tutma ya da tuş tekrarı ek zıplama yapmaz; yeniden zıplamak için bırak-bas
    if (event.code === 'Space') {
      event.preventDefault();
      if (!event.repeat && !pressedKeys.has('Space')) {
        pressedKeys.add('Space');
        onJump?.();
      }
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

  doc.addEventListener('pointerlockchange', handlePointerLockChange);
  win.addEventListener('blur', handleWindowBlur);
  win.addEventListener('mousemove', handleMouseMove);
  win.addEventListener('mousedown', handleMouseDown);
  win.addEventListener('mouseup', handleMouseUp);
  win.addEventListener('keydown', handleKeyDown);
  win.addEventListener('keyup', handleKeyUp);

  return {
    getMovementInput() {
      const moveForward = (pressedKeys.has('KeyW') ? 1 : 0) - (pressedKeys.has('KeyS') ? 1 : 0);
      const moveRight = (pressedKeys.has('KeyD') ? 1 : 0) - (pressedKeys.has('KeyA') ? 1 : 0);
      return { moveForward, moveRight };
    },
    isQuietWalk() {
      return pressedKeys.has('ShiftLeft') || pressedKeys.has('ShiftRight');
    },
    isMouseDown() {
      return mouseDown;
    },
    dispose() {
      doc.removeEventListener('pointerlockchange', handlePointerLockChange);
      win.removeEventListener('blur', handleWindowBlur);
      win.removeEventListener('mousemove', handleMouseMove);
      win.removeEventListener('mousedown', handleMouseDown);
      win.removeEventListener('mouseup', handleMouseUp);
      win.removeEventListener('keydown', handleKeyDown);
      win.removeEventListener('keyup', handleKeyUp);
      pressedKeys.clear();
      mouseDown = false;
    },
  };
}
