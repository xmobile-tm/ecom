/**
 * Lower-cases search text the way product names compare.
 *
 * Turkish keyboards auto-capitalise the first letter of a search with the
 * dotted capital İ ("İphone"). JavaScript lower-cases İ to "i" followed by a
 * combining dot above (U+0307): it looks like "iphone" but matches nothing.
 * That dot is dropped. Decomposed letters some keyboards send ("u" + U+0308
 * for "ü") are composed first, into the form names are stored in.
 */
export function foldSearchCase(value: string): string {
  return value
    .normalize('NFC')
    .toLowerCase()
    .replace(/i\u0307/g, 'i');
}

/**
 * The same text with the Turkish dotless ı read as a plain i. A Turkish
 * keyboard types ı for i, so "redmı" means "redmi"; but Turkish names do
 * contain ı ("Akıllı Saatler"), so a search tries both spellings rather
 * than replacing one with the other.
 */
export function dotlessIAsI(value: string): string {
  return value.replace(/\u0131/g, 'i');
}
