// @vitest-environment jsdom

/**
 * A HELPER sets, replaces and removes a category picture in the normal dialog.
 * Nothing is live: the dialog shows their waiting picture and saves on top.
 */
import AddEditCategoriesDialog from '@/pages/components/AddEditCategoriesDialog';
import { useFetchBlobWithCreds, useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('next/router', () => ({
  useRouter: () => ({ locale: 'en', push: vi.fn(), query: {} }),
}));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({
  fetchWithoutCreds: vi.fn(async () => ({ success: true, data: [] })),
  useFetchWithCreds: vi.fn(),
  useFetchBlobWithCreds: vi.fn(),
}));
vi.mock('@/pages/lib/CategoryContext', () => {
  const value = {
    categories: [] as never[],
    setCategories: vi.fn(),
    selectedCategoryId: 'c1',
    setSelectedCategoryId: vi.fn(),
  };
  return { useCategoryContext: () => value };
});

const LIVE = 'https://example.com/live.jpg';
const PRIVATE = '/api/approvals/image?ref=waiting:me_1.jpg&preview=1';

const pictureCard = (after: unknown[]) => ({
  id: 's-c1',
  status: 'WAITING',
  action: 'category.images',
  kind: 'category',
  itemId: 'c1',
  itemName: 'Phones',
  isMine: true,
  createdAt: '2026-12-01T00:00:00Z',
  lines: [] as never[],
  warnings: [] as never[],
  actions: { withdraw: false },
  pictures: { before: [] as never[], after },
});
const withPicture = pictureCard([
  { key: 'waiting:me_1.jpg', url: PRIVATE, needsAuth: true },
]);

const fetchWithCreds = vi.fn();
const fetchMock = vi.fn();
const handleClose = vi.fn();
const onSuccess = vi.fn();

let cards: unknown[];
let loadFails: boolean;
let answer: { status: number; code: string };

const signIn = (grade: string) =>
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'me', grade },
    accessToken: 'token',
    isLoading: false,
  } as never);

beforeEach(() => {
  signIn('HELPER');
  cards = [];
  loadFails = false;
  answer = { status: 202, code: 'SENT_FOR_APPROVAL' };
  handleClose.mockReset();
  onSuccess.mockReset();
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
  vi.mocked(useFetchBlobWithCreds).mockReturnValue(
    vi.fn(async () => new Blob(['x'])),
  );
  fetchWithCreds.mockReset();
  fetchWithCreds.mockImplementation(async () =>
    loadFails
      ? { success: false }
      : { success: true, data: { items: cards, total: cards.length } },
  );
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => ({
    ok: answer.status < 300,
    status: answer.status,
    json: async () => ({ success: false, code: answer.code }),
  }));
  vi.stubGlobal('fetch', fetchMock);
  // jsdom neither loads pictures nor draws them.
  vi.stubGlobal(
    'Image',
    class {
      width = 10;

      height = 10;

      onload?: () => void;

      set src(_: string) {
        setTimeout(() => this.onload?.());
      }
    },
  );
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as never;
  HTMLCanvasElement.prototype.toBlob = (done) => done(new Blob(['x']));
  URL.createObjectURL = vi.fn(() => 'blob:waiting');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => vi.unstubAllGlobals());

const open = (dialogType: 'add' | 'edit' = 'edit') => {
  const user = userEvent.setup();
  renderWithProviders(
    createElement(AddEditCategoriesDialog, {
      handleClose,
      onSuccess,
      editCategoriesModal:
        dialogType === 'edit'
          ? {
              open: true,
              dialogType,
              categoryId: 'c1',
              categoryName: '{"en":"Phones"}',
              imageUrl: LIVE,
            }
          : { open: true, dialogType },
    }),
  );
  return user;
};

const logo = () => screen.queryByRole('img', { name: /category logo/i });
const link = () =>
  screen.getByRole('textbox', { name: /url/i }) as HTMLInputElement;

const save = async (user: ReturnType<typeof userEvent.setup>, count = 1) => {
  await user.click(screen.getByRole('button', { name: /submit/i }));
  await waitFor(() =>
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(count),
  );
  return fetchMock.mock.calls[count - 1][1].body as FormData;
};

const shown = () =>
  waitFor(() => expect(logo()?.getAttribute('src')).toBe('blob:waiting'));

describe('category picture of a Helper', { timeout: 20_000 }, () => {
  it('shows the waiting picture and leaves it alone on save', async () => {
    cards = [withPicture];
    const user = open();
    await shown();
    expect(screen.getByText(/pictures are waiting/i)).toBeTruthy();
    expect(link().value).toBe('');

    const body = await save(user);

    expect(body.get('imagesBase')).toBe('s-c1');
    expect(body.has('imageUrl')).toBe(false);
    expect(handleClose).toHaveBeenCalled();
  });

  it('removes the waiting picture', async () => {
    cards = [withPicture];
    const user = open();
    await shown();

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(logo()).toBeNull();
    const body = await save(user);

    expect(body.get('imagesBase')).toBe('s-c1');
    expect(body.get('imageUrl')).toBe('');
  });

  it('replaces the waiting picture with a file', async () => {
    cards = [withPicture];
    const user = open();
    await shown();

    await user.upload(
      document.querySelector<HTMLInputElement>('input[type="file"]')!,
      new File(['x'], 'new.png', { type: 'image/png' }),
    );
    await waitFor(() => expect(logo()?.getAttribute('src')).toMatch(/^data:/));
    const body = await save(user);

    expect(body.get('imagesBase')).toBe('s-c1');
    expect(body.get('imageUrl')).toBeInstanceOf(Blob);
  });

  it('says that a removal is waiting', async () => {
    cards = [pictureCard([])];
    const user = open();

    await screen.findByText(/removing the picture is waiting/i);
    expect(logo()).toBeNull();
    const body = await save(user);
    expect(body.get('imagesBase')).toBe('s-c1');
    expect(body.has('imageUrl')).toBe(false);
  });

  it('removes the live picture with nothing waiting', async () => {
    const user = open();
    await screen.findByRole('button', { name: 'Delete' });

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    const body = await save(user);

    expect(body.get('imageUrl')).toBe('');
    expect(body.has('imagesBase')).toBe(false);
  });

  it.each([
    [409, 'SUGGESTION_IMAGES_FULL'],
    [409, 'SUGGESTION_HELD'],
    [409, 'SUGGESTION_BLOCKED'],
    [400, 'SUGGESTION_INVALID'],
    [400, 'SUGGESTION_NOTHING_CHANGED'],
  ])('keeps the dialog and the draft on %s %s', async (status, code) => {
    answer = { status, code };
    const user = open();
    await screen.findByRole('button', { name: 'Delete' });
    await user.clear(link());
    await user.type(link(), 'https://example.com/new.jpg');

    await save(user);

    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: /submit/i })
          .hasAttribute('disabled'),
      ).toBe(false),
    );
    expect(handleClose).not.toHaveBeenCalled();
    expect(link().value).toBe('https://example.com/new.jpg');
  });

  it('drops the base once a save has withdrawn the waiting picture', async () => {
    cards = [withPicture];
    answer = { status: 400, code: 'SUGGESTION_NOTHING_CHANGED' };
    const user = open();
    await shown();
    await user.type(link(), LIVE);
    cards = [];

    await save(user);
    await waitFor(() =>
      expect(screen.queryByText(/waiting for approval/i)).toBeNull(),
    );
    const body = await save(user, 2);

    expect(body.has('imagesBase')).toBe(false);
  });

  it('offers no picture change before the waiting list is known', async () => {
    loadFails = true;
    const user = open();

    await screen.findByText(/load your waiting pictures/i);
    expect(screen.queryByRole('button', { name: /upload/i })).toBeNull();
    expect(logo()).toBeNull();

    loadFails = false;
    cards = [withPicture];
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await shown();
  });

  it('sends the picture of a new category', async () => {
    const user = open('add');
    await user.type(
      screen.getByRole('textbox', { name: /in english/i }),
      'Watches',
    );
    await user.type(link(), LIVE);

    const body = await save(user);

    expect(body.get('imageUrl')).toBe(LIVE);
    expect(body.has('imagesBase')).toBe(false);
    expect(handleClose).toHaveBeenCalled();
  });
});

describe('category picture of an Admin', () => {
  it('saves as before', async () => {
    signIn('ADMIN');
    cards = [withPicture];
    answer = { status: 200, code: '' };
    const user = open();

    expect(link().value).toBe(LIVE);
    expect(screen.queryByText(/pictures are waiting/i)).toBeNull();
    const body = await save(user);

    expect(body.get('imageUrl')).toBe(LIVE);
    expect(body.has('imagesBase')).toBe(false);
  });
});
