import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  REPORT_MAX_AGE_MS,
  runTelekomBalanceCheck,
  telekomBalanceJob,
} from '../../../scripts/batch-runner/jobs/telekom-balance';

const { getReport, userFindMany, notifCreate, sendFcm, slackSend, getSlack } =
  vi.hoisted(() => ({
    getReport: vi.fn(),
    userFindMany: vi.fn(),
    notifCreate: vi.fn(),
    sendFcm: vi.fn(),
    slackSend: vi.fn(),
    getSlack: vi.fn(),
  }));

vi.mock('../../../src/lib/dbClient', () => ({
  default: {
    user: { findMany: userFindMany },
    inAppNotification: { create: notifCreate },
  },
}));
vi.mock('../../../src/lib/telekom', () => ({
  getTelekomBalanceReport: getReport,
}));
vi.mock('../../../src/lib/slack', () => ({ getSlack }));
vi.mock('../../../src/lib/fcm/fcmService', () => ({
  sendFCMWithCallbackFallback: sendFcm,
}));
vi.mock('../../../src/ws-server/lib/utils', () => ({
  sendNotificationToWebSocketServer: vi.fn(),
}));

const NOW = new Date('2026-12-18T04:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const HOUR = 3_600_000;

describe('telekom-balance job', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('TELEKOM_BALANCE_ALERT_THRESHOLD_TMT', '100');
    getSlack.mockReturnValue({ send: slackSend });
    slackSend.mockResolvedValue(undefined);
    userFindMany.mockResolvedValue([{ id: 'a1' }, { id: 'a2' }]);
    notifCreate.mockImplementation(async ({ data }) => ({
      id: `n-${data.userId}`,
      ...data,
    }));
    sendFcm.mockResolvedValue(true);
  });

  it('is scheduled daily 09:00 Asia/Ashgabat', () => {
    expect(telekomBalanceJob.id).toBe('telekom-balance');
    expect(telekomBalanceJob.schedule).toEqual({
      type: 'cron',
      expr: '0 9 * * *',
      timezone: 'Asia/Ashgabat',
    });
  });

  it('does nothing without a threshold', async () => {
    vi.stubEnv('TELEKOM_BALANCE_ALERT_THRESHOLD_TMT', '');
    await runTelekomBalanceCheck(NOW);
    expect(getReport).not.toHaveBeenCalled();
    expect(slackSend).not.toHaveBeenCalled();
  });

  it('is quiet when the balance is above the threshold', async () => {
    getReport.mockResolvedValue({ balance: 250, reportedAt: ago(HOUR) });
    await runTelekomBalanceCheck(NOW);
    expect(slackSend).not.toHaveBeenCalled();
    expect(notifCreate).not.toHaveBeenCalled();
  });

  it('sends Slack and a push to every admin and superuser when low', async () => {
    getReport.mockResolvedValue({ balance: 42.5, reportedAt: ago(HOUR) });
    await runTelekomBalanceCheck(NOW);

    expect(slackSend).toHaveBeenCalledOnce();
    expect(slackSend.mock.calls[0][0]).toContain('Telekom balance low');
    expect(userFindMany).toHaveBeenCalledWith({
      where: { grade: { in: ['ADMIN', 'SUPERUSER'] }, deletedAt: null },
      select: { id: true },
    });
    expect(notifCreate).toHaveBeenCalledTimes(2);
    expect(notifCreate.mock.calls[0][0].data).toMatchObject({
      userId: 'a1',
      type: 'TELEKOM_BALANCE',
      isRead: false,
    });
    expect(sendFcm).toHaveBeenCalledTimes(2);
  });

  it('alerts that the report is stale instead of trusting an old balance', async () => {
    getReport.mockResolvedValue({
      balance: 5,
      reportedAt: ago(REPORT_MAX_AGE_MS + HOUR),
    });
    await runTelekomBalanceCheck(NOW);

    expect(slackSend).toHaveBeenCalledOnce();
    expect(slackSend.mock.calls[0][0]).toContain('stale');
    expect(slackSend.mock.calls[0][0]).not.toContain('balance low');
    expect(notifCreate).toHaveBeenCalledTimes(2);
  });

  it('alerts when no report ever arrived', async () => {
    getReport.mockResolvedValue(null);
    await runTelekomBalanceCheck(NOW);
    expect(slackSend.mock.calls[0][0]).toContain('never reported');
    expect(notifCreate).toHaveBeenCalledTimes(2);
  });

  it('still pushes when Slack is missing or fails', async () => {
    getReport.mockResolvedValue({ balance: 1, reportedAt: ago(HOUR) });
    getSlack.mockReturnValue(null);
    await runTelekomBalanceCheck(NOW);
    expect(notifCreate).toHaveBeenCalledTimes(2);

    vi.clearAllMocks();
    userFindMany.mockResolvedValue([{ id: 'a1' }]);
    notifCreate.mockResolvedValue({ id: 'n' });
    getSlack.mockReturnValue({ send: slackSend });
    slackSend.mockRejectedValue(new Error('slack down'));
    await runTelekomBalanceCheck(NOW);
    expect(notifCreate).toHaveBeenCalledTimes(1);
  });

  it('still sends Slack when the push fails', async () => {
    getReport.mockResolvedValue({ balance: 1, reportedAt: ago(HOUR) });
    userFindMany.mockRejectedValue(new Error('db'));
    await runTelekomBalanceCheck(NOW);
    expect(slackSend).toHaveBeenCalledOnce();
  });
});
