import type { ChatReaction } from '@/lib/chatReactions';
import dbClient from '@/lib/dbClient';

/** Reactions of the given messages, oldest first. */
export async function loadReactions(
  messageIds: string[],
): Promise<Map<string, ChatReaction[]>> {
  const byMessage = new Map<string, ChatReaction[]>();
  if (messageIds.length === 0) return byMessage;
  const rows = await dbClient.chatMessageReaction.findMany({
    where: { messageId: { in: messageIds } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      messageId: true,
      userId: true,
      emoji: true,
      user: { select: { name: true } },
    },
  });
  rows.forEach(({ messageId, userId, emoji, user }) => {
    const list = byMessage.get(messageId) ?? [];
    list.push({ userId, emoji, name: user.name });
    byMessage.set(messageId, list);
  });
  return byMessage;
}
