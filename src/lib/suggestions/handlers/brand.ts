import {
  BRAND_EXISTS,
  BRAND_NAME_REQUIRED,
  BRAND_NOT_FOUND,
  brandNameTaken,
  createBrand,
  newBrandRefusal,
  renameBrand,
} from '@/lib/brandWrites';
import dbClient from '@/lib/dbClient';
import { trimName } from '@/lib/trimName';

import type { SuggestionHandler } from '../types';
import {
  APPROVAL,
  BRAND_CREATE,
  BRAND_RENAME,
  BrandCreateValue,
  fieldLock,
  sameText,
  textOrNull,
} from './common';

const findBrand = (id: string) =>
  dbClient.brand.findUnique({ where: { id }, select: { name: true } });

/** The lock two brands of one name, new or renamed, would both need. */
const brandNameKey = (name: string) =>
  `brand-name:${trimName(name).toLowerCase()}`;

const brandCreate: SuggestionHandler = {
  action: BRAND_CREATE,

  // Never asked for a placeholder; nothing to compare with.
  async readLive() {
    return null;
  },

  async keys(target, newValue) {
    const nameKey = brandNameKey((newValue as BrandCreateValue).name);
    return {
      lockKeys: [fieldLock(target), nameKey],
      nameKeys: [nameKey],
      scopeKeys: [`brand:${target.itemId}`],
    };
  },

  async validate(target, newValue) {
    const value = newValue as BrandCreateValue | null;
    if (target.itemType !== 'brand' || typeof value?.name !== 'string') {
      return 'Unknown field';
    }
    return newBrandRefusal(value.name);
  },

  async apply(_target, newValue, context) {
    const result = await createBrand(
      { userId: context.actor.id, activityMeta: context.activityMeta },
      (newValue as BrandCreateValue).name,
    );
    return result.success
      ? { ok: true, resultId: result.data!.id }
      : { ok: false, reason: result.message ?? 'Failed to save' };
  },

  async describe(row) {
    const { name } = row.newValue as BrandCreateValue;
    return {
      itemName: name,
      lines: [{ label: APPROVAL.name, from: null, to: name }],
    };
  },
};

const brandRename: SuggestionHandler = {
  action: BRAND_RENAME,

  async readLive(target) {
    return (await findBrand(target.itemId))?.name;
  },

  async keys(target, newValue) {
    const nameKey = brandNameKey(String(newValue));
    return {
      lockKeys: [fieldLock(target), nameKey],
      nameKeys: [nameKey],
      scopeKeys: [`brand:${target.itemId}`],
    };
  },

  async validate(target, newValue) {
    if (target.itemType !== 'brand' || target.field !== 'name') {
      return 'Unknown field';
    }
    if (textOrNull(newValue) == null) return BRAND_NAME_REQUIRED;
    const brand = await findBrand(target.itemId);
    if (!brand) return BRAND_NOT_FOUND;
    const name = trimName(String(newValue));
    return brand.name !== name && (await brandNameTaken(name, target.itemId))
      ? BRAND_EXISTS
      : null;
  },

  equals: sameText,

  async apply(target, newValue, context) {
    const result = await renameBrand(
      { userId: context.actor.id, activityMeta: context.activityMeta },
      target.itemId,
      String(newValue),
      context.revalidator,
    );
    return result.success
      ? { ok: true, resultId: target.itemId }
      : { ok: false, reason: result.message ?? 'Failed to save' };
  },

  async describe(row) {
    const brand = await findBrand(row.itemId);
    return {
      itemName: brand?.name ?? APPROVAL.gone,
      lines: [
        {
          label: APPROVAL.name,
          from: textOrNull(row.oldValue) ?? APPROVAL.none,
          to: textOrNull(row.newValue) ?? APPROVAL.none,
        },
      ],
    };
  },
};

export const brandHandlers: SuggestionHandler[] = [brandCreate, brandRename];
