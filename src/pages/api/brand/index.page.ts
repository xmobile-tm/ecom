import { logAdminActivity } from '@/lib/adminActivity';
import { brandProductPaths, createBrand, renameBrand } from '@/lib/brandWrites';
import dbClient from '@/lib/dbClient';
import { revalidateInBackground } from '@/lib/revalidate';
import { isHelperGrade } from '@/lib/roles';
import {
  brandCreateRequest,
  brandRenameRequest,
} from '@/lib/suggestions/requests';
import { trimName } from '@/lib/trimName';
import { hasUnbrandedClash, lockUnbrandedColors } from '@/lib/unbrandedColors';
import addCors from '@/pages/api/utils/addCors';
import withAuth, {
  AuthenticatedRequest,
} from '@/pages/api/utils/authMiddleware';
import { sendForApproval } from '@/pages/api/utils/helperGate';
import { passStaffGate } from '@/pages/api/utils/staffAuth';
import { BrandProps, ResponseApi } from '@/pages/lib/types';
import { NextApiResponse } from 'next';
import { z } from 'zod';

const BrandOrderSchema = z.object({ order: z.array(z.string().min(1)) });

async function handler(
  req: AuthenticatedRequest,
  res: NextApiResponse<ResponseApi<BrandProps[] | any>>,
) {
  addCors(res);
  try {
    const { method, body, query } = req;
    const { grade } = req;

    if (method === 'GET') {
      const brands = await dbClient.brand.findMany({
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });

      return res.status(200).json({ success: true, data: brands });
    }

    // A HELPER's new brand or rename waits for approval.
    if (isHelperGrade(grade) && method === 'POST') {
      return await sendForApproval(res, req.userId, () =>
        brandCreateRequest(body),
      );
    }
    if (isHelperGrade(grade) && method === 'PUT') {
      return await sendForApproval(res, req.userId, () =>
        brandRenameRequest(body, req.userId!),
      );
    }

    // A HELPER's other changes stop here; their reads returned above.
    if (
      !passStaffGate(req, res, grade, () =>
        res.status(401).json({ success: false, message: 'Unauthorized' }),
      )
    ) {
      return undefined;
    }

    if (method === 'POST') {
      const { name } = body;
      if (!name) {
        return res
          .status(400)
          .json({ success: false, message: 'Name is required' });
      }

      const result = await createBrand({ userId: req.userId }, name);
      if (!result.success) {
        return res
          .status(result.status)
          .json({ success: false, message: result.message });
      }
      return res.status(201).json({ success: true, data: result.data });
    }

    if (method === 'PUT') {
      const { id, name } = body;
      if (!id || !name) {
        return res
          .status(400)
          .json({ success: false, message: 'ID and Name are required' });
      }

      const result = await renameBrand({ userId: req.userId }, id, name, res);
      if (!result.success) {
        return res
          .status(result.status)
          .json({ success: false, message: result.message });
      }
      return res.status(200).json({ success: true, data: result.data });
    }

    if (method === 'DELETE') {
      const { id } = query;
      if (!id || typeof id !== 'string') {
        return res
          .status(400)
          .json({ success: false, message: 'ID is required' });
      }

      // Collected before the delete: the products' `brandId` is about to be
      // cleared, so afterwards there is nothing left to look them up by. Eager
      // rather than deferred for that reason — and safe to leave eager, since
      // nothing has been mutated yet when it runs.
      const paths = await brandProductPaths(id);

      // Deleting the brand turns its colors into unbranded ones (SET NULL),
      // which must not duplicate an existing unbranded color.
      const deleted = await dbClient.$transaction(async (tx) => {
        await lockUnbrandedColors(tx);
        const colors = await tx.color.findMany({ where: { brandId: id } });
        // Names are also compared without outer spaces: older rows may still
        // carry them.
        const unbranded = await tx.color.findMany({
          where: { brandId: null },
          select: { name: true },
        });
        const taken = new Set(unbranded.map((color) => trimName(color.name)));
        if (
          colors.some((color) => taken.has(trimName(color.name))) ||
          (await hasUnbrandedClash(tx, colors))
        ) {
          return null;
        }
        return tx.brand.delete({ where: { id } });
      });
      if (deleted == null) {
        return res
          .status(409)
          .json({ success: false, message: 'brandColorsClash' });
      }

      logAdminActivity({
        userId: req.userId,
        entity: 'BRAND',
        action: 'DELETE',
        entityId: id,
        meta: { name: deleted.name },
      });

      revalidateInBackground(res, paths);

      return res.status(200).json({ success: true, message: 'Deleted' });
    }

    if (method === 'PATCH') {
      const parsed = BrandOrderSchema.safeParse(body);
      if (!parsed.success) {
        return res
          .status(400)
          .json({ success: false, message: 'order must list brand ids' });
      }
      const { order } = parsed.data;

      const current = new Map(
        (
          await dbClient.brand.findMany({
            select: { id: true, sortOrder: true },
          })
        ).map((brand) => [brand.id, brand.sortOrder]),
      );
      // The admin's list predates a brand being added or deleted.
      if (
        order.length !== current.size ||
        new Set(order).size !== order.length ||
        order.some((id) => !current.has(id))
      ) {
        return res
          .status(409)
          .json({ success: false, message: 'brandOrderStale' });
      }

      const moved = order.flatMap((id, sortOrder) =>
        current.get(id) === sortOrder ? [] : [{ id, sortOrder }],
      );
      if (moved.length > 0) {
        await dbClient.$transaction(
          moved.map(({ id, sortOrder }) =>
            dbClient.brand.update({ where: { id }, data: { sortOrder } }),
          ),
        );
        logAdminActivity({
          userId: req.userId,
          entity: 'BRAND',
          action: 'UPDATE',
          meta: { kind: 'REORDER' },
        });
      }

      return res.status(200).json({ success: true });
    }

    return res
      .status(405)
      .json({ success: false, message: 'Method Not Allowed' });
  } catch (error: any) {
    console.error('Brand API Error:', error);
    return res
      .status(500)
      .json({ success: false, message: error.message || 'Internal Error' });
  }
}

export default withAuth(handler);
