/** A small word diff for the approval cards. */

export type Piece = { text: string; kind: 'same' | 'gone' | 'new' };

/**
 * Above this many token pairs the differing middle is not compared word by
 * word, so a long description never freezes a phone.
 */
const MAX_CELLS = 1_000_000;

/** Words and the whitespace between them; joined, they are the input. */
const tokenize = (text: string): string[] => text.match(/\s+|\S+/g) ?? [];

const isSpace = (token: string): boolean => /^\s+$/.test(token);

/** A matched word counts more than a matched space. */
const weight = (token: string): number => (isSpace(token) ? 1 : 2);

/** Which items of each side are in the longest common subsequence. */
export function commonTokens(a: string[], b: string[]): [boolean[], boolean[]] {
  const inA = a.map(() => false);
  const inB = b.map(() => false);
  if (a.length * b.length > MAX_CELLS) return [inA, inB];

  const width = b.length + 1;
  // best[i * width + j]: the best total for a[i..] and b[j..].
  const best = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      best[i * width + j] =
        a[i] === b[j]
          ? best[(i + 1) * width + j + 1] + weight(a[i])
          : Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      inA[i] = true;
      inB[j] = true;
      i += 1;
      j += 1;
    } else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return [inA, inB];
}

/**
 * One text holding both: what stays, what goes and what comes, in reading
 * order. Without the `new` pieces it is `from`, without the `gone` ones `to`.
 */
export function diffWords(from: string, to: string): Piece[] {
  const a = tokenize(from);
  const b = tokenize(to);
  const shortest = Math.min(a.length, b.length);
  let start = 0;
  while (start < shortest && a[start] === b[start]) start += 1;
  let end = 0;
  while (
    end < shortest - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  ) {
    end += 1;
  }
  const [inA, inB] = commonTokens(
    a.slice(start, a.length - end),
    b.slice(start, b.length - end),
  );
  const same = (tokens: string[], middle: boolean[], i: number): boolean =>
    i < start || i >= tokens.length - end || middle[i - start];

  const pieces: Piece[] = [];
  let gone = '';
  let added = '';
  const flush = () => {
    if (gone) pieces.push({ text: gone, kind: 'gone' });
    if (added) pieces.push({ text: added, kind: 'new' });
    gone = '';
    added = '';
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && !same(a, inA, i)) {
      gone += a[i];
      i += 1;
    } else if (j < b.length && !same(b, inB, j)) {
      added += b[j];
      j += 1;
    } else {
      const text = a[i];
      const goneNext = i + 1 < a.length && !same(a, inA, i + 1);
      const addedNext = j + 1 < b.length && !same(b, inB, j + 1);
      if (isSpace(text) && gone && added && goneNext && addedNext) {
        // A lone space between two changed words belongs to the change.
        gone += text;
        added += text;
      } else {
        flush();
        const last = pieces[pieces.length - 1];
        if (last?.kind === 'same') last.text += text;
        else pieces.push({ text, kind: 'same' });
      }
      i += 1;
      j += 1;
    }
  }
  flush();
  return pieces;
}

/** From 0, nothing in common, to 1, the same. */
export function likeness(pieces: Piece[]): number {
  let kept = 0;
  let all = 0;
  pieces.forEach(({ text, kind }) => {
    const { length } = text.replace(/\s+/g, '');
    if (kind === 'same') kept += 2 * length;
    all += kind === 'same' ? 2 * length : length;
  });
  return all === 0 ? 1 : kept / all;
}
