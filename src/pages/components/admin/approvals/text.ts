/**
 * Turns what `/api/approvals/**` answers into words for the screen. Browser-safe.
 */
import { ApprovalStatus, REJECT_PRESETS } from '@/lib/suggestions/apiTypes';
import { languages } from '@/pages/lib/languages';
import { parseName } from '@/pages/lib/utils';
import { useLocale, useMessages, useTranslations } from 'next-intl';
import { useMemo } from 'react';

export type ApprovalTextContext = {
  t: (key: string) => string;
  /** The messages of the site's language. */
  messages: Record<string, unknown>;
  locale: string;
};

export const APPROVAL_STATUS_KEYS: Record<ApprovalStatus, string> = {
  WAITING: 'approvalStatusWaiting',
  APPLYING: 'approvalStatusApplying',
  APPROVED: 'approvalStatusApproved',
  REJECTED: 'approvalStatusRejected',
  WITHDRAWN: 'approvalStatusWithdrawn',
  REPLACED: 'approvalStatusReplaced',
  OUTDATED: 'approvalStatusOutdated',
  ALREADY_DONE: 'approvalStatusAlreadyDone',
  EXPIRED: 'approvalStatusExpired',
  FAILED: 'approvalStatusFailed',
};

const APPROVAL_KEY = /^approval[A-Za-z]+$/;
/** "NOT_FOUND", or a key like "emptyField": a code, not a sentence. */
const CODE = /^([A-Z][A-Z0-9_]+|[a-z]+[A-Z][A-Za-z0-9]*)$/;

const hasMessage = (ctx: ApprovalTextContext, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(ctx.messages, key) &&
  typeof ctx.messages[key] === 'string';

/** A card label or a warning: an i18n key. */
export const approvalWord = (
  ctx: ApprovalTextContext,
  value: string,
): string =>
  APPROVAL_KEY.test(value) && hasMessage(ctx, value) ? ctx.t(value) : value;

/** Picks the site's language out of a `{"ru": …, "tk": …}` string. */
function localized(value: string, locale: string): string {
  const picked = parseName(value, locale);
  if (typeof picked === 'string' && picked !== '') return picked;
  // Only a language `parseName` does not fall back to is filled in.
  const parsed: unknown = JSON.parse(value);
  const texts = Object.values((parsed ?? {}) as Record<string, unknown>);
  return (
    texts.find((text): text is string => typeof text === 'string' && !!text) ??
    ''
  );
}

/**
 * The one key the server also puts inside a longer value, e.g. a variant whose
 * price is deleted: "XL, approvalItemGone".
 */
const GONE = 'approvalItemGone';

/** An item or group name, or a `from`, `to` or `live` value. */
export function approvalName(ctx: ApprovalTextContext, value: string): string {
  if (value.startsWith('{')) return localized(value, ctx.locale);
  const word = approvalWord(ctx, value);
  return word.includes(GONE) ? word.split(GONE).join(ctx.t(GONE)) : word;
}

/** A line's `from`, `to` or `live`; nothing there reads "Empty". */
export const approvalValue = (
  ctx: ApprovalTextContext,
  value: string | null | undefined,
): string =>
  value == null || value === ''
    ? ctx.t('approvalNone')
    : approvalName(ctx, value);

const NOT_FOUND = 'approvalFailNotFound';
const NAME_TAKEN = 'approvalFailNameTaken';

/**
 * The shop's write code refuses some changes with an English sentence or a
 * code of its own; these are the ones applying a suggestion can meet.
 */
const SERVER_REASONS: Record<string, string> = {
  'Price not found': NOT_FOUND,
  'Product not found': NOT_FOUND,
  'Category not found': NOT_FOUND,
  'Parent category not found': NOT_FOUND,
  'Dollar rate not found': NOT_FOUND,
  'Picture not found': NOT_FOUND,
  'Brand already exists': NAME_TAKEN,
  'A category with a similar name creates a duplicate URL. Please try another name.':
    NAME_TAKEN,
  'A category cannot be moved inside itself or one of its subcategories.':
    'approvalFailCycle',
  'Popular applies only to top-level categories': 'approvalFailNotTopLevel',
  POPULAR_ROOT_LIMIT: 'categoryHierarchyPopularLimitReached',
  'Name is required': 'emptyField',
};

/** A price that is gone is named by its id, which is never shown. */
const PRICE_ID_GONE = /^Price \S+ not found$/;

/** Why applying was refused or failed. */
export function failureReasonText(
  ctx: ApprovalTextContext,
  reason: string | null,
): string | null {
  if (!reason) return null;
  if (PRICE_ID_GONE.test(reason)) return ctx.t(NOT_FOUND);
  if (Object.prototype.hasOwnProperty.call(SERVER_REASONS, reason)) {
    return ctx.t(SERVER_REASONS[reason]);
  }
  if (hasMessage(ctx, reason)) {
    // A message that wants values cannot be filled in from here.
    return (ctx.messages[reason] as string).includes('{')
      ? ctx.t('approvalFailureGeneric')
      : ctx.t(reason);
  }
  return CODE.test(reason) ? ctx.t('approvalFailureGeneric') : reason;
}

const PRESETS: readonly string[] = Object.values(REJECT_PRESETS);

/** Why it was rejected: a preset's key, or free text shown as typed. */
export const rejectReasonText = (
  ctx: ApprovalTextContext,
  reason: string | null,
): string | null => {
  if (!reason) return null;
  return PRESETS.includes(reason) ? ctx.t(reason) : reason;
};

/** The label of a text's language (`line.locale`). */
export const languageLabel = (locale: string): string =>
  languages.find(({ val }) => val === locale)?.name ?? locale;

export function useApprovalText() {
  const t = useTranslations();
  const messages = useMessages() as Record<string, unknown>;
  const locale = useLocale();

  return useMemo(() => {
    const ctx: ApprovalTextContext = {
      t: (key) => t(key),
      messages,
      locale,
    };
    return {
      word: (value: string) => approvalWord(ctx, value),
      name: (value: string) => approvalName(ctx, value),
      value: (value: string | null | undefined) => approvalValue(ctx, value),
      status: (status: ApprovalStatus) => ctx.t(APPROVAL_STATUS_KEYS[status]),
      failureReason: (reason: string | null) => failureReasonText(ctx, reason),
      rejectReason: (reason: string | null) => rejectReasonText(ctx, reason),
      language: languageLabel,
    };
  }, [t, messages, locale]);
}
