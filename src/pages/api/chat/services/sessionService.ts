import dbClient from '@/lib/dbClient';
import { ORDER_UPDATE_TEMP_ID_PREFIX } from '@/lib/orderUpdateMessage';
import {
  customerChatWhere,
  isStaffDmSession,
  STAFF_DM_PREFIX,
  staffDmSessionId,
} from '@/lib/staffDirectChat';
import {
  isStaffGroupSession,
  STAFF_GROUP_SESSION_ID,
} from '@/lib/staffGroupChat';
import type { ChatOrderRef } from '@/pages/lib/types';
import { getOrderRefById } from '@/ws-server/lib/chatRefs';
import { Prisma, UserRole } from '@prisma/client';

const MESSAGE_PREVIEW_MAX_LENGTH = 200;
const CLOSED_PAGE_SIZE = 30;
const SEARCH_LIMIT = 30;

export const MAX_SEARCH_QUERY_LENGTH = 100;

export const notOrderUpdateWhere: Prisma.ChatMessageWhereInput = {
  OR: [
    { tempId: null },
    { senderRole: UserRole.FREE },
    { NOT: { tempId: { startsWith: ORDER_UPDATE_TEMP_ID_PREFIX } } },
  ],
};

/** Leaves out one-to-one staff chats the viewer isn't in, or that are empty. */
const visibleToStaffWhere = (
  viewerId: string,
): Prisma.ChatSessionWhereInput => ({
  OR: [
    { NOT: { id: { startsWith: STAFF_DM_PREFIX } } },
    { users: { some: { id: viewerId } }, messages: { some: {} } },
  ],
});

const STAFF_SESSION_INCLUDE = {
  users: {
    select: {
      id: true,
      name: true,
      email: true,
      phoneNumber: true,
      grade: true,
    },
  },
  messages: {
    where: notOrderUpdateWhere,
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    select: {
      id: true,
      senderId: true,
      senderRole: true,
      content: true,
      isRead: true,
      createdAt: true,
      tempId: true,
    },
  },
} satisfies Prisma.ChatSessionInclude;

type StaffSessionRow = Prisma.ChatSessionGetPayload<{
  include: typeof STAFF_SESSION_INCLUDE;
}>;

type FormattedStaffSession = Omit<StaffSessionRow, 'messages'> & {
  messages: Array<
    StaffSessionRow['messages'][number] & { senderName?: string }
  >;
  match?: string;
};

function formatStaffSession(session: StaffSessionRow): FormattedStaffSession {
  return {
    ...session,
    // Colleagues need each other's names here, not their contact details.
    users: isStaffDmSession(session.id)
      ? session.users.map((u) => ({ ...u, email: '', phoneNumber: null }))
      : session.users,
    messages: session.messages.map((message) => ({
      ...message,
      content: message.content.slice(0, MESSAGE_PREVIEW_MAX_LENGTH),
    })),
  };
}

async function attachStaffGroupSenderName(
  sessions: FormattedStaffSession[],
): Promise<FormattedStaffSession[]> {
  const groupSession = sessions.find((session) =>
    isStaffGroupSession(session.id),
  );
  const lastGroupMessage = groupSession?.messages?.[0];
  if (!groupSession || !lastGroupMessage) {
    return sessions;
  }

  const sender = await dbClient.user.findUnique({
    where: { id: lastGroupMessage.senderId },
    select: { name: true },
  });
  if (!sender?.name) {
    return sessions;
  }

  return sessions.map((session) =>
    isStaffGroupSession(session.id)
      ? {
          ...session,
          messages: [{ ...lastGroupMessage, senderName: sender.name }],
        }
      : session,
  );
}

export async function listOpenStaffSessions(
  viewerId: string,
): Promise<FormattedStaffSession[]> {
  const rows = await dbClient.chatSession.findMany({
    where: {
      AND: visibleToStaffWhere(viewerId),
      OR: [
        { status: { in: ['PENDING', 'ACTIVE'] } },
        { id: STAFF_GROUP_SESSION_ID },
      ],
    },
    orderBy: { updatedAt: 'desc' },
    include: STAFF_SESSION_INCLUDE,
  });

  const hasStaffGroup = rows.some((session) => isStaffGroupSession(session.id));
  if (!hasStaffGroup) {
    await dbClient.chatSession.createMany({
      data: [{ id: STAFF_GROUP_SESSION_ID, status: 'ACTIVE' }],
      skipDuplicates: true,
    });
    const createdGroup = await dbClient.chatSession.findUnique({
      where: { id: STAFF_GROUP_SESSION_ID },
      include: STAFF_SESSION_INCLUDE,
    });
    if (createdGroup) {
      rows.unshift(createdGroup);
    }
  }

  return attachStaffGroupSenderName(rows.map(formatStaffSession));
}

export async function getStaffSessionById(
  sessionId: string,
  viewerId: string,
): Promise<FormattedStaffSession[]> {
  const row = await dbClient.chatSession.findUnique({
    where: { id: sessionId },
    include: STAFF_SESSION_INCLUDE,
  });
  if (
    !row ||
    (isStaffDmSession(row.id) && !row.users.some((u) => u.id === viewerId))
  ) {
    return [];
  }
  return attachStaffGroupSenderName([formatStaffSession(row)]);
}

export async function listClosedStaffSessions(cursor?: string): Promise<{
  sessions: FormattedStaffSession[];
  nextCursor: string | null;
}> {
  let cursorFilter: Prisma.ChatSessionWhereInput = {};
  if (cursor) {
    const cursorRow = await dbClient.chatSession.findFirst({
      where: { id: cursor, status: 'CLOSED' },
      select: { id: true, updatedAt: true },
    });
    if (!cursorRow) {
      return { sessions: [], nextCursor: null };
    }
    cursorFilter = {
      OR: [
        { updatedAt: { lt: cursorRow.updatedAt } },
        { updatedAt: cursorRow.updatedAt, id: { lt: cursorRow.id } },
      ],
    };
  }

  const rows = await dbClient.chatSession.findMany({
    where: {
      status: 'CLOSED',
      ...customerChatWhere,
      ...cursorFilter,
    },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    take: CLOSED_PAGE_SIZE + 1,
    include: STAFF_SESSION_INCLUDE,
  });

  const hasMore = rows.length > CLOSED_PAGE_SIZE;
  const pageRows = hasMore ? rows.slice(0, CLOSED_PAGE_SIZE) : rows;
  const nextCursor = hasMore ? pageRows[pageRows.length - 1].id : null;

  return {
    sessions: pageRows.map(formatStaffSession),
    nextCursor,
  };
}

export async function searchStaffSessions(
  trimmedQuery: string,
  viewerId: string,
): Promise<{ sessions: FormattedStaffSession[] }> {
  if (trimmedQuery.length < 2) {
    return { sessions: [] };
  }

  const digits = trimmedQuery.replace(/\D/g, '');
  const contactConditions: Prisma.UserWhereInput[] = [
    { email: { contains: trimmedQuery, mode: 'insensitive' } },
    { phoneNumber: { contains: trimmedQuery, mode: 'insensitive' } },
  ];
  if (digits.length >= 3) {
    contactConditions.push({
      phoneNumber: { contains: digits, mode: 'insensitive' },
    });
  }

  // Contact details are searched for customers only; a colleague's would
  // otherwise leak by guessing them in a one-to-one staff chat.
  const userOrConditions: Prisma.UserWhereInput[] = [
    { name: { contains: trimmedQuery, mode: 'insensitive' } },
    { grade: UserRole.FREE, OR: contactConditions },
  ];

  const messageMatchWhere: Prisma.ChatMessageWhereInput = {
    AND: [
      notOrderUpdateWhere,
      { content: { contains: trimmedQuery, mode: 'insensitive' } },
    ],
  };

  const rows = await dbClient.chatSession.findMany({
    where: {
      id: { not: STAFF_GROUP_SESSION_ID },
      AND: visibleToStaffWhere(viewerId),
      OR: [
        { users: { some: { OR: userOrConditions } } },
        { messages: { some: messageMatchWhere } },
      ],
    },
    orderBy: { updatedAt: 'desc' },
    take: SEARCH_LIMIT,
    include: STAFF_SESSION_INCLUDE,
  });

  if (rows.length === 0) {
    return { sessions: [] };
  }

  const matchingMessages = await dbClient.chatMessage.findMany({
    where: {
      sessionId: { in: rows.map((row) => row.id) },
      ...messageMatchWhere,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    distinct: ['sessionId'],
    select: {
      sessionId: true,
      content: true,
    },
  });

  const matchBySessionId = new Map(
    matchingMessages.map((m) => [m.sessionId, m.content]),
  );

  const sessions = rows.map((row) => {
    const formatted = formatStaffSession(row);
    const match = matchBySessionId.get(row.id);
    return match !== undefined ? { ...formatted, match } : formatted;
  });

  return { sessions };
}

export type FindOrCreateSessionForOrderResult =
  | {
      ok: true;
      status: 200 | 201;
      data: {
        session: FormattedStaffSession;
        order: ChatOrderRef;
      };
    }
  | {
      ok: false;
      status: 404 | 409;
      message: string;
    };

export async function findOrCreateSessionForOrder(
  orderId: string,
): Promise<FindOrCreateSessionForOrderResult> {
  const order = await dbClient.userOrder.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      userId: true,
      user: {
        select: {
          id: true,
          grade: true,
          deletedAt: true,
        },
      },
    },
  });

  if (!order) {
    return { ok: false, status: 404, message: 'Order not found' };
  }

  if (
    !order.userId ||
    !order.user ||
    order.user.deletedAt != null ||
    order.user.grade !== UserRole.FREE
  ) {
    return {
      ok: false,
      status: 409,
      message: 'Order has no account that can chat',
    };
  }

  const orderRef = await getOrderRefById(order.id);
  if (!orderRef) {
    return { ok: false, status: 404, message: 'Order not found' };
  }

  const customerId = order.user.id;
  const { session, created } = await dbClient.$transaction(async (tx) => {
    // Lock the customer row so two admins clicking at once share one chat.
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${customerId} FOR UPDATE`;

    const existing = await tx.chatSession.findFirst({
      where: {
        ...customerChatWhere,
        status: { in: ['PENDING', 'ACTIVE'] },
        users: { some: { id: customerId } },
      },
      orderBy: { updatedAt: 'desc' },
      include: STAFF_SESSION_INCLUDE,
    });

    if (existing) {
      return { session: existing, created: false };
    }

    const createdSession = await tx.chatSession.create({
      data: {
        status: 'ACTIVE',
        users: {
          connect: { id: customerId },
        },
      },
      include: STAFF_SESSION_INCLUDE,
    });

    return { session: createdSession, created: true };
  });

  return {
    ok: true,
    status: created ? 201 : 200,
    data: {
      session: formatStaffSession(session),
      order: orderRef,
    },
  };
}

/** The one chat between two staff members, created on first use. */
export async function findOrCreateStaffDm(
  viewerId: string,
  peerId: string,
): Promise<FormattedStaffSession | null> {
  if (viewerId === peerId) return null;
  const members = await dbClient.user.findMany({
    where: {
      id: { in: [viewerId, peerId] },
      grade: { in: [UserRole.ADMIN, UserRole.SUPERUSER] },
      deletedAt: null,
    },
    select: { id: true },
  });
  if (members.length !== 2) return null;

  const id = staffDmSessionId(viewerId, peerId);
  // skipDuplicates: both people may open the chat at the same moment.
  await dbClient.chatSession.createMany({
    data: [{ id, status: 'ACTIVE' }],
    skipDuplicates: true,
  });
  const row = await dbClient.chatSession.update({
    where: { id },
    data: { users: { connect: members } },
    include: STAFF_SESSION_INCLUDE,
  });
  return formatStaffSession(row);
}
