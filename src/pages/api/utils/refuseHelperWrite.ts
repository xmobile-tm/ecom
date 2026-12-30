// On its own so authMiddleware can use it: staffAuth imports authMiddleware.
import type { NextApiResponse } from 'next';

import type { ResponseApi } from '@/pages/lib/types';
import { HELPER_NEEDS_APPROVAL } from '@/lib/roles';

/** The one refusal a HELPER gets for a change they may not make directly. */
export default function refuseHelperWrite(
  res: NextApiResponse<ResponseApi>,
): void {
  res.status(403).json({
    success: false,
    code: HELPER_NEEDS_APPROVAL,
    message: 'This change needs approval',
  });
}
