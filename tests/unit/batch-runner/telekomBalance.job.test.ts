import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { telekomBalanceJob } from '../../../scripts/batch-runner/jobs/telekom-balance';

const { fetchBalance, send } = vi.hoisted(() => ({
  fetchBalance: vi.fn(),
  send: vi.fn(),
}));

vi.mock('../../../src/lib/telekom', () => ({
  fetchTelekomBalance: fetchBalance,
}));
vi.mock('../../../src/lib/slack', () => ({
  getSlack: () => ({ send }),
}));

describe('telekom-balance job', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('TELEKOM_BALANCE_ALERT_THRESHOLD_TMT', '100');
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("doesn't fail the job when Telekom refuses the login", async () => {
    fetchBalance.mockRejectedValue(new Error('Telekom login request failed'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(telekomBalanceJob.run()).resolves.toBeUndefined();

    expect(error).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('alerts when the balance is below the threshold', async () => {
    fetchBalance.mockResolvedValue(50);

    await telekomBalanceJob.run();

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toContain('50 TMT');
  });
});
