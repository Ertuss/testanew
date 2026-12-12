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

/**
 * Tek ağ adaptörü (docs/architecture.md): ileride WebRTC DataChannel gerekirse
 * yalnızca bu adaptör değiştirilir.
 */
export class WebSocketTransport implements Transport {
  private ws: WebSocket | null = null;
  private intentionalClose = false;
  private readonly messageHandlers = new Set<(message: ServerMessage) => void>();
  private readonly disconnectHandlers = new Set<(reason: string) => void>();

  constructor(private readonly url: string) {}

  connect(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }

    this.disconnect();
    this.intentionalClose = false;

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const socket = new WebSocket(this.url);
      this.ws = socket;

      socket.addEventListener('open', () => {
        settled = true;
        resolve();
      });

      socket.addEventListener('message', (event) => {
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
          this.ws = null;
          reject(new Error('WebSocket connection failed'));
        }
      });

      socket.addEventListener('close', () => {
        const wasIntentional = this.intentionalClose;
        this.ws = null;
        if (!settled) {
          settled = true;
          reject(new Error('WebSocket closed before open'));
          return;
        }
        if (!wasIntentional) {
          for (const handler of this.disconnectHandlers) {
            handler('connection_lost');
          }
        }
      });
    });
  }

  send(message: ClientMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('Transport is not connected');
    }
    this.ws.send(JSON.stringify(message));
  }

  disconnect(): void {
    this.intentionalClose = true;
    if (this.ws) {
      this.ws.close();
      this.ws = null;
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
