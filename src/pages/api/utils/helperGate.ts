/**
 * The one gate for a Helper's section 3 changes: Admin and Superuser routes
 * carry on as before, a Helper's request is answered here and becomes
 * suggestions. Nothing live is written.
 *
 *   if (isHelperGrade(grade)) {
 *     return sendForApproval(res, userId, () => someRequest(req.body));
 *   }
 */
import fs from 'node:fs/promises';
import os from 'node:os';

import {
  SENT_FOR_APPROVAL,
  SentForApprovalData,
  SUGGESTION_BLOCKED,
  SUGGESTION_HELD,
  SUGGESTION_INVALID,
  SUGGESTION_LIMIT,
  SUGGESTION_NOTHING_CHANGED,
} from '@/lib/approvalCodes';
import dbClient from '@/lib/dbClient';
import {
  BatchOutcome,
  suggestChanges,
  withdrawSuggestion,
} from '@/lib/suggestions/engine';
import { CREATE_FIELD, isPlaceholder } from '@/lib/suggestions/placeholders';
import type { HelperForm, HelperRequest } from '@/lib/suggestions/requests';
import refuseHelperWrite from '@/pages/api/utils/refuseHelperWrite';
import type { ResponseApi } from '@/pages/lib/types';
import multiparty from 'multiparty';
import type { NextApiRequest, NextApiResponse } from 'next';

/**
 * A Helper's multipart form. Uploads land in the temp directory, never among
 * the shop's media, and are removed at once: no covered action takes a file.
 */
export function readHelperForm(req: NextApiRequest): Promise<HelperForm> {
  const form = new multiparty.Form({
    uploadDir: os.tmpdir(),
    maxFilesSize: 1024 * 1024 * 10,
  });
  return new Promise((resolve, reject) => {
    form.parse(req, async (err, fields, files) => {
      if (err) {
        reject(err);
        return;
      }
      const uploads = Object.values(
        (files ?? {}) as Record<string, { path: string }[]>,
      ).flat();
      await Promise.all(
        uploads.map(({ path }) => fs.unlink(path).catch(() => undefined)),
      );
      resolve({ fields: fields ?? {}, hasFiles: uploads.length > 0 });
    });
  });
}

function refuse(
  res: NextApiResponse<ResponseApi>,
  status: number,
  code: string,
  message: string,
  data?: object,
): void {
  res.status(status).json({ success: false, code, message, data });
}

function answerRefusal(
  res: NextApiResponse<ResponseApi>,
  outcome: Extract<BatchOutcome, { ok: false }>,
): void {
  const holder = { holderName: outcome.heldBy };
  switch (outcome.code) {
    case 'HELD_BY_OTHER':
      refuse(res, 409, SUGGESTION_HELD, 'Already waiting for approval', holder);
      break;
    case 'DELETE_WAITING':
    case 'INSIDE_WAITING':
    case 'BEING_APPLIED':
      refuse(res, 409, SUGGESTION_BLOCKED, 'Another change is waiting', holder);
      break;
    case 'TOO_MANY_WAITING':
      refuse(res, 429, SUGGESTION_LIMIT, 'Too many changes are waiting');
      break;
    case 'ITEM_NOT_FOUND':
      refuse(res, 404, SUGGESTION_INVALID, 'Not found');
      break;
    default:
      // The handler's reason is what the direct change would have said.
      refuse(res, 400, SUGGESTION_INVALID, outcome.reason ?? outcome.code);
  }
}

/**
 * Answers a Helper's request: 202 SENT_FOR_APPROVAL, or why nothing was
 * stored. All of the request's changes are stored, or none. Taking back a new
 * thing that still waits answers 200.
 */
export async function sendForApproval(
  res: NextApiResponse<ResponseApi>,
  userId: string | undefined,
  read: () => Promise<HelperRequest>,
): Promise<void> {
  try {
    const request = await read();
    if ('needsApproval' in request) {
      refuseHelperWrite(res);
      return;
    }
    if ('status' in request) {
      refuse(res, request.status, SUGGESTION_INVALID, request.message);
      return;
    }

    const user = await dbClient.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, name: true },
    });
    if ('withdrawOnly' in request) {
      const { ok } = await withdrawSuggestion(request.withdrawOnly, user.id);
      if (!ok) {
        refuse(res, 409, SUGGESTION_BLOCKED, 'Another change is waiting');
        return;
      }
      res.status(200).json({
        success: true,
        message: 'Withdrawn',
        data: { replaced: [request.withdrawOnly] },
      });
      return;
    }
    const author = { id: user.id, name: user.name };
    const outcome = await suggestChanges(
      request.changes.map((change) => ({ ...change, author })),
    );
    if (outcome.ok === false) {
      answerRefusal(res, outcome);
      return;
    }
    const superseded: string[] = [];
    // eslint-disable-next-line no-restricted-syntax
    for (const id of request.supersedes ?? []) {
      // eslint-disable-next-line no-await-in-loop
      if ((await withdrawSuggestion(id, author.id)).ok) superseded.push(id);
    }
    if (outcome.suggestions.length === 0) {
      const replaced: string[] = [...superseded];
      if (request.withdraw != null) {
        const withdrawn = await withdrawSuggestion(request.withdraw, author.id);
        if (withdrawn.ok) replaced.push(request.withdraw);
      }
      refuse(res, 400, SUGGESTION_NOTHING_CHANGED, 'Nothing changed', {
        replaced,
      });
      return;
    }
    const placeholderIds = outcome.suggestions
      .filter((row) => row.field === CREATE_FIELD && isPlaceholder(row.itemId))
      .map((row) => row.itemId);
    const data: SentForApprovalData = {
      suggestionIds: outcome.suggestions.map((row) => row.id),
      replaced: [...outcome.replaced, ...superseded],
      ...(placeholderIds.length > 0 && { placeholderIds }),
    };
    res.status(202).json({
      success: false,
      code: SENT_FOR_APPROVAL,
      message: 'Sent for approval',
      data,
    });
  } catch (error) {
    console.error('src/pages/api/utils/helperGate.ts', error);
    res
      .status(500)
      .json({ success: false, message: "Couldn't send for approval" });
  }
}
