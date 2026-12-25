/**
 * What the category, brand, price and product routes (and the Helper gate) say
 * when they refuse, as translation keys, so a screen never shows the server's
 * English or a bare code. Browser-safe.
 */

/** Server wording or code → translation key. */
const MESSAGE_KEYS: Record<string, string> = {
  'Product not found': 'productNotFound',
  "Couldn't find the product": 'productNotFound',
  'Category not found': 'categoryNotFound',
  'Parent category not found': 'parentCategoryNotFound',
  'Price not found': 'priceNotFound',
  'Dollar rate not found': 'rateNotFound',
  'Picture not found': 'pictureNotFound',
  'The picture is no longer there': 'pictureNotFound',
  'Not found': 'thingNotFound',

  'Brand already exists': 'approvalFailNameTaken',
  'A category with a similar name creates a duplicate URL. Please try another name.':
    'categorySlugTaken',

  'A category cannot be moved inside itself or one of its subcategories.':
    'approvalFailCycle',
  'Category cannot be its own parent': 'approvalFailCycle',
  'Cannot move a category under its own descendant': 'approvalFailCycle',
  'Already first among siblings': 'categoryAlreadyFirst',
  'Already last among siblings': 'categoryAlreadyLast',
  'Category not in sibling list': 'categoryOrderStale',
  'A new category can be reordered after approval': 'newCategoryReorderLater',
  'Popular applies only to top-level categories': 'approvalFailNotTopLevel',
  POPULAR_ROOT_LIMIT: 'categoryHierarchyPopularLimitReached',

  'This price is already connected to another product. Disconnect it there first.':
    'priceTakenByAnotherProduct',
  'That new product already uses this price; connect them after approval':
    'newPriceAlreadyUsed',

  'The waiting pictures changed. Reload and try again.':
    'waitingPicturesChanged',
  'Other waiting changes use this new product. Withdraw them first.':
    'waitingOthersUseThis',
  'Other waiting changes use this new category. Withdraw them first.':
    'waitingOthersUseThis',
  'Other waiting changes use this new price. Withdraw them first.':
    'waitingOthersUseThis',
  'Conflicting changes': 'conflictingChanges',

  'Name is required': 'emptyField',
  'ID and Name are required': 'emptyField',
  'Missing required fields': 'emptyField',

  'Invalid request': 'requestNotAccepted',
  'No data provided': 'requestNotAccepted',
  'Unknown field': 'requestNotAccepted',
  "Couldn't send for approval": 'couldNotSendForApproval',

  'The image is larger than 10 MB': 'imageTooLarge',
  'Only JPEG, PNG and WebP images are accepted': 'bannerImageUnsupported',
  'This file is not a JPEG, PNG or WebP image.': 'bannerImageUnsupported',
  'This image could not be read.': 'bannerImageUnsupported',
  'The file could not be read as an image': 'bannerImageUnsupported',
  'The area for pictures waiting for approval is full':
    'helperWaitingImagesFull',
};

/** For the sentences that carry an id or a number. */
const PATTERNS: [RegExp, string][] = [
  [/^Price \S+ not found$/, 'priceNotFound'],
  [/^The image is larger than [\d.]+ megapixels/, 'imageTooLarge'],
  [/^The image (is smaller than|must be at least) \d+px/, 'imageTooSmall'],
];

/** Codes the server already answers that are translation keys themselves. */
const SERVER_KEYS = new Set([
  'approvalCheckFailed',
  'brandColorsClash',
  'brandNotFound',
  'brandOrderStale',
  'brandRequired',
  'categoryHasActiveBanner',
  'categoryNotFound',
  'categoryOrderStale',
  'duplicateProductError',
  'emptyField',
  'englishNameRequired',
  'invalidPrice',
  'invalidSlugError',
  'priceBulkErrorNoRate',
  'priceExists',
  'priceTakenByAnotherProduct',
  'productHasActiveBanner',
  'productNotDeleted',
  'productNotFound',
  'recommendedListFull',
  'salePriceInvalid',
  'slugTooLongError',
]);

/** The translation key for a server's message, or null for one not known. */
export function serverMessageKey(message: string | undefined): string | null {
  if (!message) return null;
  if (SERVER_KEYS.has(message)) return message;
  if (Object.prototype.hasOwnProperty.call(MESSAGE_KEYS, message)) {
    return MESSAGE_KEYS[message];
  }
  return PATTERNS.find(([pattern]) => pattern.test(message))?.[1] ?? null;
}
