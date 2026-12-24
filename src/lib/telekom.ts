/**
 * Telekom account balance.
 *
 * The Telekom API (os.telecom.tm:5000) answers 403 to the VM's IP, so the
 * server never calls it. A laptop inside Turkmenistan reads the balance and
 * pushes it to POST /api/telekom/balance (see tools/telekom-balance-pusher/),
 * which stores it here. Batch-runner alerts and the analytics page read it back.
 */
import dbClient from '@/lib/dbClient';

export interface TelekomBalanceReport {
  balance: number;
  reportedAt: Date;
}

const REPORT_ID = 1;

export async function saveTelekomBalance(
  balance: number,
  reportedAt: Date = new Date(),
): Promise<TelekomBalanceReport> {
  const row = await dbClient.telekomBalance.upsert({
    where: { id: REPORT_ID },
    update: { balance, reportedAt },
    create: { id: REPORT_ID, balance, reportedAt },
  });
  return { balance: row.balance, reportedAt: row.reportedAt };
}

/** The last pushed balance and when it was pushed, or null if none yet. */
export async function getTelekomBalanceReport(): Promise<TelekomBalanceReport | null> {
  const row = await dbClient.telekomBalance.findUnique({
    where: { id: REPORT_ID },
  });
  return row ? { balance: row.balance, reportedAt: row.reportedAt } : null;
}

/** Last known balance in TMT (floored), or null if nothing was pushed yet. */
export async function getTelekomBalance(): Promise<number | null> {
  const report = await getTelekomBalanceReport();
  return report ? Math.floor(report.balance) : null;
}
