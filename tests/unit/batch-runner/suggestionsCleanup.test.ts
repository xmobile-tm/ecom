import { beforeEach, describe, expect, it, vi } from 'vitest';

import { jobs } from '../../../scripts/batch-runner/jobs/registry';
import {
  runSuggestionsCleanup,
  suggestionCleanupSteps,
  suggestionsCleanupJob,
} from '../../../scripts/batch-runner/jobs/suggestions-cleanup';

const { expire, failStuck, prune, sweep } = vi.hoisted(() => ({
  expire: vi.fn(),
  failStuck: vi.fn(),
  prune: vi.fn(),
  sweep: vi.fn(),
}));

vi.mock('../../../src/lib/suggestions/waitingImageFiles', () => ({
  sweepWaitingImages: sweep,
}));

vi.mock('../../../src/lib/suggestions/lifecycle', () => ({
  expireSuggestions: expire,
  failStuckSuggestions: failStuck,
}));
vi.mock('../../../src/lib/suggestions/retention', () => ({
  pruneSuggestionHistory: prune,
}));
vi.mock('../../../src/lib/dbClient', () => ({ default: {} }));

const now = new Date('2026-12-25T12:00:00Z');

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  expire.mockResolvedValue(0);
  failStuck.mockResolvedValue(0);
  prune.mockResolvedValue({ deleted: 0, batches: 0 });
  sweep.mockResolvedValue(0);
});

describe('suggestions-cleanup', () => {
  it('is registered to run hourly', () => {
    expect(jobs).toContain(suggestionsCleanupJob);
    expect(suggestionsCleanupJob.schedule).toEqual({
      type: 'cron',
      expr: '20 * * * *',
    });
  });

  it('expires, fails stuck, trims, then sweeps pictures, with one clock', async () => {
    expect(suggestionCleanupSteps.map((step) => step.name)).toEqual([
      'expired',
      'failed as stuck',
      'trimmed',
      'deleted as no longer needed',
    ]);
    await runSuggestionsCleanup(now);

    expect(expire).toHaveBeenCalledWith(now);
    expect(failStuck).toHaveBeenCalledWith(now);
    expect(prune).toHaveBeenCalledWith({ now });
    expect(expire.mock.invocationCallOrder[0]).toBeLessThan(
      prune.mock.invocationCallOrder[0],
    );
    expect(sweep).toHaveBeenCalledWith({ now });
    expect(prune.mock.invocationCallOrder[0]).toBeLessThan(
      sweep.mock.invocationCallOrder[0],
    );
  });

  it('runs the other steps when one fails, then reports it', async () => {
    expire.mockRejectedValue(new Error('db down'));

    await expect(runSuggestionsCleanup(now)).rejects.toThrow(
      'expired: db down',
    );
    expect(failStuck).toHaveBeenCalled();
    expect(prune).toHaveBeenCalled();
    expect(sweep).toHaveBeenCalled();
  });
});
