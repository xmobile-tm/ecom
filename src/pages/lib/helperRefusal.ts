import {
  SENT_FOR_APPROVAL,
  SUGGESTION_BLOCKED,
  SUGGESTION_HELD,
  SUGGESTION_IMAGES_FULL,
  SUGGESTION_LIMIT,
  SUGGESTION_NOTHING_CHANGED,
  SuggestionHeldData,
} from '@/lib/approvalCodes';
import { HELPER_NEEDS_APPROVAL } from '@/lib/roles';

/**
 * A Helper's write is never live: the server refuses it (403
 * HELPER_NEEDS_APPROVAL), sends it for approval (202) or says why it could not
 * (`approvalCodes.ts`). Both fetch wrappers and the raw admin write calls
 * report it here, and the snackbar mounted by AdminLayout tells the user, so
 * most screens need nothing. A screen with its own toast does
 * `if (isHelperRefusal(response)) return;` (a caught error works too) and must
 * never say "saved".
 */

/** The only place these translation keys live. */
export const HELPER_REFUSAL_MESSAGE_KEY = 'helperChangeRefused';

export type HelperNotice = {
  key: string;
  values?: { name: string };
  severity: 'info' | 'warning';
};

const NOTICES: Record<string, HelperNotice> = {
  [HELPER_NEEDS_APPROVAL]: {
    key: HELPER_REFUSAL_MESSAGE_KEY,
    severity: 'warning',
  },
  [SENT_FOR_APPROVAL]: { key: 'helperSentForApproval', severity: 'info' },
  [SUGGESTION_HELD]: { key: 'helperSuggestionHeld', severity: 'warning' },
  [SUGGESTION_BLOCKED]: { key: 'helperSuggestionBlocked', severity: 'warning' },
  [SUGGESTION_LIMIT]: { key: 'helperSuggestionLimit', severity: 'warning' },
  [SUGGESTION_IMAGES_FULL]: {
    key: 'helperWaitingImagesFull',
    severity: 'warning',
  },
  [SUGGESTION_NOTHING_CHANGED]: {
    key: 'helperNothingChanged',
    severity: 'info',
  },
};

/** A save built on waiting pictures that are no longer the waiting ones. */
const STALE_PICTURES: HelperNotice = {
  key: 'waitingPicturesChanged',
  severity: 'warning',
};
const STALE_PICTURES_MESSAGE =
  'The waiting pictures changed. Reload and try again.';

const KEYS = new Set(
  [...Object.values(NOTICES), STALE_PICTURES].map((notice) => notice.key),
);

function noticeOf(response: unknown): HelperNotice | null {
  const { code, message, data } = (response ?? {}) as {
    code?: unknown;
    message?: unknown;
    data?: SuggestionHeldData;
  };
  if (code === SUGGESTION_BLOCKED && message === STALE_PICTURES_MESSAGE) {
    return STALE_PICTURES;
  }
  if (typeof code === 'string' && Object.hasOwn(NOTICES, code)) {
    if (code !== SUGGESTION_HELD) return NOTICES[code];
    return data?.holderName
      ? { ...NOTICES[code], values: { name: data.holderName } }
      : NOTICES[SUGGESTION_BLOCKED];
  }
  // The Error a write helper threw carries the key alone.
  return typeof message === 'string' && KEYS.has(message)
    ? { key: message, severity: 'warning' }
    : null;
}

/** Takes a parsed response, or the Error a write helper threw from one. */
export const isHelperRefusal = (response: unknown): boolean =>
  noticeOf(response) != null;

/**
 * The change now waits for approval: true for the 202 response, and for the
 * Error a write helper threw from one.
 */
export const isSentForApproval = (response: unknown): boolean =>
  noticeOf(response)?.key === NOTICES[SENT_FOR_APPROVAL].key;

const listeners = new Set<(notice: HelperNotice) => void>();

/** Returns the function that unsubscribes. */
export const subscribeHelperRefusal = (
  listener: (notice: HelperNotice) => void,
) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * Pass every parsed write response through this. Any of the answers above
 * notifies the subscribers and comes back with its message replaced by the
 * translation key.
 */
export const reportHelperRefusal = <T>(response: T): T => {
  const notice = noticeOf(response);
  if (notice == null) return response;
  listeners.forEach((listener) => listener(notice));
  return { ...response, message: notice.key };
};
