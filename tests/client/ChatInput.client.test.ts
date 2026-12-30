// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import ChatInput from '@/pages/components/chat/ChatInput';
import type { ChatOrderRef, ChatProductRef } from '@/pages/lib/types';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const sampleOrder: ChatOrderRef = {
  id: 'ord-1',
  orderNumber: '202401',
  status: 'PENDING',
  totalPrice: '250',
  createdAt: '2026-12-20T10:00:00.000Z',
  productNames: [JSON.stringify({ en: 'Galaxy S25', tk: 'Galaxy S25' })],
};

const sampleProduct: ChatProductRef = {
  id: 'prod-1',
  slug: 'pixel-9-pro',
  name: JSON.stringify({ en: 'Pixel 9 Pro', tk: 'Pixel 9 Pro' }),
  imgUrl: '/uploads/pixel9.webp',
  price: 1200,
  outOfStock: false,
};

describe('ChatInput', () => {
  afterEach(() => {
    localStorage.clear();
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

  it('renders reply and order previews with cancel buttons and supports Escape to cancel reply', async () => {
    const user = userEvent.setup();
    const onCancelReply = vi.fn();
    const onCancelOrder = vi.fn();
    const onAttach = vi.fn();
    const onSendMessage = vi.fn();

    renderWithProviders(
      createElement(ChatInput, {
        onSendMessage,
        disabled: false,
        replyDraft: { author: 'Customer Support', content: 'Original text' },
        onCancelReply,
        orderDraft: sampleOrder,
        onCancelOrder,
        onAttach,
      }),
      { locale: 'en' },
    );

    expect(screen.getByText('Customer Support')).toBeInTheDocument();
    expect(screen.getByText('Original text')).toBeInTheDocument();
    expect(screen.getByText('Order #202401')).toBeInTheDocument();

    // Text is still required to send even with drafts attached
    expect(
      screen.getByRole('button', { name: enMessages.chatSend }),
    ).toBeDisabled();

    await user.click(
      screen.getByRole('button', { name: enMessages.chatCancelReply }),
    );
    expect(onCancelReply).toHaveBeenCalledTimes(1);

    await user.click(
      screen.getByRole('button', { name: enMessages.chatRemoveOrder }),
    );
    expect(onCancelOrder).toHaveBeenCalledTimes(1);

    await user.click(
      screen.getByRole('button', { name: enMessages.chatAttachMention }),
    );
    expect(onAttach).toHaveBeenCalledTimes(1);

    const field = screen.getByRole('textbox');
    await user.click(field);
    await user.keyboard('{Escape}');
    expect(onCancelReply).toHaveBeenCalledTimes(2);
  });

  it('renders product preview with remove button and focuses field when reply, order or product draft is selected', async () => {
    const user = userEvent.setup();
    const onCancelProduct = vi.fn();

    const { rerender } = renderWithProviders(
      createElement(ChatInput, {
        onSendMessage: vi.fn(),
        disabled: false,
      }),
      { locale: 'en' },
    );

    expect(
      screen.queryByRole('button', { name: enMessages.chatAttachMention }),
    ).not.toBeInTheDocument();

    const field = screen.getByRole('textbox');
    expect(field).not.toHaveFocus();

    rerender(
      createElement(ChatInput, {
        onSendMessage: vi.fn(),
        disabled: false,
        replyDraft: { author: 'You', content: 'Picked reply' },
      }),
    );
    expect(field).toHaveFocus();

    field.blur();
    expect(field).not.toHaveFocus();

    rerender(
      createElement(ChatInput, {
        onSendMessage: vi.fn(),
        disabled: false,
        replyDraft: null,
        orderDraft: sampleOrder,
      }),
    );
    expect(field).toHaveFocus();

    field.blur();
    expect(field).not.toHaveFocus();

    rerender(
      createElement(ChatInput, {
        onSendMessage: vi.fn(),
        disabled: false,
        replyDraft: null,
        orderDraft: null,
        productDraft: sampleProduct,
        onCancelProduct,
      }),
    );
    expect(field).toHaveFocus();
    expect(screen.getByText('Pixel 9 Pro')).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: enMessages.chatRemoveProduct }),
    );
    expect(onCancelProduct).toHaveBeenCalledTimes(1);
  });

  it('starts from initialText and notifies onTextChange on typing, mention insert, and send', async () => {
    const user = userEvent.setup();
    const onSendMessage = vi.fn();
    const onTextChange = vi.fn();

    renderWithProviders(
      createElement(ChatInput, {
        onSendMessage,
        disabled: false,
        initialText: 'Hello',
        onTextChange,
        mentionPeople: [{ id: 'staff-1', name: 'Aman' }],
      }),
      { locale: 'en' },
    );

    const field = screen.getByRole('textbox');
    expect(field).toHaveValue('Hello');
    expect(onTextChange).not.toHaveBeenCalled();

    await user.type(field, ' @Am');
    expect(onTextChange).toHaveBeenLastCalledWith('Hello @Am');

    await user.click(screen.getByRole('option', { name: 'Aman' }));
    expect(field).toHaveValue('Hello @Aman ');
    expect(onTextChange).toHaveBeenLastCalledWith('Hello @Aman ');

    await user.click(screen.getByRole('button', { name: enMessages.chatSend }));
    expect(onSendMessage).toHaveBeenCalledWith('Hello @Aman');
    expect(field).toHaveValue('');
    expect(onTextChange).toHaveBeenLastCalledWith('');
  });
});
