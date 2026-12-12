import { describe, expect, it } from 'vitest';
import type { ServerMessage } from '@fps/shared';
import { WebSocketTransport, type WebSocketLike } from './transport.js';

class FakeSocket implements WebSocketLike {
  readyState = 0; // CONNECTING
  readonly sent: string[] = [];
  closeCalls = 0;

  private readonly openListeners: Array<() => void> = [];
  private readonly messageListeners: Array<(e: { readonly data: unknown }) => void> = [];
  private readonly errorListeners: Array<() => void> = [];
  private readonly closeListeners: Array<() => void> = [];

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closeCalls += 1;
    this.readyState = 3; // CLOSED
  }

  addEventListener(type: 'open', listener: () => void): void;
  addEventListener(type: 'message', listener: (event: { readonly data: unknown }) => void): void;
  addEventListener(type: 'error', listener: () => void): void;
  addEventListener(type: 'close', listener: () => void): void;
  addEventListener(type: string, listener: (...args: never[]) => void): void {
    if (type === 'open') this.openListeners.push(listener as () => void);
    else if (type === 'message')
      this.messageListeners.push(listener as (e: { readonly data: unknown }) => void);
    else if (type === 'error') this.errorListeners.push(listener as () => void);
    else if (type === 'close') this.closeListeners.push(listener as () => void);
  }

  emitOpen(): void {
    this.readyState = 1; // OPEN
    for (const fn of this.openListeners) fn();
  }

  emitMessage(data: unknown): void {
    for (const fn of this.messageListeners) fn({ data });
  }

  emitError(): void {
    for (const fn of this.errorListeners) fn();
  }

  emitClose(): void {
    this.readyState = 3;
    for (const fn of this.closeListeners) fn();
  }
}

describe('WebSocketTransport stale socket isolation (H-1 / AC-6)', () => {
  it('ignores delayed close/message from a previously failed socket after reconnect', async () => {
    const sockets: FakeSocket[] = [];
    const transport = new WebSocketTransport('ws://localhost:8080', () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    });

    const disconnects: string[] = [];
    const received: ServerMessage[] = [];
    transport.onDisconnect((r) => disconnects.push(r));
    transport.onMessage((m) => received.push(m));

    // Attempt 1 fails with error; close event arrives later
    const attempt1 = transport.connect();
    const s1 = sockets[0]!;
    s1.emitError();
    await expect(attempt1).rejects.toThrow('WebSocket connection failed');

    // Attempt 2 opens immediately
    const attempt2 = transport.connect();
    const s2 = sockets[1]!;
    s2.emitOpen();
    await attempt2;

    // Delayed events from s1 must NOT clobber s2 or fire disconnect
    s1.emitMessage(JSON.stringify({ type: 'room_left' }));
    s1.emitClose();

    expect(disconnects).toHaveLength(0);
    expect(received).toHaveLength(0);

    // s2 stays active and functional
    transport.send({ type: 'leave_room' });
    expect(s2.sent).toEqual([JSON.stringify({ type: 'leave_room' })]);
  });

  it('ignores delayed close from an intentionally disconnected socket after rapid reconnect', async () => {
    const sockets: FakeSocket[] = [];
    const transport = new WebSocketTransport('ws://localhost:8080', () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    });

    const disconnects: string[] = [];
    transport.onDisconnect((r) => disconnects.push(r));

    const p1 = transport.connect();
    const s1 = sockets[0]!;
    s1.emitOpen();
    await p1;

    // Intentional disconnect, then immediate reconnect before s1 close event fires
    transport.disconnect();
    const p2 = transport.connect();
    const s2 = sockets[1]!;
    s2.emitOpen();
    await p2;

    s1.emitClose();
    expect(disconnects).toHaveLength(0);

    // Unexpected close on active s2 DOES notify disconnect once
    s2.emitClose();
    expect(disconnects).toEqual(['connection_lost']);
  });
});
