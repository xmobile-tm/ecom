import { isStaffGrade } from '@/lib/roles';
// Next.js API route support: https://nextjs.org/docs/api-routes/introduction
import {
  AdminActivityInput,
  changedFields,
  logAdminActivities,
  logAdminActivity,
} from '@/lib/adminActivity';
import dbClient from '@/lib/dbClient';
import { trimName } from '@/lib/trimName';
import { hasUnbrandedClash, lockUnbrandedColors } from '@/lib/unbrandedColors';
import addCors from '@/pages/api/utils/addCors';
import withAuth, {
  AuthenticatedRequest,
} from '@/pages/api/utils/authMiddleware';
import { curlyBracketRegex } from '@/pages/lib/constants';
import { ResponseApi } from '@/pages/lib/types';
import { Color, Prisma } from '@prisma/client';
import type { NextApiRequest, NextApiResponse } from 'next';

const filepath = 'src/pages/api/colors/index.page.ts';

export async function getColor(colorId: string): Promise<Color | null> {
  if (colorId == null) {
    console.warn(filepath, 'colorId is null');
    return null;
  }
  const colorMatch = colorId.match(curlyBracketRegex);
  const id = colorMatch != null ? colorMatch[1] : colorId;

  return dbClient.color.findUnique({ where: { id } });
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

function isMissingBrand(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2003'
  );
}

function isMissingColor(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2025'
  );
}

// The form the colour picker and the swatches understand; anything else paints
// black.
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function normalizeBrandId(brandId: unknown): string | null | undefined {
  if (brandId === undefined) return undefined;
  if (brandId == null || brandId === '') return null;
  return String(brandId);
}

function hasBatchClash(colors: Pick<Color, 'name' | 'hex' | 'brandId'>[]) {
  const seen = new Set<string>();
  return colors.some(({ name, hex, brandId }) => {
    const nameKey = `${brandId ?? ''}|name|${name}`;
    const hexKey = `${brandId ?? ''}|hex|${hex}`;
    if (seen.has(nameKey) || seen.has(hexKey)) return true;
    seen.add(nameKey);
    seen.add(hexKey);
    return false;
  });
}

// Whether a new, renamed or moved colour would share its name with another of
// its brand, spaces aside: a stored name may still carry them, so the unique
// index alone does not see it. `saving` holds the batch as it will be saved.
async function hasNameClash(
  tx: Prisma.TransactionClient,
  changed: { id?: string; name: string; brandId: string | null }[],
  saving: { id: string; name: string; brandId: string | null }[] = [],
) {
  if (changed.length === 0) return false;
  const savingById = new Map(saving.map((color) => [color.id, color]));
  const stored = await tx.color.findMany({
    select: { id: true, name: true, brandId: true },
  });
  const colors = stored.map((color) => savingById.get(color.id) ?? color);
  return changed.some(({ id, name, brandId }) =>
    colors.some(
      (other) =>
        other.id !== id &&
        other.brandId === brandId &&
        trimName(other.name) === trimName(name),
    ),
  );
}

async function handler(req: NextApiRequest, res: NextApiResponse<ResponseApi>) {
  addCors(res);
  const { method, userId } = req as AuthenticatedRequest;

  if (method !== 'GET') {
    const user = await dbClient.user.findUnique({ where: { id: userId } });
    if (user == null || !isStaffGrade(user.grade)) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }
  }

  if (method === 'POST') {
    try {
      const body: Partial<Color> = req.body;
      const { hex } = body ?? {};
      if (body?.name == null || hex == null) {
        return res.status(400).json({
          success: false,
          message: 'Missing required fields',
        });
      }
      const name = trimName(String(body.name));
      if (name === '') {
        return res.status(400).json({ success: false, message: 'emptyField' });
      }
      if (!HEX_COLOR.test(hex)) {
        return res
          .status(400)
          .json({ success: false, message: 'invalidColorHex' });
      }
      const brandId = normalizeBrandId(body?.brandId) ?? null;
      const newColor = await dbClient.$transaction(async (tx) => {
        await lockUnbrandedColors(tx);
        if (
          (await hasNameClash(tx, [{ name, brandId }])) ||
          (brandId == null && (await hasUnbrandedClash(tx, [{ name, hex }])))
        ) {
          return null;
        }
        return tx.color.create({ data: { name, hex, brandId } });
      });
      if (newColor == null) {
        return res.status(409).json({ success: false, message: 'colorExists' });
      }
      logAdminActivity({
        userId,
        entity: 'COLOR',
        action: 'CREATE',
        entityId: newColor.id,
        meta: { name: newColor.name, hex: newColor.hex },
      });
      return res.status(200).json({
        success: true,
        message: 'Color created',
        data: newColor,
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        return res.status(409).json({ success: false, message: 'colorExists' });
      }
      if (isMissingBrand(error)) {
        return res
          .status(400)
          .json({ success: false, message: 'brandNotFound' });
      }
      console.error(error);
      return res
        .status(500)
        .json({ success: false, message: (error as Error).message });
    }
  } else if (method === 'GET') {
    try {
      const { id } = req.query;
      if (id != null) {
        const color = await getColor(id as string);
        return res.status(200).json({ success: true, data: color });
      }
      const colors = await dbClient.color.findMany({
        orderBy: { name: 'asc' },
      });
      return res.status(200).json({ success: true, data: colors });
    } catch (error) {
      console.error(error);
      return res
        .status(500)
        .json({ success: false, message: (error as Error).message });
    }
  } else if (method === 'PUT') {
    try {
      const { colorPairs }: { colorPairs: Partial<Color>[] } = req.body;
      if (colorPairs == null) {
        return res
          .status(400)
          .json({ success: false, message: 'No data provided' });
      }

      // A color listed more than once is merged into one update, later
      // fields winning, so it isn't mistaken for a clash with itself.
      const pairsById = new Map<string, Partial<Color>>();
      colorPairs.forEach((color) => {
        if (color.id == null) return;
        pairsById.set(color.id, { ...pairsById.get(color.id), ...color });
      });
      const ids = [...pairsById.keys()];

      const result = await dbClient.$transaction(async (tx) => {
        await lockUnbrandedColors(tx);
        const existing = await tx.color.findMany({
          where: { id: { in: ids } },
        });
        if (
          colorPairs.some((color) => color.id == null) ||
          existing.length !== ids.length
        ) {
          return { error: 'colorNotFound' as const };
        }
        const existingById = new Map(
          existing.map((color) => [color.id, color]),
        );

        const updates = [...pairsById.values()].map((color) => {
          const current = existingById.get(color.id!)!;
          const brandId = normalizeBrandId(color.brandId);
          // A name sent back as stored stays as it is, so changing only the
          // code or brand never fails on its old spaces.
          const name =
            color.name == null || color.name === current.name
              ? current.name
              : trimName(color.name);
          return {
            id: current.id,
            name,
            hex: color.hex ?? current.hex,
            brandId: brandId === undefined ? current.brandId : brandId,
          };
        });

        if (
          updates.some(
            ({ id, name }) => name === '' && existingById.get(id)!.name !== '',
          )
        ) {
          return { error: 'emptyField' as const };
        }

        // Only a changed code is checked, so an old bad one does not block
        // renaming its color.
        if (
          updates.some(
            ({ id, hex }) =>
              hex !== existingById.get(id)!.hex && !HEX_COLOR.test(hex),
          )
        ) {
          return { error: 'invalidColorHex' as const };
        }

        const renamedOrMoved = updates.filter(({ id, name, brandId }) => {
          const current = existingById.get(id)!;
          return name !== current.name || brandId !== current.brandId;
        });
        if (
          hasBatchClash(updates) ||
          (await hasNameClash(tx, renamedOrMoved, updates)) ||
          (await hasUnbrandedClash(
            tx,
            updates.filter((color) => color.brandId == null),
            ids,
          ))
        ) {
          return { error: 'colorExists' as const };
        }

        // The activity log names the brands of a moved color.
        const movedBrandIds = updates.flatMap(({ id, brandId }) => {
          const previous = existingById.get(id)!.brandId;
          if (brandId === previous) return [];
          return [previous, brandId].filter(
            (value): value is string => !!value,
          );
        });
        const brands =
          movedBrandIds.length === 0
            ? []
            : await tx.brand.findMany({
                where: { id: { in: movedBrandIds } },
                select: { id: true, name: true },
              });

        await Promise.all(
          updates.map(({ id, name, hex, brandId }) =>
            tx.color.update({
              where: { id },
              data: { name, hex, brandId },
            }),
          ),
        );
        const brandNames = new Map(brands.map((b) => [b.id, b.name]));
        return { existingById, updates, brandNames };
      });

      if ('error' in result) {
        const status = {
          colorNotFound: 404,
          colorExists: 409,
          invalidColorHex: 400,
          emptyField: 400,
        }[result.error];
        return res
          .status(status)
          .json({ success: false, message: result.error });
      }
      const { existingById, updates, brandNames } = result;
      const brandName = (id: string | null) =>
        id == null ? null : brandNames.get(id) ?? null;

      logAdminActivities(
        updates.flatMap((color): AdminActivityInput[] => {
          const previous = existingById.get(color.id);
          if (!previous) return [];
          const changes = changedFields(previous, color, ['name', 'hex']);
          if (color.brandId !== previous.brandId) {
            changes.brand = {
              from: brandName(previous.brandId),
              to: brandName(color.brandId),
            };
          }
          if (Object.keys(changes).length === 0) return [];
          return [
            {
              userId,
              entity: 'COLOR',
              action: 'UPDATE',
              entityId: color.id,
              meta: { name: color.name, changes },
            },
          ];
        }),
      );

      return res.status(200).json({ success: true, message: 'Colors updated' });
    } catch (error) {
      if (isUniqueViolation(error)) {
        return res.status(409).json({ success: false, message: 'colorExists' });
      }
      if (isMissingColor(error)) {
        return res
          .status(404)
          .json({ success: false, message: 'colorNotFound' });
      }
      if (isMissingBrand(error)) {
        return res
          .status(400)
          .json({ success: false, message: 'brandNotFound' });
      }
      console.error(error);
      return res
        .status(500)
        .json({ success: false, message: (error as Error).message });
    }
  } else if (method === 'DELETE') {
    try {
      const { id } = req.query;
      if (id == null) {
        return res
          .status(400)
          .json({ success: false, message: 'No color id provided' });
      }
      const deletedColor = await dbClient.color.delete({
        where: { id: id as string },
      });
      logAdminActivity({
        userId,
        entity: 'COLOR',
        action: 'DELETE',
        entityId: deletedColor.id,
        meta: { name: deletedColor.name, hex: deletedColor.hex },
      });
      return res.status(200).json({
        success: true,
        message: 'Color deleted',
        data: deletedColor,
      });
    } catch (error) {
      console.error(error);
      return res
        .status(500)
        .json({ success: false, message: (error as Error).message });
    }
  }

  console.error(`${filepath}: Method not allowed`);
  return res
    .status(405)
    .json({ success: false, message: 'Method not allowed' });
}

export default withAuth(handler);
