/** Emojis a chat message can be given; each person has one per message. */
export const CHAT_REACTIONS = ['👍', '❤️', '😂', '😮', '🙏', '✅'] as const;

export type ChatReactionEmoji = (typeof CHAT_REACTIONS)[number];

export interface ChatReaction {
  userId: string;
  emoji: string;
  /** Staff recipients only. */
  name?: string;
}
