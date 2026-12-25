import type { ApprovalLine } from './apiTypes';

const lineKey = ({ label, locale }: ApprovalLine) => `${label}|${locale ?? ''}`;

/**
 * An outdated card's lines with what is live instead. `live` is the same
 * description made of the live value, so its `from`s are the live ones. Paired
 * by label, not place: a sale price or product link may be in only one of the
 * two.
 */
export function withLiveLines(
  lines: ApprovalLine[],
  live: ApprovalLine[],
): ApprovalLine[] {
  const now = new Map(live.map((line) => [lineKey(line), line.from]));
  const had = new Set(lines.map(lineKey));
  return [
    ...lines.map((line) => ({ ...line, live: now.get(lineKey(line)) ?? null })),
    // There is one only now.
    ...live
      .filter((line) => !had.has(lineKey(line)) && line.from != null)
      .map((line) => ({ ...line, from: null, to: null, live: line.from })),
  ];
}
