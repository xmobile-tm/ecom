import crypto from 'node:crypto';

import dbClient from '@/lib/dbClient';
import { deleteProductImageFiles } from '@/lib/productImages';
import {
  PAGE_SIZE,
  PRIVATE_AD_DAYS,
  SECOND_HAND_CONDITIONS,
  SECOND_HAND_DEVICES,
  SECOND_HAND_SELLERS,
  type Condition,
  type Device,
  type Seller,
} from '@/lib/secondHand/fields';
import type {
  SecondHandAdminItem,
  SecondHandCard,
  SecondHandDetails,
  SecondHandFilters,
  SecondHandInput,
  SecondHandItem,
  SecondHandSort,
} from '@/lib/secondHand/types';
import { getBasename } from '@/pages/lib/mediaUrls';
import { slugify } from '@/pages/lib/utils';
import { Prisma } from '@prisma/client';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_PG_INT = 2_147_483_647;
const MAX_PAGE = 1000;

const VALID_DEVICES = new Set<string>(SECOND_HAND_DEVICES);
const VALID_CONDITIONS = new Set<string>(SECOND_HAND_CONDITIONS);
const VALID_SELLERS = new Set<string>(SECOND_HAND_SELLERS);
const VALID_SORTS = new Set<string>(['newest', 'cheap', 'expensive']);

export const ADMIN_LIST_STATUSES = [
  'ACTIVE',
  'SOLD',
  'EXPIRED',
  'WAITING',
  'REJECTED',
] as const;
export type AdminListingStatusFilter = (typeof ADMIN_LIST_STATUSES)[number];

export type ListingStatusAction = 'sold' | 'activate' | 'renew';

export type SetListingStatusResult =
  | { ok: true; data: SecondHandAdminItem }
  | { ok: false; status: 400 | 404; message: string };

export type UpdateListingResult =
  | { ok: true; data: SecondHandAdminItem }
  | { ok: false; status: 404 | 409; message: string };

const cardSelect = {
  slug: true,
  device: true,
  brand: { select: { name: true } },
  model: true,
  color: true,
  priceTmt: true,
  imgUrls: true,
  condition: true,
  seller: true,
  sellerCity: true,
  details: true,
} satisfies Prisma.SecondHandListingSelect;

const publicItemSelect = {
  ...cardSelect,
  repaired: true,
  waterDamage: true,
  defects: true,
  included: true,
  note: true,
  warrantyDays: true,
  sellerName: true,
  sellerPhone: true,
  createdAt: true,
  status: true,
  expiresAt: true,
  soldAt: true,
} satisfies Prisma.SecondHandListingSelect;

const adminItemInclude = {
  brand: { select: { name: true } },
  owner: { select: { name: true } },
} satisfies Prisma.SecondHandListingInclude;

type CardRow = Prisma.SecondHandListingGetPayload<{
  select: typeof cardSelect;
}>;
type PublicItemRow = Prisma.SecondHandListingGetPayload<{
  select: typeof publicItemSelect;
}>;
type AdminItemRow = Prisma.SecondHandListingGetPayload<{
  include: typeof adminItemInclude;
}>;

function privateExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + PRIVATE_AD_DAYS * DAY_MS);
}

function readDetails(raw: Prisma.JsonValue): SecondHandDetails {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const out: SecondHandDetails = {};
  Object.entries(raw as Record<string, unknown>).forEach(([key, value]) => {
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      out[key] = value;
    }
  });
  return out;
}

function toCard(row: CardRow): SecondHandCard {
  const details = readDetails(row.details);
  const storageGb =
    typeof details.storageGb === 'number' ? details.storageGb : null;
  const batteryHealth =
    typeof details.batteryHealth === 'number' ? details.batteryHealth : null;
  const firstImg = row.imgUrls[0];

  return {
    slug: row.slug,
    device: row.device,
    brandName: row.brand?.name ?? null,
    model: row.model,
    color: row.color ?? null,
    priceTmt: row.priceTmt,
    imgUrl: firstImg ? getBasename(firstImg) : null,
    condition: row.condition,
    seller: row.seller,
    sellerCity: row.sellerCity ?? null,
    storageGb,
    batteryHealth,
  };
}

function toItem(
  row: PublicItemRow,
  options: { hideSellerContact: boolean },
): SecondHandItem {
  const details = readDetails(row.details);
  const storageGb =
    typeof details.storageGb === 'number' ? details.storageGb : null;
  const batteryHealth =
    typeof details.batteryHealth === 'number' ? details.batteryHealth : null;
  const imgUrls = row.imgUrls.map((p) => getBasename(p));
  const isSold = row.status === 'SOLD';

  return {
    slug: row.slug,
    device: row.device,
    brandName: row.brand?.name ?? null,
    model: row.model,
    color: row.color ?? null,
    priceTmt: row.priceTmt,
    imgUrl: imgUrls[0] ?? null,
    condition: row.condition,
    seller: row.seller,
    sellerCity: row.sellerCity ?? null,
    storageGb,
    batteryHealth,
    imgUrls,
    repaired: row.repaired,
    waterDamage: row.waterDamage,
    defects: [...row.defects],
    included: [...row.included],
    note: row.note ?? null,
    details,
    warrantyDays: row.warrantyDays ?? null,
    sellerName: options.hideSellerContact ? null : row.sellerName ?? null,
    sellerPhone: options.hideSellerContact ? null : row.sellerPhone ?? null,
    createdAt: row.createdAt.toISOString(),
    isSold,
  };
}

function toAdminItem(
  row: AdminItemRow,
  now: Date = new Date(),
): SecondHandAdminItem {
  const item = toItem(row, { hideSellerContact: false });
  const isExpired =
    row.status === 'ACTIVE' && row.expiresAt != null && row.expiresAt <= now;

  return {
    ...item,
    id: row.id,
    brandId: row.brandId ?? null,
    imei: row.imei ?? null,
    sellerAgreed: row.sellerAgreed,
    accountRemoved: row.accountRemoved,
    ownerName: row.owner?.name ?? null,
    status: row.status,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    isExpired,
  };
}

export function whereVisible(
  now: Date = new Date(),
): Prisma.SecondHandListingWhereInput {
  return {
    status: 'ACTIVE',
    deletedAt: null,
    imgUrls: { isEmpty: false },
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
  };
}

function singleString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function parseNonNegInt(value: unknown): number | undefined {
  const str = singleString(value);
  if (str == null || !/^\d+$/.test(str)) return undefined;
  const n = Number(str);
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX_PG_INT) return undefined;
  return n;
}

function parseCappedPage(value: unknown): number | undefined {
  const str = singleString(value);
  if (str == null || !/^\d+$/.test(str)) return undefined;
  const n = Number(str);
  if (n < 1) return undefined;
  return Math.min(n, MAX_PAGE);
}

export function parseFilters(
  query: Record<string, string | string[] | undefined> = {},
): SecondHandFilters {
  const filters: SecondHandFilters = {
    sort: 'newest',
    page: 1,
  };

  const device = singleString(query.device);
  if (device && VALID_DEVICES.has(device)) {
    filters.device = device as Device;
  }

  const brandId = singleString(query.brandId);
  if (brandId) {
    filters.brandId = brandId;
  }

  const condition = singleString(query.condition);
  if (condition && VALID_CONDITIONS.has(condition)) {
    filters.condition = condition as Condition;
  }

  const seller = singleString(query.seller);
  if (seller && VALID_SELLERS.has(seller)) {
    filters.seller = seller as Seller;
  }

  const minPrice = parseNonNegInt(query.minPrice);
  if (minPrice != null) {
    filters.minPrice = minPrice;
  }

  const maxPrice = parseNonNegInt(query.maxPrice);
  if (maxPrice != null) {
    filters.maxPrice = maxPrice;
  }

  const sort = singleString(query.sort);
  if (sort && VALID_SORTS.has(sort)) {
    filters.sort = sort as SecondHandSort;
  }

  const page = parseCappedPage(query.page);
  if (page != null) {
    filters.page = page;
  }

  return filters;
}

function orderForSort(
  sort: SecondHandSort,
): Prisma.SecondHandListingOrderByWithRelationInput[] {
  if (sort === 'cheap') {
    return [{ priceTmt: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }];
  }
  if (sort === 'expensive') {
    return [{ priceTmt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }];
  }
  return [{ createdAt: 'desc' }, { id: 'desc' }];
}

export async function listVisible(
  filters: SecondHandFilters,
): Promise<{ items: SecondHandCard[]; total: number; pageCount: number }> {
  const now = new Date();
  const where: Prisma.SecondHandListingWhereInput = {
    ...whereVisible(now),
  };

  if (filters.device) where.device = filters.device;
  if (filters.brandId) where.brandId = filters.brandId;
  if (filters.condition) where.condition = filters.condition;
  if (filters.seller) where.seller = filters.seller;
  if (filters.minPrice != null || filters.maxPrice != null) {
    where.priceTmt = {
      ...(filters.minPrice != null ? { gte: filters.minPrice } : {}),
      ...(filters.maxPrice != null ? { lte: filters.maxPrice } : {}),
    };
  }

  const rawPage = Number.isFinite(filters.page) ? Math.floor(filters.page) : 1;
  const page = Math.min(MAX_PAGE, Math.max(1, rawPage));
  const [rows, total] = await Promise.all([
    dbClient.secondHandListing.findMany({
      where,
      select: cardSelect,
      orderBy: orderForSort(filters.sort),
      take: PAGE_SIZE,
      skip: (page - 1) * PAGE_SIZE,
    }),
    dbClient.secondHandListing.count({ where }),
  ]);

  return {
    items: rows.map(toCard),
    total,
    pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
  };
}

export async function listBrandsInUse(): Promise<
  { id: string; name: string }[]
> {
  return dbClient.brand.findMany({
    where: {
      secondHandListings: {
        some: whereVisible(),
      },
    },
    select: { id: true, name: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });
}

export async function getVisibleBySlug(
  slug: string,
): Promise<SecondHandItem | null> {
  if (!slug) return null;
  const row = await dbClient.secondHandListing.findFirst({
    where: { slug, deletedAt: null },
    select: publicItemSelect,
  });
  if (!row) return null;

  const now = new Date();
  if (row.status === 'ACTIVE') {
    if (row.imgUrls.length === 0) return null;
    if (row.expiresAt != null && row.expiresAt <= now) return null;
    return toItem(row, { hideSellerContact: false });
  }

  if (row.status === 'SOLD' && row.soldAt != null) {
    const soldCutoff = new Date(now.getTime() - PRIVATE_AD_DAYS * DAY_MS);
    if (row.soldAt > soldCutoff) {
      return toItem(row, { hideSellerContact: true });
    }
  }

  return null;
}

export async function countVisible(): Promise<number> {
  return dbClient.secondHandListing.count({ where: whereVisible() });
}

export async function listForSitemap(): Promise<
  { slug: string; updatedAt: Date }[]
> {
  return dbClient.secondHandListing.findMany({
    where: whereVisible(),
    select: { slug: true, updatedAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
}

export async function adminList(params: {
  status?: AdminListingStatusFilter;
  page?: number;
}): Promise<{
  items: SecondHandAdminItem[];
  total: number;
  pageCount: number;
}> {
  const now = new Date();
  const where: Prisma.SecondHandListingWhereInput = {
    deletedAt: null,
  };

  if (params.status === 'ACTIVE') {
    where.status = 'ACTIVE';
    where.OR = [{ expiresAt: null }, { expiresAt: { gt: now } }];
  } else if (params.status === 'EXPIRED') {
    where.status = 'ACTIVE';
    where.expiresAt = { lte: now };
  } else if (
    params.status === 'SOLD' ||
    params.status === 'WAITING' ||
    params.status === 'REJECTED'
  ) {
    where.status = params.status;
  }

  const rawPage =
    params.page != null && Number.isFinite(params.page)
      ? Math.floor(params.page)
      : 1;
  const page = Math.min(MAX_PAGE, Math.max(1, rawPage));
  const [rows, total] = await Promise.all([
    dbClient.secondHandListing.findMany({
      where,
      include: adminItemInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: PAGE_SIZE,
      skip: (page - 1) * PAGE_SIZE,
    }),
    dbClient.secondHandListing.count({ where }),
  ]);

  return {
    items: rows.map((row) => toAdminItem(row, now)),
    total,
    pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
  };
}

export async function getListingImgUrls(id: string): Promise<string[] | null> {
  const row = await dbClient.secondHandListing.findFirst({
    where: { id, deletedAt: null },
    select: { imgUrls: true },
  });
  return row ? row.imgUrls : null;
}

function buildSlug(brandName: string | null, model: string): string {
  const base = slugify(`${brandName ?? ''} ${model}`).replace(/^-+|-+$/g, '');
  const suffix = crypto.randomBytes(3).toString('hex');
  return base ? `${base}-${suffix}` : `item-${suffix}`;
}

export async function createListing(
  input: SecondHandInput,
  storedPaths: string[],
  ownerId: string | null,
): Promise<SecondHandAdminItem> {
  const now = new Date();
  let brandName: string | null = null;
  if (input.brandId != null) {
    const brand = await dbClient.brand.findUnique({
      where: { id: input.brandId },
      select: { name: true },
    });
    brandName = brand?.name ?? null;
  }

  const slug = buildSlug(brandName, input.model);
  const expiresAt = input.seller === 'PRIVATE' ? privateExpiry(now) : null;

  const created = await dbClient.secondHandListing.create({
    data: {
      slug,
      device: input.device,
      brandId: input.brandId,
      model: input.model,
      color: input.color,
      priceTmt: input.priceTmt,
      imgUrls: storedPaths,
      condition: input.condition,
      repaired: input.repaired,
      waterDamage: input.waterDamage,
      defects: input.defects,
      included: input.included,
      note: input.note,
      details: input.details,
      warrantyDays: input.warrantyDays,
      accountRemoved: input.accountRemoved,
      imei: input.imei,
      seller: input.seller,
      sellerName: input.sellerName,
      sellerPhone: input.sellerPhone,
      sellerCity: input.sellerCity,
      sellerAgreed: input.sellerAgreed,
      ownerId,
      status: 'ACTIVE',
      expiresAt,
      soldAt: null,
    },
    include: adminItemInclude,
  });

  return toAdminItem(created, now);
}

export async function updateListing(
  id: string,
  input: SecondHandInput,
  storedPaths: string[],
  newlyStoredPaths: string[] = [],
): Promise<UpdateListingResult> {
  const newlyStoredSet = new Set(newlyStoredPaths);
  const keptPaths = storedPaths.filter((p) => !newlyStoredSet.has(p));
  const now = new Date();

  const txResult = await dbClient.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "SecondHandListing" WHERE id = ${id} FOR UPDATE`,
    );

    const existing = await tx.secondHandListing.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true,
        seller: true,
        status: true,
        expiresAt: true,
        imgUrls: true,
      },
    });
    if (!existing) {
      return {
        ok: false as const,
        status: 404 as const,
        message: 'Not found',
      };
    }

    const currentImgSet = new Set(existing.imgUrls);
    if (keptPaths.some((p) => !currentImgSet.has(p))) {
      return {
        ok: false as const,
        status: 409 as const,
        message: 'conflict',
      };
    }

    let expiresAt = existing.expiresAt;
    if (existing.seller !== input.seller) {
      expiresAt = input.seller === 'PRIVATE' ? privateExpiry(now) : null;
    }

    const updated = await tx.secondHandListing.update({
      where: { id },
      data: {
        device: input.device,
        brandId: input.brandId,
        model: input.model,
        color: input.color,
        priceTmt: input.priceTmt,
        imgUrls: storedPaths,
        condition: input.condition,
        repaired: input.repaired,
        waterDamage: input.waterDamage,
        defects: input.defects,
        included: input.included,
        note: input.note,
        details: input.details,
        warrantyDays: input.warrantyDays,
        accountRemoved: input.accountRemoved,
        imei: input.imei,
        seller: input.seller,
        sellerName: input.sellerName,
        sellerPhone: input.sellerPhone,
        sellerCity: input.sellerCity,
        sellerAgreed: input.sellerAgreed,
        expiresAt,
      },
      include: adminItemInclude,
    });

    const finalSet = new Set(storedPaths);
    const droppedPaths = existing.imgUrls.filter(
      (oldPath) => !finalSet.has(oldPath),
    );

    return {
      ok: true as const,
      data: toAdminItem(updated, now),
      droppedPaths,
    };
  });

  if (txResult.ok === false) {
    return txResult;
  }

  txResult.droppedPaths.forEach((removedPath) => {
    try {
      deleteProductImageFiles(removedPath);
    } catch (error) {
      console.error('src/lib/secondHand/listings.ts', removedPath, error);
    }
  });

  return { ok: true, data: txResult.data };
}

export async function setListingStatus(
  id: string,
  action: ListingStatusAction,
): Promise<SetListingStatusResult> {
  const now = new Date();

  return dbClient.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "SecondHandListing" WHERE id = ${id} FOR UPDATE`,
    );

    const existing = await tx.secondHandListing.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true,
        status: true,
        seller: true,
        expiresAt: true,
        imgUrls: true,
      },
    });
    if (!existing) {
      return { ok: false, status: 404, message: 'Not found' };
    }

    let data: Prisma.SecondHandListingUpdateInput;

    if (action === 'sold') {
      data = { status: 'SOLD', soldAt: now };
    } else if (action === 'activate') {
      data = {
        status: 'ACTIVE',
        soldAt: null,
        expiresAt: existing.seller === 'PRIVATE' ? privateExpiry(now) : null,
      };
    } else if (action === 'renew') {
      if (existing.status !== 'ACTIVE' || existing.seller !== 'PRIVATE') {
        return {
          ok: false,
          status: 400,
          message: 'Only active private ads can be renewed',
        };
      }
      data = { expiresAt: privateExpiry(now) };
    } else {
      return { ok: false, status: 400, message: 'Invalid action' };
    }

    const updated = await tx.secondHandListing.update({
      where: { id },
      data,
      include: adminItemInclude,
    });

    return { ok: true, data: toAdminItem(updated, now) };
  });
}

export async function removeListing(id: string): Promise<boolean> {
  const existing = await dbClient.secondHandListing.findFirst({
    where: { id, deletedAt: null },
    select: { id: true },
  });
  if (!existing) return false;

  await dbClient.secondHandListing.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
  return true;
}
