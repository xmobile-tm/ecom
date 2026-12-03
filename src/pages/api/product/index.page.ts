import { AnalyticsRequest, trackSearch } from '@/lib/analytics/server';
import dbClient from '@/lib/dbClient';
import { syncBrandProductCount } from '@/lib/brandProductCount';
import { byListingRank, inStockFirst } from '@/lib/prismaActiveScope';
import { recordProductDeleted } from '@/lib/productActivity';
import {
  applyImageOrder,
  fileToken,
  parseImageOrder,
} from '@/lib/productImageOrder';
import { createCompressedImg } from '@/lib/productImages';
import {
  createProduct as createProductRecord,
  editProduct,
  ProductEdit,
  ProductWriteResult,
} from '@/lib/productWrites';
import { revalidateInBackground } from '@/lib/revalidate';
import { getOnSaleProducts, withSale } from '@/lib/saleProducts';
import { productRevalidationPaths } from '@/lib/revalidateTargets';
import { getPrice } from '@/pages/api/prices/index.page';
import {
  buildProductWhere,
  ProductFilterQuery,
  ProductWhereOptions,
} from '@/pages/api/product/productWhere';
import addCors from '@/pages/api/utils/addCors';
import {
  hasStaffBearer,
  requireStaffBearerAuth,
} from '@/pages/api/utils/staffAuth';
import {
  PRODUCTS_PER_PAGE,
  SORT_OPTIONS,
  localeOptions,
} from '@/pages/lib/constants';
import { ExtendedProduct, ResponseApi, SortOption } from '@/pages/lib/types';
import { displayPriceOf, displayPriceOrNull } from '@/pages/lib/priceDisplay';
import {
  sanitizeProductLocale,
  sanitizeProductsLocale,
} from '@/pages/lib/utils';
import { Prisma } from '@prisma/client';
import multiparty from 'multiparty';
import { NextApiRequest, NextApiResponse } from 'next';

export const config = {
  api: {
    bodyParser: false,
  },
};

const filepath = 'src/pages/api/product/index.page.ts';
const productsPerPage = PRODUCTS_PER_PAGE;

// The create/edit logic is in `@/lib/productWrites`, shared with the MCP
// tools. `deriveVariantColumns` stays importable from here for the bulk route.
export { deriveVariantColumns } from '@/lib/productWrites';

// Kept images, then pasted URLs, then uploads, rearranged by the admin's
// `imageOrder`. Uploads arrive as `imageUrl<N>` fields; the client refers to
// them as `file:<N>` since it can't know where they land on disk.
function orderedImgUrls(
  keptImgUrls: string[],
  fields: Record<string, string[]>,
  files: Record<string, { path: string }[]>,
): string[] {
  const pastedUrls: string[] = fields.imageUrls
    ? JSON.parse(fields.imageUrls[0])
    : [];
  return applyImageOrder(
    [
      ...[...keptImgUrls, ...pastedUrls].map((imgPath) => ({
        token: imgPath,
        path: imgPath,
      })),
      ...Object.keys(files).map((key) => ({
        token: fileToken(Number(key.slice('imageUrl'.length))),
        path: files[key][0].path,
      })),
    ],
    parseImageOrder(fields.imageOrder?.[0]),
  );
}

async function createProduct(
  req: NextApiRequest,
  res: NextApiResponse,
  userId: string | undefined,
): Promise<ProductWriteResult> {
  const form = new multiparty.Form({
    uploadDir: process.env.PRODUCT_IMAGES_DIR,
    maxFilesSize: 1024 * 1024 * 10, // 10MB max size
  });
  return new Promise((resolve, reject) => {
    form.parse(req, async (err, fields, files) => {
      if (err) {
        console.error(filepath, err);
        resolve({ success: false, message: err.message, status: 500 });
        return;
      }

      const fileKeys = Object.keys(files);
      fileKeys.forEach(async (key) => {
        const imgUrl = files[key][0].path;

        await createCompressedImg(imgUrl, 'bad');
        await createCompressedImg(imgUrl, 'good');
      });

      try {
        resolve(
          await createProductRecord(
            { userId },
            {
              name: fields.name?.[0] ?? '{}',
              categoryId: fields.categoryId?.[0],
              brandId: fields.brandId?.[0],
              description: fields.description?.[0],
              tags: fields.tags ? JSON.parse(fields.tags[0]) : [],
              videoUrls: fields.videoUrls
                ? JSON.parse(fields.videoUrls[0])
                : [],
              imgUrls: orderedImgUrls([], fields, files),
              // The form always posts `price`, empty when no base price was
              // picked.
              price: fields.price?.[0] || null,
              isOutOfStock: fields.isOutOfStock?.[0] === 'true',
              isRecommended: fields.isRecommended?.[0] === 'true',
            },
            res,
          ),
        );
      } catch (error) {
        reject(error);
      }
    });
  });
}

async function getProduct(
  productId?: string,
  productSlug?: string,
): Promise<ExtendedProduct | null> {
  if (!productId && !productSlug) return null;
  const product = await dbClient.product.findFirst({
    where: {
      ...(productSlug ? { slug: productSlug } : { id: productId }),
      deletedAt: null,
    },
    include: { brand: true },
  });

  // product.price = [id]{value}
  const productPrice = await getPrice(product?.price as string);
  if (!product) return product;

  // `?? undefined` keeps the dangling-reference shape: a missing price has
  // always interpolated as "{undefined}", and the PDP keys off that text.
  product.price = `${product.price}{${
    displayPriceOrNull(productPrice) ?? undefined
  }}`;

  const [annotated] = await withSale([product]);
  return annotated;
}

// One page of the matches in the order of `rankedIds`, an order the database
// cannot express. The ids are narrowed to the matches before paging, so a filter
// never leaves a page short.
async function findPageInRankedOrder(
  where: Prisma.ProductWhereInput,
  rankedIds: string[],
  skip: number,
  take: number,
) {
  const matches = await dbClient.product.findMany({
    where,
    select: { id: true },
  });
  const matching = new Set(matches.map(({ id }) => id));
  const pageIds = rankedIds
    .filter((id) => matching.has(id))
    .slice(skip, skip + take);
  const rows = await dbClient.product.findMany({
    where: { id: { in: pageIds } },
    include: { brand: true },
  });
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  return pageIds.flatMap((id) => rowsById.get(id) ?? []);
}

/** Query params that narrow a storefront listing beyond its keyword. */
const LISTING_FILTER_KEYS = [
  'categoryId',
  'categoryIds',
  'brandIds',
  'colorIds',
  'colors',
  'minPrice',
  'maxPrice',
  'inStock',
  'recommended',
  'sale',
  'imageless',
  'priceless',
] as const satisfies readonly (keyof ProductFilterQuery)[];

function hasListingFilters(query: ProductFilterQuery): boolean {
  return LISTING_FILTER_KEYS.some((key) => {
    const value = query[key];
    return (
      value != null &&
      value !== '' &&
      !(Array.isArray(value) && value.length === 0)
    );
  });
}

async function handleGetProduct(
  query: ProductFilterQuery & {
    productId?: string;
    productSlug?: string;
    page?: string;
    sortBy?: SortOption;
    count?: string;
    facets?: string;
    locale?: string | string[];
    limit?: string;
  },
  whereOptions: ProductWhereOptions,
  /** The storefront request, for the `search` analytics event. */
  analyticsReq?: AnalyticsRequest,
): Promise<{ resp: ResponseApi; status: number }> {
  const { productId, productSlug, page, sortBy, count, facets, locale, limit } =
    query;
  // count=true returns the total number of matches for the filter set
  // (reusing the same where-building) instead of a page of products.
  const wantCount = count === 'true';
  // facets=categories returns the per-category breakdown of the same match set
  // — one groupBy instead of a count request per category. Callers wanting a
  // usable facet list omit categoryIds, so every category in the result set is
  // still represented once one of them is selected.
  const wantCategoryFacets = facets === 'categories';
  // Opt-in response localization: without a valid `locale`, responses keep the
  // raw multi-locale JSON blobs (admin edit flows depend on receiving them).
  const activeLocale =
    typeof locale === 'string' && localeOptions.includes(locale)
      ? locale
      : undefined;
  const parsedPage = parseInt(page || '1', 10);
  // Home sections ask for only the cards they show rather than a full page.
  const parsedLimit = parseInt(limit || '', 10);
  const pageSize =
    parsedLimit >= 1 && parsedLimit <= productsPerPage
      ? parsedLimit
      : productsPerPage;
  const skip = (parsedPage - 1) * pageSize;

  if (
    productId != null &&
    (typeof productId !== 'string' || !/^[a-zA-Z0-9-]+$/.test(productId))
  ) {
    return {
      resp: { success: false, message: 'Invalid product ID format' },
      status: 400,
    };
  }
  if (productSlug != null && typeof productSlug !== 'string') {
    return {
      resp: { success: false, message: 'Invalid product slug format' },
      status: 400,
    };
  }

  if (productId != null || productSlug != null) {
    const product = await getProduct(
      productId as string,
      productSlug as string,
    );

    if (product == null) {
      console.warn(
        filepath,
        'Product not found',
        `Method: GET`,
        `productId: ${productId}`,
      );
      return {
        resp: { success: false, message: "Couldn't find the product" },
        status: 404,
      };
    }

    return {
      resp: {
        success: true,
        data: activeLocale
          ? sanitizeProductLocale(product, activeLocale)
          : product,
      },
      status: 200,
    };
  }

  // sortBy=discount has an order only for products on sale, so it implies
  // sale=1.
  const sortByDiscount = sortBy === SORT_OPTIONS.DISCOUNT;
  const saleOnly = sortByDiscount || query.sale === '1';
  // Ranked biggest discount first, then newest.
  const onSaleIds = saleOnly
    ? (await getOnSaleProducts()).map(({ id }) => id)
    : undefined;

  const where = await buildProductWhere(
    saleOnly ? { ...query, sale: '1' } : query,
    { ...whereOptions, saleProductIds: onSaleIds },
  );
  if (where == null) {
    return {
      resp: { success: true, data: wantCount ? 0 : [] },
      status: 200,
    };
  }

  if (wantCount) {
    const total = await dbClient.product.count({ where });
    return { resp: { success: true, data: total }, status: 200 };
  }

  if (wantCategoryFacets) {
    const grouped = await dbClient.product.groupBy({
      by: ['categoryId'],
      where,
      // `true` rather than `{ _all: true }` so the row carries a plain number.
      _count: true,
    });
    // Leaf-level counts; the caller rolls them up to whichever level it shows
    // (the category tree is already in CategoryContext client-side).
    return {
      resp: {
        success: true,
        data: grouped.map((row) => ({
          categoryId: row.categoryId,
          // _count is Prisma's own groupBy result shape, not our naming.
          // eslint-disable-next-line no-underscore-dangle
          count: row._count,
        })),
      },
      status: 200,
    };
  }

  let orderBy: Prisma.ProductOrderByWithRelationInput[] = [
    inStockFirst,
    byListingRank,
    { createdAt: 'desc' },
  ];
  if (sortBy) {
    switch (sortBy) {
      case SORT_OPTIONS.PRICE_ASC:
        orderBy = [inStockFirst, { cachedPrice: 'asc' }];
        break;
      case SORT_OPTIONS.PRICE_DESC:
        orderBy = [inStockFirst, { cachedPrice: 'desc' }];
        break;
      case SORT_OPTIONS.A_Z:
        orderBy = [inStockFirst, { name: 'asc' }];
        break;
      case SORT_OPTIONS.NEWEST:
        orderBy = [inStockFirst, { createdAt: 'desc' }];
        break;
      // The admin-picked order first, then everything else in the default
      // order (listing number, then newest), so the "view all" listing
      // continues past the picks instead of ending.
      case SORT_OPTIONS.RECOMMENDED:
        orderBy = [
          inStockFirst,
          { recommendedOrder: { sort: 'asc', nulls: 'last' } },
          byListingRank,
          { createdAt: 'desc' },
        ];
        break;
      default:
        break;
    }
  }

  const products =
    sortByDiscount && onSaleIds
      ? await findPageInRankedOrder(where, onSaleIds, skip, pageSize)
      : await dbClient.product.findMany({
          where,
          orderBy,
          skip,
          take: pageSize,
          include: { brand: true },
        });

  const pricedProducts = await Promise.all(
    products.map(async (product) => {
      const productPrice = await getPrice(product.price as string);
      if (productPrice) {
        product.price = `${product.price}{${displayPriceOf(productPrice)}}`;
      }
      return product;
    }),
  );
  const productsWithDisplayPrice = await withSale(pricedProducts);

  // Page 1 only, so infinite scroll doesn't count the search again. Staff
  // requests (admin tools searching the catalog) aren't customer demand.
  if (
    analyticsReq != null &&
    query.searchKeyword &&
    parsedPage === 1 &&
    !whereOptions.includeImageless
  ) {
    const { searchKeyword } = query;
    trackSearch(analyticsReq, searchKeyword, {
      // Matches for the keyword alone, so a term searched inside a narrow
      // filter isn't counted as "we don't stock it". Without filters a short
      // page is that whole set; otherwise it costs a count, which only runs
      // for the term the visitor settled on.
      results:
        !saleOnly && !hasListingFilters(query) && products.length < pageSize
          ? products.length
          : async () => {
              const keywordWhere = await buildProductWhere({ searchKeyword });
              return keywordWhere == null
                ? 0
                : dbClient.product.count({ where: keywordWhere });
            },
    });
  }

  return {
    resp: {
      success: true,
      data: activeLocale
        ? sanitizeProductsLocale(productsWithDisplayPrice, activeLocale)
        : productsWithDisplayPrice,
    },
    status: 200,
  };
}

async function handleEditProduct(
  req: NextApiRequest,
  res: NextApiResponse,
  userId: string | undefined,
): Promise<ProductWriteResult> {
  const { productId } = req.query;
  const form = new multiparty.Form({
    uploadDir: process.env.PRODUCT_IMAGES_DIR,
    maxFilesSize: 1024 * 1024 * 10, // 10MB max size
  });
  return new Promise((resolve, reject) => {
    form.parse(req, async (err, fields, files) => {
      if (err) {
        console.error(filepath, err);
        resolve({ success: false, message: err.message, status: 500 });
        return;
      }

      const fileKeys = Object.keys(files);
      fileKeys.forEach(async (key) => {
        const imgUrl = files[key][0].path;
        await createCompressedImg(imgUrl, 'bad');
        await createCompressedImg(imgUrl, 'good');
      });

      try {
        const edit: ProductEdit = {
          images: (current) => {
            const deleteImageUrls: string[] = fields.deleteImageUrls
              ? JSON.parse(fields.deleteImageUrls[0])
              : [];
            const kept = current.filter(
              (imgUrl) => !deleteImageUrls.includes(imgUrl),
            );
            return {
              imgUrls: orderedImgUrls(kept, fields, files),
              removed: current.filter((imgUrl) =>
                deleteImageUrls.includes(imgUrl),
              ),
            };
          },
        };
        if (fields.categoryId?.[0]) edit.categoryId = fields.categoryId[0];
        if (fields.name?.length > 0) edit.name = fields.name[0];
        if (fields.description?.length > 0) {
          // Empty clears the description.
          edit.description = fields.description[0] || null;
        }
        // Empty clears the base price; the form always posts the field.
        if (fields.price?.length > 0) edit.price = fields.price[0] || null;
        if (fields.brandId?.length > 0) edit.brandId = fields.brandId[0];
        if (fields.tags?.length > 0) edit.tags = JSON.parse(fields.tags[0]);
        if (fields.videoUrls?.length > 0) {
          edit.videoUrls = JSON.parse(fields.videoUrls[0]);
        }
        if (fields.isOutOfStock?.length > 0) {
          edit.isOutOfStock = fields.isOutOfStock[0] === 'true';
        }
        if (fields.isRecommended?.length > 0) {
          edit.isRecommended = fields.isRecommended[0] === 'true';
        }
        resolve(await editProduct({ userId }, productId as string, edit, res));
      } catch (error) {
        reject(error);
      }
    });
  });
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi>,
) {
  addCors(res);
  const { method, query } = req;
  if (method === 'POST') {
    const actor = await requireStaffBearerAuth(req, res);
    if (!actor) return undefined;
    try {
      const retData = await createProduct(req, res, actor.userId);
      return res.status(retData.status).json(retData);
    } catch (error) {
      console.error(filepath, error);
      return res
        .status(500)
        .json({ success: false, message: "Couldn't create a new product" });
    }
  } else if (method === 'GET') {
    try {
      // Only requests that send a token pay for the staff lookup.
      const includeImageless = await hasStaffBearer(req);
      const { resp, status } = await handleGetProduct(
        query,
        { includeImageless },
        req,
      );
      return res.status(status).json(resp);
    } catch (error) {
      console.error(filepath, error);
      return {
        resp: { success: false, message: "Couldn't find the product/s" },
        status: 500,
      };
    }
  } else if (method === 'DELETE') {
    const actor = await requireStaffBearerAuth(req, res);
    if (!actor) return undefined;
    try {
      const { productId } = query;
      if (productId == null) {
        console.error(filepath, 'No product id provided', `Method: ${method}`);
        return res
          .status(404)
          .json({ success: false, message: 'No product id provided' });
      }

      const existing = await dbClient.product.findFirst({
        where: { id: productId as string, deletedAt: null },
        select: { id: true, brandId: true, name: true },
      });

      if (!existing) {
        console.error(
          filepath,
          'Product not found',
          `Method: ${method}`,
          `productId: ${productId}`,
        );
        return res
          .status(404)
          .json({ success: false, message: "Couldn't find the product" });
      }

      const activeBanner = await dbClient.promoBanner.findFirst({
        where: {
          deletedAt: null,
          isActive: true,
          redirectProductId: existing.id,
        },
        select: { id: true },
      });
      if (activeBanner) {
        return res
          .status(409)
          .json({ success: false, message: 'productHasActiveBanner' });
      }

      const now = new Date();
      await dbClient.$transaction([
        dbClient.product.update({
          where: { id: existing.id },
          data: { deletedAt: now, recommendedOrder: null, listingRank: null },
        }),
        dbClient.cartItem.deleteMany({ where: { productId: existing.id } }),
      ]);

      recordProductDeleted(actor.userId, existing);

      if (existing.brandId) {
        await syncBrandProductCount(existing.brandId);
      }

      // The lookup is unscoped by `deletedAt`, so the now soft-deleted row still
      // resolves — which is what rebuilds its cached page into a 404.
      revalidateInBackground(res, () =>
        productRevalidationPaths([existing.id]),
      );

      return res.status(200).json({ success: true });
    } catch (error) {
      console.error(filepath, error);
      return res
        .status(500)
        .json({ success: false, message: "Couldn't delete the product" });
    }
  } else if (method === 'PUT') {
    const actor = await requireStaffBearerAuth(req, res);
    if (!actor) return undefined;
    const { productId } = query;
    if (productId == null) {
      console.error(filepath, 'No product id provided', `Method: ${method}`);
      return res
        .status(404)
        .json({ success: false, message: 'No product id provided' });
    }

    try {
      const retData = await handleEditProduct(req, res, actor.userId);
      return res.status(retData.status).json(retData);
    } catch (error) {
      console.error(filepath, error);
      return res
        .status(500)
        .json({ success: false, message: "Couldn't update the product" });
    }
  }

  console.error(`${filepath}: Method not allowed`);
  return res
    .status(405)
    .json({ success: false, message: 'Method not allowed' });
}
