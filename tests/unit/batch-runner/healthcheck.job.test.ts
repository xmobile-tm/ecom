import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createHealthcheckJob,
  healthcheckJob,
  probe,
  relayHealthcheckJob,
} from '../../../scripts/batch-runner/jobs/healthcheck';
import { jobs } from '../../../scripts/batch-runner/jobs/registry';

const { getSlack, send } = vi.hoisted(() => ({
  getSlack: vi.fn(),
  send: vi.fn(),
}));
vi.mock('../../../src/lib/slack', () => ({ getSlack }));

type Handler = (res: http.ServerResponse) => void;

describe('healthcheck job', () => {
  let server: http.Server;
  let url: string;
  let handler: Handler;
  let requests: number;
  let now: number;

  const ok: Handler = (res) => res.writeHead(200).end('{}');
  const status =
    (code: number): Handler =>
    (res) =>
      res.writeHead(code).end();
  const makeJob = () =>
    createHealthcheckJob({ id: 'test', name: 'Server', url, intervalMs: 5000 });
  const runTimes = async (job: { run: () => Promise<void> }, times: number) => {
    for (let i = 0; i < times; i += 1) {
      await job.run();
      now += 5_000;
    }
  };
  const sent = () => send.mock.calls.map(([text]) => text as string);

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    now = Date.parse('2026-12-21T10:39:00Z');
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    getSlack.mockReturnValue({ send });
    send.mockResolvedValue({ success: true });
    handler = ok;
    requests = 0;
    server = http.createServer((_, res) => {
      requests += 1;
      handler(res);
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/ping`;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    server.closeAllConnections();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  });

  describe('probe', () => {
    it('accepts a 200', async () => {
      expect(await probe(url)).toBeNull();
    });

    it.each([500, 502, 404, 301])('rejects a %i', async (code) => {
      handler = status(code);
      expect(await probe(url)).toBe(`Received status code: ${code}`);
    });

    it('reports a refused connection', async () => {
      expect(await probe('http://127.0.0.1:1/')).toMatch(
        /^Request error: .*ECONNREFUSED/,
      );
    });

    it('reports a server that never answers', async () => {
      handler = () => {};
      expect(await probe(url, 50)).toBe('Request timeout');
    });
  });

  it('stays silent while healthy', async () => {
    await runTimes(makeJob(), 5);
    expect(send).not.toHaveBeenCalled();
  });

  it('stays silent when fewer than 3 checks in a row fail', async () => {
    const job = makeJob();
    handler = status(502);
    await runTimes(job, 2);
    handler = ok;
    await runTimes(job, 1);
    handler = status(502);
    await runTimes(job, 2);
    expect(send).not.toHaveBeenCalled();
  });

  it('sends one [vm] alert per outage and one recovery with the downtime', async () => {
    const job = makeJob();
    handler = status(502);
    await runTimes(job, 10);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toContain('[vm] *Server down*');
    expect(sent()[0]).toContain('Received status code: 502');

    now = Date.parse('2026-12-21T11:07:00Z');
    handler = ok;
    await runTimes(job, 3);
    expect(sent()).toHaveLength(2);
    expect(sent()[1]).toContain('[vm] *Server recovered*');
    expect(sent()[1]).toContain('down for 28 min');
  });

  it('reports a second outage after a recovery', async () => {
    const job = makeJob();
    for (let outage = 0; outage < 2; outage += 1) {
      handler = status(502);
      await runTimes(job, 3);
      handler = ok;
      await runTimes(job, 1);
    }
    expect(sent()).toHaveLength(4);
  });

  it.each([
    ['is refused', () => send.mockResolvedValueOnce({ success: false })],
    ['throws', () => send.mockRejectedValueOnce(new Error('offline'))],
  ])('tries the alert again when Slack %s', async (_, failOnce) => {
    failOnce();
    const job = makeJob();
    handler = status(502);
    await runTimes(job, 3);
    expect(send).toHaveBeenCalledTimes(1);
    // Not on every 5-second check.
    await runTimes(job, 2);
    expect(send).toHaveBeenCalledTimes(1);
    now += 30_000;
    await runTimes(job, 5);
    expect(send).toHaveBeenCalledTimes(2);
    expect(sent()[1]).toContain('down*');
  });

  it('tries the recovery message again when Slack refuses it', async () => {
    const job = makeJob();
    handler = status(502);
    await runTimes(job, 3);
    send.mockResolvedValueOnce({ success: false });
    handler = ok;
    await runTimes(job, 1);
    now += 30_000;
    await runTimes(job, 3);
    expect(sent().filter((text) => text.includes('recovered'))).toHaveLength(2);
  });

  it('still reports an outage during which Slack was unreachable', async () => {
    send.mockResolvedValue({ success: false });
    const job = makeJob();
    handler = status(502);
    await runTimes(job, 12);
    send.mockClear();
    send.mockResolvedValue({ success: true });
    now += 30_000;
    handler = ok;
    await runTimes(job, 2);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toContain('recovered');
  });

  it('survives a missing webhook', async () => {
    getSlack.mockReturnValue(null);
    handler = status(502);
    await expect(runTimes(makeJob(), 4)).resolves.toBeUndefined();
  });

  it('does not overlap a check that is still running', async () => {
    let answer: () => void = () => {};
    handler = (res) => {
      answer = () => ok(res);
    };
    const job = makeJob();
    const first = job.run();
    await job.run();
    await vi.waitFor(() => expect(requests).toBe(1));
    answer();
    await first;
    expect(requests).toBe(1);
  });

  it('keeps the state of each target apart', async () => {
    const down = makeJob();
    const up = makeJob();
    handler = status(502);
    await runTimes(down, 2);
    await runTimes(up, 1);
    expect(send).not.toHaveBeenCalled();
  });

  it('registers the server and relay checks', () => {
    expect(jobs).toContain(healthcheckJob);
    expect(jobs).toContain(relayHealthcheckJob);
    expect(new Set(jobs.map((job) => job.id)).size).toBe(jobs.length);
  });
});
