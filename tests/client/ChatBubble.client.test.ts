// @vitest-environment jsdom

import ChatBubble from '@/pages/components/chat/ChatBubble';
import type { ChatMessage } from '@/pages/lib/types';
import { fireEvent, screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const baseMessage: ChatMessage = {
  type: 'message',
  sessionId: 's1',
  senderId: 'u1',
  senderRole: 'FREE',
  content: 'Hello there',
  timestamp: '2024-06-01T12:00:00.000Z',
};

describe('ChatBubble', () => {
  it('renders message text for the other party', () => {
    const message: ChatMessage = {
      ...baseMessage,
      senderId: 'staff-1',
      senderRole: 'ADMIN',
      content: 'Your order is ready',
    };

    renderWithProviders(
      createElement(ChatBubble, {
        message,
        isMe: false,
        outgoing: false,
        firstInRun: true,
        showSender: false,
      }),
    );

    expect(screen.getByText('Your order is ready')).toBeInTheDocument();
  });

  it('shows the sent tick with an accessible label for own sent messages', () => {
    const message: ChatMessage = {
      ...baseMessage,
      messageId: 'm1',
      content: 'Delivered text',
    };

    renderWithProviders(
      createElement(ChatBubble, {
        message,
        isMe: true,
        outgoing: true,
        firstInRun: true,
        showSender: false,
      }),
    );

    expect(screen.getByLabelText('Sent')).toBeInTheDocument();
  });

  it('shows a sending clock', () => {
    const message: ChatMessage = {
      ...baseMessage,
      tempId: 't1',
      status: 'sending',
      content: 'On the way',
    };

    renderWithProviders(
      createElement(ChatBubble, {
        message,
        isMe: true,
        outgoing: true,
        firstInRun: false,
        showSender: false,
      }),
    );

    expect(screen.getByLabelText('Sending')).toBeInTheDocument();
  });

  it('failed own message is a retry button', () => {
    const onRetry = vi.fn();
    const message: ChatMessage = {
      ...baseMessage,
      tempId: 't1',
      status: 'error',
      content: 'Ping',
    };

    renderWithProviders(
      createElement(ChatBubble, {
        message,
        isMe: true,
        outgoing: true,
        firstInRun: true,
        showSender: false,
        onRetry,
      }),
    );

    const button = screen.getByRole('button', { name: /Not sent/ });
    expect(button).toBeInTheDocument();
    expect(screen.getByText('Not sent. Tap to retry')).toBeInTheDocument();

    fireEvent.click(button);
    expect(onRetry).toHaveBeenCalledWith('t1');

    fireEvent.keyDown(button, { key: 'Enter' });
    fireEvent.keyDown(button, { key: ' ' });
    expect(onRetry).toHaveBeenCalledTimes(3);
  });

  it('renders tinted background without Sent status icon when outgoing is true and isMe is false', () => {
    const message: ChatMessage = {
      ...baseMessage,
      senderId: 'admin-2',
      senderRole: 'ADMIN',
      messageId: 'm2',
      content: 'Teammate admin reply',
    };

    renderWithProviders(
      createElement(ChatBubble, {
        message,
        isMe: false,
        outgoing: true,
        firstInRun: true,
        showSender: false,
      }),
    );

    const bubble = screen.getByText('Teammate admin reply').parentElement;
    expect(bubble).toHaveStyle({ backgroundColor: 'rgb(227, 224, 247)' });
    expect(screen.queryByLabelText('Sent')).not.toBeInTheDocument();
  });

  it('renders white background when outgoing is false and isMe is false', () => {
    const message: ChatMessage = {
      ...baseMessage,
      senderId: 'cust-1',
      senderRole: 'FREE',
      messageId: 'm3',
      content: 'Customer message',
    };

    renderWithProviders(
      createElement(ChatBubble, {
        message,
        isMe: false,
        outgoing: false,
        firstInRun: true,
        showSender: false,
      }),
    );

    const bubble = screen.getByText('Customer message').parentElement;
    expect(bubble).toHaveStyle({ backgroundColor: 'rgb(255, 255, 255)' });
  });

  it('shows sender name only when showSender', () => {
    const message: ChatMessage = {
      ...baseMessage,
      senderId: 'admin-2',
      senderRole: 'ADMIN',
      senderName: 'Aman',
      content: 'Checking your order',
    };

    const { rerender } = renderWithProviders(
      createElement(ChatBubble, {
        message,
        isMe: false,
        outgoing: true,
        firstInRun: true,
        showSender: true,
      }),
    );

    expect(screen.getByText('Aman')).toBeInTheDocument();

    rerender(
      createElement(ChatBubble, {
        message,
        isMe: false,
        outgoing: true,
        firstInRun: false,
        showSender: false,
      }),
    );

    expect(screen.queryByText('Aman')).not.toBeInTheDocument();
  });
});
