import { categoryLabel } from '@/lib/categoryActivity';
import dbClient from '@/lib/dbClient';
import { rateForPrice, recomputedPriceFields } from '@/lib/dollarRates';
import {
  createPrice,
  deletePrice,
  newPriceColumns,
  priceAssignmentError,
  PriceEdit,
  SALE_PRICE_INVALID,
  updatePrices,
} from '@/lib/priceWrites';
import { CATEGORY_NOT_FOUND } from '@/lib/categoryWrites';
import { PRICE_TAKEN_MESSAGE } from '@/lib/productPriceLinks';
import { PRODUCT_NOT_FOUND } from '@/lib/productWrites';
import { trimName } from '@/lib/trimName';
import {
  derivedDisplayFrom,
  regularPriceOf,
  salePriceOf,
} from '@/pages/lib/priceDisplay';
import { Prices, Prisma, Suggestion } from '@prisma/client';

import { isPlaceholder } from '../placeholders';
import { readTmtRates } from '../sharedReads';
import type {
  Json,
  ProposedChange,
  SharedReads,
  SuggestionDescription,
  SuggestionHandler,
  SuggestionTarget,
} from '../types';
import {
  APPROVAL,
  categoryScopeKeys,
  creationValues,
  fieldLock,
  isBigChange,
  isNearZero,
  PRICE_CREATE,
  PRICE_DELETE,
  PRICE_EDIT,
  PriceCreateValue,
  priceOwnerLock,
  priceStockLock,
  productScopeKeys,
  sameText,
  textOrNull,
  waitingThing,
} from './common';

const PRICE_GONE = 'Price not found';

const AMOUNT_KEYS = ['price', 'priceInTmt', 'displayPriceTmt'] as const;
type AmountKey = (typeof AMOUNT_KEYS)[number];
type Amount = Partial<Record<AmountKey, string | null>>;
/** A figure the suggestion leaves alone, watched for a hand edit. */
type Untouched = Partial<
  Record<AmountKey, { value: string | null; followsRate: boolean }>
>;
/** An amount's live value as a waiting card remembers it. */
type LiveAmount = Amount & { untouched?: Untouched };

const AMOUNT_LABELS: Record<AmountKey, string> = {
  price: APPROVAL.priceUsd,
  priceInTmt: APPROVAL.priceTmt,
  displayPriceTmt: APPROVAL.shownPrice,
};

const findPrice = (id: string) => dbClient.prices.findUnique({ where: { id } });

/** "100" and "100.00" are the same price. */
const sameAmount = (a: unknown, b: unknown): boolean =>
  sameText(a, b) ||
  (textOrNull(a) != null && textOrNull(b) != null && Number(a) === Number(b));

/** What the dollar amount comes to at the price's current rate, as MCP does. */
async function manatFor(row: Prices, usd: string, tmtRates = readTmtRates) {
  const rate = rateForPrice(row, await tmtRates());
  return rate ? recomputedPriceFields(usd, rate.rate) : null;
}

/**
 * The amounts `asked` does not name. A manat figure that is just what the
 * dollars give at today's rate was not typed by anyone: a rate change writes
 * exactly that.
 */
async function untouchedAmounts(
  row: Prices,
  asked: string[],
  tmtRates = readTmtRates,
): Promise<Untouched> {
  const rate = rateForPrice(row, await tmtRates())?.rate;
  const usd = Number(row.price);
  const fromRate = rate ? recomputedPriceFields(row.price, rate) : null;
  const follows: Record<AmountKey, boolean> = {
    price: false,
    // The dialog keeps two decimals; a recompute rounds up to whole manat.
    priceInTmt:
      fromRate != null &&
      [fromRate.priceInTmt, (usd * rate!).toFixed(2)].some((figure) =>
        sameAmount(row.priceInTmt, figure),
      ),
    displayPriceTmt:
      row.displayPriceTmt == null ||
      [derivedDisplayFrom(row.priceInTmt), fromRate?.displayPriceTmt].some(
        (figure) => sameAmount(row.displayPriceTmt, figure),
      ),
  };
  return Object.fromEntries(
    AMOUNT_KEYS.filter((key) => !asked.includes(key)).map((key) => [
      key,
      { value: row[key] ?? null, followsRate: follows[key] },
    ]),
  );
}

/** Whether one of them was typed anew since `before` was read. */
const handEdited = (live?: Untouched, before?: Untouched): boolean =>
  AMOUNT_KEYS.some((key) => {
    const now = live?.[key];
    const then = before?.[key];
    return (
      now != null &&
      then != null &&
      !now.followsRate &&
      !sameAmount(now.value, then.value)
    );
  });

/** What a delete would take away. Manat figures move with the rate alone. */
const contentsOf = (row: Prices) => ({
  name: row.name,
  price: row.price,
  salePriceTmt: row.salePriceTmt,
  isOutOfStock: row.outOfStockAt != null,
  productId: row.productId,
  categoryId: row.categoryId,
});

/** The price, its product and both their categories. */
async function priceScopeKeys(
  row: Prices,
  newProductId?: string | null,
): Promise<string[]> {
  return [
    `price:${row.id}`,
    ...(await productScopeKeys([row.productId, newProductId])),
    ...(await categoryScopeKeys([row.categoryId])),
  ];
}

async function amountError(row: Prices, value: Json): Promise<string | null> {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return 'invalidPrice';
  }
  const entries = Object.entries(value);
  const valid =
    entries.length > 0 &&
    entries.every(
      ([key, amount]) =>
        AMOUNT_KEYS.includes(key as AmountKey) &&
        (key === 'displayPriceTmt' && amount === null
          ? true
          : typeof amount === 'string' &&
            amount.trim() !== '' &&
            Number.isFinite(Number(amount)) &&
            Number(amount) >= 0),
    );
  if (!valid) return 'invalidPrice';
  const { price, priceInTmt } = value as Amount;
  if (price != null && priceInTmt == null && !(await manatFor(row, price))) {
    return 'priceBulkErrorNoRate';
  }
  return null;
}

/** The pair `updatePrices` gets for one approved field. */
async function editFor(
  row: Prices,
  field: string,
  value: Json,
  tmtRates = readTmtRates,
): Promise<PriceEdit> {
  if (field !== 'amount') return { id: row.id, [field]: value };
  const amount = value as Amount;
  const manat =
    amount.price != null
      ? await manatFor(row, amount.price, tmtRates)
      : undefined;
  // Figures the Helper typed outrank the ones the rate gives.
  return { id: row.id, ...manat, ...amount } as PriceEdit;
}

/**
 * The row as an amount sent in the same Save will leave it: a sale typed with a
 * new price is checked against that price, as a direct save does.
 */
async function rowAfter(
  row: Prices,
  alongside: ProposedChange[],
): Promise<Prices> {
  const amount = alongside.find(
    (change) =>
      change.action === PRICE_EDIT &&
      change.itemId === row.id &&
      change.field === 'amount',
  )?.newValue as Json | undefined;
  if (amount === undefined || (await amountError(row, amount)) != null) {
    return row;
  }
  return { ...row, ...(await editFor(row, 'amount', amount)) } as Prices;
}

async function editError(
  field: string,
  row: Prices,
  value: Json,
  alongside: ProposedChange[],
): Promise<string | null> {
  switch (field) {
    case 'amount':
      return amountError(row, value);
    case 'name':
      return textOrNull(value) == null ? 'emptyField' : null;
    case 'salePriceTmt': {
      if (value === null) return null;
      return typeof value === 'string' &&
        salePriceOf({
          ...(await rowAfter(row, alongside)),
          salePriceTmt: value,
        }) != null
        ? null
        : SALE_PRICE_INVALID;
    }
    case 'isOutOfStock':
      return typeof value === 'boolean' ? null : 'emptyField';
    case 'productId': {
      if (value === null) return null;
      // Corrections send raw JSON: String(['id']) would pass as an id.
      if (typeof value !== 'string') return PRODUCT_NOT_FOUND;
      // Live, or the author's own that still waits to be made.
      const product = isPlaceholder(value)
        ? await waitingThing(value, 'product')
        : await dbClient.product.findFirst({
            where: { id: value, deletedAt: null },
            select: { id: true },
          });
      if (!product) return PRODUCT_NOT_FOUND;
      return priceAssignmentError(row, value);
    }
    default:
      // categoryId, dollarRateId and markChecked are view only for Helpers.
      return 'Unknown field';
  }
}

const productName = async (id: string | null | undefined) => {
  if (id == null) return APPROVAL.none;
  const product = await dbClient.product.findUnique({
    where: { id },
    select: { name: true },
  });
  return product ? categoryLabel(product.name) : APPROVAL.gone;
};

/** A category's or product's name, live or still waiting. */
async function thingName(
  type: 'category' | 'product',
  id: string,
): Promise<string> {
  if (isPlaceholder(id)) {
    const value = (await creationValues([id])).get(id);
    const { name } = (value ?? {}) as { name?: string };
    return categoryLabel(name) || APPROVAL.gone;
  }
  if (type === 'product') return productName(id);
  const category = await dbClient.category.findUnique({
    where: { id },
    select: { name: true },
  });
  return category ? categoryLabel(category.name) : APPROVAL.gone;
}

/**
 * Whether the shop's price jumps or ends up near zero. The edited figures
 * alone miss some: a first shown price, or a rate that moved in the meantime.
 */
function shownJump(row: Prices, edit: PriceEdit) {
  const after = regularPriceOf({
    priceInTmt: edit.priceInTmt ?? row.priceInTmt,
    displayPriceTmt:
      edit.displayPriceTmt !== undefined
        ? edit.displayPriceTmt
        : row.displayPriceTmt,
  });
  return {
    big: isBigChange(regularPriceOf(row), after),
    nearZero: isNearZero(after),
  };
}

async function amountLines(
  suggestion: Suggestion,
  row: Prices | null,
  reads?: SharedReads,
): Promise<{ lines: SuggestionDescription['lines']; warnings: string[] }> {
  const before = suggestion.oldValue as Amount;
  const after = suggestion.newValue as Amount;
  const lines = Object.entries(after).map(([key, amount]) => ({
    label: AMOUNT_LABELS[key as AmountKey],
    from: before[key as AmountKey] ?? APPROVAL.none,
    to: amount ?? APPROVAL.none,
  }));
  const changes = Object.entries(after) as [AmountKey, string | null][];
  let big = changes.some(([key, amount]) => isBigChange(before[key], amount));
  let nearZero = changes.some(([, amount]) => isNearZero(amount));
  let saleStops = false;
  // Only while waiting: later the row no longer shows what it was.
  if (row && suggestion.status === 'WAITING') {
    const edit = await editFor(row, 'amount', after, reads?.tmtRates);
    if (after.price != null && after.priceInTmt == null && edit.priceInTmt) {
      lines.push({
        label: APPROVAL.priceTmt,
        from: row.priceInTmt,
        to: edit.priceInTmt,
      });
    }
    const next = {
      priceInTmt: edit.priceInTmt ?? row.priceInTmt,
      displayPriceTmt:
        edit.displayPriceTmt !== undefined
          ? edit.displayPriceTmt
          : row.displayPriceTmt,
      salePriceTmt: row.salePriceTmt,
    };
    saleStops = salePriceOf(row) != null && salePriceOf(next) == null;
    const shown = shownJump(row, edit);
    big ||= shown.big;
    nearZero ||= shown.nearZero;
  }
  if (row && suggestion.status === 'OUTDATED') {
    // Otherwise a hand-edited manat reads as "was 10, now 10" in dollars.
    // Read from the live value alone, so both passes of the card agree.
    const now = (suggestion.liveValue as LiveAmount | null)?.untouched ?? {};
    const then = (suggestion.oldValue as LiveAmount).untouched ?? {};
    const wanted: Amount | null =
      after.price != null
        ? await manatFor(row, after.price, reads?.tmtRates)
        : null;
    AMOUNT_KEYS.filter((key) => now[key]?.followsRate === false).forEach(
      (key) => {
        const from = then[key]?.value ?? APPROVAL.none;
        lines.push({
          label: AMOUNT_LABELS[key],
          from,
          to: wanted?.[key] ?? from,
        });
      },
    );
  }
  const warnings = [
    ...(big ? [APPROVAL.bigChange] : []),
    ...(nearZero ? [APPROVAL.nearZero] : []),
    ...(saleStops ? [APPROVAL.saleStops] : []),
  ];
  return { lines, warnings };
}

const EDIT_LABELS: Record<string, string> = {
  name: APPROVAL.name,
  salePriceTmt: APPROVAL.salePrice,
  isOutOfStock: APPROVAL.stock,
  productId: APPROVAL.product,
};

async function describePrice(
  suggestion: Suggestion,
  reads?: SharedReads,
): Promise<SuggestionDescription> {
  const row = await findPrice(suggestion.itemId);
  const { field, oldValue, newValue } = suggestion;
  // A deleted price is only remembered by the delete's own snapshot.
  const snapshot =
    field === 'delete' ? (oldValue as ReturnType<typeof contentsOf>) : null;
  const productId =
    row?.productId ??
    snapshot?.productId ??
    (field === 'productId' ? (oldValue as string | null) : null);
  const product =
    productId != null
      ? await dbClient.product.findUnique({
          where: { id: productId },
          select: { imgUrls: true },
        })
      : null;
  const head = {
    itemName: row?.name ?? snapshot?.name ?? APPROVAL.gone,
    pictureUrl: product?.imgUrls[0] ?? null,
  };

  if (snapshot) {
    const gone = (label: string, from: string) => ({
      label,
      from,
      to: null as string | null,
    });
    return {
      ...head,
      lines: [
        gone(APPROVAL.name, snapshot.name),
        gone(APPROVAL.priceUsd, snapshot.price),
        ...(snapshot.salePriceTmt != null
          ? [gone(APPROVAL.salePrice, snapshot.salePriceTmt)]
          : []),
        ...(snapshot.productId != null
          ? [gone(APPROVAL.product, await productName(snapshot.productId))]
          : []),
      ],
      warnings: [APPROVAL.deletes],
    };
  }

  if (field === 'amount') {
    return { ...head, ...(await amountLines(suggestion, row, reads)) };
  }

  const format = async (value: Json) => {
    if (field === 'productId') {
      return value == null
        ? APPROVAL.none
        : thingName('product', value as string);
    }
    if (field === 'isOutOfStock') {
      return value ? APPROVAL.outOfStock : APPROVAL.inStock;
    }
    return textOrNull(value) ?? APPROVAL.none;
  };
  const warnings: string[] = [];
  if (field === 'salePriceTmt' && row) {
    const regular = regularPriceOf(row);
    if (isBigChange(oldValue ?? regular, newValue ?? regular)) {
      warnings.push(APPROVAL.bigChange);
    }
    if (isNearZero(newValue)) warnings.push(APPROVAL.nearZero);
  }
  return {
    ...head,
    lines: [
      {
        label: EDIT_LABELS[field],
        from: await format(oldValue),
        to: await format(newValue),
      },
    ],
    warnings,
  };
}

const priceEdit: SuggestionHandler = {
  action: PRICE_EDIT,

  async readLive(target, newValue, reads) {
    const row = await findPrice(target.itemId);
    if (!row) return undefined;
    switch (target.field) {
      case 'amount': {
        // Only the edited figures, so a rate change alone never outdates it.
        const asked = Object.keys((newValue ?? {}) as Amount);
        return {
          ...Object.fromEntries(
            asked.map((key) => [key, row[key as AmountKey] ?? null]),
          ),
          // Looked at by `equals` only: the others, for a hand edit.
          untouched: await untouchedAmounts(row, asked, reads?.tmtRates),
        };
      }
      case 'name':
        return row.name;
      case 'salePriceTmt':
        return row.salePriceTmt;
      case 'isOutOfStock':
        return row.outOfStockAt != null;
      case 'productId':
        return row.productId;
      default:
        // Not suggestable: `validate` refuses it.
        return null;
    }
  },

  async keys(target, newValue) {
    const row = (await findPrice(target.itemId))!;
    const lockKeys = [fieldLock(target)];
    if (target.field === 'isOutOfStock') lockKeys.push(priceStockLock(row.id));
    if (target.field === 'productId') lockKeys.push(priceOwnerLock(row.id));
    return {
      lockKeys,
      scopeKeys: await priceScopeKeys(
        row,
        target.field === 'productId' ? (newValue as string | null) : null,
      ),
    };
  },

  async validate(target, newValue, _stage, alongside = []) {
    if (target.itemType !== 'price') return 'Unknown field';
    const row = await findPrice(target.itemId);
    return row ? editError(target.field, row, newValue, alongside) : PRICE_GONE;
  },

  equals(a, b) {
    if (typeof a === 'boolean' || typeof b === 'boolean') return a === b;
    // A correction can send any JSON, so the two sides may differ in kind.
    const isObject = (value: Json) =>
      value !== null && typeof value === 'object';
    if (isObject(a) || isObject(b)) {
      if (!isObject(a) || !isObject(b)) return false;
      const left = a as LiveAmount;
      const right = b as LiveAmount;
      // `a` is the live side; a suggested value carries none to compare.
      if (handEdited(left.untouched, right.untouched)) return false;
      return AMOUNT_KEYS.every(
        (key) =>
          key in left === key in right && sameAmount(left[key], right[key]),
      );
    }
    // Names are text: "12" and "12.0" are different names.
    return sameText(a, b);
  },

  async needsConfirm(live, newValue, target?: SuggestionTarget) {
    if (target?.field === 'amount') {
      const before = live as Amount;
      const typed = Object.entries(newValue as Amount).some(
        ([key, amount]) =>
          isNearZero(amount) || isBigChange(before[key as AmountKey], amount),
      );
      if (typed) return true;
      const row = (await findPrice(target.itemId))!;
      const shown = shownJump(row, await editFor(row, 'amount', newValue));
      return shown.big || shown.nearZero;
    }
    if (target?.field === 'salePriceTmt') {
      // Starting or ending a sale moves the price from or to the regular one.
      const row = (await findPrice(target.itemId))!;
      const regular = regularPriceOf(row);
      return (
        isNearZero(newValue) ||
        isBigChange(live ?? regular, newValue ?? regular)
      );
    }
    return false;
  },

  async apply(target, newValue, context) {
    const row = await findPrice(target.itemId);
    if (!row) return { ok: false, reason: PRICE_GONE };
    const { status, body } = await updatePrices(
      context.actor.id,
      [await editFor(row, target.field, newValue)],
      context.revalidator,
      context.activityMeta,
    );
    return status === 200
      ? { ok: true, resultId: row.id }
      : { ok: false, reason: body.message ?? 'Failed to save' };
  },

  describe: describePrice,
};

const priceDelete: SuggestionHandler = {
  action: PRICE_DELETE,

  // A price already gone reads as what was asked for: "Already done".
  async readLive(target) {
    const row = await findPrice(target.itemId);
    return row ? contentsOf(row) : true;
  },

  async keys(target) {
    const row = (await findPrice(target.itemId))!;
    return {
      lockKeys: [fieldLock(target)],
      scopeKeys: await priceScopeKeys(row),
      deletesKeys: [`price:${row.id}`],
    };
  },

  async validate(target, newValue) {
    if (
      target.itemType !== 'price' ||
      target.field !== 'delete' ||
      newValue !== true
    ) {
      return 'Unknown field';
    }
    return (await findPrice(target.itemId)) ? null : PRICE_GONE;
  },

  async apply(target, _newValue, context) {
    try {
      const { status, body } = await deletePrice(
        context.actor.id,
        target.itemId,
        context.revalidator,
        context.activityMeta,
      );
      return status === 200
        ? { ok: true }
        : { ok: false, reason: body.message ?? 'Failed to delete' };
    } catch (error) {
      // Deleted by someone else since it was read.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        return { ok: true };
      }
      throw error;
    }
  },

  describe: describePrice,
};

/** Doubles as the i18n key the admin page shows. */
const PRICE_EXISTS = 'priceExists';
const INVALID_PRICE = 'invalidPrice';
const NO_RATE = 'priceBulkErrorNoRate';

const isFigure = (value: unknown): boolean =>
  typeof value === 'string' &&
  value.trim() !== '' &&
  Number.isFinite(Number(value)) &&
  Number(value) >= 0;

const isText = (value: unknown): boolean => typeof value === 'string';

const orNull =
  (is: (value: unknown) => boolean) =>
  (value: unknown): boolean =>
    value === null || is(value);

/** A correction sends raw JSON, so every key is checked. */
const CREATE_SHAPE: Record<
  keyof PriceCreateValue,
  (value: unknown) => boolean
> = {
  name: isText,
  price: isFigure,
  priceInTmt: orNull(isFigure),
  displayPriceTmt: orNull(isFigure),
  salePriceTmt: orNull(isText),
  categoryId: orNull(isText),
  productId: orNull(isText),
  dollarRateId: orNull(Number.isInteger),
  isOutOfStock: (value) => value === undefined || typeof value === 'boolean',
};

const hasCreateShape = (value: unknown): value is PriceCreateValue =>
  value != null &&
  typeof value === 'object' &&
  Object.keys(value).every((key) => key in CREATE_SHAPE) &&
  Object.entries(CREATE_SHAPE).every(([key, is]) =>
    is((value as Record<string, unknown>)[key]),
  );

/**
 * What `createPrice` would be given today: manat left open is worked out at the
 * rate in force now. Null when there is no rate to do it with.
 */
export async function newPriceBody(
  value: PriceCreateValue,
  tmtRates = readTmtRates,
) {
  let { priceInTmt } = value;
  if (priceInTmt == null) {
    const rate = rateForPrice(value, await tmtRates());
    priceInTmt = rate
      ? recomputedPriceFields(value.price, rate.rate)?.priceInTmt ?? null
      : null;
  }
  return priceInTmt == null ? null : { ...value, priceInTmt };
}

/** The add-price dialog's rule: names equal once trimmed. */
async function priceNameTaken(name: string): Promise<boolean> {
  const wanted = trimName(name);
  const rows = await dbClient.prices.findMany({
    where: { name: { contains: wanted } },
    select: { name: true },
  });
  return rows.some((row) => trimName(row.name) === wanted);
}

const findRate = (id: number) =>
  dbClient.dollarRate.findUnique({ where: { id }, select: { id: true } });

/**
 * Whether another waiting change already gives this new price to a product
 * other than `productId`.
 */
async function claimedElsewhere(
  priceId: string,
  productId: string,
): Promise<boolean> {
  const lock = await dbClient.suggestionLock.findUnique({
    where: { key: priceOwnerLock(priceId) },
    select: { suggestion: { select: { itemId: true } } },
  });
  return lock != null && lock.suggestion.itemId !== productId;
}

async function newPriceError(
  priceId: string,
  value: PriceCreateValue,
  stage: 'suggest' | 'approve',
  alongside: ProposedChange[],
): Promise<string | null> {
  const body = await newPriceBody(value);
  if (body == null) return NO_RATE;
  const checked = newPriceColumns(body);
  if (checked.ok === false) return checked.error;
  if (await priceNameTaken(checked.columns.name)) return PRICE_EXISTS;

  const { categoryId, productId, dollarRateId } = value;
  // Live, or the author's own that still waits to be made.
  if (categoryId != null) {
    const found = isPlaceholder(categoryId)
      ? await waitingThing(categoryId, 'category', alongside)
      : await dbClient.category.findFirst({
          where: { id: categoryId, deletedAt: null },
          select: { id: true },
        });
    if (!found) return CATEGORY_NOT_FOUND;
  }
  if (productId != null) {
    const found = isPlaceholder(productId)
      ? await waitingThing(productId, 'product', alongside)
      : await dbClient.product.findFirst({
          where: { id: productId, deletedAt: null },
          select: { id: true },
        });
    if (!found) return PRODUCT_NOT_FOUND;
    if (await claimedElsewhere(priceId, productId)) return PRICE_TAKEN_MESSAGE;
  }
  // A rate deleted while the card waited leaves the default, as for live rows.
  if (stage === 'suggest' && dollarRateId != null) {
    if (!(await findRate(dollarRateId))) return 'Dollar rate not found';
  }
  return null;
}

async function describeNewPrice(
  suggestion: Suggestion,
  reads?: SharedReads,
): Promise<SuggestionDescription> {
  const value = suggestion.newValue as PriceCreateValue;
  const { categoryId, productId, salePriceTmt: sale } = value;
  // Only while waiting does today's rate say what it will come to.
  const body =
    suggestion.status === 'WAITING'
      ? await newPriceBody(value, reads?.tmtRates)
      : value;
  const tmt = body?.priceInTmt ?? null;
  const shown =
    value.displayPriceTmt ?? (tmt == null ? null : derivedDisplayFrom(tmt));
  const line = (label: string, to: string | null) =>
    to == null ? [] : [{ label, from: null as string | null, to }];
  const product =
    productId == null || isPlaceholder(productId)
      ? null
      : await dbClient.product.findUnique({
          where: { id: productId },
          select: { imgUrls: true },
        });
  const regular = shown ?? tmt;
  const warnings = [
    ...(sale != null && regular != null && isBigChange(regular, sale)
      ? [APPROVAL.bigChange]
      : []),
    ...([value.price, tmt, shown, sale].some(isNearZero)
      ? [APPROVAL.nearZero]
      : []),
  ];
  return {
    itemName: value.name,
    pictureUrl: product?.imgUrls[0] ?? null,
    lines: [
      ...line(APPROVAL.name, value.name),
      ...line(APPROVAL.priceUsd, value.price),
      ...line(APPROVAL.priceTmt, tmt),
      ...line(APPROVAL.shownPrice, shown),
      ...line(APPROVAL.salePrice, sale),
      ...line(
        APPROVAL.category,
        categoryId == null ? null : await thingName('category', categoryId),
      ),
      ...line(
        APPROVAL.product,
        productId == null ? null : await thingName('product', productId),
      ),
      ...line(APPROVAL.stock, value.isOutOfStock ? APPROVAL.outOfStock : null),
    ],
    warnings,
  };
}

const priceCreate: SuggestionHandler = {
  action: PRICE_CREATE,

  // Never asked for a placeholder; nothing to compare with.
  async readLive() {
    return null;
  },

  async keys(target, newValue) {
    const { name, categoryId, productId } = newValue as PriceCreateValue;
    const nameKey = `price-name:${trimName(name)}`;
    return {
      lockKeys: [fieldLock(target), nameKey],
      nameKeys: [nameKey],
      scopeKeys: [
        `price:${target.itemId}`,
        ...(await productScopeKeys([productId])),
        ...(await categoryScopeKeys([categoryId])),
      ],
    };
  },

  async validate(target, newValue, stage, alongside = []) {
    if (target.itemType !== 'price') return 'Unknown field';
    return hasCreateShape(newValue)
      ? newPriceError(target.itemId, newValue, stage, alongside)
      : INVALID_PRICE;
  },

  // A new price has no earlier figure to jump from; only its sale does.
  async needsConfirm(_live, newValue) {
    const body = await newPriceBody(newValue as PriceCreateValue);
    const checked = body && newPriceColumns(body);
    if (!checked || checked.ok === false) return false;
    const { price, priceInTmt, salePriceTmt: sale } = checked.columns;
    const regular = regularPriceOf(checked.columns);
    return (
      [price, priceInTmt, regular, sale].some(isNearZero) ||
      (sale != null && isBigChange(regular, sale))
    );
  },

  async apply(_target, newValue, context) {
    const body = await newPriceBody(newValue as PriceCreateValue);
    if (body == null) return { ok: false, reason: NO_RATE };
    const rate =
      body.dollarRateId == null ? null : await findRate(body.dollarRateId);
    const result = await createPrice(
      context.actor.id,
      { ...body, dollarRateId: rate?.id ?? null },
      context.revalidator,
      context.activityMeta,
      { outOfStock: body.isOutOfStock },
    );
    return result.status === 200
      ? { ok: true, resultId: (result.body.data as Prices).id }
      : { ok: false, reason: result.body.message ?? 'Failed to save' };
  },

  describe: describeNewPrice,
};

export const priceHandlers: SuggestionHandler[] = [
  priceCreate,
  priceEdit,
  priceDelete,
];
