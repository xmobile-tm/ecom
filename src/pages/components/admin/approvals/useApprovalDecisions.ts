import type {
  ApprovalAnswerData,
  ApprovalBulkData,
  ApprovalBulkResult,
  ApprovalCard,
  ApprovalCode,
} from '@/lib/suggestions/apiTypes';
import {
  isRisky,
  isSelectable,
  parentsFirst,
} from '@/pages/components/admin/approvals/bundle';
import type { RejectWhy } from '@/pages/components/admin/approvals/DecisionPanels';
import { useApprovalText } from '@/pages/components/admin/approvals/text';
import type { ApprovalListHook } from '@/pages/components/admin/approvals/useApprovalList';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import type { ResponseApi } from '@/pages/lib/types';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

/** The server's limit for one bulk call. */
export const MAX_SELECTED = 20;

export type ApprovalNotice = {
  severity: 'success' | 'info' | 'warning' | 'error';
  message: string;
  /** Bulk: one per change that was not done. */
  lines?: string[];
};

type Tally = { done: number; lines: string[] };

export type ApprovalPanel =
  /** `cards`: all to approve, of which some need the "Are you sure?". */
  | { type: 'approve'; cards: ApprovalCard[] }
  /** `card` is set when only one card is rejected. */
  | { type: 'reject'; ids: string[]; card?: ApprovalCard }
  | {
      type: 'children';
      ids: string[];
      card?: ApprovalCard;
      why: RejectWhy;
      dependents: ApprovalCard[];
      /** Bulk: what the first call already did. */
      tally: Tally;
      /** Bulk: what to say about `ids` when the answer is no. */
      kept: string[];
    };

/** Refusals that are a question or say nothing about the card itself. */
const NOT_ON_CARD: ApprovalCode[] = [
  'CONFIRM_REQUIRED',
  'HAS_WAITING_CHILDREN',
  'ONE_BY_ONE',
];

const CODE_WORDS: Partial<Record<ApprovalCode, string>> = {
  NOT_WAITING: 'approvalSomeoneElse',
  BEING_APPLIED: 'approvalStatusApplying',
  EXPIRED: 'approvalStatusExpired',
  OUTDATED: 'approvalStatusOutdated',
  ALREADY_DONE: 'approvalStatusAlreadyDone',
  FAILED: 'approvalFailedHalfDone',
  ONE_BY_ONE: 'approvalOneByOne',
  ERROR: 'approvalActionError',
  PARENT_NOT_APPROVED: 'approvalWaitsFor',
  PARENT_NOT_WAITING: 'approvalWaitsFor',
};

/**
 * Approve, reject and dismiss, one call at a time: a second tap while one is
 * running does nothing. Nothing is ever sent again by itself.
 */
export default function useApprovalDecisions(
  list: ApprovalListHook,
  accessToken: string | null | undefined,
  /** Changes with the tab and filters: the selection does not survive it. */
  viewKey: string,
) {
  const t = useTranslations();
  const text = useApprovalText();
  const fetchWithCreds = useFetchWithCreds();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [panel, setPanel] = useState<ApprovalPanel | null>(null);
  const [notice, setNotice] = useState<ApprovalNotice | null>(null);

  useEffect(() => {
    setPicked([]);
    setPanel(null);
    setNotice(null);
  }, [viewKey]);

  const selectable = new Set(
    list.cards.filter(isSelectable).map((card) => card.id),
  );
  const selected = picked.filter((id) => selectable.has(id));

  const nameOf = (id: string) => {
    const card = list.cards.find((other) => other.id === id);
    return card ? text.name(card.itemName) : '';
  };

  const why = (code?: ApprovalCode, data?: ApprovalAnswerData) => {
    if (code === 'HAS_WAITING_CHILDREN') {
      return t('approvalRejectsAlso', { count: data?.waitingChildren ?? 0 });
    }
    const word = code && CODE_WORDS[code];
    if (word) return t(word);
    const reason = text.failureReason(data?.reason ?? null);
    return reason
      ? t('approvalFailureLabel', { reason })
      : t('approvalFailureGeneric');
  };

  /** Shows the card as it is now, keeping why it was refused on it. */
  const apply = (
    id: string,
    ok: boolean,
    code?: ApprovalCode,
    data?: ApprovalAnswerData,
  ) =>
    list.updateCard(id, (old) => {
      if (code === 'NOT_FOUND') return null;
      const card = data?.card ?? old;
      if (ok || (code && NOT_ON_CARD.includes(code))) return card;
      if (card.status !== 'WAITING') return card;
      return {
        ...card,
        failureReason:
          data?.reason ??
          card.failureReason ??
          (code && CODE_WORDS[code]) ??
          'approvalFailureGeneric',
      };
    });

  const send = <T>(path: string, body: object) =>
    fetchWithCreds<T>({
      accessToken: accessToken!,
      path: `/api/approvals/${path}`,
      method: 'POST',
      body,
    }) as Promise<ResponseApi<T> & { code?: ApprovalCode }>;

  const run = async (work: () => Promise<void>) => {
    if (running.current || !accessToken) return;
    running.current = true;
    setBusy(true);
    setNotice(null);
    try {
      await work();
    } catch {
      setPanel(null);
      setNotice({ severity: 'error', message: t('approvalActionError') });
    } finally {
      running.current = false;
      setBusy(false);
      list.refreshCounts();
    }
  };

  const one = async (
    path: 'approve' | 'reject' | 'dismiss',
    card: ApprovalCard,
    body: object,
  ) => {
    const res = await send<ApprovalAnswerData>(path, { id: card.id, ...body });
    const { success, code, data } = res;
    if (success && path === 'dismiss') list.updateCard(card.id, () => null);
    else apply(card.id, success, code, data);
    return res;
  };

  const report = (name: string, code?: ApprovalCode, data?: object) =>
    setNotice({
      severity: code === 'FAILED' || code === 'ERROR' ? 'error' : 'warning',
      message: `${name}: ${why(code, data)}`,
    });

  const sendApprove = (card: ApprovalCard, confirmed: boolean) =>
    run(async () => {
      const res = await one(
        'approve',
        card,
        confirmed ? { confirmed: true } : {},
      );
      const current = res.data?.card ?? card;
      if (res.code === 'CONFIRM_REQUIRED' && !confirmed) {
        setPanel({ type: 'approve', cards: [current] });
        return;
      }
      setPanel(null);
      if (res.success) {
        setNotice({ severity: 'success', message: t('approvalDoneApproved') });
        // Nothing to draw the new state from.
        if (!res.data?.card) await list.reload();
      } else report(text.name(card.itemName), res.code, res.data);
    });

  const tallyNotice = ({ done, lines }: Tally): ApprovalNotice => ({
    severity: lines.length ? 'warning' : 'success',
    message: t('approvalBulkSummary', { done, left: lines.length }),
    lines,
  });

  /** One bundle may be more than a call takes: then several, one by one. */
  const bulk = async (
    action: 'approve' | 'reject',
    ids: string[],
    body: { confirmed?: string[] } & Record<string, unknown> = {},
  ) => {
    const known = parentsFirst(
      list.cards.filter((card) => ids.includes(card.id)),
    ).map((card) => card.id);
    let ordered = ids;
    if (ids.length > MAX_SELECTED) {
      ordered = [...known, ...ids.filter((id) => !known.includes(id))];
      // Children first, so that rejecting a parent takes nothing unasked.
      if (action === 'reject') ordered.reverse();
    }
    const results: ApprovalBulkResult[] = [];
    for (let from = 0; from < ordered.length; from += MAX_SELECTED) {
      // eslint-disable-next-line no-await-in-loop
      const res = await send<ApprovalBulkData>('bulk', {
        action,
        ids: ordered.slice(from, from + MAX_SELECTED),
        ...body,
      });
      if (!res.success || !res.data) {
        setPanel(null);
        setNotice({ severity: 'error', message: why(res.code, undefined) });
        return null;
      }
      res.data.results.forEach((result) =>
        apply(result.id, result.ok, result.code, result),
      );
      results.push(...res.data.results);
    }
    return results;
  };

  const line = (result: ApprovalBulkResult) => {
    const name = result.card
      ? text.name(result.card.itemName)
      : nameOf(result.id);
    return `${name}: ${why(result.code, result)}`;
  };

  const tallyOf = (results: ApprovalBulkResult[]): Tally => ({
    done: results.filter((result) => result.ok).length,
    lines: results.filter((result) => !result.ok).map(line),
  });

  const sendApproveMany = (cards: ApprovalCard[], confirmed: string[]) =>
    run(async () => {
      const results = await bulk(
        'approve',
        cards.map((card) => card.id),
        confirmed.length > 0 ? { confirmed } : {},
      );
      if (!results) return;
      setPanel(null);
      const tally = tallyOf(results);
      setNotice(
        tally.lines.length > 0
          ? tallyNotice(tally)
          : { severity: 'success', message: t('approvalDoneApproved') },
      );
    });

  /** The changes of one thing, all or some. */
  const approve = (cards: ApprovalCard[]) => {
    if (running.current) return;
    if (cards.length > 1) {
      if (cards.some(isRisky)) setPanel({ type: 'approve', cards });
      else sendApproveMany(cards, []);
    } else if (isRisky(cards[0])) setPanel({ type: 'approve', cards });
    else sendApprove(cards[0], false);
  };

  const confirmApprove = () => {
    if (panel?.type !== 'approve') return;
    const { cards } = panel;
    if (cards.length > 1) {
      sendApproveMany(
        cards,
        cards.filter(isRisky).map((card) => card.id),
      );
    } else sendApprove(cards[0], true);
  };

  const approveSelected = () =>
    run(async () => {
      const results = await bulk('approve', selected);
      if (!results) return;
      setPicked([]);
      setNotice(tallyNotice(tallyOf(results)));
    });

  const reject = (cards: ApprovalCard[]) => {
    if (running.current) return;
    setPanel({
      type: 'reject',
      ids: cards.map((card) => card.id),
      ...(cards.length === 1 && { card: cards[0] }),
    });
  };

  const rejectSelected = () => {
    if (running.current || !selected.length) return;
    setPanel({ type: 'reject', ids: selected });
  };

  const submitReject = (reason: RejectWhy) => {
    if (panel?.type !== 'reject') return;
    const { card, ids } = panel;
    run(async () => {
      if (card) {
        const res = await one('reject', card, reason);
        if (res.code === 'HAS_WAITING_CHILDREN') {
          setPanel({
            type: 'children',
            ids,
            card,
            why: reason,
            dependents: res.data?.dependents ?? [],
            tally: { done: 0, lines: [] },
            kept: [],
          });
          return;
        }
        setPanel(null);
        if (res.success) {
          setNotice({
            severity: 'success',
            message: t('approvalDoneRejected'),
          });
          if (!res.data?.card) await list.reload();
        } else report(text.name(card.itemName), res.code, res.data);
        return;
      }
      const results = await bulk('reject', ids, reason);
      if (!results) return;
      const asked = results.filter(
        (result) => result.code === 'HAS_WAITING_CHILDREN',
      );
      const tally = tallyOf(results.filter((r) => !asked.includes(r)));
      // Those still asked about stay ticked, in case the answer is no.
      const over = results.filter((result) => !asked.includes(result));
      setPicked((old) =>
        old.filter((id) => !over.some((result) => result.id === id)),
      );
      if (!asked.length) {
        setPanel(null);
        setNotice(tallyNotice(tally));
        return;
      }
      const dependents = new Map(
        asked
          .flatMap((result) => result.dependents ?? [])
          .map((dependent) => [dependent.id, dependent]),
      );
      setPanel({
        type: 'children',
        ids: asked.map((result) => result.id),
        why: reason,
        dependents: [...dependents.values()],
        tally,
        kept: asked.map(line),
      });
    });
  };

  const confirmChildren = () => {
    if (panel?.type !== 'children') return;
    const { card, ids, why: reason, tally } = panel;
    run(async () => {
      const body = { ...reason, withChildren: true };
      if (card) {
        const res = await one('reject', card, body);
        setPanel(null);
        if (!res.success) {
          report(text.name(card.itemName), res.code, res.data);
          return;
        }
        setNotice({ severity: 'success', message: t('approvalDoneRejected') });
      } else {
        const results = await bulk('reject', ids, body);
        if (!results) return;
        const second = tallyOf(results);
        setPanel(null);
        setPicked((old) => old.filter((id) => !ids.includes(id)));
        setNotice(
          tallyNotice({
            done: tally.done + second.done,
            lines: [...tally.lines, ...second.lines],
          }),
        );
      }
      // The dependents were rejected too.
      await list.reload();
    });
  };

  const cancel = () => {
    if (running.current) return;
    // The first bulk call has done its part already: say what it did.
    if (panel?.type === 'children' && !panel.card) {
      setNotice(
        tallyNotice({
          done: panel.tally.done,
          lines: [...panel.tally.lines, ...panel.kept],
        }),
      );
    }
    setPanel(null);
  };

  const dismiss = (cards: ApprovalCard[]) =>
    run(async () => {
      // eslint-disable-next-line no-restricted-syntax
      for (const card of cards) {
        // eslint-disable-next-line no-await-in-loop
        const res = await one('dismiss', card, {});
        if (!res.success) {
          report(text.name(card.itemName), res.code, res.data);
          return;
        }
      }
      setNotice({ severity: 'success', message: t('approvalDoneDismissed') });
    });

  const toggle = (cards: ApprovalCard[], checked: boolean) => {
    const ids = cards.map((card) => card.id);
    const others = selected.filter((id) => !ids.includes(id));
    if (checked && others.length + ids.length > MAX_SELECTED) {
      setNotice({
        severity: 'info',
        message: t('approvalSelectionLimit', { max: MAX_SELECTED }),
      });
      return;
    }
    setPicked(checked ? [...others, ...ids] : others);
  };

  return {
    busy,
    selected,
    panel,
    notice,
    closeNotice: () => setNotice(null),
    toggle,
    clear: () => setPicked([]),
    approve,
    confirmApprove,
    approveSelected,
    reject,
    rejectSelected,
    submitReject,
    confirmChildren,
    cancel,
    dismiss,
  };
}
