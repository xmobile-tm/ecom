import http from 'http';
import https from 'https';
import { getSlack } from '../../../src/lib/slack';
import type { BatchJob } from './types';

const TIMEOUT_MS = 10_000;
const FAILURE_THRESHOLD = 3;
const SLACK_RETRY_MS = 30_000;
const SLACK_BOT_NAME = 'HEALTH_BOT_WEBHOOK';

interface HealthcheckTarget {
  id: string;
  /** What is down, as it reads in Slack: "<name> down". */
  name: string;
  url: string;
  intervalMs: number;
}

/** Resolves to null when the URL answers 200, otherwise to what went wrong. */
export function probe(
  url: string,
  timeoutMs = TIMEOUT_MS,
): Promise<string | null> {
  return new Promise((resolve) => {
    const client = url.startsWith('https:') ? https : http;
    const req = client.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(
        res.statusCode === 200
          ? null
          : `Received status code: ${res.statusCode}`,
      );
    });
    req.on('error', (err) => resolve(`Request error: ${err.message}`));
    req.on('timeout', () => {
      resolve('Request timeout');
      req.destroy();
    });
  });
}

function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return 'less than a minute';
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/**
 * Checks a URL and alerts Slack after 3 failures in a row, then once more on
 * recovery. Messages start with [vm]: the relay runs its own check of this VM
 * (xmobile-tm/infra, relay/healthcheck) and marks its messages [relay].
 */
export function createHealthcheckJob({
  id,
  name,
  url,
  intervalMs,
}: HealthcheckTarget): BatchJob {
  const logPrefix = `[Healthcheck:${id}]`;
  let isRunning = false;
  let failureCount = 0;
  let firstFailureAt = 0;
  let isDown = false;
  let isDownReported = false;
  let nextSlackTryAt = 0;

  // The VM's connection to Slack is unreliable, so a message that fails is
  // tried again on a later run.
  async function sendSlackAlert(message: string): Promise<boolean> {
    if (Date.now() < nextSlackTryAt) return false;

    let error: unknown;
    try {
      const slack = getSlack(SLACK_BOT_NAME);
      if (slack) {
        const result = await slack.send(message);
        if (result.success) {
          console.log(`${logPrefix} Slack alert sent.`);
          return true;
        }
        error = result.error;
      } else {
        error = 'SLACK_HEALTH_BOT_WEBHOOK is not set';
      }
    } catch (err) {
      error = err;
    }
    console.error(`${logPrefix} Failed to send Slack alert:`, error);
    nextSlackTryAt = Date.now() + SLACK_RETRY_MS;
    return false;
  }

  async function handleFailure(reason: string) {
    if (failureCount === 0 && !isDown) firstFailureAt = Date.now();
    failureCount += 1;
    if (failureCount <= FAILURE_THRESHOLD) {
      console.log(
        `${logPrefix} Ping failed (${failureCount}/${FAILURE_THRESHOLD}): ${reason}`,
      );
    }
    if (failureCount >= FAILURE_THRESHOLD) isDown = true;

    if (isDown && !isDownReported) {
      isDownReported = await sendSlackAlert(
        `:rotating_light: [vm] *${name} down*\n${url} is failing checks.\nReason: ${reason}`,
      );
    }
  }

  async function handleSuccess() {
    if (failureCount > 0) {
      console.log(
        `${logPrefix} Ping successful. Resetting failure count (was ${failureCount}).`,
      );
      failureCount = 0;
    }
    if (!isDown) return;

    // Also sent when the "down" message never got through, e.g. because the VM
    // itself was offline, so the outage doesn't go unnoticed.
    const isSent = await sendSlackAlert(
      `:white_check_mark: [vm] *${name} recovered*\n${url} is back online. It was down for ${formatDuration(Date.now() - firstFailureAt)}.`,
    );
    if (isSent) {
      isDown = false;
      isDownReported = false;
    }
  }

  return {
    id,
    schedule: { type: 'interval', ms: intervalMs },
    run: async () => {
      // A slow check or Slack call can outlast the interval.
      if (isRunning) return;
      isRunning = true;
      try {
        const failure = await probe(url);
        if (failure) await handleFailure(failure);
        else await handleSuccess();
      } finally {
        isRunning = false;
      }
    },
  };
}

export const healthcheckJob = createHealthcheckJob({
  id: 'healthcheck',
  name: 'Server',
  url: 'https://xmobile.com.tm/api/ping',
  intervalMs: 5_000,
});

/** The relay answers /relay-ok itself, so an app outage isn't reported here too. */
export const relayHealthcheckJob = createHealthcheckJob({
  id: 'relay-healthcheck',
  name: 'VPN relay (xmobiletm.com)',
  url: 'https://xmobiletm.com/relay-ok',
  intervalMs: 30_000,
});
