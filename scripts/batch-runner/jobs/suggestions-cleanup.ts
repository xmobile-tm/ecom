import {
  expireSuggestions,
  failStuckSuggestions,
} from '../../../src/lib/suggestions/lifecycle';
import { pruneSuggestionHistory } from '../../../src/lib/suggestions/retention';
// Not waitingImages.ts: that one loads sharp.
import { sweepWaitingImages } from '../../../src/lib/suggestions/waitingImageFiles';

// Hourly: a card outlives its 14 days by an hour at most. The Approvals API
// also expires and fails stuck rows itself, so nothing here is urgent.
const DEFAULT_CRON = '20 * * * *';

export type CleanupStep = {
  name: string;
  /** What `run` counts, for the log; suggestions if not given. */
  unit?: string;
  /** Returns how many rows (or things) it dealt with. */
  run: (now: Date) => Promise<number>;
};

/**
 * Run in this order. Anything that has to follow up on rejected or expired
 * suggestions (such as removing what they were holding) is one more step here,
 * before 'trimmed', while the rows still exist. It must find its work from the
 * rows' status, because rejections and some expiries happen outside this job.
 * The pictures are swept last, after every status is up to date; a row trimmed
 * just before needs none.
 */
export const suggestionCleanupSteps: CleanupStep[] = [
  { name: 'expired', run: (now) => expireSuggestions(now) },
  { name: 'failed as stuck', run: (now) => failStuckSuggestions(now) },
  {
    name: 'trimmed',
    run: async (now) => (await pruneSuggestionHistory({ now })).deleted,
  },
  {
    name: 'deleted as no longer needed',
    unit: 'waiting picture(s)',
    run: (now) => sweepWaitingImages({ now }),
  },
];

/** A failing step does not stop the others; the run still fails (and alerts). */
export async function runSuggestionsCleanup(
  now: Date = new Date(),
  steps: CleanupStep[] = suggestionCleanupSteps,
): Promise<void> {
  const failures: string[] = [];
  /* eslint-disable no-restricted-syntax, no-await-in-loop -- order matters */
  for (const step of steps) {
    try {
      const count = await step.run(now);
      if (count > 0) {
        console.log(
          `[SuggestionsCleanup] ${count} ${step.unit ?? 'suggestion(s)'} ${step.name}.`,
        );
      }
    } catch (error) {
      console.error(`[SuggestionsCleanup] Step "${step.name}" failed:`, error);
      failures.push(
        `${step.name}: ${error instanceof Error ? error.message : error}`,
      );
    }
  }
  /* eslint-enable no-restricted-syntax, no-await-in-loop */
  if (failures.length > 0) throw new Error(failures.join('; '));
}

export const suggestionsCleanupJob = {
  id: 'suggestions-cleanup',
  schedule: { type: 'cron' as const, expr: DEFAULT_CRON },
  run: () => runSuggestionsCleanup(),
};
