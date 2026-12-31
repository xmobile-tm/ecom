/**
 * What the Approvals write routes share: the request frame, who is deciding,
 * and how an engine outcome is answered. Every answer carries the card as it is
 * now, so the screen can redraw it without another request.
 */
import dbClient from '@/lib/dbClient';
import type {
  ApprovalAnswerData,
  ApprovalCard,
  ApprovalCode,
} from '@/lib/suggestions/apiTypes';
import type { SuggestionOutcome } from '@/lib/suggestions/engine';
import type { Person } from '@/lib/suggestions/types';
import {
  approvalCards,
  approvalViewer,
  ApprovalViewer,
} from '@/lib/suggestions/view';
import addCors from '@/pages/api/utils/addCors';
import type { BearerActor } from '@/pages/api/utils/staffAuth';
import type { ResponseApi } from '@/pages/lib/types';
import type { NextApiRequest, NextApiResponse } from 'next';
import type { z } from 'zod';

const ANSWERS: Record<ApprovalCode, [status: number, message: string]> = {
  INVALID_REQUEST: [400, 'Invalid request'],
  NOT_FOUND: [404, 'Not found'],
  ITEM_NOT_FOUND: [404, 'The item is gone'],
  UNKNOWN_ACTION: [409, 'This change cannot be applied'],
  REFUSED: [400, 'Not allowed'],
  NOTHING_TO_SUGGEST: [400, 'Nothing changed'],
  HELD_BY_OTHER: [409, 'Already waiting for approval'],
  BEING_APPLIED: [409, 'Being approved right now'],
  TOO_MANY_WAITING: [429, 'Too many changes are waiting'],
  TOO_MANY_AT_ONCE: [400, 'Too many at once'],
  DELETE_WAITING: [409, 'A deletion is waiting'],
  INSIDE_WAITING: [409, 'Changes are waiting inside it'],
  PARENT_NOT_WAITING: [409, 'The change it depends on is not waiting'],
  PARENT_NOT_APPROVED: [409, 'Approve the change it depends on first'],
  PARENT_CLOSED: [409, 'The change it depends on was closed'],
  NOT_WAITING: [409, 'Already decided'],
  EXPIRED: [409, 'Expired'],
  OUTDATED: [409, 'Outdated: the item has changed'],
  ALREADY_DONE: [409, 'Already done'],
  CONFIRM_REQUIRED: [409, 'Confirm the price change'],
  APPLY_REFUSED: [422, 'Could not be applied'],
  FAILED: [
    500,
    'Failed while applying. It may be half done and will not be retried: check the item',
  ],
  HAS_WAITING_CHILDREN: [409, 'Other changes depend on this one'],
  ONE_BY_ONE: [409, 'Approve this one separately'],
  ERROR: [500, 'Something went wrong'],
};

export type ApprovalAnswer = {
  status: number;
  body: ResponseApi<ApprovalAnswerData>;
};

export function refusalAnswer(
  code: ApprovalCode,
  data?: ApprovalAnswerData,
): ApprovalAnswer {
  const [status, message] = ANSWERS[code];
  return { status, body: { success: false, code, message, data } };
}

export function outcomeAnswer(
  outcome: SuggestionOutcome,
  card?: ApprovalCard,
  dependents?: ApprovalCard[],
): ApprovalAnswer {
  if (outcome.ok === true) {
    const { replaced, unchanged } = outcome;
    return {
      status: 200,
      body: { success: true, data: { card, replaced, unchanged } },
    };
  }
  // The reason of these two is raw error text.
  const raw = outcome.code === 'FAILED' || outcome.code === 'ERROR';
  return refusalAnswer(outcome.code, {
    card,
    reason: raw ? undefined : outcome.reason,
    heldBy: outcome.heldBy,
    waitingChildren: outcome.waitingChildren,
    dependents,
  });
}

const dependentsOf = (outcome: SuggestionOutcome) =>
  outcome.ok === false ? outcome.dependents : undefined;

/** One answer per outcome, in order; the cards are read in one go. */
export async function approvalAnswers(
  viewer: ApprovalViewer,
  outcomes: SuggestionOutcome[],
): Promise<ApprovalAnswer[]> {
  // Each row once: in bulk, outcomes may share dependents.
  const rows = new Map(
    outcomes
      .flatMap((outcome) => [
        ...(dependentsOf(outcome) ?? []),
        ...(outcome.suggestion ? [outcome.suggestion] : []),
      ])
      .map((row) => [row.id, row]),
  );
  let cards = new Map<string, ApprovalCard>();
  try {
    const built = await approvalCards(viewer, [...rows.values()]);
    cards = new Map(built.map((card) => [card.id, card]));
  } catch (error) {
    // The decision is made already: answer it, without the cards.
    console.warn('[approvals] could not build the cards', error);
  }
  return outcomes.map((outcome) =>
    outcomeAnswer(
      outcome,
      cards.get(outcome.suggestion?.id ?? ''),
      dependentsOf(outcome)?.flatMap((row) => cards.get(row.id) ?? []),
    ),
  );
}

/** The name as it is now, for the history and the activity log. */
export function readDecider(userId: string | undefined): Promise<Person> {
  return dbClient.user.findUniqueOrThrow({
    where: { id: userId },
    select: { id: true, name: true },
  });
}

type ApprovalRoute<Body> = {
  filepath: string;
  /** One of the bearer checks of `staffAuth`. */
  auth: (
    req: NextApiRequest,
    res: NextApiResponse<ResponseApi>,
  ) => Promise<BearerActor | null>;
  body: z.ZodType<Body, z.ZodTypeDef, unknown>;
  run: (
    body: Body,
    actor: BearerActor,
    res: NextApiResponse<ResponseApi>,
  ) => Promise<SuggestionOutcome>;
};

/** A POST handler acting on one card. */
export function approvalRoute<Body>({
  filepath,
  auth,
  body,
  run,
}: ApprovalRoute<Body>) {
  return async function handler(
    req: NextApiRequest,
    res: NextApiResponse<ResponseApi>,
  ) {
    addCors(res);
    if (req.method !== 'POST') {
      return res
        .status(405)
        .json({ success: false, message: 'Method not allowed' });
    }
    const send = (answer: ApprovalAnswer) =>
      res.status(answer.status).json(answer.body);
    try {
      const actor = await auth(req, res);
      if (!actor) return undefined;
      const parsed = body.safeParse(req.body);
      if (!parsed.success) return send(refusalAnswer('INVALID_REQUEST'));

      const outcome = await run(parsed.data, actor, res);
      const [answer] = await approvalAnswers(approvalViewer(actor), [outcome]);
      return send(answer);
    } catch (error) {
      console.error(filepath, error);
      return send(refusalAnswer('ERROR'));
    }
  };
}
