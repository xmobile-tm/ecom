// @vitest-environment jsdom

import type {
  ApprovalCard as Card,
  ApprovalPicture,
} from '@/lib/suggestions/apiTypes';
import ApprovalBundle from '@/pages/components/admin/approvals/ApprovalBundle';
import {
  groupCards,
  readingOrder,
} from '@/pages/components/admin/approvals/bundle';
import ApprovalPictures from '@/pages/components/admin/approvals/ApprovalPictures';
import CardSummary from '@/pages/components/admin/approvals/CardSummary';
import { useUserContext } from '@/pages/lib/UserContext';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));

const setAccessToken = vi.fn();
const signIn = (accessToken: string) =>
  vi
    .mocked(useUserContext)
    .mockReturnValue({ accessToken, setAccessToken } as never);

const card = (over: Partial<Card> = {}): Card => ({
  id: 'sug-1',
  status: 'WAITING',
  action: 'price.edit',
  kind: 'price',
  itemId: 'item-9',
  field: 'amount',
  groupId: 'grp-1',
  parentIds: [],
  waitsFor: [],
  itemName: 'Phone case',
  pictureUrl: null,
  group: { key: 'product:p-1', name: '{"en":"Galaxy"}', pictureUrl: null },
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
  actions: {
    approve: true,
    reject: true,
    correct: false,
    withdraw: false,
    dismiss: false,
  },
  ...over,
});

const noActions = {
  approve: false,
  reject: false,
  correct: false,
  withdraw: false,
  dismiss: false,
};

const handlers = () => ({
  onApprove: vi.fn(),
  onReject: vi.fn(),
  onDismiss: vi.fn(),
  onWithdraw: vi.fn(),
  onCorrect: vi.fn(),
  onSelectChange: vi.fn(),
});

type Props = Parameters<typeof ApprovalBundle>[0];
const show = ({
  card: only,
  ...props
}: Omit<Props, 'cards'> & { card: Card }) =>
  renderWithProviders(
    createElement(ApprovalBundle, { cards: [only], ...props }),
    { locale: 'en' },
  );

const buttons = () =>
  screen.queryAllByRole('button').map((button) => button.textContent);

beforeEach(() => signIn('token'));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('CardSummary', () => {
  it('says a deletion removes, without arrows', () => {
    const { container } = renderWithProviders(
      createElement(CardSummary, {
        card: card({
          isDeletion: true,
          field: 'delete',
          lines: [{ label: 'approvalFieldName', from: 'Old case', to: null }],
        }),
      }),
      { locale: 'en' },
    );
    expect(screen.getByText('Deletion. This will disappear:')).toBeTruthy();
    expect(screen.getByRole('listitem').textContent).toBe('Name: Old case');
    expect(container.textContent).not.toContain('→');
  });
});

describe('ApprovalBundle of one change', () => {
  it('shows the buttons the actions allow, reject left of approve', async () => {
    const on = handlers();
    const shown = card();
    show({ card: shown, ...on });
    expect(buttons()).toEqual(['Reject', 'Approve']);
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(on.onApprove).toHaveBeenCalledWith([shown]);
    await userEvent.click(screen.getByRole('checkbox'));
    expect(on.onSelectChange).toHaveBeenCalledWith([shown], true);
  });

  it("gives a Helper's card no approve, reject or selection", () => {
    show({
      card: card({
        action: 'brand.create',
        field: 'create',
        wantedValue: { name: 'Acme' },
        actions: { ...noActions, withdraw: true, correct: true },
      }),
      ...handlers(),
    });
    expect(buttons()).toEqual(['Withdraw', 'Correct']);
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  // A change of a live thing is redone on its own screen.
  it('offers no Correct on anything but a new thing', () => {
    show({
      card: card({ actions: { ...noActions, correct: true } }),
      ...handlers(),
    });
    expect(buttons()).toEqual([]);
  });

  it('shows a value that stays the same once', () => {
    show({
      card: card({
        lines: [{ label: 'approvalFieldBrand', from: 'Acme', to: 'Acme' }],
      }),
    });
    const line = screen.getByTestId('approval-line');
    expect(line.textContent).toBe('BrandAcme');
  });

  it('shows no button without its handler', () => {
    show({ card: card() });
    expect(buttons()).toEqual([]);
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it.each([{ isDeletion: true }, { needsConfirm: true }])(
    'keeps %j out of the selection',
    (over) => {
      show({ card: card(over), ...handlers() });
      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(buttons()).toEqual(['Reject', 'Approve']);
    },
  );

  it('says was, suggested and now on an outdated card', () => {
    show({
      card: card({
        status: 'OUTDATED',
        actions: { ...noActions, dismiss: true },
        lines: [
          {
            label: 'approvalFieldPriceUsd',
            from: '700',
            to: '650',
            live: '680',
          },
        ],
      }),
      ...handlers(),
    });
    expect(screen.getByTestId('approval-line').textContent).toContain(
      'Was700Suggested650Now680',
    );
    expect(screen.getByText('Outdated')).toBeTruthy();
    expect(buttons()).toEqual(['Dismiss']);
  });

  it('highlights the changed words of a long text and names the language', () => {
    const { container } = show({
      card: card({
        lines: [
          {
            label: 'approvalFieldDescription',
            locale: 'ru',
            from: 'A good phone\nwith a case',
            to: 'A great phone\nwith a case',
          },
        ],
      }),
    });
    const changed = (side: string) =>
      [...container.querySelectorAll(`mark[data-changed="${side}"]`)].map(
        (mark) => mark.textContent,
      );
    expect(changed('from')).toEqual(['good']);
    expect(changed('to')).toEqual(['great']);
    expect(screen.getByText(/Description · /)).toBeTruthy();
  });

  it('says what a deletion removes, without arrows', () => {
    const { container } = show({
      card: card({
        isDeletion: true,
        field: 'delete',
        lines: [{ label: 'approvalFieldName', from: 'Old case', to: null }],
        warnings: ['approvalWarningDelete'],
      }),
    });
    expect(screen.getByText(/^Delete price/)).toBeTruthy();
    expect(screen.getByText('This price will be deleted.')).toBeTruthy();
    expect(screen.getByTestId('approval-line').textContent).toBe(
      'NameOld case',
    );
    expect(container.textContent).not.toContain('→');
  });

  it('shows the history of a decided card', () => {
    show({
      card: card({
        status: 'REJECTED',
        actions: noActions,
        deciderName: 'Aman',
        decidedAt: '2026-12-21T10:00:00.000Z',
        reason: 'approvalReasonWrongPrice',
        author: { id: 'u-1', name: 'Merdan', state: 'demoted' },
      }),
    });
    expect(screen.getByText('Rejected')).toBeTruthy();
    expect(screen.getByText('Reason: Wrong price')).toBeTruthy();
    expect(screen.getByText(/Decided by Aman/)).toBeTruthy();
    expect(screen.getByText(/No longer a Helper/)).toBeTruthy();
    expect(screen.queryByText(/Expires/)).toBeNull();
  });

  it('puts words for a key inside a longer value', () => {
    show({
      card: card({
        lines: [
          {
            label: 'approvalFieldVariants',
            from: 'XL, approvalItemGone',
            to: 'XL',
          },
        ],
      }),
    });
    expect(screen.getByTestId('approval-line').textContent).not.toContain(
      'approval',
    );
  });

  it('never shows ids, keys or raw JSON', () => {
    const { container } = show({
      card: card({
        itemName: '{"en":"Case","ru":"Чехол"}',
        field: 'create',
        lines: [{ label: 'approvalFieldName', from: null, to: '{"en":"New"}' }],
        pictures: {
          before: [],
          after: [
            {
              key: 'waiting:secret.webp',
              url: null,
              needsAuth: false,
              change: 'added',
              main: true,
            },
          ],
        },
        wantedValue: { productId: 'item-9' },
      }),
    });
    expect(screen.getByTestId('approval-line').textContent).toBe('NameNew');
    expect(container.innerHTML).not.toMatch(
      /sug-1|item-9|grp-1|price\.edit|secret|[{}]"|approval[A-Z]\w+(?!-)\b</,
    );
  });
});

describe('How a change reads', () => {
  const line = (over: Partial<Card['lines'][number]>) => {
    show({
      card: card({
        lines: [{ label: 'approvalFieldName', from: null, to: null, ...over }],
      }),
    });
    return screen.getByTestId('approval-line').textContent;
  };

  it('says how much a price moves', () => {
    expect(
      line({ label: 'approvalFieldPriceUsd', from: '200', to: '150' }),
    ).toBe('Price (USD)200→150−25%');
  });

  it('shows only the variants that change', () => {
    expect(
      line({
        label: 'approvalFieldVariants',
        from: '128GB; 256GB; Red',
        to: '128GB; 512GB; Red',
      }),
    ).toBe('Variants256GB512GBUnchanged: 2');
  });

  it('marks what was moved in an order, and from where', () => {
    expect(
      line({
        label: 'approvalFieldOrder',
        from: '1. A\n2. B\n3. C',
        to: '1. C\n2. A\n3. B',
      }),
    ).toBe('OrderC was 3AB');
  });

  it('leaves out the far unchanged part of a long text until asked', async () => {
    const start = 'word '.repeat(60);
    expect(line({ from: `${start}good`, to: `${start}great` })).toContain('…');
    await userEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByTestId('approval-line').textContent).not.toContain('…');
  });
});

describe('Bundles', () => {
  it('puts the new thing first, then its pictures, then its prices', () => {
    const part = (id: string, over: Partial<Card>) =>
      card({ id, kind: 'product', itemId: 'p-1', ...over });
    const other = card({
      id: 'x',
      group: { key: 'brand:x', name: 'Acme', pictureUrl: null },
    });
    const [phone, brand] = groupCards([
      card({ id: 'price' }),
      part('stock', { field: 'stock' }),
      other,
      part('pictures', { pictures: { before: [], after: [] } }),
      part('create', { field: 'create', action: 'product.create' }),
    ]);
    expect(brand).toEqual([other]);
    expect(readingOrder(phone).map((c) => c.id)).toEqual([
      'create',
      'pictures',
      'stock',
      'price',
    ]);

    renderWithProviders(createElement(ApprovalBundle, { cards: phone }), {
      locale: 'en',
    });
    expect(screen.getByRole('heading', { name: 'Galaxy' })).toBeTruthy();
    expect(screen.getByText('New product')).toBeTruthy();
    expect(screen.getByText('Price change: Phone case')).toBeTruthy();
    // Who and when is the same for all: said once.
    expect(screen.getAllByText(/Merdan/)).toHaveLength(1);
  });

  it('says the status of each when they differ', () => {
    renderWithProviders(
      createElement(ApprovalBundle, {
        cards: [
          card({ id: 'a', status: 'APPROVED', actions: noActions }),
          card({ id: 'b' }),
        ],
        ...handlers(),
      }),
      { locale: 'en' },
    );
    expect(screen.getAllByText('Approved')).toHaveLength(1);
    expect(buttons()).toEqual(['Reject', 'Approve']);
  });
});

describe('ApprovalPictures', () => {
  const picture = (over: Partial<ApprovalPicture> = {}): ApprovalPicture => ({
    key: 'k',
    url: '/api/approvals/image?ref=a&preview=1',
    needsAuth: true,
    change: 'added',
    main: false,
    ...over,
  });
  const element = (after: ApprovalPicture[]) =>
    createElement(ApprovalPictures, { pictures: { before: [], after } });
  const images = (container: HTMLElement) =>
    [...container.querySelectorAll('img')].map((img) =>
      img.getAttribute('src'),
    );
  const answer = (ok: boolean) => ({
    ok,
    status: ok ? 200 : 404,
    headers: new Headers(ok ? { Authorization: 'Bearer fresh' } : {}),
    blob: async () => new Blob(['x']),
  });

  let created = 0;
  const revoke = vi.fn();
  beforeEach(() => {
    created = 0;
    revoke.mockClear();
    URL.createObjectURL = vi.fn(() => {
      created += 1;
      return `blob:${created}`;
    });
    URL.revokeObjectURL = revoke;
  });

  it('fetches with the token once and revokes on change and unmount', async () => {
    const fetchMock = vi.fn().mockResolvedValue(answer(true));
    vi.stubGlobal('fetch', fetchMock);
    const view = renderWithProviders(element([picture()]), { locale: 'en' });
    await waitFor(() => expect(images(view.container)).toEqual(['blob:1']));
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(
      'Bearer token',
    );
    expect(setAccessToken).toHaveBeenCalledWith('fresh');

    signIn('fresh');
    view.rerender(element([picture()]));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    view.rerender(element([picture({ url: '/api/approvals/image?ref=b' })]));
    expect(revoke).toHaveBeenCalledWith('blob:1');
    await waitFor(() => expect(images(view.container)).toEqual(['blob:2']));
    view.unmount();
    expect(revoke).toHaveBeenCalledWith('blob:2');
  });

  it('makes no object URL for an answer after unmount', async () => {
    let finish: (value: unknown) => void = () => undefined;
    const fetchMock = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const view = renderWithProviders(element([picture()]), { locale: 'en' });
    view.unmount();
    finish(answer(true));
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('says so when a picture is gone, and marks the changes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer(false)));
    renderWithProviders(
      element([
        picture({ main: true }),
        picture({ url: null, needsAuth: false, change: 'moved' }),
      ]),
      { locale: 'en' },
    );
    await waitFor(() =>
      expect(screen.getAllByText('Picture no longer available')).toHaveLength(
        2,
      ),
    );
    expect(screen.getByText('No pictures')).toBeTruthy(); // before
    ['Main', 'Added', 'Moved'].forEach((mark) =>
      expect(screen.getByText(mark)).toBeTruthy(),
    );
  });
});
