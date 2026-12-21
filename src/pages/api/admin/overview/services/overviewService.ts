import dbClient from '@/lib/dbClient';
import type {
  ActionableOrderStatus,
  OverviewChat,
  OverviewChats,
  OverviewHiddenGroup,
  OverviewOrders,
  OverviewPrices,
} from '@/lib/adminOverviewTypes';
import { getStaleProducts } from '@/lib/priceStalenessQueries';
import { whereActiveProduct } from '@/lib/prismaActiveScope';
import { productThumbnailUrl } from '@/pages/lib/mediaUrls';
import { Prisma } from '@prisma/client';

export const ACTIONABLE_STATUSES: ActionableOrderStatus[] = [
  'PENDING',
  'IN_PROGRESS',
  'ON_THE_WAY',
];

const PREVIEW_LENGTH = 80;
const SHOP_TIMEZONE_OFFSET_HOURS = 5; // Asia/Ashgabat has no DST

export function previewOf(content: string): string {
  const flat = content.replace(/\s+/g, ' ').trim();
  return flat.length > PREVIEW_LENGTH
    ? `${flat.slice(0, PREVIEW_LENGTH - 1)}…`
    : flat;
}

/** Start of today in the shop's timezone, as a UTC instant. */
export function startOfShopDay(now: Date = new Date()): Date {
  const shifted = new Date(
    now.getTime() + SHOP_TIMEZONE_OFFSET_HOURS * 3600 * 1000,
  );
  shifted.setUTCHours(0, 0, 0, 0);
  return new Date(shifted.getTime() - SHOP_TIMEZONE_OFFSET_HOURS * 3600 * 1000);
}

/**
 * Same rule as the side-menu badge (pages/lib/adminBadges): open chat
 * (PENDING or ACTIVE) whose newest message came from a customer (FREE).
 */
export async function getChatsNeedingAttention(
  limit: number,
): Promise<OverviewChats> {
  const sessions = await dbClient.chatSession.findMany({
    where: { status: { in: ['PENDING', 'ACTIVE'] } },
    select: {
      id: true,
      users: { where: { grade: 'FREE' }, select: { name: true }, take: 1 },
      messages: {
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { senderRole: true, content: true, createdAt: true },
      },
    },
  });
  const waiting: OverviewChat[] = [];
  sessions.forEach((session) => {
    const last = session.messages[0];
    if (last?.senderRole !== 'FREE') return;
    waiting.push({
      sessionId: session.id,
      customerName: session.users[0]?.name ?? '',
      preview: previewOf(last.content),
      waitingSince: last.createdAt.toISOString(),
    });
  });
  waiting.sort((a, b) => a.waitingSince.localeCompare(b.waitingSince));
  return { total: waiting.length, items: waiting.slice(0, limit) };
}

export async function getOrdersOverview(
  limit: number,
  now: Date = new Date(),
): Promise<OverviewOrders> {
  const [grouped, latest, today] = await Promise.all([
    dbClient.userOrder.groupBy({
      by: ['status'],
      where: { status: { in: ACTIONABLE_STATUSES } },
      _count: { _all: true },
    }),
    dbClient.userOrder.findMany({
      where: { status: { in: ACTIONABLE_STATUSES } },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        orderNumber: true,
        status: true,
        totalPrice: true,
        userName: true,
        createdAt: true,
      },
    }),
    dbClient.userOrder.count({
      where: { createdAt: { gte: startOfShopDay(now) } },
    }),
  ]);
  const countsByStatus: Record<ActionableOrderStatus, number> = {
    PENDING: 0,
    IN_PROGRESS: 0,
    ON_THE_WAY: 0,
  };
  grouped.forEach((row) => {
    // eslint-disable-next-line no-underscore-dangle
    countsByStatus[row.status as ActionableOrderStatus] = row._count._all;
  });
  return {
    countsByStatus,
    latest: latest.map((order) => ({
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status as ActionableOrderStatus,
      totalPrice: order.totalPrice,
      customerName: order.userName,
      createdAt: order.createdAt.toISOString(),
    })),
    today,
  };
}

const STALE_SUBCATEGORY_LIMIT = 8;

export async function getPricesOverview(
  now: Date = new Date(),
): Promise<OverviewPrices> {
  const stale = await getStaleProducts(dbClient, now);
  const ids = Object.keys(stale);
  const staleRed = Object.values(stale).filter((s) => s.tier === 'red').length;

  const countByCategory = new Map<string, number>();
  if (ids.length > 0) {
    const products = await dbClient.product.findMany({
      where: { id: { in: ids } },
      select: { categoryId: true },
    });
    products.forEach(({ categoryId }) =>
      countByCategory.set(
        categoryId,
        (countByCategory.get(categoryId) ?? 0) + 1,
      ),
    );
  }
  const categories =
    countByCategory.size === 0
      ? []
      : await dbClient.category.findMany({
          where: { id: { in: [...countByCategory.keys()] } },
          select: { id: true, name: true },
        });
  const staleBySubcategory = categories
    .map(({ id, name }) => ({ id, name, count: countByCategory.get(id) ?? 0 }))
    .sort((x, y) => y.count - x.count || x.name.localeCompare(y.name))
    .slice(0, STALE_SUBCATEGORY_LIMIT);

  return {
    staleCount: ids.length,
    staleRed,
    staleOrange: ids.length - staleRed,
    staleBySubcategory,
  };
}

// The storefront lists a product only when it is active, has an image and a
// shown price (whereListableProduct: imgUrls not empty, cachedPrice > 0).
// Sold-out products stay listed (sorted last), so stock is not a reason.
// A product missing both appears under both reasons.
export const noImageWhere: Prisma.ProductWhereInput = {
  ...whereActiveProduct,
  imgUrls: { isEmpty: true },
};
export const noPriceWhere: Prisma.ProductWhereInput = {
  ...whereActiveProduct,
  OR: [{ cachedPrice: null }, { cachedPrice: { lte: 0 } }],
};

export async function getHiddenProducts(
  limit: number,
): Promise<OverviewHiddenGroup[]> {
  const select = {
    id: true,
    slug: true,
    name: true,
    imgUrls: true,
    cachedPrice: true,
  } as const;
  const orderBy = { updatedAt: 'desc' } as const;
  const [noImageCount, noImageItems, noPriceCount, noPriceItems] =
    await Promise.all([
      dbClient.product.count({ where: noImageWhere }),
      dbClient.product.findMany({
        where: noImageWhere,
        select,
        orderBy,
        take: limit,
      }),
      dbClient.product.count({ where: noPriceWhere }),
      dbClient.product.findMany({
        where: noPriceWhere,
        select,
        orderBy,
        take: limit,
      }),
    ]);
  const toItem = (p: (typeof noImageItems)[number]) => ({
    id: p.id,
    slug: p.slug,
    name: p.name,
    imageUrl: productThumbnailUrl(p.imgUrls[0]) ?? null,
    price: p.cachedPrice != null && p.cachedPrice > 0 ? p.cachedPrice : null,
  });
  return [
    { reason: 'noImage', count: noImageCount, items: noImageItems.map(toItem) },
    { reason: 'noPrice', count: noPriceCount, items: noPriceItems.map(toItem) },
  ];
}
