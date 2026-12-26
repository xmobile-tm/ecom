// @vitest-environment jsdom

import TablePaginationBar from '@/pages/components/admin/TablePaginationBar';
import UnsavedEditsDialog from '@/pages/components/admin/UnsavedEditsDialog';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

describe('TablePaginationBar', () => {
  const renderBar = () => {
    const onPageChange = vi.fn();
    const onPageSizeChange = vi.fn();
    renderWithProviders(
      createElement(TablePaginationBar, {
        page: 5,
        pageCount: 5,
        pageSize: 20,
        totalRows: 95,
        onPageChange,
        onPageSizeChange,
      }),
    );
    return { onPageChange, onPageSizeChange };
  };

  it('shows the range, ending at the last row', () => {
    renderBar();
    expect(screen.getByText('81–95 of 95')).toBeTruthy();
  });

  it('reports the picked page and page size', async () => {
    const user = userEvent.setup();
    const { onPageChange, onPageSizeChange } = renderBar();
    await user.click(screen.getByRole('button', { name: 'Go to page 4' }));
    expect(onPageChange).toHaveBeenCalledWith(4);
    await user.click(screen.getByRole('combobox', { name: 'Rows per page' }));
    await user.click(
      within(screen.getByRole('listbox')).getByRole('option', { name: '50' }),
    );
    expect(onPageSizeChange).toHaveBeenCalledWith(50);
  });
});

describe('UnsavedEditsDialog', () => {
  const renderDialog = (isSaving: boolean) => {
    const handlers = {
      onCancel: vi.fn(),
      onDiscard: vi.fn(),
      onSave: vi.fn(),
    };
    renderWithProviders(
      createElement(UnsavedEditsDialog, {
        text: 'Own wording',
        isSaving,
        ...handlers,
      }),
    );
    return handlers;
  };

  it('shows the given text and wires each button', async () => {
    const user = userEvent.setup();
    const { onCancel, onDiscard, onSave } = renderDialog(false);
    expect(screen.getByText('Own wording')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('blocks Save and Discard while a save is running', () => {
    renderDialog(true);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Discard' })
        .disabled,
    ).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled,
    ).toBe(true);
  });
});
