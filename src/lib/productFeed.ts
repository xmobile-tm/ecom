/**
 * The endless "You might also like" feed (issue #533): pure helpers, no I/O.
 *
 * The catalog is walked outward from an anchor category: its own subtree,
 * then each sibling's subtree, then each of the parent's siblings' subtrees,
 * and so on up to the roots. Every product has exactly one category, so these
 * segments never overlap and together cover the whole catalog once.
 */

export interface FeedCategory {
  id: string;
  predecessorId: string | null;
}

/**
 * Ordered segments of category ids, each a whole subtree, nearest first.
 * `categories` must already be in sibling display order (sortOrder, then
 * createdAt); the walk keeps that order among siblings.
 *
 * Without an anchor (or with one the tree doesn't know) the segments are the
 * root subtrees in display order: the whole catalog, nothing favoured.
 * A child whose parent is missing from the list is treated as a root, so a
 * category can't drop out of the feed because its parent was deleted.
 */
export function buildFeedSegments(
  categories: FeedCategory[],
  anchorId: string | null | undefined,
): string[][] {
  const ids = new Set(categories.map(({ id }) => id));
  const parentOf = new Map<string, string | null>();
  const childrenOf = new Map<string | null, string[]>();
  categories.forEach(({ id, predecessorId }) => {
    const parent =
      predecessorId != null && ids.has(predecessorId) && predecessorId !== id
        ? predecessorId
        : null;
    parentOf.set(id, parent);
    const siblings = childrenOf.get(parent) ?? [];
    siblings.push(id);
    childrenOf.set(parent, siblings);
  });

  // Every subtree id once; `seen` also stops a hand-edited cycle.
  const seen = new Set<string>();
  const subtree = (rootId: string): string[] => {
    const out: string[] = [];
    const stack = [rootId];
    while (stack.length > 0) {
      const id = stack.pop() as string;
      if (!seen.has(id)) {
        seen.add(id);
        out.push(id);
        const kids = childrenOf.get(id) ?? [];
        for (let i = kids.length - 1; i >= 0; i -= 1) stack.push(kids[i]);
      }
    }
    return out;
  };

  const segments: string[][] = [];
  const push = (rootId: string) => {
    const segment = subtree(rootId);
    if (segment.length > 0) segments.push(segment);
  };

  if (anchorId != null && ids.has(anchorId)) {
    push(anchorId);
    let current: string = anchorId;
    const climbed = new Set<string>([anchorId]);
    for (;;) {
      const parent = parentOf.get(current) ?? null;
      const self = current;
      (childrenOf.get(parent) ?? []).forEach((sibling) => {
        if (sibling !== self) push(sibling);
      });
      if (parent == null || climbed.has(parent)) break;
      // Products filed on the parent itself, not on any child: every child is
      // seen by now, so this segment is the parent alone.
      push(parent);
      climbed.add(parent);
      current = parent;
    }
  }

  // The roots not reached yet (all of them without an anchor), and anything
  // a cycle cut off from the roots.
  (childrenOf.get(null) ?? []).forEach(push);
  categories.forEach(({ id }) => push(id));
  return segments;
}

/** Where the next feed page starts: a segment and an offset inside it. */
export interface FeedCursor {
  segment: number;
  offset: number;
}

export const FEED_START: FeedCursor = { segment: 0, offset: 0 };

const CURSOR_PATTERN = /^(\d{1,4})\.(\d{1,6})$/;

export function encodeFeedCursor({ segment, offset }: FeedCursor): string {
  return `${segment}.${offset}`;
}

/** null when the value isn't a cursor this API issued. */
export function decodeFeedCursor(
  value: string | null | undefined,
): FeedCursor | null {
  if (value == null || value === '') return FEED_START;
  const match = CURSOR_PATTERN.exec(value);
  if (!match) return null;
  return { segment: Number(match[1]), offset: Number(match[2]) };
}

/** One query of the page: `take` products of a segment, from `skip`. */
export interface FeedSlice {
  segment: number;
  skip: number;
  take: number;
}

/**
 * Which slices fill one page of `pageSize`, given how many products each
 * segment holds, and the cursor after it (null: the catalog is used up).
 * Empty segments are stepped over without a query.
 */
export function planFeedPage(
  segmentCounts: number[],
  cursor: FeedCursor,
  pageSize: number,
): { slices: FeedSlice[]; next: FeedCursor | null } {
  const slices: FeedSlice[] = [];
  let { segment, offset } = cursor;
  let room = pageSize;
  while (room > 0 && segment < segmentCounts.length) {
    const left = segmentCounts[segment] - offset;
    if (left <= 0) {
      segment += 1;
      offset = 0;
    } else {
      const take = Math.min(left, room);
      slices.push({ segment, skip: offset, take });
      room -= take;
      offset += take;
      if (offset >= segmentCounts[segment]) {
        segment += 1;
        offset = 0;
      }
    }
  }
  // Step over trailing empties so `next` is null exactly when nothing is left.
  while (
    segment < segmentCounts.length &&
    segmentCounts[segment] - offset <= 0
  ) {
    segment += 1;
    offset = 0;
  }
  return {
    slices,
    next: segment < segmentCounts.length ? { segment, offset } : null,
  };
}
