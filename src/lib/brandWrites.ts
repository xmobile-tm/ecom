import { logAdminActivity } from '@/lib/adminActivity';
import dbClient from '@/lib/dbClient';
import { Revalidatable, revalidateInBackground } from '@/lib/revalidate';
import { productRevalidationPaths } from '@/lib/revalidateTargets';
import type { Brand, Prisma } from '@prisma/client';

/**
 * Creating and renaming brands, shared by `/api/brand` (the admin page) and
 * the MCP tools, so both get the same checks, activity log and page refreshes.
 */

/** Refusal messages the admin page shows. */
export const BRAND_EXISTS = 'Brand already exists';
export const BRAND_NOT_FOUND = 'brandNotFound';

export type BrandWriteResult = {
  success: boolean;
  message?: string;
  status: number;
  data?: Brand;
};

type BrandWriteActor = {
  userId: string | undefined;
  activityMeta?: Prisma.InputJsonObject;
};

/**
 * A brand has no page of its own (its name is baked into each product's
 * `<title>` and JSON-LD), so a rename or delete has to reach the product
 * pages to show up at all. Brands with more than ~25 products overshoot the
 * batch cap and fall back to the TTL, which renames are rare enough to
 * tolerate.
 */
export async function brandProductPaths(brandId: string): Promise<string[]> {
  const products = await dbClient.product.findMany({
    where: { brandId, deletedAt: null },
    select: { id: true },
  });
  return productRevalidationPaths(products.map((product) => product.id));
}

/** A new brand goes last in the storefront brand filter. */
export async function createBrand(
  actor: BrandWriteActor,
  name: string,
): Promise<BrandWriteResult> {
  const existing = await dbClient.brand.findUnique({ where: { name } });
  if (existing) return { success: false, message: BRAND_EXISTS, status: 400 };

  const last = await dbClient.brand.findFirst({
    orderBy: { sortOrder: 'desc' },
    select: { sortOrder: true },
  });
  const brand = await dbClient.brand.create({
    data: { name, sortOrder: (last?.sortOrder ?? -1) + 1 },
  });

  logAdminActivity({
    userId: actor.userId,
    entity: 'BRAND',
    action: 'CREATE',
    entityId: brand.id,
    meta: { name: brand.name, ...actor.activityMeta },
  });
  return { success: true, status: 201, data: brand };
}

export async function renameBrand(
  actor: BrandWriteActor,
  brandId: string,
  name: string,
  res: Revalidatable,
): Promise<BrandWriteResult> {
  const previous = await dbClient.brand.findUnique({
    where: { id: brandId },
    select: { name: true },
  });
  if (previous == null) {
    return { success: false, message: BRAND_NOT_FOUND, status: 404 };
  }
  if (previous.name !== name) {
    const taken = await dbClient.brand.findUnique({
      where: { name },
      select: { id: true },
    });
    if (taken != null && taken.id !== brandId) {
      return { success: false, message: BRAND_EXISTS, status: 400 };
    }
  }

  const brand = await dbClient.brand.update({
    where: { id: brandId },
    data: { name },
  });

  if (previous.name !== brand.name) {
    logAdminActivity({
      userId: actor.userId,
      entity: 'BRAND',
      action: 'UPDATE',
      entityId: brandId,
      meta: {
        name: brand.name,
        changes: { name: { from: previous.name, to: brand.name } },
        ...actor.activityMeta,
      },
    });
  }

  revalidateInBackground(res, () => brandProductPaths(brandId));
  return { success: true, status: 200, data: brand };
}
