// @vitest-environment jsdom

import AddEditCategoriesDialog from '@/pages/components/AddEditCategoriesDialog';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('next/router', () => ({ useRouter: () => ({ locale: 'en' }) }));
vi.mock('@/pages/lib/CategoryContext', () => ({
  useCategoryContext: () => ({
    categories: [] as never[],
    setCategories: vi.fn(),
    selectedCategoryId: 'c1',
    setSelectedCategoryId: vi.fn(),
  }),
}));
vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({ accessToken: 'token' }),
}));

/** Opens the edit dialog; returns what Submit would send as `imageUrl`. */
function open(imageUrl: string) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ success: true, data: [] as never[] }),
  });
  vi.stubGlobal('fetch', fetchMock);
  const handleClose = vi.fn();
  renderWithProviders(
    createElement(AddEditCategoriesDialog, {
      handleClose,
      onSuccess: vi.fn(),
      editCategoriesModal: {
        open: true,
        dialogType: 'edit',
        categoryId: 'c1',
        categoryName: '{"en":"Phones"}',
        imageUrl,
      },
    }),
  );
  return async () => {
    fireEvent.click(screen.getByRole('button', { name: /submit/i }));
    await waitFor(() => expect(handleClose).toHaveBeenCalled());
    return (fetchMock.mock.calls[0][1].body as FormData).get('imageUrl');
  };
}

const urlField = () => screen.getByLabelText(/image url/i) as HTMLInputElement;

const type = (value: string) =>
  fireEvent.change(urlField(), { target: { value } });

const trash = () =>
  fireEvent.click(screen.getByTestId('DeleteOutlinedIcon').closest('button')!);

describe('category logo in the edit dialog', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps an untouched uploaded logo', async () => {
    const submit = open('uploads/logo.webp');
    expect(await submit()).toBeNull();
  });

  it('sends an empty value after the trash button', async () => {
    const submit = open('uploads/logo.webp');
    trash();
    expect(await submit()).toBe('');
  });

  it('keeps each typed character and blocks an unfinished URL', () => {
    open('uploads/logo.webp');
    type('h');
    expect(urlField().value).toBe('h');
    expect(urlField().checkValidity()).toBe(false);
    type('https://example.com/a.png');
    expect(urlField().checkValidity()).toBe(true);
  });

  it('does not wipe a stored logo when the field is erased', async () => {
    const submit = open('https://example.com/a.png');
    type('');
    expect(urlField().value).toBe('');
    expect(screen.getByRole('img').getAttribute('src')).toBe(
      'https://example.com/a.png',
    );
    expect(await submit()).toBeNull();
  });

  it('saves a typed URL', async () => {
    const submit = open('uploads/logo.webp');
    type('https://example.com/b.png');
    expect(await submit()).toBe('https://example.com/b.png');
  });

  it('marks the English name as required once', () => {
    open('uploads/logo.webp');
    const label = screen.getByRole('textbox', { name: /english/i });
    expect(
      (label as HTMLInputElement).labels?.[0].textContent?.match(/\*/g),
    ).toHaveLength(1);
  });
});
