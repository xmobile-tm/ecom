/**
 * Takes turns between the categories' lists, each newest first: `perCategory`
 * from the first, then from the next, and so on. Products in `skipIds`, shown
 * elsewhere on the page, are passed over, so a card never shows twice.
 */
export function mixNewProducts<T extends { id: string }>(
  groups: T[][],
  perCategory: number,
  skipIds: Iterable<string> = [],
): T[] {
  const seen = new Set(skipIds);
  const mixed: T[] = [];
  groups.forEach((group) => {
    let taken = 0;
    group.forEach((product) => {
      if (taken >= perCategory || seen.has(product.id)) return;
      seen.add(product.id);
      mixed.push(product);
      taken += 1;
    });
  });
  return mixed;
}
