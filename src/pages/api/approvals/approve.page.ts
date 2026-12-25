import { approveSuggestion } from '@/lib/suggestions/engine';
import { approvalRoute, readDecider } from '@/pages/api/utils/approvalAnswers';
import { requireStaffBearerAuth } from '@/pages/api/utils/staffAuth';
import { z } from 'zod';

// `{ id, confirmed? }`: makes the change live, as this Admin.
export default approvalRoute({
  filepath: 'src/pages/api/approvals/approve.page.ts',
  auth: requireStaffBearerAuth,
  body: z.object({ id: z.string().min(1), confirmed: z.unknown() }),
  run: async ({ id, confirmed }, actor, res) =>
    approveSuggestion(id, await readDecider(actor.userId), {
      revalidator: res,
      confirmed: confirmed === true,
    }),
});
