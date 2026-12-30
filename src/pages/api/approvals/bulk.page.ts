import { queuedRevalidator } from '@/lib/revalidate';
import type { ApprovalBulkData } from '@/lib/suggestions/apiTypes';
import {
  approveSuggestions,
  BulkResult,
  rejectSuggestions,
} from '@/lib/suggestions/engine';
import { approvalViewer } from '@/lib/suggestions/view';
import {
  rejectionFields,
  rejectionReason,
} from '@/pages/api/approvals/reject.page';
import addCors from '@/pages/api/utils/addCors';
import {
  approvalAnswers,
  readDecider,
  refusalAnswer,
} from '@/pages/api/utils/approvalAnswers';
import { requireStaffBearerAuth } from '@/pages/api/utils/staffAuth';
import type { ResponseApi } from '@/pages/lib/types';
import type { NextApiRequest, NextApiResponse } from 'next';
import { z } from 'zod';

const filepath = 'src/pages/api/approvals/bulk.page.ts';

// Over 20 ids is the engine's TOO_MANY_AT_ONCE, so no maximum here.
const bodySchema = z.object({
  ids: z.array(z.string().min(1)).min(1),
  action: z.enum(['approve', 'reject']),
  confirmed: z.array(z.string().min(1)).optional(),
  ...rejectionFields,
});

async function decide(
  body: z.infer<typeof bodySchema>,
  userId: string | undefined,
  res: NextApiResponse,
): Promise<BulkResult[] | 'TOO_MANY_AT_ONCE'> {
  const decider = await readDecider(userId);
  if (body.action === 'reject') {
    return rejectSuggestions(body.ids, decider, rejectionReason(body), {
      withChildren: body.withChildren,
    });
  }
  // Pages are only noted while approving, then each is rendered once.
  const revalidator = queuedRevalidator(res);
  try {
    return await approveSuggestions(body.ids, decider, {
      revalidator,
      confirmed: body.confirmed,
    });
  } finally {
    // Also after a throw: what was approved by then must reach the shop.
    revalidator.start();
  }
}

// `{ ids, action: 'approve'|'reject', confirmed?, preset?, reason?, withChildren? }`
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi<ApprovalBulkData>>,
) {
  addCors(res);
  if (req.method !== 'POST') {
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }
  const refuse = (...args: Parameters<typeof refusalAnswer>) => {
    const { status, body } = refusalAnswer(...args);
    return res
      .status(status)
      .json({ success: false, code: body.code, message: body.message });
  };
  try {
    const actor = await requireStaffBearerAuth(req, res);
    if (!actor) return undefined;
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) return refuse('INVALID_REQUEST');

    const results = await decide(parsed.data, actor.userId, res);
    if (!Array.isArray(results)) return refuse(results);
    const answers = await approvalAnswers(
      approvalViewer(actor),
      results.map(({ outcome }) => outcome),
    );
    return res.status(200).json({
      success: true,
      data: {
        results: answers.map(({ body }, index) => ({
          id: results[index].id,
          ok: body.success,
          code: body.code as ApprovalBulkData['results'][number]['code'],
          ...body.data,
        })),
      },
    });
  } catch (error) {
    console.error(filepath, error);
    return refuse('ERROR');
  }
}
