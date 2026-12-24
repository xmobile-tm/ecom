// @vitest-environment jsdom

import useEditProductDialog from '@/pages/admin/products/useEditProductDialog';
import { fetchProducts } from '@/pages/lib/apis';
import { act, fireEvent, screen } from '@testing-library/react';
import { createElement, Fragment } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/apis', () => ({ fetchProducts: vi.fn() }));
vi.mock('@/pages/components/AddEditProductDialog', () => ({
  default: ({
    args,
    handleClose,
  }: {
    args: { id: string; dialogType: string; price: string };
    handleClose: () => void;
  }) =>
    createElement(
      'button',
      { type: 'button', onClick: handleClose },
      `${args.dialogType} ${args.id} ${args.price}`,
    ),
}));

const onClose = vi.fn();

function Harness() {
  const { openEditDialog, editDialog } = useEditProductDialog(onClose);
  return createElement(
    Fragment,
    null,
    createElement(
      'button',
      { type: 'button', onClick: () => openEditDialog('p1') },
      'open',
    ),
    createElement(
      'button',
      { type: 'button', onClick: () => openEditDialog('p2') },
      'open second',
    ),
    editDialog,
  );
}

const open = () => {
  renderWithProviders(createElement(Harness));
  fireEvent.click(screen.getByText('open'));
};

describe('useEditProductDialog', () => {
  beforeEach(() => vi.clearAllMocks());

  it('opens the edit form for the product and reports when it closes', async () => {
    vi.mocked(fetchProducts).mockResolvedValue([
      { id: 'p1', price: '[abc]{100}' } as never,
    ]);
    open();
    const dialog = await screen.findByText('edit p1 [abc]');
    expect(fetchProducts).toHaveBeenCalledWith({ productId: 'p1' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(dialog);
    expect(screen.queryByText('edit p1 [abc]')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('ignores the answer to an earlier tap', async () => {
    const answers: ((value: never) => void)[] = [];
    vi.mocked(fetchProducts).mockImplementation(
      () =>
        new Promise((resolve) => {
          answers.push(resolve);
        }),
    );
    open();
    fireEvent.click(screen.getByText('open second'));
    await act(async () => answers[1]([{ id: 'p2', price: '[b]' }] as never));
    await act(async () => answers[0]([{ id: 'p1', price: '[a]' }] as never));
    expect(screen.getByText('edit p2 [b]')).toBeTruthy();
    expect(screen.queryByText('edit p1 [a]')).toBeNull();
  });

  it('says the product is deleted and reloads the list', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(fetchProducts).mockRejectedValue(
      new Error("Couldn't find the product"),
    );
    open();
    expect((await screen.findByRole('alert')).textContent).toMatch(/deleted/i);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('says so when the product cannot be loaded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(fetchProducts).mockRejectedValue(new Error('offline'));
    open();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText(/^edit p1/)).toBeNull();
  });
});
