import http from 'node:http';
import https from 'node:https';
import net, { type AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { slackIpCache } from '@/lib/slack/ipCache';
import { SlackClient } from '@/lib/slack/SlackClient';

describe('SlackClient', () => {
  let server: net.Server;
  let reply: string;
  let requests: number;

  const client = new SlackClient('test', 'https://slack.test/hook');

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    requests = 0;
    server = net.createServer((socket) => {
      socket.once('data', () => {
        requests += 1;
        socket.end(reply);
      });
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address() as AddressInfo;
    vi.spyOn(https, 'request').mockImplementation(((
      options: http.RequestOptions,
      onResponse: (res: http.IncomingMessage) => void,
    ) =>
      http.request(
        { ...options, hostname: '127.0.0.1', port },
        onResponse,
      )) as typeof https.request);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  });

  describe.each([
    [
      'by IP',
      () =>
        vi.spyOn(slackIpCache, 'getIpsToTry').mockResolvedValue(['127.0.0.1']),
    ],
    [
      'by hostname',
      () =>
        vi
          .spyOn(slackIpCache, 'getIpsToTry')
          .mockRejectedValue(new Error('no DNS')),
    ],
  ])('%s', (_, setRoute) => {
    beforeEach(() => {
      setRoute();
    });

    it('sends a message', async () => {
      reply = 'HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok';
      expect(await client.send('hi')).toEqual({
        success: true,
        message: 'Message sent successfully',
      });
    });

    it('counts a 200 whose body is cut off as sent, once', async () => {
      reply = 'HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nok';
      expect((await client.send('hi')).success).toBe(true);
      expect(requests).toBe(1);
    });

    it('reports an error whose body is cut off', async () => {
      reply = 'HTTP/1.1 500 Oops\r\nContent-Length: 10\r\n\r\nno';
      expect((await client.send('hi')).success).toBe(false);
    });
  });
});
