import type { Revalidatable } from '@/lib/revalidate';
import type { DollarRate, Prisma, Suggestion } from '@prisma/client';

/**
 * What a kind of Helper change (an "action") must tell the engine. The engine
 * (`engine.ts`) knows nothing about products or prices: it stores, locks and
 * decides, and asks the handler for everything else.
 */

export type Json = Prisma.JsonValue;

/**
 * What a suggestion changes. One suggestion per thing and field: each
 * description language, a price's amount, a product's stock are separate.
 * For a new thing, `itemId` is a placeholder id (`placeholders.ts`).
 */
export type SuggestionTarget = {
  itemType: string;
  itemId: string;
  field: string;
};

/** A change somebody wants, before it is stored. */
export type ProposedChange = SuggestionTarget & {
  action: string;
  newValue: unknown;
};

export type SuggestionKeys = {
  /**
   * Only one waiting suggestion may hold each key (enforced by the database).
   * Usually "type:id:field"; add more for changes that are the same thing in
   * practice (a product's stock and its prices' stock), or a name two new
   * things must not share. At least one.
   */
  lockKeys: string[];
  /**
   * The lock keys that are a name: a waiting suggestion for another thing is
   * never replaced by this one, not even the author's own.
   */
  nameKeys?: string[];
  /** The thing and everything containing it, as "type:id". */
  scopeKeys: string[];
  /**
   * For deletions: the "type:id" keys that would disappear. Refused while
   * anything waits under them, and nothing new is accepted under them while
   * the deletion waits.
   */
  deletesKeys?: string[];
};

export type Person = { id: string; name: string };

export type ApplyContext = {
  suggestionId: string;
  /** Who approves; the change is made as them. */
  actor: Person;
  /** Who suggested it; no id once they are deleted for good. */
  author: { id: string | null; name: string };
  /** For the shared write libs' activity log entry. */
  activityMeta: Prisma.InputJsonObject;
  /** The request's `res`, to refresh shop pages. */
  revalidator: Revalidatable;
  /**
   * For a child: the `resultId` of an approved parent. Placeholders in the
   * target and the value are already replaced by the real ids.
   */
  parentResultId: string | null;
};

export type ApplyResult =
  /**
   * `stored`: what the value became (published pictures), kept in its place
   * for the history card.
   */
  | { ok: true; resultId?: string; stored?: Json }
  /** Refused without changing anything; the suggestion stays waiting. */
  | { ok: false; reason: string };

/** Plain words for a card: never ids or raw data. */
export type SuggestionDescription = {
  itemName: string;
  pictureUrl?: string | null;
  lines: {
    label: string;
    locale?: string;
    from: string | null;
    to: string | null;
  }[];
  warnings?: string[];
  /**
   * For a change of pictures: the stored values before and wanted, in order,
   * and those the thing still has (only their files are sure to exist).
   */
  pictures?: { before: string[]; after: string[]; owned: string[] };
};

/** Reads that are the same for every suggestion of one pass over many. */
export type SharedReads = {
  /** Every manat rate; each price still picks its own from them. */
  tmtRates(): Promise<DollarRate[]>;
};

export type ValidateStage = 'suggest' | 'approve';

export type SuggestionHandler = {
  /** Unique, stored on each row, e.g. "price.edit". */
  action: string;

  /**
   * The live value now, in the same shape as the wanted value. `null` is "empty"
   * (also the live value of a thing that is to be created, including a child of
   * a parent that does not exist yet). `undefined` means the thing is gone.
   * Never called for a placeholder `itemId`; the wanted value may still hold
   * placeholders, as may what `keys` and `validate` are given. Without
   * `reads`, everything is read fresh.
   */
  readLive(
    target: SuggestionTarget,
    newValue: Json,
    reads?: SharedReads,
  ): Promise<Json | undefined>;

  keys(target: SuggestionTarget, newValue: Json): Promise<SuggestionKeys>;

  /**
   * A refusal reason, or null when the change is allowed. `alongside` holds
   * the earlier changes of the same Save, not stored yet.
   */
  validate(
    target: SuggestionTarget,
    newValue: Json,
    stage: ValidateStage,
    alongside?: ProposedChange[],
  ): Promise<string | null>;

  /** Defaults to deep equality (object key order ignored). */
  equals?(a: Json, b: Json): boolean;

  /** True for a big price jump or a price near zero: approval must confirm. */
  needsConfirm?(
    liveValue: Json,
    newValue: Json,
    target?: SuggestionTarget,
  ): boolean | Promise<boolean>;

  /**
   * Makes the change with the same code a direct admin change uses. Throwing
   * means "may be half done": the suggestion becomes FAILED and is not retried.
   */
  apply(
    target: SuggestionTarget,
    newValue: Json,
    context: ApplyContext,
  ): Promise<ApplyResult>;

  describe(
    suggestion: Suggestion,
    reads?: SharedReads,
  ): Promise<SuggestionDescription>;
};
