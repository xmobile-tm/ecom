import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { RawData, WebSocket } from 'ws';

import {
  holdEarlyMessages,
  MAX_EARLY_BYTES,
  MAX_EARLY_MESSAGES,
} from '@/ws-server/lib/earlyMessages';

describe('holdEarlyMessages', () => {
  it('delivers queued frames in order on release, then forwards later frames directly without duplicates', () => {
    const emitter = new EventEmitter();
    const early = holdEarlyMessages(emitter as unknown as WebSocket);

    const frame1 = Buffer.from('one');
    const frame2 = new Uint8Array(Buffer.from('two')).buffer;
    const frame3 = [Buffer.from('th'), Buffer.from('ree')];
    emitter.emit('message', frame1);
    emitter.emit('message', frame2);
    emitter.emit('message', frame3);

    const received: RawData[] = [];
    const handler = vi.fn((msg: RawData) => {
      received.push(msg);
    });

    early.release(handler);
    expect(received).toEqual([frame1, frame2, frame3]);
    expect(emitter.listenerCount('message')).toBe(1);

    const frame4 = Buffer.from('four');
    emitter.emit('message', frame4);
    expect(received).toEqual([frame1, frame2, frame3, frame4]);
    expect(handler).toHaveBeenCalledTimes(4);
  });

  it('caps queued frames at MAX_EARLY_MESSAGES', () => {
    const emitter = new EventEmitter();
    const early = holdEarlyMessages(emitter as unknown as WebSocket);

    for (let i = 0; i < MAX_EARLY_MESSAGES + 5; i += 1) {
      emitter.emit('message', Buffer.from(`m-${i}`));
    }

    const received: string[] = [];
    early.release((msg) => {
      received.push(msg.toString());
    });

    expect(received).toHaveLength(MAX_EARLY_MESSAGES);
    expect(received[0]).toBe('m-0');
    expect(received[MAX_EARLY_MESSAGES - 1]).toBe(
      `m-${MAX_EARLY_MESSAGES - 1}`,
    );
  });

  it('caps queued bytes at MAX_EARLY_BYTES across Buffer, ArrayBuffer and Buffer[]', () => {
    const emitter = new EventEmitter();
    const early = holdEarlyMessages(emitter as unknown as WebSocket);

    const half = MAX_EARLY_BYTES / 2;
    const bufFrame = Buffer.alloc(half, 1);
    const arrayBufFrame = new ArrayBuffer(half - 10);
    const chunksFrame = [Buffer.alloc(5, 2), Buffer.alloc(5, 3)];
    const overflowFrame = Buffer.alloc(1, 4);

    emitter.emit('message', bufFrame);
    emitter.emit('message', arrayBufFrame);
    emitter.emit('message', chunksFrame);
    emitter.emit('message', overflowFrame);

    const received: RawData[] = [];
    early.release((msg) => {
      received.push(msg);
    });

    expect(received).toEqual([bufFrame, arrayBufFrame, chunksFrame]);
  });

  it('discard removes the listener and drops queued frames', () => {
    const emitter = new EventEmitter();
    const early = holdEarlyMessages(emitter as unknown as WebSocket);

    emitter.emit('message', Buffer.from('early'));
    expect(emitter.listenerCount('message')).toBe(1);

    early.discard();
    expect(emitter.listenerCount('message')).toBe(0);

    const handler = vi.fn();
    early.release(handler);
    emitter.emit('message', Buffer.from('later'));
    expect(handler).not.toHaveBeenCalled();
  });
});
