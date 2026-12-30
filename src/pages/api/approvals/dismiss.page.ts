import {
  dismissSuggestion,
  failStuckSuggestions,
} from '@/lib/suggestions/engine';
import { approvalRoute } from '@/pages/api/utils/approvalAnswers';
import { requireStaffBearerAuth } from '@/pages/api/utils/staffAuth';
import { z } from 'zod';

// `{ id }`: clears an outdated or failed card; it stays in the history.
export default approvalRoute({
  filepath: 'src/pages/api/approvals/dismiss.page.ts',
  auth: requireStaffBearerAuth,
  body: z.object({ id: z.string().min(1) }),
  run: async ({ id }) => {
    // So that a card stuck mid-approval can be cleared too.
    await failStuckSuggestions();
    return dismissSuggestion(id);
  },
});
