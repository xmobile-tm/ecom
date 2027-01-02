// @vitest-environment jsdom

/** The waiting new things pickers offer a Helper. */
import useWaitingNewThings, {
  mergeWaitingNewThings,
  type WaitingNewThing,
} from '@/pages/components/admin/approvals/useWaitingNewThings';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('next/router', () => ({ useRouter: () => ({ locale: 'ru' }) }));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));

const fetchWithCreds = vi.fn();

const card = (over: object) => ({
  status: 'WAITING',
  action: 'category.create',
  isMine: true,
  createdAt: '2026-12-01T00:00:00Z',
  ...over,
});

const signIn = (grade: string) =>
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'me', grade },
    accessToken: 'token',
  } as never);

beforeEach(() => {
  signIn('HELPER');
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
  fetchWithCreds.mockReset();
});

function Probe({ itemType }: { itemType: 'category' | 'brand' }) {
  const things = useWaitingNewThings(itemType);
  return createElement('output', null, JSON.stringify(things));
}

const answer = (items: object[]) =>
  fetchWithCreds.mockResolvedValue({
    success: true,
    data: { items, total: items.length },
  });

const things = () =>
  JSON.parse(
    screen.getByRole('status').textContent || '[]',
  ) as WaitingNewThing[];

describe('useWaitingNewThings', () => {
  it('gives only the own waiting creations of the kind', async () => {
    const value = {
      name: '{"en":"Watches","ru":"Часы"}',
      predecessorId: 'c1',
    };
    answer([
      card({ itemId: 'new-a', itemName: 'Watches', wantedValue: value }),
      card({ itemId: 'c1', action: 'category.rename', itemName: 'Phones' }),
      card({ itemId: 'new-b', isMine: false, itemName: 'Theirs' }),
      card({ itemId: 'new-c', status: 'APPLYING', itemName: 'Applying' }),
    ]);
    renderWithProviders(createElement(Probe, { itemType: 'category' }));

    await waitFor(() => expect(things()).toHaveLength(1));
    expect(things()[0]).toMatchObject({
      id: 'new-a',
      name: 'Часы',
      parentId: 'c1',
      value,
    });
    expect(things()[0].label).toContain('Часы (');
    expect(fetchWithCreds).toHaveBeenCalledWith(
      expect.objectContaining({
        path: '/api/approvals/item?itemType=category',
      }),
    );
  });

  it('names a brand as written', async () => {
    answer([
      card({ itemId: 'new-d', action: 'brand.create', itemName: 'Acme' }),
    ]);
    renderWithProviders(createElement(Probe, { itemType: 'brand' }));

    await waitFor(() => expect(things()).toHaveLength(1));
    expect(things()[0]).toMatchObject({ name: 'Acme', parentId: null });
  });

  it('asks nothing for an Admin', () => {
    signIn('ADMIN');
    renderWithProviders(createElement(Probe, { itemType: 'category' }));

    expect(things()).toEqual([]);
    expect(fetchWithCreds).not.toHaveBeenCalled();
  });
});

describe('mergeWaitingNewThings', () => {
  const thing = (id: string, parentId: string | null) =>
    ({ id, parentId }) as WaitingNewThing;
  const merge = (items: WaitingNewThing[]) =>
    mergeWaitingNewThings(
      [
        { id: 'a', level: 0 },
        { id: 'a1', level: 1 },
        { id: 'b', level: 0 },
      ],
      items,
      ({ id }, level) => ({ id, level }),
    ).map((option) => `${option.id}:${option.level}`);

  it('puts a child after its parent subtree, even a waiting parent', () => {
    expect(merge([thing('y', 'x'), thing('x', 'a'), thing('z', null)])).toEqual(
      ['a:0', 'a1:1', 'x:1', 'y:2', 'b:0', 'z:0'],
    );
  });

  it('leaves out children of parents not offered, and known ids', () => {
    expect(merge([thing('x', 'gone'), thing('b', null)])).toEqual([
      'a:0',
      'a1:1',
      'b:0',
    ]);
  });
});
