export interface MentionPerson {
  id: string;
  name: string;
}

export interface MentionPart {
  text: string;
  /** Set when the part is an "@Name"; several ids when names are equal. */
  userIds?: string[];
}

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Splits text into plain parts and "@Name" mentions of the given people. */
export function splitMentions(
  text: string,
  people: MentionPerson[],
): MentionPart[] {
  const idsByName = new Map<string, string[]>();
  people.forEach(({ id, name }) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    idsByName.set(trimmed, [...(idsByName.get(trimmed) ?? []), id]);
  });
  if (idsByName.size === 0 || !text.includes('@')) return [{ text }];

  // Longest first, so "@Aman Admin" is not read as "@Aman".
  const names = Array.from(idsByName.keys())
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp);
  const pattern = new RegExp(
    `(^|[\\s(])@(${names.join('|')})(?![\\p{L}\\p{N}])`,
    'gu',
  );

  const parts: MentionPart[] = [];
  let last = 0;
  let match = pattern.exec(text);
  while (match) {
    const start = match.index + match[1].length;
    if (start > last) parts.push({ text: text.slice(last, start) });
    parts.push({ text: `@${match[2]}`, userIds: idsByName.get(match[2]) });
    last = start + match[2].length + 1;
    match = pattern.exec(text);
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

export function mentionedUserIds(
  text: string,
  people: MentionPerson[],
): Set<string> {
  return new Set(
    splitMentions(text, people).flatMap((part) => part.userIds ?? []),
  );
}
