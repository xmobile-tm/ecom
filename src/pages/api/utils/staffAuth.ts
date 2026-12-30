import type { NextApiRequest, NextApiResponse } from 'next';

import {
  currentGrade,
  refreshFromCookie,
  verifyToken,
} from '@/pages/api/utils/authMiddleware';
import refuseHelperWrite from '@/pages/api/utils/refuseHelperWrite';
import { ACCESS_SECRET } from '@/pages/api/utils/tokenUtils';
import type { ResponseApi } from '@/pages/lib/types';
import {
  canViewAdminPanel,
  isHelperGrade,
  isStaffGrade,
  isSuperuserGrade,
} from '@/lib/roles';
import type { UserRole } from '@prisma/client';

/**
 * ADMIN or SUPERUSER (shop staff with catalog admin access). False for a
 * HELPER, so a route that checks only this keeps refusing Helpers.
 */
export function isStaff(grade: UserRole | undefined): boolean {
  return isStaffGrade(grade);
}

/** SUPERUSER only (destructive / catalog-wide operations). */
export function isSuperuser(grade: UserRole | undefined): boolean {
  return isSuperuserGrade(grade);
}

/**
 * What a grade may do with admin data by this HTTP method. Staff may do
 * anything. A HELPER may read (GET/HEAD); their writes need approval. Everyone
 * else is denied.
 */
export function staffAccess(
  grade: UserRole | undefined,
  method: string | undefined,
): 'allow' | 'needs-approval' | 'deny' {
  if (isStaff(grade)) return 'allow';
  if (!isHelperGrade(grade)) return 'deny';
  return method === 'GET' || method === 'HEAD' ? 'allow' : 'needs-approval';
}

export { refuseHelperWrite };

/**
 * The shared staff gate for admin data, for `withAuth` routes (pass
 * `req.grade`). True when the request may go on; otherwise it has already
 * answered: a HELPER write with `refuseHelperWrite`, anyone else with
 * `reject`, the route's own established rejection.
 *
 *   if (!passStaffGate(req, res, req.grade, () =>
 *     res.status(401).json({ success: false, message: 'Unauthorized' }),
 *   )) return undefined;
 *
 * Do not use it where a GET changes something, or on pages Helpers must not
 * see (Superuser-only, connecting AI apps): check `isStaff` there.
 */
export function passStaffGate(
  req: Pick<NextApiRequest, 'method'>,
  res: NextApiResponse<ResponseApi>,
  grade: UserRole | undefined,
  reject: () => void,
): boolean {
  const access = staffAccess(grade, req.method);
  if (access === 'allow') return true;
  if (access === 'needs-approval') refuseHelperWrite(res);
  else reject();
  return false;
}

/** Who passed a bearer check, for routes that log or scope by actor. */
export type BearerActor = {
  userId: string | undefined;
  grade: UserRole | undefined;
};

/**
 * Requires `Authorization: Bearer <access JWT>` whose account's current grade
 * (read from the database, not the token) passes `allow`.
 * An expired token is renewed from the refresh cookie the way `withAuth` does,
 * so an admin who left a form open past the access token's lifetime can still
 * save it. Otherwise a missing or invalid token is always 401; a valid token
 * with a disallowed grade gets `rejectStatus`, so each caller keeps its own
 * established contract. Sends JSON `{ success: false, message }` and returns
 * null when rejected, the actor when allowed.
 */
async function requireBearerGrade(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi>,
  allow: (grade: UserRole | undefined) => boolean,
  rejectStatus: 401 | 403,
): Promise<BearerActor | null> {
  const unauthorized = (): null => {
    res.status(401).json({ success: false, message: 'Unauthorized' });
    return null;
  };

  const authHeader = req.headers.authorization;
  if (authHeader == null || !authHeader.startsWith('Bearer ')) {
    return unauthorized();
  }
  const token = authHeader.split(' ')[1];
  const secret = ACCESS_SECRET;
  if (secret == null || secret === '') {
    res.status(500).json({
      success: false,
      message: 'Server misconfiguration',
    });
    return null;
  }
  let userId: unknown;
  let grade: UserRole | null;
  try {
    ({ userId } = await verifyToken(token, secret));
    // The token's own grade is whatever it was at sign-in; go by the current one.
    grade = await currentGrade(userId);
  } catch (error) {
    if ((error as Error).name !== 'TokenExpiredError') return unauthorized();
    try {
      ({ userId, grade } = await refreshFromCookie(req, res));
    } catch {
      return unauthorized();
    }
  }
  if (grade == null) return unauthorized();
  const actor: BearerActor = {
    userId: typeof userId === 'string' ? userId : undefined,
    grade,
  };
  if (!allow(actor.grade)) {
    res.status(rejectStatus).json({
      success: false,
      message: rejectStatus === 403 ? 'Forbidden' : 'Unauthorized',
    });
    return null;
  }
  return actor;
}

/**
 * True when the request carries a live staff access token. A HELPER is not
 * staff here: these are public routes, and on the shop a Helper is a customer.
 * Admin panel screens send `adminPanel=1`, and then a HELPER gets the Admin's
 * view too.
 * It never responds
 * and never renews an expired token (no cookie rotation on a public GET), so a
 * public route can widen what staff see without side effects; an expired or
 * missing token just gets the public view.
 */
export async function hasStaffBearer(req: NextApiRequest): Promise<boolean> {
  const authHeader = req.headers.authorization;
  if (authHeader == null || !authHeader.startsWith('Bearer ')) return false;
  if (ACCESS_SECRET == null || ACCESS_SECRET === '') return false;
  try {
    const { userId } = await verifyToken(
      authHeader.split(' ')[1],
      ACCESS_SECRET,
    );
    const grade = (await currentGrade(userId)) ?? undefined;
    return req.query?.adminPanel === '1'
      ? canViewAdminPanel(grade)
      : isStaff(grade);
  } catch {
    return false;
  }
}

/**
 * Requires `Authorization: Bearer <access JWT>` with ADMIN or SUPERUSER, and
 * also lets a HELPER read: their GET/HEAD returns the actor (grade HELPER),
 * their writes get the `refuseHelperWrite` 403.
 * Rejects everyone else with 401 (its long-standing contract; clients treat it as "not staff").
 * Use for routes that cannot use `withAuth` (e.g. bodyParser: false / multipart).
 */
export async function requireStaffBearerAuth(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi>,
): Promise<BearerActor | null> {
  const actor = await requireBearerGrade(req, res, canViewAdminPanel, 401);
  if (actor == null) return null;
  if (staffAccess(actor.grade, req.method) === 'needs-approval') {
    refuseHelperWrite(res);
    return null;
  }
  return actor;
}

/**
 * For multipart writes that a HELPER may send for approval: ADMIN, SUPERUSER
 * or HELPER. The route must hand a HELPER to `sendForApproval`
 * (`helperGate.ts`) before writing anything.
 */
export async function requireSuggesterBearerAuth(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi>,
): Promise<BearerActor | null> {
  return requireBearerGrade(req, res, canViewAdminPanel, 401);
}

/**
 * Requires `Authorization: Bearer <access JWT>` of any signed-in account
 * that still exists, whatever its grade.
 */
export async function requireUserBearerAuth(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi>,
): Promise<BearerActor | null> {
  return requireBearerGrade(req, res, (grade) => grade != null, 401);
}

/**
 * Requires `Authorization: Bearer <access JWT>` with SUPERUSER.
 * A valid non-superuser token gets 403 — it is authenticated, just not allowed.
 */
export async function requireSuperuserBearerAuth(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi>,
): Promise<BearerActor | null> {
  return requireBearerGrade(req, res, isSuperuser, 403);
}
