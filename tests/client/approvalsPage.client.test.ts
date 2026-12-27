// @vitest-environment jsdom

import type { ApprovalCard as Card } from '@/lib/suggestions/apiTypes';
import ApprovalsPage from '@/pages/admin/approvals.page';
import { APPROVALS_WAITING_EVENT } from '@/pages/components/admin/AdminBadgesContext';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({
  useFetchWithCreds: vi.fn(),
  useFetchBlobWithCreds: vi.fn(() => vi.fn()),
}));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  default: ({ children }: { children: unknown }) => children,
}));

let dialogArgs: unknown;
vi.mock('@/pages/components/AddEditProductDialog', () => ({
  default: (props: { args: unknown; handleClose: () => void }) => {
    dialogArgs = props.args;
    return createElement(
      'button',
      { 'data-testid': 'product-form', onClick: props.handleClose },
      'close form',
    );
  },
}));

const actions = {
  approve: true,
  reject: true,
  correct: false,
  withdraw: false,
  dismiss: false,
};
const none = { ...actions, approve: false, reject: false };

const card = (id: string, over: Partial<Card> = {}): Card => ({
  id,
  status: 'WAITING',
  action: 'price.edit',
  kind: 'price',
  itemId: id,
  field: 'amount',
  groupId: id,
  parentIds: [],
  waitsFor: [],
  itemName: `Item ${id}`,
  pictureUrl: null,
  group: { key: `price:${id}`, name: `Item ${id}`, pictureUrl: null },
  lines: [{ label: 'approvalFieldPriceUsd', from: '700', to: '650' }],
  warnings: [],
  needsConfirm: false,
  isDeletion: false,
  waitingChildren: 0,
  author: { id: 'u-1', name: 'Merdan', state: 'active' },
  isMine: false,
  createdAt: '2026-12-20T10:00:00.000Z',
  expiresAt: '2027-01-03T10:00:00.000Z',
  deciderName: null,
  decidedAt: null,
  reason: null,
  failureReason: null,
  dismissed: false,
  actions,
  ...over,
});

const page = (items: Card[], nextCursor: string | null = null) => ({
  success: true,
  data: {
    items,
    nextCursor,
    counts: { waiting: 7, outdated: 2 },
    authors: [{ id: 'u-1', name: 'Merdan', state: 'active' }],
  },
});

type Call = { path: string; method: string; body?: Record<string, unknown> };
type Answer = (call: Call) => unknown;

const fetchMock = vi.fn();
let listAnswer: Answer;
let writeAnswer: Answer;

const calls = () => fetchMock.mock.calls.map(([call]) => call as Call);
const writes = () => calls().filter((call) => call.method === 'POST');
const lists = () =>
  calls().filter((call) => call.path.startsWith('/api/approvals?'));

const signIn = (grade: string) =>
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'me', grade },
    accessToken: 'token',
  } as never);

const show = () => renderWithProviders(createElement(ApprovalsPage));
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const article = (id: string) =>
  screen.getByText(`Item ${id}`).closest('article') as HTMLElement;
const tick = (id: string) =>
  screen.getByRole('checkbox', { name: `Select: Item ${id}` });

beforeEach(() => {
  signIn('ADMIN');
  listAnswer = () => page([card('a'), card('b')]);
  writeAnswer = () => ({ success: true, data: {} });
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (call: Call) => {
    if (call.path === '/api/approvals/counts') {
      return { success: true, data: { waiting: 6, outdated: 2 } };
    }
    return call.method === 'GET' ? listAnswer(call) : writeAnswer(call);
  });
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchMock as never);
});

afterEach(cleanup);

describe('Approvals page', { timeout: 30_000 }, () => {
  it('switches tabs and filters, and drops a late answer', async () => {
    let answerLate: (value: unknown) => void = () => {};
    listAnswer = ({ path }) => {
      if (path.includes('tab=outdated')) {
        return new Promise((resolve) => {
          answerLate = resolve;
        });
      }
      if (path.includes('tab=history')) return page([]);
      return page([card('a')]);
    };
    const user = userEvent.setup();
    show();
    await screen.findByText('Item a');
    expect(screen.getByRole('tab', { name: /Waiting\s*7/ })).toBeTruthy();

    await user.click(screen.getByRole('tab', { name: /Outdated/ }));
    expect(screen.queryByText('Item a')).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'History' }));
    await screen.findByText('No history yet.');
    answerLate(page([card('late')]));
    await Promise.resolve();
    expect(screen.queryByText('Item late')).toBeNull();

    await user.click(screen.getByRole('combobox', { name: /Helper/ }));
    await user.click(screen.getByRole('option', { name: 'Merdan' }));
    await screen.findByText('Nothing matches these filters.');
    await user.click(screen.getByRole('combobox', { name: /Kind/ }));
    await user.click(screen.getByRole('option', { name: 'Brands' }));
    await waitFor(() =>
      expect(lists().at(-1)?.path).toBe(
        '/api/approvals?tab=history&kind=brand&author=u-1',
      ),
    );
  });

  it('shows a load error with retry, then loads more by cursor', async () => {
    let fail = true;
    listAnswer = ({ path }) => {
      if (fail) throw new Error('offline');
      return path.includes('cursor=')
        ? { success: true, data: { items: [card('b')], nextCursor: null } }
        : page([card('a')], '1_a');
    };
    const user = userEvent.setup();
    show();
    await screen.findByText('Could not load the list.');
    fail = false;
    await user.click(button('Try again'));
    await screen.findByText('Item a');

    await user.click(button('Show more'));
    await screen.findByText('Item b');
    expect(screen.getByText('Item a')).toBeTruthy();
    expect(lists().at(-1)?.path).toContain('cursor=1_a');
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('asks before approving a big change and sends confirmed', async () => {
    listAnswer = () => page([card('a', { needsConfirm: true })]);
    writeAnswer = () => ({
      success: true,
      data: { card: card('a', { status: 'APPROVED', actions: none }) },
    });
    const user = userEvent.setup();
    show();
    await screen.findByText('Item a');
    await user.click(button('Approve'));
    expect(writes()).toHaveLength(0);
    const dialog = screen.getByRole('dialog', { name: 'Are you sure?' });
    await user.click(
      within(dialog).getByRole('button', { name: 'Yes, approve' }),
    );
    await screen.findByText('Approved.');
    expect(writes()[0].body).toEqual({ id: 'a', confirmed: true });
    expect(calls().at(-1)?.path).toBe('/api/approvals/counts');
  });

  it('asks when the server wants a confirmation', async () => {
    writeAnswer = ({ body }) =>
      body?.confirmed
        ? { success: true, data: {} }
        : {
            success: false,
            code: 'CONFIRM_REQUIRED',
            data: { card: card('a') },
          };
    const user = userEvent.setup();
    show();
    await screen.findByText('Item a');
    await user.click(
      within(article('a')).getByRole('button', { name: 'Approve' }),
    );
    await user.click(
      await screen.findByRole('button', { name: 'Yes, approve' }),
    );
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[1].body).toEqual({ id: 'a', confirmed: true });
  });

  it('lists what goes too, then rejects with children and reloads', async () => {
    writeAnswer = ({ body }) =>
      body?.withChildren
        ? { success: true, data: {} }
        : {
            success: false,
            code: 'HAS_WAITING_CHILDREN',
            data: {
              card: card('a'),
              waitingChildren: 1,
              dependents: [card('kid')],
            },
          };
    const user = userEvent.setup();
    show();
    await screen.findByText('Item a');
    await user.click(
      within(article('a')).getByRole('button', { name: 'Reject' }),
    );
    let dialog = screen.getByRole('dialog', { name: 'Reject 1 change' });
    await user.click(
      within(dialog).getByRole('button', { name: 'Wrong price' }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));

    dialog = await screen.findByRole('dialog', { name: 'Are you sure?' });
    expect(within(dialog).getByText('Item kid: Price (USD)')).toBeTruthy();
    const loaded = lists().length;
    await user.click(
      within(dialog).getByRole('button', { name: 'Reject them all' }),
    );
    await screen.findByText('Rejected.');
    expect(writes()[1].body).toEqual({
      id: 'a',
      preset: 'WRONG_PRICE',
      withChildren: true,
    });
    await waitFor(() => expect(lists().length).toBe(loaded + 1));
  });

  it('keeps a refusal reason on the card', async () => {
    writeAnswer = () => ({
      success: false,
      code: 'PARENT_NOT_APPROVED',
      data: { card: card('a') },
    });
    const user = userEvent.setup();
    show();
    await screen.findByText('Item a');
    await user.click(
      within(article('a')).getByRole('button', { name: 'Approve' }),
    );
    expect(
      await within(article('a')).findByText(
        'Could not be applied: Needs another waiting change approved first',
      ),
    ).toBeTruthy();
  });

  it('shows the fresh card when someone else decided it', async () => {
    writeAnswer = () => ({
      success: false,
      code: 'NOT_WAITING',
      data: {
        card: card('a', {
          status: 'REJECTED',
          deciderName: 'Aman',
          actions: none,
        }),
      },
    });
    const user = userEvent.setup();
    show();
    await screen.findByText('Item a');
    await user.click(
      within(article('a')).getByRole('button', { name: 'Approve' }),
    );
    await screen.findByText('Item a: Someone else decided it first.');
    expect(within(article('a')).getByText('Rejected')).toBeTruthy();
    expect(within(article('a')).queryByRole('button')).toBeNull();
  });

  it('sends one request for a double tap and says a network error', async () => {
    let drop: (reason: Error) => void = () => {};
    writeAnswer = () =>
      new Promise((_, reject) => {
        drop = reject;
      });
    const user = userEvent.setup();
    show();
    await screen.findByText('Item a');
    const approve = within(article('a')).getByRole('button', {
      name: 'Approve',
    });
    await user.dblClick(approve);
    expect(writes()).toHaveLength(1);
    drop(new Error('offline'));
    await screen.findByText(
      'Something went wrong. Reload to see what happened.',
    );
    expect(writes()).toHaveLength(1);
  });

  it('approves the selection and says what was not done', async () => {
    writeAnswer = () => ({
      success: true,
      data: {
        results: [
          {
            id: 'a',
            ok: true,
            card: card('a', { status: 'APPROVED', actions: none }),
          },
          { id: 'b', ok: false, code: 'ONE_BY_ONE', card: card('b') },
        ],
      },
    });
    const user = userEvent.setup();
    show();
    await screen.findByText('Item a');
    await user.click(tick('a'));
    await user.click(tick('b'));
    await user.click(button('Approve selected'));
    await screen.findByText('1 done, 1 not done');
    expect(
      screen.getByText(
        'Item b: Deletions and big price jumps must be approved one by one.',
      ),
    ).toBeTruthy();
    expect(writes()[0].body).toEqual({ action: 'approve', ids: ['a', 'b'] });
    expect(screen.queryByTestId('approval-selection-bar')).toBeNull();
  });

  it('resends only the refused ids with children on bulk reject', async () => {
    writeAnswer = ({ body }) => ({
      success: true,
      data: {
        results: body?.withChildren
          ? [{ id: 'b', ok: true }]
          : [
              { id: 'a', ok: true },
              {
                id: 'b',
                ok: false,
                code: 'HAS_WAITING_CHILDREN',
                waitingChildren: 1,
                dependents: [card('kid')],
                card: card('b'),
              },
            ],
      },
    });
    const user = userEvent.setup();
    show();
    await screen.findByText('Item a');
    await user.click(tick('a'));
    await user.click(tick('b'));
    await user.click(button('Reject selected'));
    await user.click(
      within(
        screen.getByRole('dialog', { name: 'Reject 2 changes' }),
      ).getByRole('button', { name: 'Reject' }),
    );
    await user.click(
      await screen.findByRole('button', { name: 'Reject them all' }),
    );
    await screen.findByText('2 done, 0 not done');
    expect(writes()[1].body).toEqual({
      action: 'reject',
      ids: ['b'],
      withChildren: true,
    });
  });

  it('stops the selection at 20', async () => {
    listAnswer = () =>
      page(Array.from({ length: 21 }, (_, i) => card(`n${i}`)));
    const user = userEvent.setup();
    show();
    await screen.findByText('Item n0');
    const boxes = screen.getAllByRole('checkbox');
    for (const box of boxes) await user.click(box);
    expect(screen.getByText('20 of 20 selected')).toBeTruthy();
    expect(screen.getByText('You can select up to 20 at once.')).toBeTruthy();
  });

  it('dismisses an outdated card', async () => {
    listAnswer = () =>
      page([
        card('a', {
          status: 'OUTDATED',
          actions: { ...none, dismiss: true },
        }),
      ]);
    const user = userEvent.setup();
    show();
    await screen.findByText('Item a');
    await user.click(button('Dismiss'));
    expect(await screen.findByText('Dismissed.')).toBeTruthy();
    expect(screen.queryByText('Item a')).toBeNull();
    expect(writes()[0].path).toBe('/api/approvals/dismiss');
  });

  it('reports every fresh count to the menu, and none on a failed load', async () => {
    const reported: number[] = [];
    const listen = (event: Event) =>
      reported.push((event as CustomEvent<number>).detail);
    window.addEventListener(APPROVALS_WAITING_EVENT, listen);
    let fail = true;
    listAnswer = ({ path }) => {
      if (fail) throw new Error('offline');
      return path.includes('tab=outdated')
        ? page([
            card('a', {
              status: 'OUTDATED',
              actions: { ...none, dismiss: true },
            }),
          ])
        : page([card('b')]);
    };
    const user = userEvent.setup();
    show();
    await screen.findByText('Could not load the list.');
    expect(reported).toEqual([]);

    fail = false;
    await user.click(button('Try again'));
    await screen.findByText('Item b');
    expect(reported).toEqual([7]);

    await user.click(screen.getByRole('tab', { name: /Outdated/ }));
    await screen.findByText('Item a');
    // The same number again: the menu may have polled another one since.
    expect(reported).toEqual([7, 7]);

    await user.click(button('Dismiss'));
    await waitFor(() => expect(reported).toEqual([7, 7, 6]));
    window.removeEventListener(APPROVALS_WAITING_EVENT, listen);
  });
});

describe('Changes of one thing', { timeout: 30_000 }, () => {
  const group: Card['group'] = {
    key: 'product:p',
    name: 'Phone',
    pictureUrl: null,
  };
  const part = (id: string, over: Partial<Card> = {}) =>
    card(id, {
      kind: 'product',
      itemId: 'p',
      itemName: 'Phone',
      group,
      ...over,
    });
  const brandNew = part('new', {
    action: 'product.create',
    field: 'create',
    waitingChildren: 1,
  });
  const text = part('text', {
    parentIds: ['new'],
    waitsFor: [{ id: 'new', kind: 'product', name: 'Phone' }],
  });
  const jump = card('jump', {
    group,
    itemName: 'Phone 1TB',
    needsConfirm: true,
    warnings: ['approvalWarningBigChange'],
  });
  const allDone = ({ body }: Call) => ({
    success: true,
    data: {
      results: (body!.ids as string[]).map((id) => ({
        id,
        ok: true,
        card: part(id, { status: 'APPROVED', actions: none }),
      })),
    },
  });
  const boxes = () => screen.getAllByRole('checkbox');

  beforeEach(() => {
    listAnswer = () => page([text, brandNew]);
    writeAnswer = allDone;
  });

  it('approves them all with one button', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByText('New product');
    expect(screen.getAllByRole('article')).toHaveLength(1);
    await user.click(button('Approve all'));
    await screen.findByText('Approved.');
    expect(writes()).toHaveLength(1);
    expect(writes()[0].path).toBe('/api/approvals/bulk');
    expect(writes()[0].body).toMatchObject({ action: 'approve' });
    expect(new Set(writes()[0].body!.ids as string[])).toEqual(
      new Set(['new', 'text']),
    );
    expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
    // Done: only its header stays.
    expect(screen.getByText('Approved')).toBeTruthy();
    expect(screen.queryByTestId('approval-change')).toBeNull();
  });

  it('approves only the ticked ones, and not before what they need', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByText('New product');
    await user.click(button('Choose changes one by one'));
    expect(boxes()).toHaveLength(2);
    expect(button('Approve (0)')).toHaveProperty('disabled', true);

    await user.click(boxes()[1]);
    expect(button('Approve (1)')).toHaveProperty('disabled', true);
    expect(screen.getByText('Approve first: New product «Phone»')).toBeTruthy();

    await user.click(boxes()[1]);
    await user.click(boxes()[0]);
    writeAnswer = () => ({ success: true, data: {} });
    await user.click(button('Approve (1)'));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].body).toEqual({ id: 'new' });
  });

  it('asks once about the risky ones and names them as confirmed', async () => {
    listAnswer = () => page([part('plain'), jump]);
    const user = userEvent.setup();
    show();
    await screen.findByText('Price change: Phone 1TB');
    // Never part of a selection over several things.
    expect(screen.queryByRole('checkbox')).toBeNull();
    await user.click(button('Approve all'));
    const dialog = screen.getByRole('dialog', { name: 'Are you sure?' });
    expect(within(dialog).getByText('Phone 1TB')).toBeTruthy();
    await user.click(
      within(dialog).getByRole('button', { name: 'Yes, approve' }),
    );
    await screen.findByText('Approved.');
    expect(writes()[0].body).toEqual({
      action: 'approve',
      ids: ['plain', 'jump'],
      confirmed: ['jump'],
    });
  });

  it('waits for a new thing outside the bundle, until it is approved', async () => {
    const parent = card('cat', {
      kind: 'category',
      action: 'category.create',
      field: 'create',
      itemName: 'Watches',
      group: { key: 'category:new-c', name: 'Watches', pictureUrl: null },
    });
    const moved = part('move', {
      parentIds: ['cat'],
      waitsFor: [{ id: 'cat', kind: 'category', name: 'Watches' }],
    });
    listAnswer = () => page([parent, moved]);
    writeAnswer = () => ({
      success: true,
      data: {
        card: {
          ...parent,
          status: 'APPROVED',
          actions: none,
          group: { ...parent.group, key: 'category:real' },
        },
      },
    });
    const user = userEvent.setup();
    show();
    const note = 'Approve first: New category «Watches»';
    await screen.findByText(note);
    const approve = (name: string) =>
      within(
        screen.getByRole('heading', { name }).closest('article')!,
      ).getByRole('button', { name: 'Approve' });
    expect(approve('Phone')).toHaveProperty('disabled', true);
    await user.click(approve('Watches'));
    await waitFor(() => expect(screen.queryByText(note)).toBeNull());
    expect(approve('Phone')).toHaveProperty('disabled', false);
  });

  it('sends more than 20 in several calls, parents first', async () => {
    const kids = Array.from({ length: 24 }, (_, i) =>
      part(`k${i}`, { parentIds: ['new'] }),
    );
    listAnswer = () => page([...kids, brandNew]);
    const user = userEvent.setup();
    show();
    await screen.findByText('New product');
    await user.click(button('Approve all'));
    await screen.findByText('Approved.');
    const sent = writes().map((call) => call.body!.ids as string[]);
    expect(sent.map((ids) => ids.length)).toEqual([20, 5]);
    expect(sent[0][0]).toBe('new');
  });

  it('rejects them all with one reason', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByText('New product');
    await user.click(button('Reject all'));
    const dialog = screen.getByRole('dialog', { name: 'Reject 2 changes' });
    await user.click(
      within(dialog).getByRole('button', { name: 'Not needed' }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].body).toMatchObject({
      action: 'reject',
      preset: 'NOT_NEEDED',
    });
  });
});

describe("a Helper's My suggestions", { timeout: 30_000 }, () => {
  const own = { ...none, correct: true, withdraw: true };
  const mine = (id: string, over: Partial<Card> = {}) =>
    card(id, { isMine: true, actions: own, ...over });
  const withdrawn = (id: string) =>
    mine(id, { status: 'WITHDRAWN', actions: none });
  const askWithdraw = async (
    user: ReturnType<typeof userEvent.setup>,
    id: string,
  ) => {
    await user.click(
      within(article(id)).getByRole('button', { name: 'Withdraw' }),
    );
    return screen.getByRole('dialog', { name: 'Withdraw this change?' });
  };

  beforeEach(() => {
    signIn('HELPER');
    listAnswer = () => page([mine('a'), mine('b')]);
  });

  it('offers only Withdraw: nothing to decide, select or filter by', async () => {
    listAnswer = () =>
      page([
        mine('a', { failureReason: 'approvalFailNameTaken' }),
        card('r', {
          status: 'REJECTED',
          reason: 'approvalReasonWrongPrice',
          actions: none,
        }),
        card('o', { status: 'OUTDATED', actions: none }),
      ]);
    show();
    await screen.findByText('Item a');
    expect(screen.getByText(/go live only after an admin/)).toBeTruthy();
    expect(screen.getByText('Reason: Wrong price')).toBeTruthy();
    expect(
      screen.getByText('Could not be applied: This name is already taken.'),
    ).toBeTruthy();
    expect(within(article('o')).getByText('Outdated')).toBeTruthy();
    expect(
      screen.queryByRole('button', {
        name: /Approve|Reject|Dismiss|Correct/,
      }),
    ).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('combobox', { name: /Helper/ })).toBeNull();
  });

  it('says whose list is empty', async () => {
    listAnswer = () => page([]);
    const user = userEvent.setup();
    show();
    await screen.findByText('You have no changes waiting for approval.');
    await user.click(screen.getByRole('tab', { name: /Outdated/ }));
    await screen.findByText('None of your changes are outdated.');
  });

  it('asks before withdrawing, then shows the card withdrawn', async () => {
    writeAnswer = () => ({ success: true, data: { card: withdrawn('a') } });
    const user = userEvent.setup();
    show();
    await screen.findByText('Item a');

    let dialog = await askWithdraw(user, 'a');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes()).toHaveLength(0);

    dialog = await askWithdraw(user, 'a');
    await user.click(
      within(dialog).getByRole('button', { name: 'Yes, withdraw' }),
    );
    await screen.findByText('Withdrawn.');
    expect(writes()).toHaveLength(1);
    expect(writes()[0].path).toBe('/api/approvals/own');
    expect(writes()[0].body).toEqual({ id: 'a', action: 'withdraw' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(article('a')).getByText('Withdrawn')).toBeTruthy();
    expect(within(article('a')).queryByRole('button')).toBeNull();
    expect(lists()).toHaveLength(1);
  });

  it('warns about dependent changes and reads the list again', async () => {
    listAnswer = () => page([mine('a', { waitingChildren: 2 })]);
    writeAnswer = () => ({ success: true, data: { card: withdrawn('a') } });
    const user = userEvent.setup();
    show();
    await screen.findByText('Item a');
    const dialog = await askWithdraw(user, 'a');
    expect(
      within(dialog).getByText(
        'Changes that depend on it will be withdrawn too: 2',
      ),
    ).toBeTruthy();
    await user.click(
      within(dialog).getByRole('button', { name: 'Yes, withdraw' }),
    );
    await waitFor(() => expect(lists()).toHaveLength(2));
  });

  it('says it was too late and shows what happened instead', async () => {
    writeAnswer = () => ({
      success: false,
      code: 'NOT_WAITING',
      data: { card: mine('a', { status: 'APPROVED', actions: none }) },
    });
    const user = userEvent.setup();
    show();
    await screen.findByText('Item a');
    const dialog = await askWithdraw(user, 'a');
    await user.click(
      within(dialog).getByRole('button', { name: 'Yes, withdraw' }),
    );
    await screen.findByText('It was already decided, so it was not withdrawn.');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(article('a')).getByText('Approved')).toBeTruthy();
  });

  it('says a network error and keeps the card waiting', async () => {
    writeAnswer = () => Promise.reject(new Error('offline'));
    const user = userEvent.setup();
    show();
    await screen.findByText('Item a');
    const dialog = await askWithdraw(user, 'a');
    await user.click(
      within(dialog).getByRole('button', { name: 'Yes, withdraw' }),
    );
    await screen.findByText(
      'Something went wrong. Reload to see what happened.',
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      within(article('a')).getByRole('button', { name: 'Withdraw' }),
    ).toBeTruthy();
  });

  it('corrects a waiting new price and keeps a refused one open', async () => {
    const created = mine('n', {
      action: 'price.create',
      field: 'create',
      wantedValue: {
        name: 'Case',
        price: '10',
        priceInTmt: '200',
        displayPriceTmt: null,
        salePriceTmt: null,
        categoryId: 'c-1',
      },
    });
    listAnswer = () => page([created]);
    writeAnswer = () => ({ success: false, data: { reason: 'emptyField' } });
    const user = userEvent.setup();
    show();
    await screen.findByText('Item n');

    await user.click(button('Correct'));
    const dialog = screen.getByRole('dialog', { name: 'Correct' });
    const price = within(dialog).getByRole('textbox', { name: 'Price (USD)' });
    await user.clear(price);
    await user.type(price, '12');
    await user.click(within(dialog).getByRole('button', { name: 'Correct' }));
    await within(dialog).findByRole('alert');

    writeAnswer = () => ({ success: true, data: {} });
    const before = lists().length;
    await user.click(within(dialog).getByRole('button', { name: 'Correct' }));
    await waitFor(() => expect(lists().length).toBeGreaterThan(before));
    expect(writes()[1].body).toEqual({
      id: 'n',
      action: 'correct',
      newValue: {
        name: 'Case',
        price: '12',
        // Typed for the old dollar price: worked out again.
        priceInTmt: null,
        displayPriceTmt: null,
        salePriceTmt: null,
        categoryId: 'c-1',
      },
    });
    await screen.findByText(/Sent for approval/);
  });

  it('opens the product form for a waiting new product', async () => {
    const created = mine('p', {
      action: 'product.create',
      kind: 'product',
      itemId: 'new-1',
      field: 'create',
      wantedValue: {
        name: '{"en":"Phone"}',
        description: null,
        categoryId: 'c-1',
        brandId: 'b-1',
        tags: [],
        videoUrls: [],
        price: null,
        isOutOfStock: false,
      },
    });
    // A price waiting for this product is kept as a change of its own.
    const priced = mine('q', {
      action: 'product.edit',
      kind: 'product',
      itemId: 'new-1',
      field: 'price',
      wantedValue: 'new-price',
    });
    listAnswer = ({ path }) =>
      path.startsWith('/api/approvals/item?')
        ? { success: true, data: { total: 2, items: [created, priced] } }
        : page([created]);
    const user = userEvent.setup();
    show();
    await screen.findByText('Item p');

    await user.click(button('Correct'));
    await screen.findByTestId('product-form');
    expect(dialogArgs).toMatchObject({
      id: 'new-1',
      dialogType: 'edit',
      name: '{"en":"Phone"}',
      price: '[new-price]',
      videoUrls: ['', '', ''],
    });
    const before = lists().length;
    await user.click(button('close form'));
    expect(screen.queryByTestId('product-form')).toBeNull();
    await waitFor(() => expect(lists().length).toBeGreaterThan(before));
  });
});
