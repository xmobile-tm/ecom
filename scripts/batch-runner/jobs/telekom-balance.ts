import { NotificationType } from '@prisma/client';
import dbClient from '../../../src/lib/dbClient';
import { sendFCMWithCallbackFallback } from '../../../src/lib/fcm/fcmService';
import { getSlack } from '../../../src/lib/slack';
import {
  getTelekomBalanceReport,
  type TelekomBalanceReport,
} from '../../../src/lib/telekom';
import { sendNotificationToWebSocketServer } from '../../../src/ws-server/lib/utils';

const SLACK_BOT_NAME = 'HEALTH_BOT_WEBHOOK';
const DEFAULT_CRON = '0 9 * * *'; // 09:00 daily
const TIMEZONE = 'Asia/Ashgabat';
// A report is pushed daily by a laptop (tools/telekom-balance-pusher/). A day
// plus a margin without a new one means the pusher is down, and the balance
// shown is no longer to be trusted.
export const REPORT_MAX_AGE_MS = 36 * 60 * 60 * 1000;

function getThresholdTmt(): number | null {
  const raw = process.env.TELEKOM_BALANCE_ALERT_THRESHOLD_TMT;
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

// Notification text is stored in the DB as Russian, like the order/admin ones.
const formatTmt = (n: number) => `${Math.floor(n * 100) / 100} TMT`;

async function sendSlack(text: string): Promise<void> {
  const slack = getSlack(SLACK_BOT_NAME);
  if (!slack) {
    console.error(
      `[TelekomBalance] Slack client '${SLACK_BOT_NAME}' not found.`,
    );
    return;
  }
  await slack.send(text);
}

async function pushToStaff(title: string, content: string): Promise<void> {
  const staff = await dbClient.user.findMany({
    where: { grade: { in: ['ADMIN', 'SUPERUSER'] }, deletedAt: null },
    select: { id: true },
  });
  const outcomes = await Promise.allSettled(
    staff.map(async ({ id }) => {
      const notification = await dbClient.inAppNotification.create({
        data: {
          userId: id,
          type: NotificationType.TELEKOM_BALANCE,
          title,
          content,
          isRead: false,
        },
      });
      await sendFCMWithCallbackFallback(
        id,
        notification,
        sendNotificationToWebSocketServer,
      );
    }),
  );
  outcomes.forEach((o, i) => {
    if (o.status === 'rejected') {
      console.error(
        `[TelekomBalance] Push failed for ${staff[i].id}:`,
        o.reason,
      );
    }
  });
}

/** Slack and push are independent: one failing never stops the other. */
async function alert(
  slackText: string,
  title: string,
  content: string,
): Promise<void> {
  await Promise.allSettled([
    sendSlack(slackText).catch((e) =>
      console.error('[TelekomBalance] Slack failed:', e),
    ),
    pushToStaff(title, content).catch((e) =>
      console.error('[TelekomBalance] Push failed:', e),
    ),
  ]);
}

function staleAlert(report: TelekomBalanceReport | null, now: Date) {
  if (!report) {
    return {
      slack:
        ':warning: *Telekom balance never reported*\nThe balance pusher has not sent anything yet.',
      title: 'Баланс Telekom не поступает',
      content:
        'Данных о балансе Telekom ещё не было. Проверьте скрипт на ноутбуке.',
    };
  }
  const hours = Math.floor(
    (now.getTime() - report.reportedAt.getTime()) / 3_600_000,
  );
  return {
    slack: `:warning: *Telekom balance is stale*\nLast report: ${report.reportedAt.toISOString()} (${hours} h ago)\nLast known balance: ${formatTmt(report.balance)}\nCheck the balance pusher on the laptop.`,
    title: 'Баланс Telekom не обновляется',
    content: `Последние данные получены ${hours} ч назад (${formatTmt(report.balance)}). Проверьте скрипт на ноутбуке.`,
  };
}

export async function runTelekomBalanceCheck(
  now: Date = new Date(),
): Promise<void> {
  const threshold = getThresholdTmt();
  if (threshold == null) {
    console.log(
      '[TelekomBalance] TELEKOM_BALANCE_ALERT_THRESHOLD_TMT not set, skipping alert check.',
    );
    return;
  }

  const report = await getTelekomBalanceReport();
  if (
    !report ||
    now.getTime() - report.reportedAt.getTime() > REPORT_MAX_AGE_MS
  ) {
    const a = staleAlert(report, now);
    await alert(a.slack, a.title, a.content);
    console.warn('[TelekomBalance] No fresh balance report, stale alert sent.');
    return;
  }

  if (report.balance < threshold) {
    await alert(
      `:warning: *Telekom balance low*\nBalance: *${formatTmt(report.balance)}*\nThreshold: ${threshold} TMT`,
      'Низкий баланс Telekom',
      `Баланс: ${formatTmt(report.balance)}. Порог: ${threshold} TMT.`,
    );
    console.log(
      `[TelekomBalance] Alert sent: balance ${report.balance} TMT < ${threshold} TMT`,
    );
  } else {
    console.log(
      `[TelekomBalance] Balance ${report.balance} TMT is above threshold ${threshold} TMT`,
    );
  }
}

export const telekomBalanceJob = {
  id: 'telekom-balance',
  schedule: {
    type: 'cron' as const,
    expr: DEFAULT_CRON,
    timezone: TIMEZONE,
  },
  run: () => runTelekomBalanceCheck(),
};
