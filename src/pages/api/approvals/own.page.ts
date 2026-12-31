import dbClient from '@/lib/dbClient';
import {
  correctSuggestion,
  expireSuggestions,
  SuggestionOutcome,
  withdrawSuggestion,
} from '@/lib/suggestions/engine';
import { approvalCards, approvalViewer } from '@/lib/suggestions/view';
import { approvalRoute, readDecider } from '@/pages/api/utils/approvalAnswers';
import {
  BearerActor,
  requireSuggesterBearerAuth,
} from '@/pages/api/utils/staffAuth';
import { z } from 'zod';

/** The database cannot store a NUL character. */
const storable = (value: unknown): boolean =>
  !JSON.stringify(value ?? null).includes('\\u0000');

async function correct(
  id: string,
  newValue: unknown,
  actor: BearerActor,
): Promise<SuggestionOutcome> {
  const author = await readDecider(actor.userId);
  const row = await dbClient.suggestion.findFirst({
    where: { id, authorId: author.id, status: 'WAITING' },
  });
  if (row) {
    // The same rule the card's button follows: no deletions, no reorders.
    const [card] = await approvalCards(approvalViewer(actor), [row]);
    if (!card.actions.correct) {
      return { ok: false, code: 'REFUSED', suggestion: row };
    }
  }
  return correctSuggestion(id, author, newValue);
}

/**
 * `{ id, action: 'withdraw'|'correct', newValue? }`. The one approvals write a
 * Helper may make, and only on their own cards: the engine answers NOT_FOUND
 * for anyone else's, whatever the grade.
 */
export default approvalRoute({
  filepath: 'src/pages/api/approvals/own.page.ts',
  auth: requireSuggesterBearerAuth,
  body: z
    .object({
      id: z.string().min(1).refine(storable),
      action: z.enum(['withdraw', 'correct']),
      newValue: z.unknown().refine(storable),
    })
    .refine(
      ({ action, newValue }) => action !== 'correct' || newValue !== undefined,
    ),
  run: async ({ id, action, newValue }, actor) => {
    // So that an expired card is not turned into a withdrawn one.
    await expireSuggestions();
    return action === 'withdraw'
      ? withdrawSuggestion(id, actor.userId!)
      : correct(id, newValue, actor);
  },
});
