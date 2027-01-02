import type {
  ApprovalCard as Card,
  ApprovalKind,
} from '@/lib/suggestions/apiTypes';
import ApprovalChange, {
  STATUS_COLORS,
} from '@/pages/components/admin/approvals/ApprovalChange';
import {
  bundleKind,
  bundleType,
  changeType,
  type ChangeType,
  isDecidable,
  isSelectable,
  readingOrder,
  typeKey,
} from '@/pages/components/admin/approvals/bundle';
import { useApprovalText } from '@/pages/components/admin/approvals/text';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { formatDate } from '@/pages/orders/lib/utils';
import CategoryOutlinedIcon from '@mui/icons-material/CategoryOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp';
import LocalOfferOutlinedIcon from '@mui/icons-material/LocalOfferOutlined';
import SellOutlinedIcon from '@mui/icons-material/SellOutlined';
import {
  Alert,
  Avatar,
  Box,
  Button,
  ButtonGroup,
  Checkbox,
  Chip,
  Paper,
  Typography,
} from '@mui/material';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

/** What happens has a colour, the same as the red and green of its rows. */
const TYPE_COLORS: Record<ChangeType, { main: string; tint: string }> = {
  new: { main: '#1b7a3a', tint: '#e3f6e8' },
  change: { main: '#1e5aa8', tint: '#e6eefa' },
  delete: { main: '#b3261e', tint: '#fde7e5' },
  restore: { main: '#6b3fa0', tint: '#f1eafa' },
};

const KIND_ICONS: Record<ApprovalKind, typeof SellOutlinedIcon> = {
  product: Inventory2OutlinedIcon,
  price: SellOutlinedIcon,
  category: CategoryOutlinedIcon,
  brand: LocalOfferOutlinedIcon,
};

const FOLDED_STATUSES: Card['status'][] = [
  'APPROVED',
  'ALREADY_DONE',
  'REJECTED',
  'WITHDRAWN',
];

const EXPIRES_SOON_MS = 3 * 24 * 60 * 60 * 1000;

const WRAP = { overflowWrap: 'anywhere' } as const;

/** What `of` gives for every card, when it is the same for all. */
function shared<T>(cards: Card[], of: (card: Card) => T): T | undefined {
  const first = of(cards[0]);
  return cards.every((card) => of(card) === first) ? first : undefined;
}

export type ApprovalBundleProps = {
  /** One group of `groupCards`, not empty. */
  cards: Card[];
  /** Ids of cards decided since the list was read: nothing waits for them. */
  decidedIds?: ReadonlySet<string>;
  /** Decided bundles shrink to their header: what is left to do stands out. */
  foldDecided?: boolean;
  /** An action is running: nothing can be pressed. */
  busy?: boolean;
  onApprove?: (cards: Card[]) => void;
  onReject?: (cards: Card[]) => void;
  onDismiss?: (cards: Card[]) => void;
  onWithdraw?: (card: Card) => void;
  onCorrect?: (card: Card) => void;
  /** Giving it lets the whole bundle be selected together with others. */
  onSelectChange?: (cards: Card[], selected: boolean) => void;
  isSelected?: (card: Card) => boolean;
};

/**
 * Everything suggested about one thing, decided with one button. The arrow
 * next to it puts a tick box on every change, to decide only some of them.
 */
export default function ApprovalBundle({
  cards,
  decidedIds,
  foldDecided = false,
  busy = false,
  onApprove,
  onReject,
  onDismiss,
  onWithdraw,
  onCorrect,
  onSelectChange,
  isSelected,
}: ApprovalBundleProps) {
  const t = useTranslations();
  const text = useApprovalText();
  const locale = useLocale();
  const platform = usePlatform();
  const [picking, setPicking] = useState(false);
  const [pickedIds, setPickedIds] = useState<string[]>([]);

  const { group } = cards[0];
  const kind = bundleKind(cards);
  const type = bundleType(cards);
  const { main, tint } = TYPE_COLORS[type];
  const Icon = KIND_ICONS[kind] ?? Inventory2OutlinedIcon;
  const name = text.name(group.name);
  const ordered = readingOrder(cards);

  const date = (value: string, withTime = true) =>
    formatDate(value, platform, locale, { withTime });
  const originOf = (card: Card) => {
    const marker =
      (card.author.state === 'demoted' && t('approvalAuthorDemoted')) ||
      (card.author.state === 'deleted' && t('approvalAuthorDeleted'));
    return [card.author.name, marker, date(card.createdAt)]
      .filter(Boolean)
      .join(' · ');
  };
  const decidedOf = (card: Card) =>
    card.decidedAt
      ? [
          card.deciderName &&
            t('approvalDecidedBy', { name: card.deciderName }),
          date(card.decidedAt),
        ]
          .filter(Boolean)
          .join(' · ')
      : undefined;

  // What all the cards have in common is said once, at the top.
  const origin = shared(cards, originOf);
  const status = shared(cards, (card) => card.status);
  const decided = shared(cards, (card) => decidedOf(card) ?? '');
  const reason = shared(cards, (card) => card.reason);
  const settled =
    status !== undefined && decided !== undefined && reason !== undefined;
  const isFolded = foldDecided && settled && FOLDED_STATUSES.includes(status);
  const reasonText = settled ? text.rejectReason(reason) : null;
  const soonest = cards
    .filter((card) => card.status === 'WAITING')
    .map((card) => card.expiresAt)
    .sort()[0];
  const expiresSoon =
    soonest && new Date(soonest).getTime() - Date.now() < EXPIRES_SOON_MS;

  const open = onApprove || onReject ? ordered.filter(isDecidable) : [];
  const many = open.length > 1;
  const isPicking = picking && many;
  const picked = open.filter((card) => pickedIds.includes(card.id));
  const chosen = isPicking ? picked : open;

  /** What must be approved before the card and is not among `together`. */
  const neededBy = (card: Card, together: Card[]) =>
    card.waitsFor.filter(
      ({ id }) =>
        !decidedIds?.has(id) && !together.some((other) => other.id === id),
    );
  // Something may wait for a change of another thing: that one goes first.
  const isBlocked = (card: Card): boolean =>
    neededBy(card, open).length > 0 ||
    open.some(
      (parent) => card.parentIds.includes(parent.id) && isBlocked(parent),
    );
  const approvable = isPicking
    ? chosen
    : chosen.filter((card) => !isBlocked(card));
  const needed = new Map(
    (isPicking ? chosen : open)
      .flatMap((card) => neededBy(card, isPicking ? chosen : open))
      .map((need) => [need.id, need]),
  );
  const canApprove = approvable.length > 0 && !(isPicking && needed.size > 0);
  const dismissable = onDismiss
    ? cards.filter((card) => card.actions.dismiss)
    : [];

  const selectable =
    !isPicking &&
    open.length > 0 &&
    open.every((card) => isSelectable(card) && !isBlocked(card));
  const selected = selectable && open.every((card) => isSelected?.(card));

  let approveLabel = t('approvalActionApprove');
  let rejectLabel = t('approvalActionReject');
  if (isPicking || (many && approvable.length < open.length)) {
    approveLabel = t('approvalApproveCount', { count: approvable.length });
  } else if (many) approveLabel = t('approvalApproveAll');
  if (isPicking)
    rejectLabel = t('approvalRejectCount', { count: chosen.length });
  else if (many) rejectLabel = t('approvalRejectAll');

  const button = {
    minHeight: 44,
    flex: { xs: '1 1 0', sm: '0 0 auto' },
    lineHeight: 1.2,
  } as const;
  const also = chosen.reduce(
    (most, card) => Math.max(most, card.waitingChildren),
    0,
  );
  // Those inside the bundle are on the screen; only others need a word.
  const alsoRejected = many ? 0 : also;

  const actions = (open.length > 0 || dismissable.length > 0) && (
    <Box
      sx={{
        gridArea: 'actions',
        display: 'flex',
        gap: 1,
        alignItems: 'flex-start',
        p: { xs: 1.5, sm: 2 },
        pt: { xs: 1.5, sm: 0, md: 2 },
      }}
    >
      {dismissable.length > 0 && (
        <Button
          variant="outlined"
          color="inherit"
          disabled={busy}
          onClick={() => onDismiss!(dismissable)}
          sx={button}
        >
          {t('approvalActionDismiss')}
        </Button>
      )}
      {open.length > 0 && onReject && (
        <Button
          variant="outlined"
          color="error"
          disabled={busy || chosen.length === 0}
          onClick={() => onReject(chosen)}
          sx={button}
        >
          {rejectLabel}
        </Button>
      )}
      {open.length > 0 && onApprove && (
        <ButtonGroup
          variant="contained"
          color="success"
          disabled={busy}
          sx={{ flex: button.flex }}
        >
          <Button
            disabled={busy || !canApprove}
            onClick={() => onApprove(approvable)}
            sx={{ minHeight: 44, flex: 1, lineHeight: 1.2 }}
          >
            {approveLabel}
          </Button>
          {many && (
            <Button
              aria-label={t('approvalChooseChanges')}
              title={t('approvalChooseChanges')}
              aria-expanded={isPicking}
              onClick={() => {
                setPicking(!isPicking);
                setPickedIds([]);
                if (selected) onSelectChange?.(open, false);
              }}
              sx={{ minHeight: 44, minWidth: 44, px: 0 }}
            >
              {isPicking ? <KeyboardArrowUpIcon /> : <KeyboardArrowDownIcon />}
            </Button>
          )}
        </ButtonGroup>
      )}
    </Box>
  );

  let heading = '';
  return (
    <Paper
      component="article"
      variant="outlined"
      sx={{
        minWidth: 0,
        borderRadius: 2,
        overflow: 'hidden',
        borderLeft: `4px solid ${main}`,
        display: 'grid',
        gridTemplateColumns: {
          xs: 'minmax(0, 1fr)',
          md: 'minmax(0, 1fr) auto',
        },
        gridTemplateAreas: {
          xs: '"head" "body" "actions"',
          md: '"head actions" "body body"',
        },
        ...(selected && { boxShadow: 3, bgcolor: '#f3f8ff' }),
      }}
    >
      <Box
        sx={{
          gridArea: 'head',
          display: 'flex',
          alignItems: 'center',
          gap: 1.5,
          minWidth: 0,
          p: { xs: 1.5, sm: 2 },
        }}
      >
        {onSelectChange && selectable && (
          <Checkbox
            checked={selected}
            disabled={busy}
            onChange={(event) => onSelectChange(open, event.target.checked)}
            inputProps={{ 'aria-label': `${t('approvalSelect')}: ${name}` }}
            sx={{ width: 44, height: 44, m: -1 }}
          />
        )}
        <Avatar
          variant="rounded"
          src={group.pictureUrl ?? undefined}
          alt=""
          sx={{ width: 52, height: 52, bgcolor: tint, color: main }}
        >
          <Icon />
        </Avatar>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Box
            sx={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 0.75,
            }}
          >
            <Typography variant="body2" fontWeight={700} sx={{ color: main }}>
              {t(typeKey(type, kind))}
            </Typography>
            {settled && status !== 'WAITING' && (
              <Chip
                size="small"
                color={STATUS_COLORS[status] ?? 'default'}
                label={text.status(status)}
              />
            )}
          </Box>
          <Typography
            component="h3"
            fontWeight={600}
            fontSize={18}
            lineHeight={1.3}
            sx={WRAP}
          >
            {name}
          </Typography>
          {origin && (
            <Typography
              variant="caption"
              color="text.secondary"
              component="div"
              sx={WRAP}
            >
              {origin}
            </Typography>
          )}
          {settled && decided && (
            <Typography
              variant="caption"
              color="text.secondary"
              component="div"
              sx={WRAP}
            >
              {decided}
            </Typography>
          )}
          {expiresSoon && (
            <Typography variant="caption" color="warning.dark" component="div">
              {t('approvalExpiresOn', { date: date(soonest, false) })}
            </Typography>
          )}
        </Box>
      </Box>

      <Box sx={{ gridArea: 'body', minWidth: 0 }}>
        {reasonText && (
          <Typography
            variant="body2"
            sx={{ px: { xs: 1.5, sm: 2 }, pb: 1.25, ...WRAP }}
          >
            {t('approvalReasonLabel', { reason: reasonText })}
          </Typography>
        )}
        {isPicking && (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ px: { xs: 1.5, sm: 2 }, pb: 1.25 }}
          >
            {t('approvalPickHint')}
          </Typography>
        )}
        {(needed.size > 0 || (alsoRejected > 0 && onReject)) && (
          <Box sx={{ px: { xs: 1.5, sm: 2 }, pb: 1.25 }}>
            {needed.size > 0 && (
              <Alert severity="info" sx={{ py: 0, ...WRAP }}>
                {t('approvalApproveFirst', {
                  names: [...needed.values()]
                    .map(
                      (need) =>
                        `${t(typeKey('new', need.kind))} «${text.name(
                          need.name,
                        )}»`,
                    )
                    .join(', '),
                })}
              </Alert>
            )}
            {alsoRejected > 0 && onReject && (
              <Typography variant="body2" color="text.secondary">
                {t('approvalRejectsAlso', { count: alsoRejected })}
              </Typography>
            )}
          </Box>
        )}
        {(isFolded ? [] : ordered).map((card) => {
          // A price of a product says which one, once for all its fields.
          const isOther =
            card.kind !== kind || text.name(card.itemName) !== name;
          const title = isOther
            ? `${t(typeKey(changeType(card), card.kind))}: ${text.name(
                card.itemName,
              )}`
            : '';
          const isRepeat = title === heading;
          heading = title;
          const pickable = isPicking && open.includes(card);
          return (
            <ApprovalChange
              key={card.id}
              card={card}
              title={isRepeat ? undefined : title}
              showStatus={!settled}
              origin={origin ? undefined : originOf(card)}
              decided={decidedOf(card)}
              busy={busy}
              onWithdraw={onWithdraw}
              onCorrect={onCorrect}
              {...(pickable && {
                picked: pickedIds.includes(card.id),
                onPick: (on: boolean) =>
                  setPickedIds((ids) =>
                    on
                      ? [...ids, card.id]
                      : ids.filter((other) => other !== card.id),
                  ),
              })}
            />
          );
        })}
      </Box>
      {actions}
    </Paper>
  );
}
