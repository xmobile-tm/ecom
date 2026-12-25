import type { ApprovalCard as Card } from '@/lib/suggestions/apiTypes';
import ApprovalCard, {
  ApprovalCardHandlers,
} from '@/pages/components/admin/approvals/ApprovalCard';
import { useApprovalText } from '@/pages/components/admin/approvals/text';
import { Avatar, Box, Stack, Typography } from '@mui/material';

/** Cards by `group.key`, groups and their cards in the order they came. */
export const groupCards = (cards: Card[]): Card[][] => {
  const groups = new Map<string, Card[]>();
  cards.forEach((card) => {
    const group = groups.get(card.group.key);
    if (group) group.push(card);
    else groups.set(card.group.key, [card]);
  });
  return [...groups.values()];
};

export type ApprovalGroupProps = ApprovalCardHandlers & {
  /** One group of `groupCards`, not empty. */
  cards: Card[];
  isSelected?: (card: Card) => boolean;
  /**
   * Ids of all waiting cards on the screen, for "needs another change first".
   * Without it only this group's cards are looked at.
   */
  waitingIds?: ReadonlySet<string>;
};

export default function ApprovalGroup({
  cards,
  isSelected,
  waitingIds,
  ...handlers
}: ApprovalGroupProps) {
  const text = useApprovalText();
  const { group } = cards[0];
  const waiting =
    waitingIds ??
    new Set(
      cards.filter((card) => card.status === 'WAITING').map((card) => card.id),
    );

  return (
    <Box component="section" sx={{ minWidth: 0 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
        {group.pictureUrl && (
          <Avatar
            variant="rounded"
            src={group.pictureUrl}
            alt=""
            sx={{ width: 56, height: 56 }}
          />
        )}
        <Typography
          component="h2"
          variant="h6"
          sx={{ overflowWrap: 'anywhere', minWidth: 0 }}
        >
          {text.name(group.name)}
        </Typography>
      </Box>
      <Stack spacing={1}>
        {cards.map((card) => (
          <ApprovalCard
            key={card.id}
            {...handlers}
            card={card}
            selected={isSelected?.(card)}
            waitsForParent={card.parentIds.some((id) => waiting.has(id))}
            showPicture={card.pictureUrl !== group.pictureUrl}
          />
        ))}
      </Stack>
    </Box>
  );
}
