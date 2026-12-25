// @vitest-environment jsdom
import { waitingImageRefusal } from '@/lib/approvalCodes';
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchWithoutCreds, useFetchWithCreds } from '@/pages/lib/fetch';
import {
  HELPER_REFUSAL_MESSAGE_KEY,
  isHelperRefusal,
  reportHelperRefusal,
  subscribeHelperRefusal,
} from '@/pages/lib/helperRefusal';
import { addEditCategory, deleteCategory } from '@/pages/lib/utils';

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({ setAccessToken: vi.fn() }),
}));

const refusal = {
  success: false,
  code: 'HELPER_NEEDS_APPROVAL',
  message: 'Server wording',
};

const respondWith = (body: object) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body))),
  );

describe('helper refusal', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('notifies subscribers and swaps in the translation key', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeHelperRefusal(listener);

    const reported = reportHelperRefusal(refusal);

    expect(reported.message).toBe(HELPER_REFUSAL_MESSAGE_KEY);
    expect(isHelperRefusal(reported)).toBe(true);
    expect(isHelperRefusal(new Error(reported.message))).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    reportHelperRefusal(refusal);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('leaves other responses alone', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeHelperRefusal(listener);
    const other = { success: false, message: 'nameTaken' };

    expect(reportHelperRefusal(other)).toBe(other);
    expect(isHelperRefusal(other)).toBe(false);
    expect(isHelperRefusal(undefined)).toBe(false);
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('is reported by both wrappers and by a raw write call', async () => {
    respondWith(refusal);
    const listener = vi.fn();
    const unsubscribe = subscribeHelperRefusal(listener);
    const { result } = renderHook(() => useFetchWithCreds());

    const responses = [
      await fetchWithoutCreds('/api/colors', 'POST', {}),
      await result.current({
        accessToken: 'token',
        path: '/api/colors',
        method: 'POST',
      }),
      await deleteCategory('id', 'token'),
    ];

    responses.forEach((response) => {
      expect(response.success).toBe(false);
      expect(response.message).toBe(HELPER_REFUSAL_MESSAGE_KEY);
    });
    expect(listener).toHaveBeenCalledTimes(3);
    unsubscribe();
  });
});

describe('helper change sent for approval', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('counts as not saved and says what happened', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeHelperRefusal(listener);

    const sent = reportHelperRefusal({
      success: false,
      code: 'SENT_FOR_APPROVAL',
      message: 'Sent for approval',
    });
    const held = reportHelperRefusal({
      success: false,
      code: 'SUGGESTION_HELD',
      message: 'Already waiting for approval',
      data: { holderName: 'Aman' },
    });

    expect(isHelperRefusal(sent)).toBe(true);
    expect(isHelperRefusal(new Error(sent.message))).toBe(true);
    expect(isHelperRefusal(held)).toBe(true);
    expect(listener.mock.calls).toEqual([
      [{ key: 'helperSentForApproval', severity: 'info' }],
      [
        {
          key: 'helperSuggestionHeld',
          values: { name: 'Aman' },
          severity: 'warning',
        },
      ],
    ]);
    unsubscribe();
  });

  it.each(['add', 'edit'] as const)(
    'does not let the category %s form treat a 202 as saved',
    async (type) => {
      const fetchMock = vi.fn(
        async () =>
          new Response(
            JSON.stringify({ success: false, code: 'SENT_FOR_APPROVAL' }),
            { status: 202 },
          ),
      );
      vi.stubGlobal('fetch', fetchMock);

      await expect(
        addEditCategory({
          type,
          formJson: { categoryNameInEnglish: 'Phones' },
          categoryImageUrl: undefined,
          categoryImageFile: undefined,
          selectedCategoryId: 'id',
          accessToken: 'token',
          setCategories: vi.fn(),
        }),
      ).rejects.toThrow('helperSentForApproval');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );
});

describe('waiting picture refused', () => {
  it('tells a Helper that the waiting area is full', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeHelperRefusal(listener);
    const { status, resp } = waitingImageRefusal({
      code: 'FULL',
      message: 'Full',
    });

    expect(status).toBe(409);
    expect(resp).toMatchObject({
      success: false,
      code: 'SUGGESTION_IMAGES_FULL',
    });
    expect(reportHelperRefusal(resp).message).toBe('helperWaitingImagesFull');
    expect(listener).toHaveBeenCalledWith({
      key: 'helperWaitingImagesFull',
      severity: 'warning',
    });
    unsubscribe();
  });

  it('answers a bad picture like other invalid changes', () => {
    expect(
      waitingImageRefusal({ code: 'INVALID', message: 'Not an image' }),
    ).toEqual({
      status: 400,
      resp: {
        success: false,
        code: 'SUGGESTION_INVALID',
        message: 'Not an image',
      },
    });
  });
});
