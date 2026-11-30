import { mcpReady } from '@/lib/mcp/config';
import {
  listActiveGrants,
  revokeAllGrants,
  revokeGrant,
} from '@/lib/mcp/oauthStore';
import addCors from '@/pages/api/utils/addCors';
import {
  isSuperuser,
  requireStaffBearerAuth,
} from '@/pages/api/utils/staffAuth';
import type { ResponseApi } from '@/pages/lib/types';
import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * Connected AI apps, for staff (the admin page `/admin/ai-apps`): GET lists
 * the grants not yet revoked or run out (see `listActiveGrants` for
 * `active`), DELETE `?grantId=` disconnects one and DELETE `?all=true` every
 * one. A superuser sees and ends everyone's, an admin only their own (someone
 * else's grant id is a 404). A revoked grant stops working on its next
 * request.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi>,
) {
  addCors(res);
  res.setHeader('Cache-Control', 'no-store');
  // Listed and revocable even with MCP_ENABLED off: switching the server off
  // is no reason to lose sight of who was connected.
  const actor = await requireStaffBearerAuth(req, res);
  if (actor == null) return;
  let ownerId: string | undefined;
  if (!isSuperuser(actor.grade)) {
    if (actor.userId == null) {
      res.status(401).json({ success: false, message: 'Unauthorized' });
      return;
    }
    ownerId = actor.userId;
  }
  if (req.method === 'GET') {
    res.status(200).json({
      success: true,
      message: mcpReady() ? 'enabled' : 'disabled',
      data: await listActiveGrants(ownerId),
    });
    return;
  }
  if (req.method === 'DELETE') {
    const { grantId, all } = req.query;
    if (all === 'true') {
      const count = await revokeAllGrants(ownerId);
      res.status(200).json({ success: true, message: `${count} revoked` });
      return;
    }
    if (typeof grantId !== 'string' || grantId === '') {
      res.status(400).json({ success: false, message: 'grantId is required' });
      return;
    }
    const revoked = await revokeGrant(grantId, ownerId);
    res
      .status(revoked ? 200 : 404)
      .json({ success: revoked, message: revoked ? 'revoked' : 'not found' });
    return;
  }
  res.setHeader('Allow', 'GET, DELETE');
  res.status(405).json({ success: false, message: 'Method not allowed' });
}
