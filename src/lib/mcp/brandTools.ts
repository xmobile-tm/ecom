import { createBrand, renameBrand } from '@/lib/brandWrites';
import dbClient from '@/lib/dbClient';
import {
  actorOf,
  creates,
  idJson,
  idSchema,
  invocation,
  overwrites,
  refused,
  unchanged,
} from '@/lib/mcp/catalogKit';
import { jsonResult, ToolDefinition } from '@/lib/mcp/toolKit';
import { z } from 'zod';

/**
 * Creating and renaming brands, through `brandWrites` like the admin page.
 * A brand's name is shown as it is in every language, so it is one string.
 */

const brandName = z.string().trim().min(1).max(100);

const createArgs = z.object({ name: brandName }).strict();
const renameArgs = z.object({ brandId: idSchema, name: brandName }).strict();

const nameJson = {
  type: 'string',
  description:
    'The brand name as customers see it in every language, e.g. "Samsung".',
};

export const brandTools: ToolDefinition[] = [
  {
    name: 'create_brand',
    scope: 'catalog.brands.create',
    title: 'Create brand',
    description:
      "Create a brand for products to belong to. It goes last in the shop's brand filter. Check list_brands first so it isn't a duplicate under a slightly different name.",
    inputSchema: {
      type: 'object',
      properties: { name: nameJson },
      required: ['name'],
      additionalProperties: false,
    },
    annotations: creates,
    meta: invocation('Creating the brand…', 'Brand created'),
    parse: (args) => createArgs.parse(args),
    run: async (ctx, { name }: z.infer<typeof createArgs>) => {
      const result = await createBrand(actorOf(ctx), name);
      if (!result.success || result.data == null) refused(result.message);
      return jsonResult('Brand created.', {
        brandId: result.data.id,
        name: result.data.name,
      });
    },
  },
  {
    name: 'rename_brand',
    scope: 'catalog.brands.rename',
    title: 'Rename brand',
    description:
      "Change a brand's name. It changes on every product of that brand; their pages refresh within a minute (a brand with many products may take longer).",
    inputSchema: {
      type: 'object',
      properties: {
        brandId: idJson('The brand id from list_brands.'),
        name: nameJson,
      },
      required: ['brandId', 'name'],
      additionalProperties: false,
    },
    annotations: overwrites,
    meta: invocation('Renaming the brand…', 'Brand renamed'),
    parse: (args) => renameArgs.parse(args),
    run: async (ctx, args: z.infer<typeof renameArgs>) => {
      const brand = await dbClient.brand.findUnique({
        where: { id: args.brandId },
        select: { id: true, name: true },
      });
      if (brand == null) refused('brandNotFound');
      if (brand.name === args.name) {
        return unchanged('the brand already has this name.', {
          brandId: brand.id,
          name: brand.name,
        });
      }
      const result = await renameBrand(
        actorOf(ctx),
        args.brandId,
        args.name,
        ctx.res,
      );
      if (!result.success || result.data == null) refused(result.message);
      return jsonResult(`Brand renamed from "${brand.name}".`, {
        brandId: result.data.id,
        name: result.data.name,
      });
    },
  },
];
