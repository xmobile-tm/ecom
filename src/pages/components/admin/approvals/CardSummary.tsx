import type { ApprovalCard } from '@/lib/suggestions/apiTypes';
import { useApprovalText } from '@/pages/components/admin/approvals/text';
import { Box, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';

/** A card's changes, one short line each: for a confirmation panel. */
export default function CardSummary({ card }: { card: ApprovalCard }) {
  const t = useTranslations();
  const text = useApprovalText();
  return (
    <>
      {card.isDeletion && (
        <Typography color="error" fontWeight={600} variant="body2">
          {t('approvalDeletionTitle')}
        </Typography>
      )}
      <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
        {card.lines.map((line) => (
          <li key={`${line.label}-${line.locale}-${line.from}-${line.to}`}>
            {`${text.word(line.label)}${
              line.locale ? ` (${text.language(line.locale)})` : ''
            }: ${
              // A deletion has no new value: only what goes is said.
              card.isDeletion && line.to == null
                ? text.value(line.from)
                : `${text.value(line.from)} → ${text.value(line.to)}`
            }`}
          </li>
        ))}
      </Box>
    </>
  );
}
