import type { ApprovalLine } from '@/lib/suggestions/apiTypes';
import { useApprovalText } from '@/pages/components/admin/approvals/text';
import {
  commonTokens,
  diffWords,
  likeness,
  Piece,
} from '@/pages/components/admin/approvals/wordDiff';
import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import { useLocale, useTranslations } from 'next-intl';
import { ReactNode, useState } from 'react';

/** Longer values are compared as a text instead of around an arrow. */
const LONG = 40;
/** Below this the two texts share too little to be read as one. */
const ALIKE = 0.5;
/** Letters kept around a change when the rest of a text is left out. */
const AROUND = 60;
/** A longer text is folded. */
const FOLDED = 220;

const WRAP = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } as const;

/** Red goes, green comes: everywhere on the page. */
const GONE = { bgcolor: '#ffe3e0', color: '#8c1d18' } as const;
const NEW = { bgcolor: '#d5f3da', color: '#0f5223' } as const;
const PILL = {
  borderRadius: 1,
  px: 0.75,
  py: 0.25,
  boxDecorationBreak: 'clone',
  WebkitBoxDecorationBreak: 'clone',
  ...WRAP,
} as const;

const NONE = 'approvalNone';
const VARIANTS = 'approvalFieldVariants';
const VIDEOS = 'approvalFieldVideos';
const ORDER = 'approvalFieldOrder';
const PRICES = [
  'approvalFieldPriceUsd',
  'approvalFieldPriceTmt',
  'approvalFieldShownPrice',
  'approvalFieldSalePrice',
];

const isEmpty = (value: string | null | undefined): boolean =>
  value == null || value === '' || value === NONE;

/** "19500.5" as "19 500.5". */
const spaced = (value: string): string =>
  /^\d{4,}(\.\d+)?$/.test(value)
    ? value.replace(/\B(?=(\d{3})+(?!\d))(?<!\.\d*)/g, '\u00a0')
    : value;

type Side = 'from' | 'to';

function Pill({ side, children }: { side: Side; children: ReactNode }) {
  return (
    <Box
      component="span"
      sx={{
        ...PILL,
        ...(side === 'from'
          ? { ...GONE, textDecoration: 'line-through' }
          : { ...NEW, fontWeight: 600 }),
      }}
    >
      {children}
    </Box>
  );
}

/** How much a price goes up or down, e.g. "−7%". */
function Percent({ from, to }: { from: string | null; to: string | null }) {
  const [before, after] = [Number(from), Number(to)];
  if (!(before > 0) || !(after > 0) || before === after) return null;
  const change = ((after - before) / before) * 100;
  const size = Math.abs(change);
  const shown = size < 1 ? size.toFixed(1) : String(Math.round(size));
  return (
    <Chip
      size="small"
      color={size >= 30 ? 'warning' : 'default'}
      label={`${change > 0 ? '+' : '−'}${shown}%`}
      sx={{ height: 22, fontWeight: 600 }}
    />
  );
}

/** Opens and folds a long value. */
function Fold({ open, onClick }: { open: boolean; onClick: () => void }) {
  const t = useTranslations();
  return (
    <Button
      size="small"
      aria-expanded={open}
      onClick={onClick}
      sx={{ minHeight: 44, minWidth: 44, px: 0, textTransform: 'none' }}
    >
      {t(open ? 'showLess' : 'showMore')}
    </Button>
  );
}

function LongText({ text, side }: { text: string; side?: Side }) {
  const [open, setOpen] = useState(false);
  const isLong = text.length > FOLDED;
  const tint = side === 'from' ? GONE : NEW;
  return (
    <Box>
      <Typography
        variant="body2"
        component="div"
        sx={{ ...WRAP, ...(side && { ...tint, borderRadius: 1, p: 1 }) }}
      >
        {isLong && !open ? `${text.slice(0, FOLDED).trimEnd()}…` : text}
      </Typography>
      {isLong && <Fold open={open} onClick={() => setOpen(!open)} />}
    </Box>
  );
}

/** A text that stays the same, down to what is next to a change. */
function shorten(text: string, isFirst: boolean, isLast: boolean): string {
  const head = isFirst ? '' : text.slice(0, AROUND);
  const tail = isLast ? '' : text.slice(-AROUND);
  return head.length + tail.length >= text.length
    ? text
    : `${head}${head && ' '}…${tail && ' '}${tail}`;
}

function TextDiff({ pieces }: { pieces: Piece[] }) {
  const [open, setOpen] = useState(false);
  const short = pieces.map((piece, index) =>
    piece.kind === 'same'
      ? shorten(piece.text, index === 0, index === pieces.length - 1)
      : piece.text,
  );
  const isCut = pieces.some((piece, index) => piece.text !== short[index]);
  return (
    <Box>
      <Typography variant="body2" component="div" sx={WRAP}>
        {pieces.map(({ text, kind }, index) =>
          kind === 'same' ? (
            <span
              // eslint-disable-next-line react/no-array-index-key
              key={index}
            >
              {open ? text : short[index]}
            </span>
          ) : (
            <Box
              // eslint-disable-next-line react/no-array-index-key
              key={index}
              component="mark"
              data-changed={kind === 'gone' ? 'from' : 'to'}
              sx={{
                ...(kind === 'gone' ? GONE : NEW),
                textDecoration: kind === 'gone' ? 'line-through' : 'none',
                borderRadius: 0.5,
                // Old and new words side by side must not run together.
                ...(kind === 'new' &&
                  pieces[index - 1]?.kind === 'gone' && { ml: 0.5 }),
              }}
            >
              {text}
            </Box>
          ),
        )}
      </Typography>
      {isCut && <Fold open={open} onClick={() => setOpen(!open)} />}
    </Box>
  );
}

/** Which items go and which come; those that stay are only counted. */
function ListDiff({ from, to }: { from: string[]; to: string[] }) {
  const t = useTranslations();
  const kept = to.filter((item) => from.includes(item)).length;
  const items: [string, Side][] = [
    ...from
      .filter((item) => !to.includes(item))
      .map((item): [string, Side] => [item, 'from']),
    ...to
      .filter((item) => !from.includes(item))
      .map((item): [string, Side] => [item, 'to']),
  ];
  return (
    <Stack spacing={0.75} alignItems="flex-start">
      {items.map(([item, side]) => (
        <Pill key={`${side}:${item}`} side={side}>
          {item}
        </Pill>
      ))}
      {kept > 0 && (
        <Typography variant="caption" color="text.secondary">
          {t('approvalUnchangedCount', { count: kept })}
        </Typography>
      )}
    </Stack>
  );
}

/** The new order, with what was moved marked and where it was. */
function OrderDiff({ from, to }: { from: string[]; to: string[] }) {
  const t = useTranslations();
  const [, stays] = commonTokens(from, to);
  return (
    <Box
      component="ol"
      sx={{ m: 0, pl: 3, fontSize: 14, listStyle: 'decimal' }}
    >
      {to.map((item, index) => (
        // Two categories may have one name.
        // eslint-disable-next-line react/no-array-index-key
        <Box component="li" key={index} sx={{ py: 0.25, ...WRAP }}>
          {stays[index] ? (
            item
          ) : (
            <>
              <Pill side="to">{item}</Pill>
              {from.includes(item) && (
                <Typography
                  component="span"
                  variant="caption"
                  color="text.secondary"
                >
                  {' '}
                  {t('approvalWasPlace', { place: from.indexOf(item) + 1 })}
                </Typography>
              )}
            </>
          )}
        </Box>
      ))}
    </Box>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box
      data-testid="approval-line"
      sx={{
        display: 'flex',
        // On a phone a short value stays next to its name, a long one goes below.
        flexWrap: { xs: 'wrap', sm: 'nowrap' },
        columnGap: 2,
        minWidth: 0,
      }}
    >
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ flex: { xs: '0 0 110px', sm: '0 0 150px' }, py: 0.25, ...WRAP }}
      >
        {label}
      </Typography>
      <Box
        sx={{
          flex: { xs: '1 1 auto', sm: '1 1 0' },
          minWidth: 0,
          maxWidth: '100%',
          fontSize: 14,
          py: 0.25,
        }}
      >
        {children}
      </Box>
    </Box>
  );
}

/** One text of a new thing: the reader's language, the others on demand. */
function Languages({ label, lines }: { label: string; lines: ApprovalLine[] }) {
  const text = useApprovalText();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const own = lines.find((line) => line.locale === locale) ?? lines[0];
  const shown = open ? lines : [own];
  const isLong = text.value(own.to).length > FOLDED;
  return (
    <Row label={label}>
      <Stack spacing={1}>
        {shown.map((line) => (
          <Box key={line.locale}>
            {(open || line.locale !== locale) && (
              <Typography variant="caption" color="text.secondary">
                {text.language(line.locale!)}
              </Typography>
            )}
            <Typography variant="body2" component="div" sx={WRAP}>
              {isLong && !open
                ? `${text.value(line.to).slice(0, FOLDED).trimEnd()}…`
                : text.value(line.to)}
            </Typography>
          </Box>
        ))}
      </Stack>
      {(lines.length > 1 || isLong) && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Fold open={open} onClick={() => setOpen(!open)} />
          <Typography variant="caption" color="text.secondary">
            {lines.map((line) => line.locale!.toUpperCase()).join(' · ')}
          </Typography>
        </Box>
      )}
    </Row>
  );
}

export type ApprovalLinesProps = {
  lines: ApprovalLine[];
  /** A new thing: there is nothing before to show. */
  isCreation?: boolean;
  isDeletion?: boolean;
};

/** One row per change: its name, then what goes in red and what comes in green. */
export default function ApprovalLines({
  lines,
  isCreation = false,
  isDeletion = false,
}: ApprovalLinesProps) {
  const t = useTranslations();
  const text = useApprovalText();

  const content = ({ label, from, to, live }: ApprovalLine): ReactNode => {
    const [before, after] = [from, to].map((value) =>
      PRICES.includes(label) ? spaced(text.value(value)) : text.value(value),
    );
    if (live !== undefined) {
      return (
        <Stack spacing={0.75}>
          {(
            [
              ['approvalWas', before, undefined],
              ['approvalSuggested', after, 'to'],
              ['approvalNow', text.value(live), undefined],
            ] as const
          ).map(([title, value, side]) => (
            <Box key={title}>
              <Typography
                variant="caption"
                color="text.secondary"
                component="div"
              >
                {t(title)}
              </Typography>
              <LongText text={value} side={side} />
            </Box>
          ))}
        </Stack>
      );
    }
    // Said only to show where it stays, e.g. a restored product's category.
    if (from != null && from === to) return <LongText text={after} />;
    if (isDeletion && to == null) return <LongText text={before} />;
    if (isCreation && from == null) return <LongText text={after} />;

    const list = (value: string | null, by: string) =>
      isEmpty(value) ? [] : text.value(value).split(by);
    if (label === VARIANTS) {
      return <ListDiff from={list(from, '; ')} to={list(to, '; ')} />;
    }
    if (label === VIDEOS) {
      return <ListDiff from={list(from, '\n')} to={list(to, '\n')} />;
    }
    if (label === ORDER) {
      const names = (value: string | null) =>
        list(value, '\n').map((item) => item.replace(/^\d+\. /, ''));
      return <OrderDiff from={names(from)} to={names(to)} />;
    }

    const isText = [before, after].some(
      (value) => value.length > LONG || value.includes('\n'),
    );
    if (!isText) {
      const side = (value: string, which: Side) =>
        isEmpty(which === 'from' ? from : to) ? (
          <Box component="span" sx={{ color: 'text.secondary' }}>
            {value}
          </Box>
        ) : (
          <Pill side={which}>{value}</Pill>
        );
      return (
        <Box
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 0.75,
          }}
        >
          {side(before, 'from')}
          <span>→</span>
          {side(after, 'to')}
          {PRICES.includes(label) && <Percent from={from} to={to} />}
        </Box>
      );
    }
    if (!isEmpty(from) && !isEmpty(to)) {
      const pieces = diffWords(before, after);
      if (likeness(pieces) >= ALIKE) return <TextDiff pieces={pieces} />;
    }
    return (
      <Stack spacing={0.75}>
        {!isEmpty(from) && <LongText text={before} side="from" />}
        {isEmpty(to) ? (
          <span>→ {after}</span>
        ) : (
          <LongText text={after} side="to" />
        )}
      </Stack>
    );
  };

  // A new thing's name in five languages is one row, not five.
  const rows: { label: string; lines: ApprovalLine[] }[] = [];
  lines.forEach((line) => {
    const last = rows[rows.length - 1];
    if (isCreation && line.locale && last?.label === line.label) {
      last.lines.push(line);
    } else rows.push({ label: line.label, lines: [line] });
  });

  return (
    <Stack spacing={0.75}>
      {rows.map(({ label, lines: ofRow }, index) => {
        const [line] = ofRow;
        const key = `${index}:${label}`;
        if (isCreation && line.locale) {
          return <Languages key={key} label={text.word(label)} lines={ofRow} />;
        }
        return (
          <Row
            key={key}
            label={[
              text.word(label),
              line.locale ? text.language(line.locale) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          >
            {content(line)}
          </Row>
        );
      })}
    </Stack>
  );
}
