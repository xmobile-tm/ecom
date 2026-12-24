import { isMcpScope, mcpReady, McpScope } from '@/lib/mcp/config';
import {
  listActiveGrants,
  revokeAllGrants,
  revokeGrant,
  setGrantScopes,
} from '@/lib/mcp/oauthStore';
import addCors from '@/pages/api/utils/addCors';
import {
  isStaff,
  isSuperuser,
  requireStaffBearerAuth,
} from '@/pages/api/utils/staffAuth';
import type { ResponseApi } from '@/pages/lib/types';
import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * Connected AI apps, for staff (the admin page `/admin/ai-apps`): GET lists
 * the grants not yet revoked or run out (see `listActiveGrants` for
 * `active`), DELETE `?grantId=` disconnects one and DELETE `?all=true` every
 * one, and PATCH `?grantId=` with `{ scopes: [...] }` changes what one may do
 * (at least one scope). A superuser sees and changes everyone's, an admin
 * only their own (someone else's grant id is a 404). Either change holds from
 * the connection's next request.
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
  // AI apps are for staff only: the gate above lets a HELPER read, not here.
  if (!isStaff(actor.grade)) {
    res.status(401).json({ success: false, message: 'Unauthorized' });
    return;
  }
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
  if (req.method === 'PATCH') {
    const { grantId } = req.query;
    const raw: unknown = req.body?.scopes;
    if (typeof grantId !== 'string' || grantId === '') {
      res.status(400).json({ success: false, message: 'grantId is required' });
      return;
    }
    if (
      !Array.isArray(raw) ||
      raw.length === 0 ||
      raw.length > 50 ||
      !raw.every((scope) => typeof scope === 'string' && isMcpScope(scope))
    ) {
      res.status(400).json({
        success: false,
        message: 'scopes must list at least one known scope',
      });
      return;
    }
    const updated = await setGrantScopes(grantId, raw as McpScope[], ownerId);
    res
      .status(updated ? 200 : 404)
      .json({ success: updated, message: updated ? 'updated' : 'not found' });
    return;
  }
  res.setHeader('Allow', 'GET, DELETE, PATCH');
  res.status(405).json({ success: false, message: 'Method not allowed' });
}
