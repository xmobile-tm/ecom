/**
 * Names are saved without spaces at either end: a leading space sorts a
 * product before every other in name A-Z, and hides duplicates.
 */
export const trimName = (name: string): string => name.trim();

/** The locale map behind a stored name, or null when it is plain text. */
function localeMap(name: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(name);
    return parsed != null &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * `trimName` for every language of a name stored as a locale map in JSON. A
 * name that needs no trimming comes back exactly as it was.
 */
export function trimLocaleName(name: string): string {
  const map = localeMap(name);
  if (map == null) return trimName(name);
  let changed = false;
  const entries = Object.entries(map).map(([locale, value]) => {
    if (typeof value !== 'string') return [locale, value];
    const trimmed = trimName(value);
    if (trimmed !== value) changed = true;
    return [locale, trimmed];
  });
  return changed ? JSON.stringify(Object.fromEntries(entries)) : name;
}

/**
 * Whether trimming a locale name would leave it empty: no language has any
 * text, or the English one, which a name needs, is only spaces.
 */
export function isBlankLocaleName(name: string): boolean {
  const map = localeMap(name);
  if (map == null) return trimName(name) === '';
  const { en } = map;
  if (typeof en === 'string' && en !== '' && trimName(en) === '') return true;
  return !Object.values(map).some(
    (value) => typeof value === 'string' && trimName(value) !== '',
  );
}
