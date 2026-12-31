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

/** The order things are listed in, except in history. */
export const APPROVAL_KINDS: ApprovalKind[] = [
  'category',
  'brand',
  'price',
  'product',
];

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

export type ApprovalPicture = {
  /**
   * The stored value (a path, a pasted link or a `waiting:` ref), to send back
   * as it is. Never show it.
   */
  key: string;
  /**
   * A small copy to show; null when the file may be gone (decided cards,
   * removed pictures).
   */
  url: string | null;
  /** `url` needs the Bearer token: fetch it as a blob. */
  needsAuth: boolean;
  /**
   * `removed` only in `before`, `added` only in the other lists. `moved`: its
   * place among the pictures both lists have is different.
   */
  change: 'kept' | 'added' | 'removed' | 'moved';
  /** The first of its list: the one the shop shows. */
  main: boolean;
};

/** Every list is in picture order. */
export type ApprovalPictures = {
  before: ApprovalPicture[];
  after: ApprovalPicture[];
  /**
   * Outdated cards with a recorded live value: what is live instead, compared
   * with `before`.
   */
  live?: ApprovalPicture[];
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
  /**
   * The cards this one depends on (suggestion ids), oldest first. A parent may
   * be decided already, or be outside the list it came in.
   */
  parentIds: string[];
  /** Those of them still waiting: they must be approved first. */
  waitsFor: { id: string; kind: ApprovalKind; name: string }[];
  itemName: string;
  /** Ready to use as an image address. */
  pictureUrl: string | null;
  /**
   * The thing the card is about, "kind:id": all changes of one thing share it.
   * A price is under its product, a new one also under the only product that
   * uses it. `name` is shown like `itemName`.
   */
  group: { key: string; name: string; pictureUrl: string | null };
  lines: ApprovalLine[];
  /** Only for a change of pictures; `lines` then only counts them. */
  pictures?: ApprovalPictures;
  warnings: string[];
  /** Approving asks "Are you sure?"; also left out of bulk approval. */
  needsConfirm: boolean;
  /** Red card, approved one by one. */
  isDeletion: boolean;
  /**
   * Waiting cards that rejecting this one would reject too, all levels, each
   * counted once.
   */
  waitingChildren: number;
  /** `id` is null once the user is deleted for good; the name stays. */
  author: Omit<ApprovalAuthor, 'id'> & { id: string | null };
  isMine: boolean;
  createdAt: string;
  expiresAt: string;
  deciderName: string | null;
  decidedAt: string | null;
  /** Why it was rejected. */
  reason: string | null;
  /**
   * Why applying was refused or failed (a waiting card can carry one). A code,
   * an i18n key or an English sentence, never raw error text; on a FAILED card
   * always the key "approvalFailedHalfDone".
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

/*
 * Writes: `POST /api/approvals/approve|reject|dismiss|bulk|own`.
 */

/** `code` of an answer that is not a success. */
export type ApprovalCode =
  /** The request body is not understood. */
  | 'INVALID_REQUEST'
  | 'NOT_FOUND'
  | 'ITEM_NOT_FOUND'
  | 'UNKNOWN_ACTION'
  /** The value is not allowed; `data.reason` says why. */
  | 'REFUSED'
  | 'NOTHING_TO_SUGGEST'
  | 'HELD_BY_OTHER'
  | 'BEING_APPLIED'
  | 'TOO_MANY_WAITING'
  | 'TOO_MANY_AT_ONCE'
  | 'DELETE_WAITING'
  | 'INSIDE_WAITING'
  | 'PARENT_NOT_WAITING'
  | 'PARENT_NOT_APPROVED'
  | 'PARENT_CLOSED'
  /** Someone else decided it first, or it cannot be acted on any more. */
  | 'NOT_WAITING'
  | 'EXPIRED'
  | 'OUTDATED'
  | 'ALREADY_DONE'
  /** Ask "Are you sure?", then send again with `confirmed: true`. */
  | 'CONFIRM_REQUIRED'
  /** Applying was refused, nothing changed; the card keeps `data.reason`. */
  | 'APPLY_REFUSED'
  /** Broke while applying: may be half done, and is not retried. */
  | 'FAILED'
  /**
   * Rejecting takes `data.waitingChildren` more (`data.dependents`); send
   * `withChildren: true`.
   */
  | 'HAS_WAITING_CHILDREN'
  | 'ONE_BY_ONE'
  /** The server broke; reload to see what happened. */
  | 'ERROR';

/**
 * The fixed rejection reasons. A card's `reason` then holds the i18n key; free
 * text is stored as typed (a key is one word, like "approvalReasonNotNeeded").
 */
export const REJECT_PRESETS = {
  WRONG_PRICE: 'approvalReasonWrongPrice',
  WRONG_PRODUCT: 'approvalReasonWrongProduct',
  BAD_TRANSLATION: 'approvalReasonBadTranslation',
  BAD_PICTURE: 'approvalReasonBadPicture',
  NOT_NEEDED: 'approvalReasonNotNeeded',
} as const;

export type RejectPreset = keyof typeof REJECT_PRESETS;

export const REJECT_REASON_MAX = 500;

export type ApproveRequest = { id: string; confirmed?: boolean };

export type RejectRequest = {
  id: string;
  preset?: RejectPreset;
  /** Free text; used instead of `preset` when both are sent. */
  reason?: string;
  withChildren?: boolean;
};

export type DismissRequest = { id: string };

/** `data` of a write answer, a success or not. */
export type ApprovalAnswerData = {
  /** The card as it is now, whenever it exists. */
  card?: ApprovalCard;
  /** A sentence or a code; not sent for FAILED and ERROR. */
  reason?: string;
  /** Who holds the field (HELD_BY_OTHER and the like). */
  heldBy?: string;
  waitingChildren?: number;
  /** HAS_WAITING_CHILDREN: the cards that would go too, parents first. */
  dependents?: ApprovalCard[];
  /** A correction: the cards the new one took the place of. */
  replaced?: string[];
  /** A correction that asked for what was already waiting. */
  unchanged?: boolean;
};

/** `POST /api/approvals/bulk`: at most 20 ids. */
export type BulkRequest = {
  ids: string[];
  action: 'approve' | 'reject';
  /** These three are for `reject` only, as in `RejectRequest`. */
  preset?: RejectPreset;
  reason?: string;
  withChildren?: boolean;
  /**
   * `approve` only: the ids among `ids` whose warning the admin has accepted.
   * Any other deletion or big price jump stays waiting, as ONE_BY_ONE.
   */
  confirmed?: string[];
};

/**
 * One per id, in the order they were decided (not the order sent).
 */
export type ApprovalBulkResult = ApprovalAnswerData & {
  id: string;
  ok: boolean;
  code?: ApprovalCode;
};

export type ApprovalBulkData = { results: ApprovalBulkResult[] };

/**
 * `POST /api/approvals/own`: the author's own waiting card only (anyone else's
 * is NOT_FOUND). `correct` needs `newValue`, shaped like the card's
 * `wantedValue`; the answer's card is the new one, with `replaced`.
 */
export type OwnSuggestionRequest =
  | { id: string; action: 'withdraw' }
  | { id: string; action: 'correct'; newValue: ApprovalValue };
