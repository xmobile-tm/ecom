import {
  REJECT_PRESETS,
  REJECT_REASON_MAX,
  RejectPreset,
} from '@/lib/suggestions/apiTypes';
import { rejectSuggestions } from '@/lib/suggestions/engine';
import { approvalRoute, readDecider } from '@/pages/api/utils/approvalAnswers';
import { requireStaffBearerAuth } from '@/pages/api/utils/staffAuth';
import { z } from 'zod';

const presets = Object.keys(REJECT_PRESETS) as [
  RejectPreset,
  ...RejectPreset[],
];

/** Shared with the bulk route. */
export const rejectionFields = {
  preset: z.enum(presets).optional(),
  reason: z.string().trim().max(REJECT_REASON_MAX).optional(),
  withChildren: z.boolean().optional(),
};

/** Typed text outranks a preset; neither means no reason. */
export const rejectionReason = ({
  preset,
  reason,
}: {
  preset?: RejectPreset;
  reason?: string;
}): string | undefined => reason || (preset && REJECT_PRESETS[preset]);

// `{ id, preset?, reason?, withChildren? }`
export default approvalRoute({
  filepath: 'src/pages/api/approvals/reject.page.ts',
  auth: requireStaffBearerAuth,
  body: z.object({
    id: z.string().min(1),
    ...rejectionFields,
  }),
  run: async ({ id, withChildren, ...why }, actor) => {
    // The bulk call with one id: it asks before taking waiting children along.
    const results = await rejectSuggestions(
      [id],
      await readDecider(actor.userId),
      rejectionReason(why),
      { withChildren },
    );
    if (!Array.isArray(results)) throw new Error(results);
    return results[0].outcome;
  },
});
