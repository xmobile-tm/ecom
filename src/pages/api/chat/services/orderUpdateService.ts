import { randomUUID } from 'crypto';
import dbClient from '@/lib/dbClient';
import { orderUpdateTempId } from '@/lib/orderUpdateMessage';
import { isStaffGrade } from '@/lib/roles';
import { customerChatWhere } from '@/lib/staffDirectChat';
import { internalAuthHeaders } from '@/ws-server/lib/internalAuth';
import type { UserOrder, UserOrderStatus } from '@prisma/client';

const ORDER_STATUS_LABELS: Record<UserOrderStatus, string> = {
  PENDING: 'Ожидает',
  IN_PROGRESS: 'В процессе',
  ON_THE_WAY: 'В пути',
  COMPLETED: 'Завершен',
  USER_CANCELLED: 'Отменен',
  ADMIN_CANCELLED: 'Отменен',
};

async function notifyWsServerOfChatMessage(messageId: string): Promise<void> {
  try {
    const wsPort = process.env.NEXT_PUBLIC_WEBSOCKET_PORT || '4000';
    const wsHost =
      process.env.NODE_ENV === 'production'
        ? 'localhost'
        : process.env.NEXT_PUBLIC_WS_HOST || 'localhost';
    const wsUrl = `http://${wsHost}:${wsPort}/chat-message`;

    const response = await fetch(wsUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...internalAuthHeaders(),
      },
      body: JSON.stringify({ messageId }),
    });

    if (!response.ok) {
      console.error(
        `[OrderUpdateService] Failed to notify WS server for message ${messageId}: ${response.status} ${response.statusText}`,
      );
    }
  } catch (error) {
    console.error(
      `[OrderUpdateService] Error notifying WS server for message ${messageId}:`,
      error,
    );
  }
}

export async function postOrderUpdateToChat(
  order: Pick<UserOrder, 'id' | 'userId' | 'status'>,
  actorId: string,
): Promise<void> {
  if (!order.userId || !actorId) {
    return;
  }

  const actor = await dbClient.user.findUnique({
    where: { id: actorId },
    select: { grade: true, deletedAt: true },
  });
  if (!actor || actor.deletedAt != null || !isStaffGrade(actor.grade)) {
    return;
  }

  const session = await dbClient.chatSession.findFirst({
    where: {
      ...customerChatWhere,
      status: { in: ['PENDING', 'ACTIVE'] },
      users: { some: { id: order.userId } },
    },
    orderBy: { updatedAt: 'desc' },
    select: { id: true },
  });
  if (!session) {
    return;
  }

  const label = ORDER_STATUS_LABELS[order.status];
  const message = await dbClient.chatMessage.create({
    data: {
      sessionId: session.id,
      senderId: actorId,
      senderRole: actor.grade,
      orderId: order.id,
      tempId: orderUpdateTempId(order.status, randomUUID()),
      content: `Статус заказа: ${label}`,
    },
    select: { id: true },
  });

  await notifyWsServerOfChatMessage(message.id);
}
