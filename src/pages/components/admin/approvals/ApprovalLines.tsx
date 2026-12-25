import type { ApprovalLine } from '@/lib/suggestions/apiTypes';
import { useApprovalText } from '@/pages/components/admin/approvals/text';
import {
  diffWords,
  Segment,
} from '@/pages/components/admin/approvals/wordDiff';
import { Box, Stack, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import { ReactNode } from 'react';

/** Longer values are put under each other instead of around an arrow. */
const LONG = 40;

const WRAP = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } as const;

export type ApprovalLinesProps = {
  lines: ApprovalLine[];
  /** A new thing: there is nothing before to show. */
  isCreation?: boolean;
  isDeletion?: boolean;
  /** The lines only count the pictures shown next to them. */
  isPictures?: boolean;
};

type Side = 'from' | 'to';

/** The words of one side, the changed ones marked. */
function Marked({ segments, side }: { segments: Segment[]; side: Side }) {
  return (
    <>
      {segments.map((segment, index) =>
        segment.changed ? (
          <Box
            // eslint-disable-next-line react/no-array-index-key
            key={index}
            component="mark"
            data-changed={side}
            sx={{
              bgcolor: side === 'from' ? '#ffd9d6' : '#c9efcf',
              color: 'inherit',
              textDecoration: side === 'from' ? 'line-through' : 'none',
              borderRadius: 0.5,
            }}
          >
            {segment.text}
          </Box>
        ) : (
          segment.text
        ),
      )}
    </>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box sx={{ borderLeft: 3, borderColor: 'divider', pl: 1 }}>
      <Typography variant="caption" color="text.secondary" display="block">
        {title}
      </Typography>
      <Typography variant="body2" component="div" sx={WRAP}>
        {children}
      </Typography>
    </Box>
  );
}

export default function ApprovalLines({
  lines,
  isCreation = false,
  isDeletion = false,
  isPictures = false,
}: ApprovalLinesProps) {
  const t = useTranslations();
  const text = useApprovalText();

  const body = (
    line: ApprovalLine,
  ): { inline?: ReactNode; block?: ReactNode } => {
    const { from, to, live, locale } = line;
    const outdated = live !== undefined;

    if (!outdated) {
      // Said only to show where it stays, e.g. a restored product's category.
      if (from != null && from === to) return { inline: text.value(to) };
      if (isDeletion && to == null) {
        return { inline: from == null ? null : text.value(from) };
      }
      if (from == null && (isCreation || isPictures)) {
        if (isPictures && to == null) return { inline: null };
        const value = text.value(to);
        return locale || value.length > LONG || value.includes('\n')
          ? {
              block: (
                <Typography variant="body2" sx={WRAP}>
                  {value}
                </Typography>
              ),
            }
          : { inline: value };
      }
    }

    const before = text.value(from);
    const after = text.value(to);
    const stacked =
      outdated ||
      !!locale ||
      [before, after].some((v) => v.length > LONG || v.includes('\n'));
    if (!stacked) {
      return {
        inline: (
          <>
            <Box component="span" sx={{ color: 'text.secondary' }}>
              {before}
            </Box>
            {' → '}
            <Box component="span" sx={{ fontWeight: 600 }}>
              {after}
            </Box>
          </>
        ),
      };
    }

    const diff = from && to ? diffWords(before, after) : null;
    return {
      block: (
        <Stack spacing={0.75}>
          <Block title={t('approvalWas')}>
            {diff ? <Marked segments={diff.from} side="from" /> : before}
          </Block>
          {!(isDeletion && to == null) && (
            <Block title={t('approvalSuggested')}>
              {diff ? <Marked segments={diff.to} side="to" /> : after}
            </Block>
          )}
          {outdated && (
            <Block title={t('approvalNow')}>{text.value(live)}</Block>
          )}
        </Stack>
      ),
    };
  };

  return (
    <Stack spacing={1}>
      {lines.map((line, index) => {
        const { inline, block } = body(line);
        const label = [
          text.word(line.label),
          line.locale ? text.language(line.locale) : null,
        ]
          .filter(Boolean)
          .join(' · ');
        return (
          // eslint-disable-next-line react/no-array-index-key
          <Box key={index} data-testid="approval-line" sx={{ minWidth: 0 }}>
            <Typography variant="body2" component="div" sx={WRAP}>
              <Box component="span" sx={{ fontWeight: 600 }}>
                {label}
              </Box>
              {inline != null && <>: {inline}</>}
            </Typography>
            {block}
          </Box>
        );
      })}
    </Stack>
  );
}
