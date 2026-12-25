import type { McpScope } from '@/lib/mcp/config';

/**
 * The i18n key that names each scope for staff, on the consent page and the
 * Connected AI apps page. Images have a second wording for an app that can't
 * hand files over, which only reorders and removes (category images: only
 * removes).
 */
export const SCOPE_LABEL_KEYS: Record<McpScope, string> = {
  'catalog.images': 'mcpScopeImages',
  'catalog.products.create': 'mcpScopeProductsCreate',
  'catalog.products.edit': 'mcpScopeProductsEdit',
  'catalog.products.description': 'mcpScopeProductsDescription',
  'catalog.products.category': 'mcpScopeProductsCategory',
  'catalog.products.stock': 'mcpScopeProductsStock',
  'catalog.products.delete': 'mcpScopeProductsDelete',
  'catalog.prices.create': 'mcpScopePricesCreate',
  'catalog.prices.edit': 'mcpScopePricesEdit',
  'catalog.prices.delete': 'mcpScopePricesDelete',
  'catalog.categories.create': 'mcpScopeCategoriesCreate',
  'catalog.subcategories.create': 'mcpScopeSubcategoriesCreate',
  'catalog.categories.rename': 'mcpScopeCategoriesRename',
  'catalog.categories.move': 'mcpScopeCategoriesMove',
  'catalog.categories.popular': 'mcpScopeCategoriesPopular',
  'catalog.categories.images': 'mcpScopeCategoriesImages',
  'catalog.categories.delete': 'mcpScopeCategoriesDelete',
  'catalog.brands.create': 'mcpScopeBrandsCreate',
  'catalog.brands.rename': 'mcpScopeBrandsRename',
};

export function scopeLabelKey(scope: McpScope, canUpload: boolean): string {
  if (canUpload) return SCOPE_LABEL_KEYS[scope];
  if (scope === 'catalog.images') return 'mcpScopeImagesNoUploads';
  if (scope === 'catalog.categories.images') {
    return 'mcpScopeCategoriesImagesNoUploads';
  }
  return SCOPE_LABEL_KEYS[scope];
}
