// @vitest-environment jsdom

import UpdateNotesDialog from '@/pages/admin/orders/components/UpdateNotesDialog';
import UpdateStatusDialog from '@/pages/admin/orders/components/UpdateStatusDialog';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const clearNote = () =>
  fireEvent.change(screen.getByDisplayValue('old note'), {
    target: { value: '' },
  });

const save = () =>
  fireEvent.click(screen.getByRole('button', { name: /save/i }));

describe('admin order note dialogs', () => {
  it('saves an emptied note from the notes dialog', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderWithProviders(
      createElement(UpdateNotesDialog, {
        open: true,
        onClose: vi.fn(),
        onSubmit,
        currentNotes: 'old note',
      }),
    );
    clearNote();
    save();
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(''));
  });

  it('sends an emptied note from the status dialog', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderWithProviders(
      createElement(UpdateStatusDialog, {
        open: true,
        onClose: vi.fn(),
        onSubmit,
        currentStatus: 'PENDING',
        currentNotes: 'old note',
      }),
    );
    clearNote();
    save();
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith('PENDING', '', undefined),
    );
  });
});
