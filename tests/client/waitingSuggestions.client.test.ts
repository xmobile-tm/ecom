// @vitest-environment jsdom

import type { ApprovalCard } from '@/lib/suggestions/apiTypes';
import useWaitingSuggestions from '@/pages/components/admin/approvals/useWaitingSuggestions';
import WaitingSuggestionsNote, {
  WaitingSuggestionsView,
} from '@/pages/components/admin/approvals/WaitingSuggestionsNote';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { reportHelperRefusal } from '@/pages/lib/helperRefusal';
import { useUserContext } from '@/pages/lib/UserContext';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));

const card = (id: string, over: Partial<ApprovalCard> = {}) =>
  ({
    id,
    status: 'WAITING',
    itemName: `Item ${id}`,
    lines: [{ label: 'approvalFieldPriceUsd', from: '700', to: '650' }],
    waitingChildren: 0,
    failureReason: null,
    actions: { withdraw: true },
    ...over,
  }) as ApprovalCard;

type Call = { path: string; method: string; body?: object };
const fetchMock = vi.fn();
let waiting: ApprovalCard[];
let total: number | undefined;

const calls = () => fetchMock.mock.calls.map(([call]) => call as Call);
const reads = () => calls().filter((call) => call.method === 'GET');

const signIn = (grade: string | null) =>
  vi.mocked(useUserContext).mockReturnValue({
    user: grade ? { id: 'me', grade } : null,
    accessToken: grade ? 'token' : null,
  } as never);

const note = (props: object = {}) =>
  createElement(WaitingSuggestionsNote, {
    itemType: 'product',
    ids: 'p1',
    ...props,
  });

beforeEach(() => {
  signIn('ADMIN');
  waiting = [card('a'), card('b')];
  total = undefined;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (call: Call) => {
    if (call.method === 'POST') {
      const { id } = call.body as { id: string };
      waiting = waiting.filter((c) => c.id !== id);
      return { success: true, data: {} };
    }
    return {
      success: true,
      data: { total: total ?? waiting.length, items: waiting },
    };
  });
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchMock as never);
});

afterEach(cleanup);

describe('waiting suggestions note', { timeout: 30_000 }, () => {
  it('tells an Admin how many wait and links to Approvals', async () => {
    total = 120;
    renderWithProviders(note());
    await screen.findByText(/120 changes are waiting for approval/);
    expect(
      screen.getByRole('link', { name: 'View' }).getAttribute('href'),
    ).toBe('/admin/approvals');
    expect(screen.queryByRole('button')).toBeNull();
    expect(reads().map((c) => c.path)).toEqual([
      '/api/approvals/item?itemType=product&id=p1',
    ]);
  });

  it('asks once for several ids, again only when the refresh key changes', async () => {
    const { rerender } = renderWithProviders(
      note({ ids: ['b', undefined, 'a', 'b'], refreshKey: 0 }),
    );
    await screen.findByRole('alert');
    expect(reads()[0].path).toBe('/api/approvals/item?itemType=product&id=a,b');
    rerender(note({ ids: ['a', 'b'], refreshKey: 0 }));
    expect(reads()).toHaveLength(1);
    waiting = [];
    rerender(note({ ids: ['a', 'b'], refreshKey: 1 }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(reads()).toHaveLength(2);
  });

  it('asks for the whole kind only when told to', async () => {
    renderWithProviders(note({ itemType: 'brand', ids: 'all' }));
    await screen.findByRole('alert');
    expect(reads()[0].path).toBe('/api/approvals/item?itemType=brand');
  });

  it('asks nothing without an id or for a customer', () => {
    renderWithProviders(note({ ids: [undefined] }));
    renderWithProviders(note({ ids: '' }));
    signIn('FREE');
    renderWithProviders(note());
    signIn(null);
    renderWithProviders(note());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows nothing when the load fails', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    const { container } = renderWithProviders(note());
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('lets a Helper withdraw after a confirmation', async () => {
    signIn('HELPER');
    waiting = [card('a')];
    const onWithdrawn = vi.fn();
    renderWithProviders(note({ onWithdrawn }));
    await screen.findByText(/Your 1 change is waiting/);
    screen.getByText('Price (USD): 700 → 650');
    expect(screen.queryByRole('link')).toBeNull();

    await userEvent.click(
      screen.getByRole('button', { name: 'Withdraw: Item a' }),
    );
    const panel = await screen.findByRole('dialog');
    expect(onWithdrawn).not.toHaveBeenCalled();
    await userEvent.click(
      within(panel).getByRole('button', { name: 'Yes, withdraw' }),
    );

    // The list is gone, the confirmation that it worked stays.
    await screen.findByText('Withdrawn.');
    await waitFor(() => expect(screen.queryByText(/is waiting/)).toBeNull());
    expect(onWithdrawn).toHaveBeenCalledTimes(1);
    expect(calls().find((c) => c.method === 'POST')).toMatchObject({
      path: '/api/approvals/own',
      body: { id: 'a', action: 'withdraw' },
    });
  });

  it('shows a Helper three at first and points to the rest', async () => {
    signIn('HELPER');
    waiting = ['a', 'b', 'c', 'd'].map((id) => card(id));
    total = 101;
    renderWithProviders(note());
    await screen.findByText('Item a');
    expect(screen.queryByText('Item d')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Show more' }));
    screen.getByText('Item d');
    screen.getByRole('link', { name: 'See all in My suggestions' });
  });

  it('loads again, once, after saves sent for approval', async () => {
    signIn('HELPER');
    waiting = [];
    renderWithProviders(note());
    await waitFor(() => expect(reads()).toHaveLength(1));
    waiting = [card('a')];
    act(() => {
      reportHelperRefusal({ success: false, code: 'SENT_FOR_APPROVAL' });
      reportHelperRefusal({ success: false, code: 'SENT_FOR_APPROVAL' });
    });
    await screen.findByText('Item a');
    expect(reads()).toHaveLength(2);
  });

  it('shares one request between the parts of a screen', async () => {
    const Screen = () => {
      const data = useWaitingSuggestions({
        itemType: 'category',
        ids: 'all',
      });
      return createElement(
        'div',
        null,
        ...['a', 'b', 'none'].map((id) =>
          createElement(WaitingSuggestionsView, {
            key: id,
            data,
            filter: (c: ApprovalCard) => c.id === id,
          }),
        ),
      );
    };
    renderWithProviders(createElement(Screen));
    await waitFor(() =>
      expect(screen.getAllByText(/1 change is waiting/)).toHaveLength(2),
    );
    expect(reads()).toHaveLength(1);
  });
});
