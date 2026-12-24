import { HELPER_NEEDS_APPROVAL } from '@/lib/roles';

/**
 * The server refuses a Helper's write with 403 and HELPER_NEEDS_APPROVAL. Both
 * fetch wrappers and the raw admin write calls report it here, and the snackbar
 * mounted by AdminLayout tells the user, so most screens need nothing. A screen
 * with its own toast does `if (isHelperRefusal(response)) return;` (a caught
 * error works too) and must never say "saved".
 */

/** The only place the refusal's translation key lives. */
export const HELPER_REFUSAL_MESSAGE_KEY = 'helperChangeRefused';

/** Takes a parsed response, or the Error a write helper threw from one. */
export const isHelperRefusal = (response: unknown): boolean => {
  const { code, message } = (response ?? {}) as {
    code?: unknown;
    message?: unknown;
  };
  return (
    code === HELPER_NEEDS_APPROVAL || message === HELPER_REFUSAL_MESSAGE_KEY
  );
};

const listeners = new Set<() => void>();

/** Returns the function that unsubscribes. */
export const subscribeHelperRefusal = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * Pass every parsed write response through this. A refusal notifies the
 * subscribers and comes back with its message replaced by the translation key.
 */
export const reportHelperRefusal = <T>(response: T): T => {
  if (!isHelperRefusal(response)) return response;
  listeners.forEach((listener) => listener());
  return { ...response, message: HELPER_REFUSAL_MESSAGE_KEY };
};
