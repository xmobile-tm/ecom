/**
 * What `/api/approvals/**` answers with. Browser-safe: no imports, so screens
 * can use it. Endpoints are listed in docs/api.md.
 *
 * Words: a `label` or `warnings` entry is an i18n key. So is any `name`,
 * `from`, `to` or `live` that starts with "approval" (e.g. "approvalInStock");
 * every other string is shown as it is. Ids are for requests only, never shown.
 */

export type ApprovalTab = 'waiting' | 'outdated' | 'history';

export type ApprovalKind = 'product' | 'price' | 'category' | 'brand';

export type ApprovalStatus =
  | 'WAITING'
  | 'APPLYING'
  | 'APPROVED'
  | 'REJECTED'
  | 'WITHDRAWN'
  | 'REPLACED'
  | 'OUTDATED'
  | 'ALREADY_DONE'
  | 'EXPIRED'
  | 'FAILED';

/** A stored value as the server keeps it; may hold ids. Never show it as is. */
export type ApprovalValue =
  | string
  | number
  | boolean
  | null
  | ApprovalValue[]
  | { [key: string]: ApprovalValue };

/**
 * `active`: still a Helper. `admin`: promoted since. `demoted` and `deleted`
 * get a marker next to the name.
 */
export type ApprovalAuthorState = 'active' | 'admin' | 'demoted' | 'deleted';

export type ApprovalAuthor = {
  id: string;
  name: string;
  state: ApprovalAuthorState;
};

export type ApprovalLine = {
  label: string;
  /** Set for a text in one language. */
  locale?: string;
  from: string | null;
  to: string | null;
  /**
   * Outdated cards: what is live instead ("was `from`, suggested `to`, now
   * `live`"). Absent when nothing was recorded (the item is gone, or the card
   * it depended on was closed).
   */
  live?: string | null;
};

/** What this viewer may do with the card now. */
export type ApprovalActions = {
  approve: boolean;
  reject: boolean;
  correct: boolean;
  withdraw: boolean;
  dismiss: boolean;
};

export type ApprovalCard = {
  id: string;
  status: ApprovalStatus;
  /** Handler key, e.g. "price.edit". */
  action: string;
  kind: ApprovalKind;
  itemId: string;
  /** e.g. "amount", "description.ru", "delete". */
  field: string;
  /** Changes saved together share it. */
  groupId: string;
  /** The card this one depends on. */
  parentId: string | null;
  itemName: string;
  /** Ready to use as an image address. */
  pictureUrl: string | null;
  /** The product or category to show the card under; `key` is stable. */
  group: { key: string; name: string; pictureUrl: string | null };
  lines: ApprovalLine[];
  warnings: string[];
  /** Approving asks "Are you sure?"; also left out of bulk approval. */
  needsConfirm: boolean;
  /** Red card, approved one by one. */
  isDeletion: boolean;
  /** Waiting cards that rejecting this one would reject too. */
  waitingChildren: number;
  author: ApprovalAuthor;
  isMine: boolean;
  createdAt: string;
  expiresAt: string;
  deciderName: string | null;
  decidedAt: string | null;
  /** Why it was rejected. */
  reason: string | null;
  /**
   * Why applying was refused or failed (a waiting card can carry one). A code,
   * an i18n key or an English sentence.
   */
  failureReason: string | null;
  dismissed: boolean;
  actions: ApprovalActions;
  /** The wanted value to start a correction from; only with `actions.correct`. */
  wantedValue?: ApprovalValue;
};

export type ApprovalCounts = {
  /** The red badge and the Overview box. */
  waiting: number;
  /** Outdated and failed cards not dismissed yet. */
  outdated: number;
};

/** `GET /api/approvals` */
export type ApprovalList = {
  items: ApprovalCard[];
  /** Send back as `cursor` for the next 20; null at the end. */
  nextCursor: string | null;
  /** First page only (no `cursor`): the tab badges, not filtered. */
  counts?: ApprovalCounts;
  /** First page only: who to offer in the Helper filter. */
  authors?: ApprovalAuthor[];
};

/** `GET /api/approvals/item` */
export type ApprovalItemList = {
  /** All waiting cards for the item; `items` holds at most 100 of them. */
  total: number;
  items: ApprovalCard[];
};
