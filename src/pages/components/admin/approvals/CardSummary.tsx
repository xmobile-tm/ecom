import type { ApprovalCard } from '@/lib/suggestions/apiTypes';
import { useApprovalText } from '@/pages/components/admin/approvals/text';
import { Box } from '@mui/material';

/** A card's changes, one short line each: for a confirmation panel. */
export default function CardSummary({ card }: { card: ApprovalCard }) {
  const text = useApprovalText();
  return (
    <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
      {card.lines.map((line) => (
        <li key={`${line.label}-${line.locale}-${line.from}-${line.to}`}>
          {`${text.word(line.label)}${
            line.locale ? ` (${text.language(line.locale)})` : ''
          }: ${text.value(line.from)} → ${text.value(line.to)}`}
        </li>
      ))}
    </Box>
  );
}
