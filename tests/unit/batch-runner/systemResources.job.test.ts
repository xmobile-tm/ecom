import fs from 'node:fs';
import os from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { jobs } from '../../../scripts/batch-runner/jobs/registry';
import {
  createSystemResourcesJob,
  systemResourcesJob,
} from '../../../scripts/batch-runner/jobs/system-resources';

const { getSlack, send } = vi.hoisted(() => ({
  getSlack: vi.fn(),
  send: vi.fn(),
}));
vi.mock('../../../src/lib/slack', () => ({ getSlack }));

const MINUTE = 60_000;

describe('system resources job', () => {
  let usage: { cpu: number; memory: number; disk: number; inodes: number };
  let cpuTimes: { user: number; idle: number };
  let now: number;

  const runTimes = async (job: { run: () => Promise<void> }, times: number) => {
    for (let i = 0; i < times; i += 1) {
      cpuTimes.user += usage.cpu * 600;
      cpuTimes.idle += (100 - usage.cpu) * 600;
      await job.run();
      now += MINUTE;
    }
  };
  const sent = () => send.mock.calls.map(([text]) => text as string);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    now = Date.parse('2026-12-31T10:00:00Z');
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    getSlack.mockReturnValue({ send });
    send.mockReset().mockResolvedValue({ success: true });

    usage = { cpu: 5, memory: 45, disk: 29, inodes: 6 };
    cpuTimes = { user: 0, idle: 0 };
    vi.spyOn(os, 'cpus').mockImplementation(() => [
      {
        model: '',
        speed: 0,
        times: { ...cpuTimes, nice: 0, sys: 0, irq: 0 },
      },
    ]);
    vi.spyOn(fs, 'readFileSync').mockImplementation(
      () =>
        `MemTotal:        1000 kB\nMemFree:            1 kB\nMemAvailable:    ${1000 - usage.memory * 10} kB\n`,
    );
    // 50 of the 1050 blocks are reserved for root.
    vi.spyOn(fs, 'statfsSync').mockImplementation(
      () =>
        ({
          blocks: 1050,
          bfree: 1050 - usage.disk * 10,
          bavail: 1000 - usage.disk * 10,
          files: 1000,
          ffree: 1000 - usage.inodes * 10,
        }) as unknown as ReturnType<typeof fs.statfsSync>,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stays silent while everything is normal', async () => {
    await runTimes(createSystemResourcesJob(), 10);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ['memory', 'Memory', 85],
    ['disk', 'Disk space', 90],
    ['inodes', 'Disk inodes', 90],
  ] as const)(
    'alerts once when %s reaches its limit for 3 checks',
    async (key, name, limit) => {
      const job = createSystemResourcesJob();
      usage[key] = limit - 1;
      await runTimes(job, 5);
      usage[key] = limit;
      await runTimes(job, 2);
      expect(send).not.toHaveBeenCalled();
      await runTimes(job, 10);
      expect(sent()).toEqual([
        `:warning: [vm] *${name} high*\n${limit}.0% used (limit ${limit}%).`,
      ]);
    },
  );

  it('alerts on CPU averaged between checks', async () => {
    const job = createSystemResourcesJob();
    await runTimes(job, 1);
    usage.cpu = 95;
    await runTimes(job, 2);
    expect(send).not.toHaveBeenCalled();
    await runTimes(job, 1);
    expect(sent()).toEqual([
      ':warning: [vm] *CPU high*\n95.0% used (limit 90%).',
    ]);
  });

  it('stays silent when fewer than 3 checks in a row are high', async () => {
    const job = createSystemResourcesJob();
    for (let i = 0; i < 3; i += 1) {
      usage.memory = 95;
      await runTimes(job, 2);
      usage.memory = 45;
      await runTimes(job, 1);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('reports a second resource while the first is still high', async () => {
    const job = createSystemResourcesJob();
    usage.disk = 95;
    await runTimes(job, 5);
    usage.memory = 92;
    await runTimes(job, 5);
    expect(sent()).toHaveLength(2);
    expect(sent()[0]).toContain('*Disk space high*');
    expect(sent()[1]).toContain('*Memory high*');
  });

  it('reports one recovery after 5 normal checks, while another stays high', async () => {
    const job = createSystemResourcesJob();
    usage.disk = 95;
    usage.memory = 92;
    await runTimes(job, 20);
    send.mockClear();
    usage.memory = 45;
    await runTimes(job, 4);
    expect(send).not.toHaveBeenCalled();
    await runTimes(job, 5);
    expect(sent()).toEqual([
      ':white_check_mark: [vm] *Memory back to normal*\nNow 45.0% used. It was high for 20 min.',
    ]);
  });

  it('alerts again when the problem comes back after a recovery', async () => {
    const job = createSystemResourcesJob();
    for (let i = 0; i < 2; i += 1) {
      usage.memory = 92;
      await runTimes(job, 3);
      usage.memory = 45;
      await runTimes(job, 5);
    }
    expect(sent()).toHaveLength(4);
  });

  it.each([
    ['is refused', () => send.mockResolvedValueOnce({ success: false })],
    ['throws', () => send.mockRejectedValueOnce(new Error('offline'))],
  ])('tries the alert again when Slack %s', async (_, failOnce) => {
    failOnce();
    const job = createSystemResourcesJob();
    usage.memory = 92;
    await runTimes(job, 6);
    expect(sent()).toHaveLength(2);
    expect(sent()[1]).toContain('*Memory high*');
  });

  it('tries the recovery message again when Slack refuses it', async () => {
    const job = createSystemResourcesJob();
    usage.memory = 92;
    await runTimes(job, 3);
    send.mockClear();
    send.mockResolvedValueOnce({ success: false });
    usage.memory = 45;
    await runTimes(job, 8);
    expect(sent()).toHaveLength(2);
    expect(sent()[1]).toContain('It was high for 3 min');
  });

  it('still reports a problem that ended while Slack was unreachable', async () => {
    send.mockResolvedValue({ success: false });
    const job = createSystemResourcesJob();
    usage.memory = 92;
    await runTimes(job, 5);
    send.mockClear();
    send.mockResolvedValue({ success: true });
    usage.memory = 45;
    await runTimes(job, 6);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toContain('*Memory back to normal*');
  });

  it('does not overlap a check that is still sending', async () => {
    let answer: (result: { success: boolean }) => void = () => {};
    send.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const job = createSystemResourcesJob();
    usage.memory = 92;
    await runTimes(job, 2);
    const third = job.run();
    await job.run();
    expect(send).toHaveBeenCalledTimes(1);
    answer({ success: true });
    await third;
    await runTimes(job, 2);
    expect(send).toHaveBeenCalledTimes(1);
  });

  describe('when memory cannot be read', () => {
    let isBroken: boolean;

    beforeEach(() => {
      isBroken = true;
      const readMeminfo = vi.mocked(fs.readFileSync).getMockImplementation()!;
      vi.mocked(fs.readFileSync).mockImplementation((...args) => {
        if (isBroken) throw new Error('no meminfo');
        return readMeminfo(...args);
      });
    });

    it('reports it once and keeps checking the rest', async () => {
      const job = createSystemResourcesJob();
      usage.disk = 95;
      await runTimes(job, 10);
      expect(sent()).toEqual([
        ":x: [vm] *Memory can't be checked*\nno meminfo",
        ':warning: [vm] *Disk space high*\n95.0% used (limit 90%).',
      ]);
    });

    it('tries the report again until Slack accepts it', async () => {
      send.mockResolvedValueOnce({ success: false });
      send.mockRejectedValueOnce(new Error('offline'));
      await runTimes(createSystemResourcesJob(), 10);
      expect(send).toHaveBeenCalledTimes(3);
    });

    it('reports it again when it breaks after working', async () => {
      const job = createSystemResourcesJob();
      await runTimes(job, 2);
      isBroken = false;
      await runTimes(job, 1);
      isBroken = true;
      await runTimes(job, 2);
      expect(sent()).toHaveLength(2);
    });

    it('does not send another alert twice while Slack is slow', async () => {
      const job = createSystemResourcesJob();
      usage.disk = 95;
      await runTimes(job, 2);
      send.mockClear();
      let answer: (result: { success: boolean }) => void = () => {};
      send.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      const third = job.run();
      await job.run();
      await job.run();
      expect(send).toHaveBeenCalledTimes(1);
      answer({ success: true });
      await third;
    });
  });

  it('is registered', () => {
    expect(jobs).toContain(systemResourcesJob);
  });
});
