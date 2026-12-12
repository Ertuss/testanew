import './styles.css';
import { ArenaViewport } from './scene.js';
import { AppStateStore } from './state.js';
import { WebSocketTransport } from './transport.js';
import { AppView } from './ui/app-view.js';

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
  return `${protocol}//${host}:8080`;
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
const viewport = new ArenaViewport({ container: canvasRoot, testMode });
const view = new AppView(appRoot, store);

const unsubscribeScene = store.subscribe((state) => {
  viewport.updateFromRoom(state.room);
});

window.addEventListener('beforeunload', () => {
  unsubscribeScene();
  view.dispose();
  viewport.dispose();
  store.dispose();
  transport.disconnect();
});
