// @vitest-environment jsdom

import ChatInput from '@/pages/components/chat/ChatInput';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

describe('ChatInput', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends trimmed text when the user presses Enter without shift', async () => {
    const user = userEvent.setup();
    const onSendMessage = vi.fn();

    renderWithProviders(
      createElement(ChatInput, { onSendMessage, disabled: false }),
    );

    const field = screen.getByPlaceholderText('Type a message...');
    await user.type(field, '  hi there  ');
    await user.keyboard('{Enter}');

    expect(onSendMessage).toHaveBeenCalledWith('hi there');
  });

  it('does not send whitespace-only input', async () => {
    const user = userEvent.setup();
    const onSendMessage = vi.fn();

    renderWithProviders(
      createElement(ChatInput, { onSendMessage, disabled: false }),
    );

    const field = screen.getByPlaceholderText('Type a message...');
    await user.type(field, '   ');
    await user.keyboard('{Enter}');

    expect(onSendMessage).not.toHaveBeenCalled();
  });

  it('Enter inserts a newline on a coarse pointer', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: query === '(pointer: coarse)',
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as MediaQueryList,
    );

    const user = userEvent.setup();
    const onSendMessage = vi.fn();

    renderWithProviders(
      createElement(ChatInput, { onSendMessage, disabled: false }),
    );

    const field = screen.getByPlaceholderText('Type a message...');
    await user.type(field, 'line one');
    await user.keyboard('{Enter}');

    expect(onSendMessage).not.toHaveBeenCalled();
    expect((field as HTMLTextAreaElement).value).toContain('\n');
  });

  it('does not send while composing', async () => {
    const user = userEvent.setup();
    const onSendMessage = vi.fn();

    renderWithProviders(
      createElement(ChatInput, { onSendMessage, disabled: false }),
    );

    const field = screen.getByPlaceholderText('Type a message...');
    await user.type(field, 'hello');
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true });

    expect(onSendMessage).not.toHaveBeenCalled();
  });

  it('send button has an accessible name', () => {
    renderWithProviders(
      createElement(ChatInput, { onSendMessage: vi.fn(), disabled: false }),
    );

    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
  });

  it('stays enabled after sending', async () => {
    const user = userEvent.setup();
    const onSendMessage = vi.fn();

    renderWithProviders(
      createElement(ChatInput, { onSendMessage, disabled: false }),
    );

    const field = screen.getByRole('textbox');
    await user.type(field, 'hello');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(onSendMessage).toHaveBeenCalledWith('hello');
    expect(field).not.toBeDisabled();
    expect(field).toHaveFocus();
  });
});
