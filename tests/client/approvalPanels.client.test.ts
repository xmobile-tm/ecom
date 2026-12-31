// @vitest-environment jsdom

import { REJECT_REASON_MAX } from '@/lib/suggestions/apiTypes';
import {
  ConfirmPanel,
  RejectPanel,
  type RejectPanelProps,
} from '@/pages/components/admin/approvals/DecisionPanels';
import SelectionBar, {
  type SelectionBarProps,
} from '@/pages/components/admin/approvals/SelectionBar';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

afterEach(cleanup);

const button = (name: string) => screen.getByRole('button', { name });
const isDisabled = (name: string) =>
  (button(name) as HTMLButtonElement).disabled;

const reject = (over: Partial<RejectPanelProps> = {}) => {
  const props: RejectPanelProps = {
    open: true,
    count: 1,
    onCancel: vi.fn(),
    onSubmit: vi.fn(),
    ...over,
  };
  const view = renderWithProviders(createElement(RejectPanel, props), {
    locale: 'en',
  });
  const update = (next: Partial<RejectPanelProps>) =>
    view.rerender(createElement(RejectPanel, { ...props, ...next }));
  return { ...props, update };
};

describe('RejectPanel', () => {
  it('counts what is rejected and needs no reason', async () => {
    const { onSubmit, update } = reject();
    expect(
      screen.getByRole('dialog', { name: 'Reject 1 change' }),
    ).toBeTruthy();
    await userEvent.click(button('Reject'));
    expect(onSubmit).toHaveBeenCalledWith({});
    update({ count: 3 });
    expect(screen.getByText('Reject 3 changes')).toBeTruthy();
  });

  it('sends the chosen reason, which a second tap unselects', async () => {
    const { onSubmit } = reject();
    await userEvent.click(button('Wrong price'));
    await userEvent.click(button('Bad picture'));
    await userEvent.click(button('Reject'));
    expect(onSubmit).toHaveBeenLastCalledWith({ preset: 'BAD_PICTURE' });
    await userEvent.click(button('Bad picture'));
    await userEvent.click(button('Reject'));
    expect(onSubmit).toHaveBeenLastCalledWith({});
  });

  it('sends typed text instead of a chosen reason', async () => {
    const { onSubmit } = reject();
    const field = screen.getByLabelText('Other reason') as HTMLTextAreaElement;
    expect(field.maxLength).toBe(REJECT_REASON_MAX);
    await userEvent.click(button('Not needed'));
    await userEvent.type(field, '  see the box  ');
    await userEvent.click(button('Reject'));
    expect(onSubmit).toHaveBeenCalledWith({ reason: 'see the box' });
  });

  it('starts empty each time it opens', async () => {
    const { onSubmit, update } = reject();
    await userEvent.click(button('Wrong price'));
    await userEvent.type(screen.getByLabelText('Other reason'), 'old');
    update({ open: false });
    update({ open: true });
    await userEvent.click(button('Reject'));
    expect(onSubmit).toHaveBeenCalledWith({});
  });

  it('does nothing while busy', async () => {
    const { onSubmit, onCancel } = reject({ busy: true });
    expect(isDisabled('Reject')).toBe(true);
    expect(isDisabled('Cancel')).toBe(true);
    await userEvent.keyboard('{Escape}');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });
});

describe('ConfirmPanel', () => {
  const confirm = (busy = false) => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    renderWithProviders(
      createElement(
        ConfirmPanel,
        {
          open: true,
          title: 'Are you sure?',
          confirmLabel: 'Yes, approve',
          busy,
          onCancel,
          onConfirm,
        },
        'The price drops by half.',
      ),
      { locale: 'en' },
    );
    return { onCancel, onConfirm };
  };

  it('shows the content, confirms and cancels', async () => {
    const { onCancel, onConfirm } = confirm();
    expect(screen.getByText('The price drops by half.')).toBeTruthy();
    await userEvent.click(button('Yes, approve'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await userEvent.click(button('Cancel'));
    await userEvent.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('cannot be confirmed again while busy', () => {
    confirm(true);
    expect(isDisabled('Yes, approve')).toBe(true);
  });
});

describe('SelectionBar', () => {
  const bar = (over: Partial<SelectionBarProps> = {}) => {
    const props: SelectionBarProps = {
      count: 2,
      max: 20,
      onApprove: vi.fn(),
      onReject: vi.fn(),
      onClear: vi.fn(),
      ...over,
    };
    const view = renderWithProviders(createElement(SelectionBar, props), {
      locale: 'en',
    });
    return { ...props, ...view };
  };

  it('is absent when nothing is selected', () => {
    const { container } = bar({ count: 0 });
    expect(container.textContent).toBe('');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('counts, with reject left of approve', async () => {
    const { onApprove, onReject, onClear } = bar();
    expect(screen.getByRole('status').textContent).toBe('2 of 20 selected');
    expect(
      screen.getAllByRole('button').map((item) => item.textContent),
    ).toEqual(['Clear', 'Reject selected', 'Approve selected']);
    await userEvent.click(button('Approve selected'));
    await userEvent.click(button('Reject selected'));
    await userEvent.click(button('Clear'));
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onReject).toHaveBeenCalledTimes(1);
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('disables every button while busy', () => {
    bar({ busy: true });
    ['Clear', 'Reject selected', 'Approve selected'].forEach((name) =>
      expect(isDisabled(name)).toBe(true),
    );
  });
});
