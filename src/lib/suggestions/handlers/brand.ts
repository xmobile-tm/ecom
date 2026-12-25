import {
  BRAND_EXISTS,
  BRAND_NAME_REQUIRED,
  BRAND_NOT_FOUND,
  brandNameTaken,
  renameBrand,
} from '@/lib/brandWrites';
import dbClient from '@/lib/dbClient';
import { trimName } from '@/lib/trimName';

import type { SuggestionHandler } from '../types';
import {
  APPROVAL,
  BRAND_RENAME,
  fieldLock,
  sameText,
  textOrNull,
} from './common';

const findBrand = (id: string) =>
  dbClient.brand.findUnique({ where: { id }, select: { name: true } });

const brandRename: SuggestionHandler = {
  action: BRAND_RENAME,

  async readLive(target) {
    return (await findBrand(target.itemId))?.name;
  },

  async keys(target, newValue) {
    const nameKey = `brand-name:${trimName(String(newValue)).toLowerCase()}`;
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

export const brandHandlers: SuggestionHandler[] = [brandRename];
