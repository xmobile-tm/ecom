import type {
  ApprovalAnswerData,
  ApprovalCard,
  ApprovalValue,
} from '@/lib/suggestions/apiTypes';
import { ConfirmPanel } from '@/pages/components/admin/approvals/DecisionPanels';
import { useApprovalText } from '@/pages/components/admin/approvals/text';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { Alert, TextField, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

const LANGUAGES = ['ru', 'en', 'tk', 'ch', 'tr'];
/** The texts of each kind of new thing that can be typed over. */
const FIELDS: Record<
  string,
  { key: string; label: string; perLanguage?: boolean }[]
> = {
  'category.create': [
    { key: 'name', label: 'approvalFieldName', perLanguage: true },
  ],
  'brand.create': [{ key: 'name', label: 'approvalFieldName' }],
  'price.create': [
    { key: 'name', label: 'approvalFieldName' },
    { key: 'price', label: 'approvalFieldPriceUsd' },
    { key: 'salePriceTmt', label: 'approvalFieldSalePrice' },
  ],
  'product.create': [
    { key: 'name', label: 'approvalFieldName', perLanguage: true },
    {
      key: 'description',
      label: 'approvalFieldDescription',
      perLanguage: true,
    },
  ],
};

type Wanted = Record<string, ApprovalValue>;
type Draft = Record<string, string>;

/**
 * A new thing that still waits is on no edit screen, so its author corrects it
 * from its card.
 */
export const canCorrect = (card: ApprovalCard): boolean =>
  card.actions.correct && card.action in FIELDS;

/** A stored `{"ru": …}` string; a plain one counts as English. */
function textMap(value: ApprovalValue | undefined): Draft {
  if (typeof value !== 'string' || value === '') return {};
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === 'object') return parsed as Draft;
  } catch {
    // Not JSON.
  }
  return { en: value };
}

const draftKey = (key: string, language?: string) =>
  language ? `${key}.${language}` : key;

function draftOf(card: ApprovalCard): Draft {
  const wanted = card.wantedValue as Wanted;
  const draft: Draft = {};
  FIELDS[card.action].forEach(({ key, perLanguage }) => {
    if (!perLanguage) {
      draft[key] = String(wanted[key] ?? '');
      return;
    }
    const texts = textMap(wanted[key]);
    LANGUAGES.forEach((language) => {
      draft[draftKey(key, language)] = texts[language] ?? '';
    });
  });
  return draft;
}

/** The wanted value with what was typed over; the rest stays as it was. */
export function correctedValue(card: ApprovalCard, draft: Draft): Wanted {
  const wanted = card.wantedValue as Wanted;
  const before = draftOf(card);
  const next: Wanted = { ...wanted };
  FIELDS[card.action].forEach(({ key, perLanguage }) => {
    if (!perLanguage) {
      if (draft[key] === before[key]) return;
      const typed = draft[key].trim();
      next[key] = key === 'salePriceTmt' && typed === '' ? null : typed;
      return;
    }
    const changed = LANGUAGES.filter(
      (language) =>
        draft[draftKey(key, language)] !== before[draftKey(key, language)],
    );
    if (changed.length === 0) return;
    const texts = textMap(wanted[key]);
    changed.forEach((language) => {
      const typed = draft[draftKey(key, language)].trim();
      if (typed) texts[language] = typed;
      else delete texts[language];
    });
    next[key] =
      Object.keys(texts).length === 0 && key === 'description'
        ? null
        : JSON.stringify(texts);
  });
  // Manat that was typed for the old dollar price is worked out again.
  if (card.action === 'price.create' && next.price !== wanted.price) {
    next.priceInTmt = null;
    next.displayPriceTmt = null;
  }
  return next;
}

/**
 * `ask(card)`, then `<CorrectPanel>` with what this returns. `onSent` is called
 * once the new version waits for approval.
 */
export function useCorrect(
  accessToken: string | null | undefined,
  onSent: () => void | Promise<void>,
) {
  const t = useTranslations();
  const text = useApprovalText();
  const fetchWithCreds = useFetchWithCreds();
  const [card, setCard] = useState<ApprovalCard | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const running = useRef(false);

  const ask = (next: ApprovalCard) => {
    if (running.current) return;
    setError(null);
    setSent(false);
    setDraft(draftOf(next));
    setCard(next);
  };

  const cancel = () => {
    if (!running.current) setCard(null);
  };

  const confirm = async () => {
    if (!card || !accessToken || running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await fetchWithCreds<ApprovalAnswerData>({
        accessToken,
        path: '/api/approvals/own',
        method: 'POST',
        body: {
          id: card.id,
          action: 'correct',
          newValue: correctedValue(card, draft),
        },
      });
      if (res.success) {
        setCard(null);
        setSent(true);
        await onSent();
      } else {
        // The panel stays, with what was typed.
        setError(
          text.failureReason(res.data?.reason ?? null) ??
            t('approvalActionError'),
        );
      }
    } catch {
      setError(t('approvalActionError'));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return {
    card,
    draft,
    type: (key: string, value: string) =>
      setDraft((old) => ({ ...old, [key]: value })),
    busy,
    error,
    notice: sent
      ? { severity: 'success' as const, message: t('helperSentForApproval') }
      : null,
    closeNotice: () => setSent(false),
    ask,
    cancel,
    confirm,
  };
}

export default function CorrectPanel({
  correct,
}: {
  correct: ReturnType<typeof useCorrect>;
}) {
  const t = useTranslations();
  const text = useApprovalText();
  const { card, draft, type, busy, error, cancel, confirm } = correct;

  return (
    <ConfirmPanel
      open={!!card}
      title={t('approvalActionCorrect')}
      confirmLabel={t('approvalActionCorrect')}
      busy={busy}
      onCancel={cancel}
      onConfirm={confirm}
    >
      {card && (
        <>
          <Typography fontWeight={600}>{text.name(card.itemName)}</Typography>
          {FIELDS[card.action].flatMap(({ key, label, perLanguage }) =>
            (perLanguage ? LANGUAGES : [undefined]).map((language) => (
              <TextField
                key={draftKey(key, language)}
                label={
                  language
                    ? `${t(label)} · ${text.language(language)}`
                    : t(label)
                }
                value={draft[draftKey(key, language)] ?? ''}
                onChange={(event) =>
                  type(draftKey(key, language), event.target.value)
                }
                disabled={busy}
                multiline={key === 'description'}
                maxRows={6}
                inputMode={
                  key === 'price' || key === 'salePriceTmt'
                    ? 'decimal'
                    : undefined
                }
                fullWidth
              />
            )),
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </>
      )}
    </ConfirmPanel>
  );
}
