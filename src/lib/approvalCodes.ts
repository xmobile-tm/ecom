/**
 * What the server answers when a Helper's change goes through the approval
 * gate (`pages/api/utils/helperGate.ts`), next to HELPER_NEEDS_APPROVAL in
 * `roles.ts`. Browser-safe. Every one of these comes with `success: false`:
 * nothing is live, so no screen may say "saved".
 */
import type { WaitingImageError } from '@/lib/suggestions/waitingImages';
import type { ResponseApi } from '@/pages/lib/types';

/** 202: the change now waits for approval. */
export const SENT_FOR_APPROVAL = 'SENT_FOR_APPROVAL';
/** 409: another Helper's change is waiting for the same thing. */
export const SUGGESTION_HELD = 'SUGGESTION_HELD';
/** 409: a waiting deletion, or an approval under way, is in the way. */
export const SUGGESTION_BLOCKED = 'SUGGESTION_BLOCKED';
/** 429: the Helper has as many waiting changes as is allowed. */
export const SUGGESTION_LIMIT = 'SUGGESTION_LIMIT';
/** 400: nothing differs from what is live. */
export const SUGGESTION_NOTHING_CHANGED = 'SUGGESTION_NOTHING_CHANGED';
/** 400/404: refused like a direct change; `message` says why. */
export const SUGGESTION_INVALID = 'SUGGESTION_INVALID';
/** 409: no room for more waiting pictures until an admin decides some. */
export const SUGGESTION_IMAGES_FULL = 'SUGGESTION_IMAGES_FULL';

/** How a handler answers a picture that `saveWaitingImage` would not keep. */
export const waitingImageRefusal = ({
  code,
  message,
}: Pick<WaitingImageError, 'code' | 'message'>): {
  status: number;
  resp: ResponseApi;
} => ({
  status: code === 'FULL' ? 409 : 400,
  resp: {
    success: false,
    code: code === 'FULL' ? SUGGESTION_IMAGES_FULL : SUGGESTION_INVALID,
    message,
  },
});

export type SentForApprovalData = {
  suggestionIds: string[];
  /** The author's earlier waiting changes these took the place of. */
  replaced: string[];
  /**
   * Ids of the new things these suggestions would create, usable in follow-up
   * requests as if they existed. Absent when there are none.
   */
  placeholderIds?: string[];
};

export type SuggestionHeldData = { holderName?: string };
