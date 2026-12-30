import dbClient from '@/lib/dbClient';
import { ADMIN_PANEL_ROLES, isHelperGrade, STAFF_ROLES } from '@/lib/roles';
import { STAFF_GROUP_SESSION_ID } from '@/lib/staffGroupChat';
import {
  AdminActivityAction,
  AdminActivityEntity,
  Prisma,
} from '@prisma/client';

export const ADMIN_TIME_ZONE = 'Asia/Ashgabat';
// Turkmenistan has no DST, so the offset is fixed (the order delivery cut-off
// in pages/lib/orderDelivery.ts relies on the same fact).
const ADMIN_UTC_OFFSET = '+05:00';

/** Three of the ws-server's 30s presence sweeps. */
export const ADMIN_ONLINE_WINDOW_MS = 90_000;

const DEFAULT_FEED_LIMIT = 50;
const MAX_FEED_LIMIT = 100;
const HEATMAP_DAYS = 365;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const isValidDay = (value: string): boolean =>
  DAY_RE.test(value) &&
  !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) &&
  new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

export function shiftDay(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Calendar day (YYYY-MM-DD) of an instant, in the shop's time zone. */
export function localDay(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ADMIN_TIME_ZONE,
  }).format(date);
}

const startOfDay = (day: string) =>
  new Date(`${day}T00:00:00${ADMIN_UTC_OFFSET}`);

/** Local days `from`..`to` inclusive, as a half-open UTC range. */
export function dayRangeUtc(
  from?: string,
  to?: string,
): { gte?: Date; lt?: Date } {
  return {
    ...(from ? { gte: startOfDay(from) } : {}),
    ...(to ? { lt: startOfDay(shiftDay(to, 1)) } : {}),
  };
}

export const isOnline = (lastSeenAt: Date | null, now: Date): boolean =>
  lastSeenAt != null &&
  now.getTime() - lastSeenAt.getTime() <= ADMIN_ONLINE_WINDOW_MS;

export type FeedParams = {
  userId?: string;
  entity?: AdminActivityEntity;
  action?: AdminActivityAction;
  from?: string;
  to?: string;
  limit: number;
  cursor?: string;
};

const first = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

export function parseFeedQuery(
  query: Record<string, string | string[] | undefined>,
): { ok: true; value: FeedParams } | { ok: false; message: string } {
  const entity = first(query.entity);
  const action = first(query.action);
  const from = first(query.from);
  const to = first(query.to);
  const userId = first(query.userId);
  const cursor = first(query.cursor);
  const limitRaw = first(query.limit);

  if (
    entity &&
    !(Object.values(AdminActivityEntity) as string[]).includes(entity)
  ) {
    return { ok: false, message: 'Invalid entity' };
  }
  if (
    action &&
    !(Object.values(AdminActivityAction) as string[]).includes(action)
  ) {
    return { ok: false, message: 'Invalid action' };
  }
  if ((from && !isValidDay(from)) || (to && !isValidDay(to))) {
    return { ok: false, message: 'Dates must be YYYY-MM-DD' };
  }
  if (from && to && from > to) {
    return { ok: false, message: 'from must not be after to' };
  }

  let limit = DEFAULT_FEED_LIMIT;
  if (limitRaw !== undefined) {
    const parsed = Number(limitRaw);
    if (!Number.isInteger(parsed) || parsed < 1) {
      return { ok: false, message: 'Invalid limit' };
    }
    limit = Math.min(parsed, MAX_FEED_LIMIT);
  }

  return {
    ok: true,
    value: {
      ...(userId ? { userId } : {}),
      ...(entity ? { entity: entity as AdminActivityEntity } : {}),
      ...(action ? { action: action as AdminActivityAction } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      limit,
      ...(cursor ? { cursor } : {}),
    },
  };
}

const isHelper = async (userId: string): Promise<boolean> => {
  const user = await dbClient.user.findUnique({
    where: { id: userId },
    select: { grade: true },
  });
  return isHelperGrade(user?.grade);
};

/** A Helper's suggestions; REPLACED ones are only drafts of a later one. */
const whereSuggested: Prisma.SuggestionWhereInput = {
  status: { not: 'REPLACED' },
};

/**
 * One person's entries. A Helper's changes are logged under whoever decided on
 * them, so theirs are the decisions on what they suggested, and anything they
 * did themselves before becoming a Helper.
 */
async function whereActor(
  userId: string,
): Promise<Prisma.AdminActivityWhereInput> {
  if (!(await isHelper(userId))) return { userId };
  return {
    OR: [{ userId }, { meta: { path: ['suggestedById'], equals: userId } }],
  };
}

export async function getActivityFeed(params: FeedParams) {
  const range = dayRangeUtc(params.from, params.to);
  const where: Prisma.AdminActivityWhereInput = {
    ...(params.userId ? await whereActor(params.userId) : {}),
    ...(params.entity ? { entity: params.entity } : {}),
    ...(params.action ? { action: params.action } : {}),
    ...(range.gte || range.lt ? { createdAt: range } : {}),
  };

  const rows = await dbClient.adminActivity.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: params.limit + 1,
    ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
  });

  const hasMore = rows.length > params.limit;
  const items = hasMore ? rows.slice(0, params.limit) : rows;
  return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
}

const whereActiveStaff: Prisma.UserWhereInput = {
  grade: { in: STAFF_ROLES },
  deletedAt: null,
};

/**
 * Just who is online, for the page's 30s poll. The totals in
 * `getStaffOverview` are whole-history aggregates and too heavy to repeat that
 * often on the shared VM.
 */
export async function getStaffPresence(now: Date = new Date()) {
  const admins = await dbClient.user.findMany({
    where: whereActiveStaff,
    select: { id: true, lastSeenAt: true },
  });
  return admins.map((admin) => ({
    id: admin.id,
    lastSeenAt: admin.lastSeenAt,
    online: isOnline(admin.lastSeenAt, now),
  }));
}

// "Answered" means written as staff. What a person sent before being promoted
// carries the FREE (or HELPER) role: that was their own support chat.
export async function getStaffOverview(now: Date = new Date()) {
  // Helpers are listed too, so they can be told apart and looked up.
  const admins = await dbClient.user.findMany({
    where: { ...whereActiveStaff, grade: { in: ADMIN_PANEL_ROLES } },
    select: { id: true, name: true, grade: true, lastSeenAt: true },
  });
  if (admins.length === 0) return [];
  const ids = admins.map((admin) => admin.id);

  const [changeCounts, suggestionCounts, chatCounts] = await Promise.all([
    dbClient.adminActivity.groupBy({
      by: ['userId'],
      where: { userId: { in: ids } },
      _count: true,
    }),
    dbClient.suggestion.groupBy({
      by: ['authorId'],
      where: { ...whereSuggested, authorId: { in: ids } },
      _count: true,
    }),
    dbClient.$queryRaw<{ senderId: string; answered: number }[]>(
      Prisma.sql`
        SELECT "senderId", COUNT(DISTINCT "sessionId")::int AS answered
        FROM "ChatMessage"
        WHERE "senderId" IN (${Prisma.join(ids)})
          AND "sessionId" <> ${STAFF_GROUP_SESSION_ID}
          AND "senderRole" IN ('ADMIN', 'SUPERUSER')
        GROUP BY "senderId"`,
    ),
  ]);
  const changesById = new Map(
    changeCounts.map((row) => [
      row.userId,
      // _count is Prisma's own groupBy result shape, not our naming.
      // eslint-disable-next-line no-underscore-dangle
      row._count,
    ]),
  );
  const suggestionsById = new Map(
    // eslint-disable-next-line no-underscore-dangle
    suggestionCounts.map((row) => [row.authorId, row._count]),
  );
  const answeredById = new Map(
    chatCounts.map((row) => [row.senderId, row.answered]),
  );

  return admins
    .map((admin) => {
      // Presence is only recorded for staff, so a Helper has none to show.
      const lastSeenAt = isHelperGrade(admin.grade) ? null : admin.lastSeenAt;
      return {
        id: admin.id,
        name: admin.name,
        grade: admin.grade,
        lastSeenAt,
        online: isOnline(lastSeenAt, now),
        totalChanges: changesById.get(admin.id) ?? 0,
        totalSuggestions: suggestionsById.get(admin.id) ?? 0,
        customersAnswered: answeredById.get(admin.id) ?? 0,
      };
    })
    .sort(
      (a, b) =>
        Number(isHelperGrade(a.grade)) - Number(isHelperGrade(b.grade)) ||
        Number(b.online) - Number(a.online) ||
        (b.lastSeenAt?.getTime() ?? 0) - (a.lastSeenAt?.getTime() ?? 0) ||
        a.name.localeCompare(b.name),
    );
}

export type HeatmapDay = { date: string; changes: number; chats: number };

/**
 * Per-day activity for one admin over the last year, bucketed by local day in
 * SQL. Only days with activity are returned. `chats` counts the customers the
 * admin answered that day, from the chat history itself. For a Helper,
 * `changes` counts what they suggested that day.
 */
export async function getHeatmap(
  userId: string,
  now: Date = new Date(),
): Promise<{ from: string; to: string; days: HeatmapDay[] }> {
  const to = localDay(now);
  const from = shiftDay(to, -(HEATMAP_DAYS - 1));
  const since = startOfDay(from);
  const changesFrom = (await isHelper(userId))
    ? Prisma.sql`"Suggestion" WHERE "authorId" = ${userId} AND "status" <> 'REPLACED'`
    : Prisma.sql`"AdminActivity" WHERE "userId" = ${userId}`;

  const [changeDays, chatDays] = await Promise.all([
    dbClient.$queryRaw<{ day: string; n: number }[]>(Prisma.sql`
      SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${ADMIN_TIME_ZONE}, 'YYYY-MM-DD') AS day,
             COUNT(*)::int AS n
      FROM ${changesFrom} AND "createdAt" >= ${since}
      GROUP BY 1`),
    dbClient.$queryRaw<{ day: string; n: number }[]>(Prisma.sql`
      SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${ADMIN_TIME_ZONE}, 'YYYY-MM-DD') AS day,
             COUNT(DISTINCT "sessionId")::int AS n
      FROM "ChatMessage"
      WHERE "senderId" = ${userId}
        AND "createdAt" >= ${since}
        AND "sessionId" <> ${STAFF_GROUP_SESSION_ID}
        AND "senderRole" IN ('ADMIN', 'SUPERUSER')
      GROUP BY 1`),
  ]);

  const byDay = new Map<string, HeatmapDay>();
  const entry = (date: string) => {
    if (!byDay.has(date)) byDay.set(date, { date, changes: 0, chats: 0 });
    return byDay.get(date)!;
  };
  changeDays.forEach(({ day, n }) => {
    entry(day).changes = n;
  });
  chatDays.forEach(({ day, n }) => {
    entry(day).chats = n;
  });

  return {
    from,
    to,
    days: [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
}
