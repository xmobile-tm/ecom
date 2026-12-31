import fs from 'fs';
import os from 'os';
import { formatDuration, sendHealthAlert } from './healthAlert';
import type { BatchJob } from './types';

const LOG_PREFIX = '[SystemResources]';
const CHECK_INTERVAL_MS = 60_000;
const HIGH_CHECKS_TO_ALERT = 3;
const OK_CHECKS_TO_RECOVER = 5;

interface Resource {
  name: string;
  limitPercent: number;
  /** Null when there is nothing to judge yet. */
  read: () => number | null;
}

/** Reads the average since its previous call, so a one-second spike is no alert. */
function createCpuReader(): () => number | null {
  let previous: { idle: number; total: number } | null = null;

  return () => {
    const current = { idle: 0, total: 0 };
    os.cpus().forEach(({ times }) => {
      current.idle += times.idle;
      current.total +=
        times.user + times.nice + times.sys + times.irq + times.idle;
    });
    const last = previous;
    previous = current;
    if (!last || current.total === last.total) return null;
    return (
      100 * (1 - (current.idle - last.idle) / (current.total - last.total))
    );
  };
}

function readMemoryPercent(): number {
  const meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
  const total = Number(/^MemTotal:\s+(\d+)/m.exec(meminfo)?.[1]);
  const available = Number(/^MemAvailable:\s+(\d+)/m.exec(meminfo)?.[1]);
  if (!total || Number.isNaN(available)) {
    throw new Error('Could not read memory usage from /proc/meminfo');
  }
  return 100 * (1 - available / total);
}

/** Same as Use% in `df`: blocks reserved for root don't count as free. */
function readDiskPercent(): number {
  const { blocks, bfree, bavail } = fs.statfsSync('/');
  const used = blocks - bfree;
  return (100 * used) / (used + bavail);
}

function readInodePercent(): number {
  const { files, ffree } = fs.statfsSync('/');
  return 100 * (1 - ffree / files);
}

function createResourceCheck({ name, limitPercent, read }: Resource) {
  let highChecks = 0;
  let okChecks = 0;
  let highSince = 0;
  let okSince = 0;
  let isHigh = false;
  let isReported = false;
  let isUnreadableReported = false;

  return async (): Promise<void> => {
    let percent: number | null;
    try {
      percent = read();
      isUnreadableReported = false;
    } catch (error) {
      console.error(`${LOG_PREFIX} Could not read ${name}:`, error);
      if (!isUnreadableReported) {
        isUnreadableReported = await sendHealthAlert(
          LOG_PREFIX,
          `:x: [vm] *${name} can't be checked*\n${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return;
    }
    if (percent === null) return;

    if (percent >= limitPercent) {
      if (highChecks === 0 && !isHigh) highSince = Date.now();
      highChecks += 1;
      okChecks = 0;
      if (highChecks >= HIGH_CHECKS_TO_ALERT) isHigh = true;
    } else {
      if (okChecks === 0) okSince = Date.now();
      okChecks += 1;
      highChecks = 0;
    }
    if (!isHigh) return;

    // A message Slack doesn't accept is tried again on the next check.
    if (okChecks >= OK_CHECKS_TO_RECOVER) {
      const isSent = await sendHealthAlert(
        LOG_PREFIX,
        `:white_check_mark: [vm] *${name} back to normal*\nNow ${percent.toFixed(1)}% used. It was high for ${formatDuration(okSince - highSince)}.`,
      );
      if (isSent) {
        isHigh = false;
        isReported = false;
      }
    } else if (okChecks === 0 && !isReported) {
      isReported = await sendHealthAlert(
        LOG_PREFIX,
        `:warning: [vm] *${name} high*\n${percent.toFixed(1)}% used (limit ${limitPercent}%).`,
      );
    }
  };
}

/** Each resource is tracked on its own, so one that stays high can't hide another. */
export function createSystemResourcesJob(): BatchJob {
  const checks = [
    { name: 'CPU', limitPercent: 90, read: createCpuReader() },
    { name: 'Memory', limitPercent: 85, read: readMemoryPercent },
    { name: 'Disk space', limitPercent: 90, read: readDiskPercent },
    { name: 'Disk inodes', limitPercent: 90, read: readInodePercent },
  ].map(createResourceCheck);
  let isRunning = false;

  return {
    id: 'system-resources',
    schedule: { type: 'interval', ms: CHECK_INTERVAL_MS },
    run: async () => {
      // Sending to Slack can outlast the interval.
      if (isRunning) return;
      isRunning = true;
      try {
        await Promise.all(checks.map((check) => check()));
      } finally {
        isRunning = false;
      }
    },
  };
}

export const systemResourcesJob = createSystemResourcesJob();
