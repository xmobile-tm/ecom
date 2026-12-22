import dbClient from '@/lib/dbClient';
import {
  whereActiveProduct,
  whereListableProduct,
} from '@/lib/prismaActiveScope';
import { isStaffGrade } from '@/lib/roles';
import { isDeliveryFeeItem } from '@/pages/lib/orderDelivery';
import {
  ChatOrderRef,
  ChatProductRef,
  ChatReplyPreview,
} from '@/pages/lib/types';
import type { ChatSessionWithUsers } from '@/ws-server/lib/utils';
import { UserOrderStatus, UserRole } from '@prisma/client';

const REPLY_PREVIEW_MAX_LENGTH = 200;
const SESSION_ORDERS_LIMIT = 50;

const ORDER_REF_SELECT = {
  id: true,
  orderNumber: true,
  status: true,
  totalPrice: true,
  createdAt: true,
  items: {
    select: {
      productName: true,
    },
  },
} as const;

export const PRODUCT_REF_SELECT = {
  id: true,
  slug: true,
  name: true,
  imgUrls: true,
  cachedPrice: true,
  outOfStockAt: true,
} as const;

type OrderRefRow = {
  id: string;
  orderNumber: string;
  status: UserOrderStatus;
  totalPrice: string;
  createdAt: Date;
  items: Array<{ productName: string }>;
};

export type ProductRefRow = {
  id: string;
  slug: string;
  name: string;
  imgUrls: string[];
  cachedPrice: number | null;
  outOfStockAt: Date | null;
};

type ReplyPreviewRow = {
  id: string;
  senderId: string;
  senderRole: UserRole;
  content: string;
};

type MessageWithRefIds = {
  replyToId?: string | null;
  orderId?: string | null;
  productId?: string | null;
};

export type ResolveMessageRefsResult =
  | {
      ok: true;
      replyTo: ChatReplyPreview | null;
      order: ChatOrderRef | null;
      product: ChatProductRef | null;
    }
  | {
      ok: false;
      error: 'invalid_order' | 'invalid_refs';
    };

function toOrderRef(row: OrderRefRow): ChatOrderRef {
  return {
    id: row.id,
    orderNumber: row.orderNumber,
    status: row.status,
    totalPrice: row.totalPrice,
    createdAt: row.createdAt,
    productNames: row.items
      .filter((item) => !isDeliveryFeeItem(item))
      .map((item) => item.productName),
  };
}

export function toProductRef(row: ProductRefRow): ChatProductRef {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    imgUrl: row.imgUrls[0] ?? null,
    price:
      row.cachedPrice != null && row.cachedPrice > 0 ? row.cachedPrice : null,
    outOfStock: row.outOfStockAt != null,
  };
}

function toReplyPreview(
  row: ReplyPreviewRow,
  senderName?: string,
): ChatReplyPreview {
  const preview: ChatReplyPreview = {
    messageId: row.id,
    senderId: row.senderId,
    senderRole: row.senderRole,
    content: row.content.slice(0, REPLY_PREVIEW_MAX_LENGTH),
  };
  if (isStaffGrade(row.senderRole) && senderName) {
    preview.senderName = senderName;
  }
  return preview;
}

export function customerIdsOf(session: ChatSessionWithUsers): string[] {
  return session.users
    .filter((user) => user.grade === UserRole.FREE)
    .map((user) => user.id);
}

export async function listSessionOrders(
  session: ChatSessionWithUsers,
): Promise<ChatOrderRef[]> {
  const customerIds = customerIdsOf(session);
  if (customerIds.length === 0) {
    return [];
  }

  const orders = await dbClient.userOrder.findMany({
    where: {
      userId: { in: customerIds },
    },
    orderBy: { createdAt: 'desc' },
    take: SESSION_ORDERS_LIMIT,
    select: ORDER_REF_SELECT,
  });

  return orders.map(toOrderRef);
}

export async function resolveMessageRefs(
  session: ChatSessionWithUsers,
  refs: {
    replyToId?: string | null;
    orderId?: string | null;
    productId?: string | null;
  },
): Promise<ResolveMessageRefsResult> {
  if (refs.orderId != null && refs.productId != null) {
    return { ok: false, error: 'invalid_refs' };
  }

  const customerIds = customerIdsOf(session);
  let order: ChatOrderRef | null = null;

  if (refs.orderId != null) {
    if (customerIds.length === 0) {
      return { ok: false, error: 'invalid_order' };
    }

    const orderRow = await dbClient.userOrder.findFirst({
      where: {
        id: refs.orderId,
        userId: { in: customerIds },
      },
      select: ORDER_REF_SELECT,
    });

    if (!orderRow) {
      return { ok: false, error: 'invalid_order' };
    }

    order = toOrderRef(orderRow);
  }

  let product: ChatProductRef | null = null;

  if (refs.productId != null) {
    const productRow = await dbClient.product.findFirst({
      where: {
        id: refs.productId,
        ...whereListableProduct,
      },
      select: PRODUCT_REF_SELECT,
    });

    if (productRow) {
      product = toProductRef(productRow);
    }
  }

  let replyTo: ChatReplyPreview | null = null;

  if (refs.replyToId != null) {
    const replyRow = await dbClient.chatMessage.findFirst({
      where: {
        id: refs.replyToId,
        sessionId: session.id,
      },
      select: {
        id: true,
        senderId: true,
        senderRole: true,
        content: true,
      },
    });

    if (replyRow) {
      let senderName: string | undefined;
      if (isStaffGrade(replyRow.senderRole)) {
        const staffMember = await dbClient.user.findUnique({
          where: { id: replyRow.senderId },
          select: { name: true },
        });
        senderName = staffMember?.name;
      }
      replyTo = toReplyPreview(replyRow, senderName);
    }
  }

  return { ok: true, replyTo, order, product };
}

export async function attachMessageRefs<T extends MessageWithRefIds>(
  messages: T[],
  session: ChatSessionWithUsers,
  staffNames: Record<string, string>,
): Promise<
  Array<
    T & {
      replyToId: string | null;
      orderId: string | null;
      productId: string | null;
      replyTo: ChatReplyPreview | null;
      order: ChatOrderRef | null;
      product: ChatProductRef | null;
    }
  >
> {
  const replyIds = Array.from(
    new Set(
      messages
        .map((message) => message.replyToId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    ),
  );
  const orderIds = Array.from(
    new Set(
      messages
        .map((message) => message.orderId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    ),
  );
  const productIds = Array.from(
    new Set(
      messages
        .map((message) => message.productId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    ),
  );
  const customerIds = customerIdsOf(session);

  const [replyRows, orderRows, productRows] = await Promise.all([
    replyIds.length > 0
      ? dbClient.chatMessage.findMany({
          where: {
            id: { in: replyIds },
            sessionId: session.id,
          },
          select: {
            id: true,
            senderId: true,
            senderRole: true,
            content: true,
          },
        })
      : Promise.resolve([]),
    orderIds.length > 0 && customerIds.length > 0
      ? dbClient.userOrder.findMany({
          where: {
            id: { in: orderIds },
            userId: { in: customerIds },
          },
          select: ORDER_REF_SELECT,
        })
      : Promise.resolve([]),
    productIds.length > 0
      ? dbClient.product.findMany({
          where: {
            id: { in: productIds },
            ...whereActiveProduct,
          },
          select: PRODUCT_REF_SELECT,
        })
      : Promise.resolve([]),
  ]);

  const replyMap = new Map<string, ChatReplyPreview>();
  replyRows.forEach((row) => {
    replyMap.set(row.id, toReplyPreview(row, staffNames[row.senderId]));
  });

  const orderMap = new Map<string, ChatOrderRef>();
  orderRows.forEach((row) => {
    orderMap.set(row.id, toOrderRef(row));
  });

  const productMap = new Map<string, ChatProductRef>();
  productRows.forEach((row) => {
    productMap.set(row.id, toProductRef(row));
  });

  return messages.map((message) => {
    const replyToId = message.replyToId ?? null;
    const orderId = message.orderId ?? null;
    const productId = message.productId ?? null;
    return {
      ...message,
      replyToId,
      orderId,
      productId,
      replyTo: replyToId ? replyMap.get(replyToId) ?? null : null,
      order: orderId ? orderMap.get(orderId) ?? null : null,
      product: productId ? productMap.get(productId) ?? null : null,
    };
  });
}
