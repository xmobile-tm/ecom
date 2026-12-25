/** A small word diff for the approval cards. */

export type Segment = { text: string; changed: boolean };

export type WordDiff = { from: Segment[]; to: Segment[] };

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

/** Which tokens of each side are in the longest common subsequence. */
function commonTokens(a: string[], b: string[]): [boolean[], boolean[]] {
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

function segments(tokens: string[], same: boolean[]): Segment[] {
  const changed = same.map((value) => !value);
  // A lone space between two changed words belongs to the same highlight.
  for (let i = 1; i < tokens.length - 1; i += 1) {
    if (isSpace(tokens[i]) && changed[i - 1] && !same[i + 1]) {
      changed[i] = true;
    }
  }
  const result: Segment[] = [];
  tokens.forEach((text, i) => {
    const last = result[result.length - 1];
    if (last && last.changed === changed[i]) last.text += text;
    else result.push({ text, changed: changed[i] });
  });
  return result;
}

export function diffWords(from: string, to: string): WordDiff {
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
  const whole = (tokens: string[], middle: boolean[]): boolean[] =>
    tokens.map(
      (_, i) => i < start || i >= tokens.length - end || middle[i - start],
    );

  return {
    from: segments(a, whole(a, inA)),
    to: segments(b, whole(b, inB)),
  };
}
