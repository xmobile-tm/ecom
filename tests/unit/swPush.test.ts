import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { describe, expect, it, vi } from 'vitest';

const SW_SOURCE = fs.readFileSync(
  path.resolve(process.cwd(), 'public/sw.js'),
  'utf8',
);

function loadServiceWorker() {
  const listeners = new Map<string, Array<(event: any) => void>>();
  const showNotification = vi.fn().mockResolvedValue(undefined);
  const clients = {
    claim: vi.fn().mockResolvedValue(undefined),
    matchAll: vi.fn().mockResolvedValue([]),
    openWindow: vi.fn().mockResolvedValue(null),
  };
  const caches = {
    keys: vi.fn().mockResolvedValue([]),
    delete: vi.fn().mockResolvedValue(true),
  };
  const selfObj = {
    addEventListener: vi.fn((type: string, handler: (event: any) => void) => {
      const existing = listeners.get(type) ?? [];
      existing.push(handler);
      listeners.set(type, existing);
    }),
    skipWaiting: vi.fn(),
    registration: {
      scope: 'https://xmobile.com.tm/',
      showNotification,
    },
    location: { origin: 'https://xmobile.com.tm' },
    clients,
  };

  const context = vm.createContext({
    self: selfObj,
    caches,
    clients,
    URL,
    console: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
    importScripts: vi.fn(() => {
      throw new Error('CDN unreachable');
    }),
  });

  vm.runInContext(SW_SOURCE, context, { filename: 'public/sw.js' });

  const dispatchPush = async (payload: unknown) => {
    const pushHandlers = listeners.get('push') ?? [];
    expect(pushHandlers).toHaveLength(1);
    const waitPromises: Promise<unknown>[] = [];
    const rawText =
      typeof payload === 'string' ? payload : JSON.stringify(payload);
    const event = {
      data: {
        json: () =>
          typeof payload === 'string' ? JSON.parse(payload) : payload,
        text: () => rawText,
      },
      waitUntil: vi.fn((promise: Promise<unknown>) => {
        waitPromises.push(Promise.resolve(promise));
      }),
    };
    pushHandlers[0](event);
    await Promise.all(waitPromises);
    return event;
  };

  return { showNotification, dispatchPush };
}

describe('public/sw.js basic push handler', () => {
  it('handles CHAT_ANSWERED silently without vibrate and with renotify false', async () => {
    const { showNotification, dispatchPush } = loadServiceWorker();

    await dispatchPush({
      from: '1',
      data: {
        type: 'CHAT_ANSWERED',
        tag: 'chat-s1',
        silent: '1',
        title: '✓ Ali',
        body: 'Admin: Answered',
      },
    });

    expect(showNotification).toHaveBeenCalledTimes(1);
    const [title, options] = showNotification.mock.calls[0];
    expect(title).toBe('✓ Ali');
    expect(options.body).toBe('Admin: Answered');
    expect(options.tag).toBe('chat-s1');
    expect(options.silent).toBe(true);
    expect(options.renotify).toBe(false);
    expect('vibrate' in options).toBe(false);
  });

  it('uses data.tag, renotify true, and vibrate for a normal chat push', async () => {
    const { showNotification, dispatchPush } = loadServiceWorker();

    await dispatchPush({
      from: '1',
      notification: {
        title: 'New message',
        body: 'Hello there',
      },
      data: {
        type: 'CHAT_MESSAGE',
        notificationId: 'notif-1',
        tag: 'chat-s2',
        sessionId: 's2',
      },
    });

    expect(showNotification).toHaveBeenCalledTimes(1);
    const [title, options] = showNotification.mock.calls[0];
    expect(title).toBe('New message');
    expect(options.body).toBe('Hello there');
    expect(options.tag).toBe('chat-s2');
    expect(options.silent).toBe(false);
    expect(options.renotify).toBe(true);
    expect(options.vibrate).toEqual([200, 100, 200]);
  });

  it('falls back to notificationId as tag when tag is absent', async () => {
    const { showNotification, dispatchPush } = loadServiceWorker();

    await dispatchPush({
      from: '1',
      notification: {
        title: 'Order update',
        body: 'Your order is ready',
      },
      data: {
        type: 'ORDER_STATUS_UPDATE',
        notificationId: 'notif-42',
        orderId: 'order-1',
      },
    });

    expect(showNotification).toHaveBeenCalledTimes(1);
    const [title, options] = showNotification.mock.calls[0];
    expect(title).toBe('Order update');
    expect(options.tag).toBe('notif-42');
    expect(options.silent).toBe(false);
    expect(options.renotify).toBe(true);
    expect(options.vibrate).toEqual([200, 100, 200]);
  });
});
