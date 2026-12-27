export type ScrollAction =
  | 'jump-bottom'
  | 'smooth-bottom'
  | 'preserve'
  | 'pill'
  | 'none';

export const AT_BOTTOM_PX = 80;
export const LOAD_OLDER_PX = 120;

export function decideScroll(
  prev: { firstKey?: string; lastKey?: string; count: number },
  next: {
    firstKey?: string;
    lastKey?: string;
    count: number;
    lastIsMine: boolean;
  },
  isAtBottom: boolean,
): ScrollAction {
  if (prev.count === 0 && next.count > 0) {
    return 'jump-bottom';
  }
  if (next.lastKey !== prev.lastKey) {
    return isAtBottom || next.lastIsMine ? 'smooth-bottom' : 'pill';
  }
  if (next.firstKey !== prev.firstKey) {
    return 'preserve';
  }
  return 'none';
}
