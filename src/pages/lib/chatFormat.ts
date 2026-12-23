import { TK_MONTHS_SHORT } from './constants';
import { ChatMessage } from './types';

export const messageDate = (m: ChatMessage): Date =>
  new Date(m.date || m.createdAt || m.timestamp || m.updatedAt || Date.now());

export function formatChatTime(d: Date, locale: string): string {
  const normalized = locale === 'ch' ? 'tk' : locale;
  if (normalized === 'tk') {
    return new Intl.DateTimeFormat('ru', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(d);
  }
  return new Intl.DateTimeFormat(normalized, {
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function isSameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function localDayKey(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatChatDay(
  d: Date,
  now: Date,
  locale: string,
  labels: { today: string; yesterday: string },
): string {
  if (isSameLocalDay(d, now)) {
    return labels.today;
  }

  const yesterday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 1,
  );
  if (isSameLocalDay(d, yesterday)) {
    return labels.yesterday;
  }

  const sameYear = d.getFullYear() === now.getFullYear();
  const normalized = locale === 'ch' ? 'tk' : locale;

  if (normalized === 'tk') {
    const monthDay = `${TK_MONTHS_SHORT[d.getMonth()]} ${d.getDate()}`;
    return sameYear ? monthDay : `${monthDay}, ${d.getFullYear()}`;
  }

  return new Intl.DateTimeFormat(
    normalized,
    sameYear
      ? { day: 'numeric', month: 'long' }
      : { day: 'numeric', month: 'long', year: 'numeric' },
  ).format(d);
}

export type ChatRow =
  | { kind: 'day'; key: string; label: string }
  | {
      kind: 'message';
      key: string;
      message: ChatMessage;
      isMe: boolean;
      outgoing: boolean;
      firstInRun: boolean;
      lastInRun: boolean;
      showSender: boolean;
    };

export function buildChatRows(
  messages: ChatMessage[],
  opts: {
    myId?: string;
    isAdminView: boolean;
    isStaffGroup?: boolean;
    now: Date;
    locale: string;
    labels: { today: string; yesterday: string };
  },
): ChatRow[] {
  if (messages.length === 0) {
    return [];
  }

  const dates = messages.map(messageDate);
  const dayKeys = dates.map(localDayKey);
  const rows: ChatRow[] = [];

  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i];
    const dayKey = dayKeys[i];
    const isNewDay = i === 0 || dayKey !== dayKeys[i - 1];

    if (isNewDay) {
      rows.push({
        kind: 'day',
        key: `d-${dayKey}`,
        label: formatChatDay(dates[i], opts.now, opts.locale, opts.labels),
      });
    }

    const firstInRun =
      isNewDay || messages[i - 1].senderId !== message.senderId;
    const nextIsSameDay = i < messages.length - 1 && dayKeys[i + 1] === dayKey;
    const lastInRun =
      !nextIsSameDay || messages[i + 1].senderId !== message.senderId;

    const isMe = Boolean(opts.myId) && message.senderId === opts.myId;
    const outgoing =
      opts.isAdminView && !opts.isStaffGroup
        ? message.senderRole !== 'FREE'
        : isMe;
    const showSender =
      opts.isAdminView && !isMe && message.senderRole !== 'FREE' && firstInRun;

    rows.push({
      kind: 'message',
      key: message.tempId || message.messageId || `m-${i}`,
      message,
      isMe,
      outgoing,
      firstInRun,
      lastInRun,
      showSender,
    });
  }

  return rows;
}
