import { getSlack } from '../../../src/lib/slack';

const SLACK_BOT_NAME = 'HEALTH_BOT_WEBHOOK';

/** Resolves to whether Slack accepted the message. Never rejects. */
export async function sendHealthAlert(
  logPrefix: string,
  message: string,
): Promise<boolean> {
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
  return false;
}

export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return 'less than a minute';
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
