import { RawData, WebSocket } from 'ws';

export const MAX_EARLY_MESSAGES = 50;
export const MAX_EARLY_BYTES = 256 * 1024;

function rawDataByteLength(data: RawData): number {
  if (Buffer.isBuffer(data)) return data.byteLength;
  if (Array.isArray(data)) {
    return data.reduce((sum, buf) => sum + buf.byteLength, 0);
  }
  return data.byteLength;
}

export function holdEarlyMessages(connection: WebSocket): {
  release(handler: (message: RawData) => void): void;
  discard(): void;
} {
  const queue: RawData[] = [];
  let totalBytes = 0;
  let active = true;

  const onMessage = (message: RawData) => {
    const size = rawDataByteLength(message);
    if (
      queue.length >= MAX_EARLY_MESSAGES ||
      totalBytes + size > MAX_EARLY_BYTES
    ) {
      return;
    }
    queue.push(message);
    totalBytes += size;
  };

  connection.on('message', onMessage);

  return {
    release(handler: (message: RawData) => void) {
      if (!active) return;
      active = false;
      connection.off('message', onMessage);
      connection.on('message', handler);
      const pending = queue.splice(0);
      totalBytes = 0;
      pending.forEach((frame) => {
        handler(frame);
      });
    },
    discard() {
      if (!active) return;
      active = false;
      connection.off('message', onMessage);
      queue.length = 0;
      totalBytes = 0;
    },
  };
}
