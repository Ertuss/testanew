import {
  parseServerMessage,
  type ClientMessage,
  type ServerMessage,
} from '@fps/shared';

export interface Transport {
  connect(): Promise<void>;
  send(message: ClientMessage): void;
  disconnect(): void;
  onMessage(handler: (message: ServerMessage) => void): () => void;
  onDisconnect(handler: (reason: string) => void): () => void;
}

export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: 'open', listener: () => void): void;
  addEventListener(type: 'message', listener: (event: { readonly data: unknown }) => void): void;
  addEventListener(type: 'error', listener: () => void): void;
  addEventListener(type: 'close', listener: () => void): void;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

const WS_OPEN = 1;

/**
 * Tek ağ adaptörü (docs/architecture.md): ileride WebRTC DataChannel gerekirse
 * yalnızca bu adaptör değiştirilir.
 */
export class WebSocketTransport implements Transport {
  private ws: WebSocketLike | null = null;
  private readonly intentionalCloses = new WeakSet<WebSocketLike>();
  private readonly messageHandlers = new Set<(message: ServerMessage) => void>();
  private readonly disconnectHandlers = new Set<(reason: string) => void>();
  private readonly createSocket: WebSocketFactory;

  constructor(
    private readonly url: string,
    createSocket: WebSocketFactory = (targetUrl) => new WebSocket(targetUrl),
  ) {
    this.createSocket = createSocket;
  }

  connect(): Promise<void> {
    if (this.ws && this.ws.readyState === WS_OPEN) {
      return Promise.resolve();
    }

    this.disconnect();

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const socket = this.createSocket(this.url);
      this.ws = socket;

      socket.addEventListener('open', () => {
        if (this.ws !== socket) {
          this.intentionalCloses.add(socket);
          socket.close();
          if (!settled) {
            settled = true;
            reject(new Error('WebSocket superseded'));
          }
          return;
        }
        settled = true;
        resolve();
      });

      socket.addEventListener('message', (event) => {
        if (this.ws !== socket) return;
        if (typeof event.data !== 'string') return;
        const parsed = parseServerMessage(event.data);
        if (!parsed.ok) return;
        for (const handler of this.messageHandlers) {
          handler(parsed.value);
        }
      });

      socket.addEventListener('error', () => {
        if (!settled) {
          settled = true;
          if (this.ws === socket) {
            this.ws = null;
          }
          reject(new Error('WebSocket connection failed'));
        }
      });

      socket.addEventListener('close', () => {
        const isCurrent = this.ws === socket;
        if (isCurrent) {
          this.ws = null;
        }
        if (!settled) {
          settled = true;
          reject(new Error('WebSocket closed before open'));
          return;
        }
        if (isCurrent && !this.intentionalCloses.has(socket)) {
          for (const handler of this.disconnectHandlers) {
            handler('connection_lost');
          }
        }
      });
    });
  }

  send(message: ClientMessage): void {
    if (!this.ws || this.ws.readyState !== WS_OPEN) {
      throw new Error('Transport is not connected');
    }
    this.ws.send(JSON.stringify(message));
  }

  disconnect(): void {
    const active = this.ws;
    this.ws = null;
    if (active) {
      this.intentionalCloses.add(active);
      active.close();
    }
  }

  onMessage(handler: (message: ServerMessage) => void): () => void {
    this.messageHandlers.add(handler);
    return () => {
      this.messageHandlers.delete(handler);
    };
  }

  onDisconnect(handler: (reason: string) => void): () => void {
    this.disconnectHandlers.add(handler);
    return () => {
      this.disconnectHandlers.delete(handler);
    };
  }
}
