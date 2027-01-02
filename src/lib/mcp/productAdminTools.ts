import crypto from 'crypto';

import { categoryLabel } from '@/lib/categoryActivity';
import dbClient from '@/lib/dbClient';
import {
  activeCategory,
  activeProduct,
  actorOf,
  categoryPaths,
  creates,
  destroys,
  idJson,
  idSchema,
  invocation,
  overwrites,
  productSummary,
  productView,
  readOnly,
  REFUSALS,
  refused,
  unchanged,
} from '@/lib/mcp/catalogKit';
import {
  jsonResult,
  productIdJson,
  productIdSchema,
  ToolDefinition,
  ToolResult,
} from '@/lib/mcp/toolKit';
import { productSearchWhere } from '@/lib/productSearchWhere';
import {
  CATEGORY_NOT_FOUND,
  deleteProduct,
  editProduct,
  PRODUCT_NOT_FOUND,
  restoreProduct,
} from '@/lib/productWrites';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';

/**
 * Product changes beyond the details and prices (those are in
 * `catalogTools.ts`): stock, moving many products at once, and deleting and
 * restoring. Each goes through `productWrites`, like the admin panel's.
 */

const MAX_BULK = 50;

/**
 * Ties a delete to the preview it was confirmed from: if the product was
 * edited in between, the delete is refused and the AI shows the user the
 * product again. Not a secret, only a check that nothing changed.
 */
const confirmCodeOf = (product: { id: string; updatedAt: Date }) =>
  crypto
    .createHash('sha256')
    .update(`${product.id},${product.updatedAt.toISOString()}`)
    .digest('hex')
    .slice(0, 12);

// ---------------------------------------------------------------------------
// Arguments

const stockArgs = z
  .object({ productId: productIdSchema, inStock: z.boolean() })
  .strict();

const bulkMoveArgs = z
  .object({
    productIds: z.array(productIdSchema).min(1).max(MAX_BULK),
    categoryId: idSchema,
  })
  .strict();

const deleteArgs = z
  .object({
    productId: productIdSchema,
    confirmCode: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

const listDeletedArgs = z
  .object({
    query: z.string().trim().min(1).max(200).optional(),
    limit: z.number().int().min(1).max(50).optional(),
  })
  .strict();

const restoreArgs = z
  .object({
    productId: productIdSchema,
    categoryId: idSchema.optional(),
    brandId: idSchema.optional(),
  })
  .strict();

// ---------------------------------------------------------------------------
// Tools

export const productAdminTools: ToolDefinition[] = [
  {
    name: 'set_product_stock',
    scope: 'catalog.products.stock',
    title: 'Set product stock',
    description:
      'Mark a product in stock or out of stock. This sets every price the product owns the same way: marking it in stock puts all of them back in stock. To change one price only, use update_price with isOutOfStock.',
    inputSchema: {
      type: 'object',
      properties: {
        productId: productIdJson,
        inStock: { type: 'boolean' },
      },
      required: ['productId', 'inStock'],
      additionalProperties: false,
    },
    annotations: overwrites,
    meta: invocation('Saving stock…', 'Stock saved'),
    parse: (args) => stockArgs.parse(args),
    run: async (ctx, args: z.infer<typeof stockArgs>) => {
      const product = await activeProduct(args.productId);
      if ((product.outOfStockAt == null) === args.inStock) {
        return unchanged(
          `the product is already ${args.inStock ? 'in stock' : 'out of stock'}.`,
          productView(ctx, product),
        );
      }
      const result = await editProduct(
        actorOf(ctx),
        product.id,
        { isOutOfStock: !args.inStock },
        ctx.res,
      );
      if (!result.success) refused(result.message);
      return jsonResult(
        `${args.inStock ? 'In stock' : 'Out of stock'} now, with all its prices. The product page refreshes within a minute.`,
        await productSummary(ctx, product.id),
      );
    },
  },
  {
    name: 'move_products_to_category',
    scope: 'catalog.products.category',
    title: 'Move products to a category',
    description: `Move up to ${MAX_BULK} products into one category in a single call. Each product is moved on its own: the result says which moved, which were already there and which could not be moved, and why.`,
    inputSchema: {
      type: 'object',
      properties: {
        productIds: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          maxItems: MAX_BULK,
          description: 'Product ids from search_products.',
        },
        categoryId: idJson('The category id from list_categories.'),
      },
      required: ['productIds', 'categoryId'],
      additionalProperties: false,
    },
    annotations: overwrites,
    meta: invocation('Moving products…', 'Products moved'),
    parse: (args) => bulkMoveArgs.parse(args),
    run: async (ctx, args: z.infer<typeof bulkMoveArgs>) => {
      await activeCategory(args.categoryId);
      const ids = [...new Set(args.productIds)];
      const products = await dbClient.product.findMany({
        where: { id: { in: ids }, deletedAt: null },
        select: { id: true, name: true, categoryId: true },
      });
      const byId = new Map(products.map((product) => [product.id, product]));
      const results: {
        productId: string;
        name: string | null;
        result: 'moved' | 'already there' | 'not found' | 'refused';
        reason?: string;
      }[] = [];
      // One at a time: each save is a transaction with its own checks, log
      // entry and page refreshes, and the VM is small.
      // eslint-disable-next-line no-restricted-syntax
      for (const id of ids) {
        const product = byId.get(id);
        if (product == null) {
          results.push({ productId: id, name: null, result: 'not found' });
        } else if (product.categoryId === args.categoryId) {
          results.push({
            productId: id,
            name: categoryLabel(product.name),
            result: 'already there',
          });
        } else {
          // eslint-disable-next-line no-await-in-loop
          const result = await editProduct(
            actorOf(ctx),
            id,
            { categoryId: args.categoryId },
            ctx.res,
          );
          results.push({
            productId: id,
            name: categoryLabel(product.name),
            result: result.success ? 'moved' : 'refused',
            ...(result.success
              ? {}
              : {
                  reason:
                    (result.message != null
                      ? REFUSALS[result.message] ?? result.message
                      : null) ?? 'refused',
                }),
          });
        }
      }
      const path = await categoryPaths([args.categoryId]);
      const count = (kind: string) =>
        results.filter((row) => row.result === kind).length;
      return jsonResult(
        `Moved ${count('moved')} product(s) to ${path(args.categoryId)}; ${count('already there')} already there, ${count('not found')} not found, ${count('refused')} refused.`,
        { category: path(args.categoryId), results },
      );
    },
  },
  {
    name: 'delete_product',
    scope: 'catalog.products.delete',
    title: 'Delete product',
    description:
      "Delete a product: it leaves the shop and every customer's cart. It can be brought back with restore_product, but carts stay emptied. Two steps: called without confirmCode it deletes nothing and returns the product with a confirmCode. Show the user which product it is, and only once they confirm in this chat, call again with the confirmCode.",
    inputSchema: {
      type: 'object',
      properties: {
        productId: productIdJson,
        confirmCode: {
          type: 'string',
          description:
            'From the first call, once the user has confirmed. Omit to get it.',
        },
      },
      required: ['productId'],
      additionalProperties: false,
    },
    annotations: destroys,
    meta: invocation('Deleting the product…', 'Done'),
    parse: (args) => deleteArgs.parse(args),
    run: async (ctx, args: z.infer<typeof deleteArgs>): Promise<ToolResult> => {
      const [product, row, carts, guestCarts] = await Promise.all([
        activeProduct(args.productId),
        dbClient.product.findUnique({
          where: { id: args.productId },
          select: { id: true, updatedAt: true },
        }),
        dbClient.cartItem.count({ where: { productId: args.productId } }),
        dbClient.guestCartItem.count({ where: { productId: args.productId } }),
      ]);
      if (row == null) refused(PRODUCT_NOT_FOUND);
      const preview = {
        ...productView(ctx, product),
        inCarts: carts + guestCarts,
      };
      const code = confirmCodeOf(row);
      if (args.confirmCode == null) {
        return jsonResult(
          `Nothing was deleted yet. Deleting "${preview.name.en ?? product.id}" takes it out of the shop; ${preview.inCarts} customer cart(s) hold it now. Show the user this and ask them to confirm; if they do, call delete_product again with this confirmCode.`,
          { ...preview, confirmCode: code },
        );
      }
      if (args.confirmCode !== code) {
        return {
          ...jsonResult(
            'Nothing was deleted: the product changed since it was shown, or the confirmCode is wrong. Show the user the product again and ask again.',
            { ...preview, confirmCode: code },
          ),
          isError: true,
        };
      }
      const result = await deleteProduct(actorOf(ctx), product.id, ctx.res);
      if (!result.success) refused(result.message);
      return jsonResult(
        'Product deleted. Its page goes away within a minute. restore_product can bring it back.',
        { productId: product.id, deleted: true },
      );
    },
  },
  {
    name: 'list_deleted_products',
    title: 'List deleted products',
    description:
      'Deleted products, most recently deleted first, to find one for restore_product. Includes products the nightly job retired after a year out of stock.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words to search for.' },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          description: 'At most this many results (default 20).',
        },
      },
      additionalProperties: false,
    },
    annotations: readOnly,
    meta: invocation('Finding deleted products…', 'Found products'),
    parse: (args) => listDeletedArgs.parse(args),
    run: async (_ctx, { query, limit }: z.infer<typeof listDeletedArgs>) => {
      const where: Prisma.ProductWhereInput = {
        deletedAt: { not: null },
        ...(query != null ? { AND: productSearchWhere(query) } : {}),
      };
      const products = await dbClient.product.findMany({
        where,
        orderBy: [{ deletedAt: 'desc' }, { id: 'asc' }],
        take: limit ?? 20,
        select: {
          id: true,
          name: true,
          deletedAt: true,
          categoryId: true,
          brand: { select: { name: true } },
        },
      });
      const path = await categoryPaths(products.map((p) => p.categoryId));
      const results = products.map((product) => ({
        productId: product.id,
        name: categoryLabel(product.name),
        brand: product.brand?.name ?? null,
        deletedAt: product.deletedAt?.toISOString() ?? null,
        category: path(product.categoryId),
        categoryDeleted: path(product.categoryId) == null,
      }));
      return jsonResult(
        results.length === 0
          ? 'No deleted products matched.'
          : `${results.length} deleted product(s). One whose category was deleted too needs a categoryId to be restored.`,
        { results },
      );
    },
  },
  {
    name: 'restore_product',
    scope: 'catalog.products.delete',
    title: 'Restore product',
    description:
      'Bring back a deleted product (find it with list_deleted_products). If its category or brand was deleted too, pass an active categoryId or brandId to put it in. A product still out of stock stays out of stock.',
    inputSchema: {
      type: 'object',
      properties: {
        productId: productIdJson,
        categoryId: idJson(
          'A category id from list_categories, when its own category was deleted or should change.',
        ),
        brandId: idJson(
          'A brand id from list_brands, when it has no brand any more.',
        ),
      },
      required: ['productId'],
      additionalProperties: false,
    },
    annotations: creates,
    meta: invocation('Restoring the product…', 'Product restored'),
    parse: (args) => restoreArgs.parse(args),
    run: async (ctx, args: z.infer<typeof restoreArgs>) => {
      const result = await restoreProduct(
        actorOf(ctx),
        args.productId,
        { categoryId: args.categoryId, brandId: args.brandId },
        ctx.res,
      );
      if (!result.success) {
        if (result.message === CATEGORY_NOT_FOUND && args.categoryId == null) {
          refused(
            'Its category was deleted too. Pass categoryId with an active category to put it in (list_categories).',
          );
        }
        if (result.message === 'brandRequired') {
          refused(
            'It has no brand any more. Pass brandId with a brand from list_brands.',
          );
        }
        refused(result.message);
      }
      return jsonResult(
        'Product restored. Its page comes back within a minute.',
        await productSummary(ctx, args.productId),
      );
    },
  },
];
