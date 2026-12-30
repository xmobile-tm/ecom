// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import { orderUpdateTempId } from '@/lib/orderUpdateMessage';
import ChatBubble from '@/pages/components/chat/ChatBubble';
import { PRODUCT_IMAGE_FALLBACK } from '@/pages/lib/mediaUrls';
import type {
  ChatMessage,
  ChatOrderRef,
  ChatProductRef,
  ChatReplyPreview,
} from '@/pages/lib/types';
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

const sampleOrder: ChatOrderRef = {
  id: 'ord-1',
  orderNumber: '10042',
  status: 'IN_PROGRESS',
  totalPrice: '1499.5',
  createdAt: '2026-12-20T10:00:00.000Z',
  productNames: [
    JSON.stringify({ en: 'iPhone 16 Pro', ru: 'Айфон 16 Про' }),
    JSON.stringify({ en: 'Silicone Case' }),
    JSON.stringify({ en: 'USB-C Cable' }),
  ],
};

const sampleReply: ChatReplyPreview = {
  messageId: 'm-orig',
  senderId: 'staff-1',
  senderRole: 'ADMIN',
  senderName: 'Aman',
  content: 'When will it arrive?',
};

const sampleProduct: ChatProductRef = {
  id: 'prod-1',
  slug: 'galaxy-s25-ultra',
  name: JSON.stringify({ en: 'Galaxy S25 Ultra', ru: 'Галакси S25 Ультра' }),
  imgUrl: '/uploads/s25.webp',
  price: 1850,
  outOfStock: false,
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

  it('renders a clickable reply quote and order card link above the message text', () => {
    const onJumpToReply = vi.fn();
    const message: ChatMessage = {
      ...baseMessage,
      messageId: 'm10',
      content: 'Here is the update',
      replyToId: sampleReply.messageId,
      replyTo: sampleReply,
      orderId: sampleOrder.id,
      order: sampleOrder,
    };

    const { container } = renderWithProviders(
      createElement(ChatBubble, {
        message,
        isMe: false,
        outgoing: false,
        firstInRun: true,
        showSender: false,
        replyAuthor: 'Customer Support',
        orderHref: '/orders/ord-1',
        onJumpToReply,
      }),
      { locale: 'en' },
    );

    expect(container.querySelector('[data-message-id="m10"]')).not.toBeNull();

    const quoteBtn = screen.getByRole('button', {
      name: /Customer Support.*When will it arrive\?/,
    });
    fireEvent.click(quoteBtn);
    expect(onJumpToReply).toHaveBeenCalledWith('m-orig');

    const orderLink = screen.getByRole('link', { name: /Order #10042/ });
    expect(orderLink).toHaveAttribute('href', '/orders/ord-1');
    expect(screen.getByText('iPhone 16 Pro')).toBeInTheDocument();
    expect(screen.getByText('+2')).toBeInTheDocument();
    expect(screen.getByText('1499.50 TMT')).toBeInTheDocument();
  });

  it('renders deleted original text and unavailable order fallbacks', () => {
    const message: ChatMessage = {
      ...baseMessage,
      messageId: 'm11',
      content: 'Following up',
      replyToId: 'm-deleted',
      replyTo: null,
      orderId: 'ord-missing',
      order: null,
    };

    renderWithProviders(
      createElement(ChatBubble, {
        message,
        isMe: false,
        outgoing: false,
        firstInRun: true,
        showSender: false,
        orderHref: '/orders/ord-missing',
        onJumpToReply: vi.fn(),
      }),
      { locale: 'en' },
    );

    expect(screen.getByText(enMessages.chatMessageDeleted)).toBeInTheDocument();
    expect(
      screen.getByText(enMessages.chatOrderUnavailable),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows reply button only when onReply is provided and message has a messageId', () => {
    const onReply = vi.fn();
    const sentMessage: ChatMessage = {
      ...baseMessage,
      messageId: 'm12',
      content: 'Sent msg',
    };
    const pendingMessage: ChatMessage = {
      ...baseMessage,
      tempId: 't-pending',
      status: 'sending',
      content: 'Pending msg',
    };

    const { rerender } = renderWithProviders(
      createElement(ChatBubble, {
        message: sentMessage,
        isMe: false,
        outgoing: false,
        firstInRun: true,
        showSender: false,
        onReply,
      }),
    );

    const replyBtn = screen.getByRole('button', { name: enMessages.chatReply });
    fireEvent.click(replyBtn);
    expect(onReply).toHaveBeenCalledWith(sentMessage);

    rerender(
      createElement(ChatBubble, {
        message: pendingMessage,
        isMe: true,
        outgoing: true,
        firstInRun: true,
        showSender: false,
        onReply,
      }),
    );

    expect(
      screen.queryByRole('button', { name: enMessages.chatReply }),
    ).not.toBeInTheDocument();
  });

  it('renders quote and order card non-interactively inside a failed bubble so no button or link is nested', () => {
    const onRetry = vi.fn();
    const message: ChatMessage = {
      ...baseMessage,
      tempId: 't-fail',
      status: 'error',
      content: 'Failed with refs',
      replyToId: sampleReply.messageId,
      replyTo: sampleReply,
      orderId: sampleOrder.id,
      order: sampleOrder,
    };

    renderWithProviders(
      createElement(ChatBubble, {
        message,
        isMe: true,
        outgoing: true,
        firstInRun: true,
        showSender: false,
        replyAuthor: 'Customer Support',
        orderHref: '/orders/ord-1',
        onRetry,
        onJumpToReply: vi.fn(),
        onReply: vi.fn(),
      }),
      { locale: 'en' },
    );

    const retryBubble = screen.getByRole('button', { name: /Not sent/ });
    expect(retryBubble.querySelector('button')).toBeNull();
    expect(retryBubble.querySelector('a')).toBeNull();
    expect(screen.getByText('When will it arrive?')).toBeInTheDocument();
    expect(screen.getByText('Order #10042')).toBeInTheDocument();

    fireEvent.click(retryBubble);
    expect(onRetry).toHaveBeenCalledWith('t-fail');
  });

  it('supports right swipe-to-reply on both incoming and outgoing messages', () => {
    const onReply = vi.fn();
    const incomingMsg: ChatMessage = {
      ...baseMessage,
      messageId: 'm-in',
      senderId: 'staff-1',
      senderRole: 'ADMIN',
      content: 'Incoming message',
    };
    const outgoingMsg: ChatMessage = {
      ...baseMessage,
      messageId: 'm-out',
      senderId: 'u1',
      senderRole: 'FREE',
      content: 'Outgoing message',
    };

    const { container, rerender } = renderWithProviders(
      createElement(ChatBubble, {
        message: incomingMsg,
        isMe: false,
        outgoing: false,
        firstInRun: true,
        showSender: false,
        onReply,
      }),
    );

    const incomingRow = container.querySelector(
      '[data-message-id="m-in"]',
    ) as HTMLElement;
    expect(incomingRow).toHaveStyle({ touchAction: 'pan-y' });
    fireEvent.touchStart(incomingRow, {
      touches: [{ clientX: 100, clientY: 100, identifier: 1 }],
    });
    fireEvent.touchMove(incomingRow, {
      touches: [{ clientX: 180, clientY: 100, identifier: 1 }],
    });
    fireEvent.touchEnd(incomingRow, { touches: [] });
    expect(onReply).toHaveBeenCalledTimes(1);
    expect(onReply).toHaveBeenLastCalledWith(incomingMsg);

    rerender(
      createElement(ChatBubble, {
        message: outgoingMsg,
        isMe: true,
        outgoing: true,
        firstInRun: true,
        showSender: false,
        onReply,
      }),
    );

    const outgoingRow = container.querySelector(
      '[data-message-id="m-out"]',
    ) as HTMLElement;
    fireEvent.touchStart(outgoingRow, {
      touches: [{ clientX: 100, clientY: 100, identifier: 1 }],
    });
    fireEvent.touchMove(outgoingRow, {
      touches: [{ clientX: 180, clientY: 100, identifier: 1 }],
    });
    fireEvent.touchEnd(outgoingRow, { touches: [] });
    expect(onReply).toHaveBeenCalledTimes(2);
    expect(onReply).toHaveBeenLastCalledWith(outgoingMsg);
  });

  it('swallows the click on quote or order link right after a swipe, while a plain tap still jumps to the quote', () => {
    const onReply = vi.fn();
    const onJumpToReply = vi.fn();
    const message: ChatMessage = {
      ...baseMessage,
      messageId: 'm-swipe-refs',
      content: 'Check this order',
      replyToId: sampleReply.messageId,
      replyTo: sampleReply,
      orderId: sampleOrder.id,
      order: sampleOrder,
    };

    const { container } = renderWithProviders(
      createElement(ChatBubble, {
        message,
        isMe: false,
        outgoing: false,
        firstInRun: true,
        showSender: false,
        replyAuthor: 'Customer Support',
        orderHref: '/orders/ord-1',
        onReply,
        onJumpToReply,
      }),
      { locale: 'en' },
    );

    const row = container.querySelector(
      '[data-message-id="m-swipe-refs"]',
    ) as HTMLElement;
    const quoteBtn = screen.getByRole('button', {
      name: /Customer Support.*When will it arrive\?/,
    });
    const orderLink = screen.getByRole('link', { name: /Order #10042/ });

    // Plain tap jumps to the quote
    fireEvent.touchStart(row, {
      touches: [{ clientX: 100, clientY: 100, identifier: 1 }],
    });
    fireEvent.touchEnd(row, { touches: [] });
    fireEvent.click(quoteBtn);
    expect(onJumpToReply).toHaveBeenCalledTimes(1);
    expect(onReply).not.toHaveBeenCalled();

    // Swipe right triggers reply and swallows the follow-up click on quote
    fireEvent.touchStart(row, {
      touches: [{ clientX: 100, clientY: 100, identifier: 1 }],
    });
    fireEvent.touchMove(row, {
      touches: [{ clientX: 180, clientY: 100, identifier: 1 }],
    });
    fireEvent.touchEnd(row, { touches: [] });
    expect(onReply).toHaveBeenCalledTimes(1);

    fireEvent.click(quoteBtn);
    expect(onJumpToReply).toHaveBeenCalledTimes(1);

    // Swipe right and follow-up click on order link is prevented
    fireEvent.touchStart(row, {
      touches: [{ clientX: 100, clientY: 100, identifier: 2 }],
    });
    fireEvent.touchMove(row, {
      touches: [{ clientX: 180, clientY: 100, identifier: 2 }],
    });
    fireEvent.touchEnd(row, { touches: [] });
    const clickEvent = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
    });
    orderLink.dispatchEvent(clickEvent);
    expect(clickEvent.defaultPrevented).toBe(true);

    // Next genuine tap on quote works again
    fireEvent.touchStart(row, {
      touches: [{ clientX: 100, clientY: 100, identifier: 3 }],
    });
    fireEvent.touchEnd(row, { touches: [] });
    fireEvent.click(quoteBtn);
    expect(onJumpToReply).toHaveBeenCalledTimes(2);
  });

  it('does not swipe-to-reply for failed messages, messages without messageId, or when onReply is omitted', () => {
    const onReply = vi.fn();

    // Failed message
    const failedMsg: ChatMessage = {
      ...baseMessage,
      tempId: 't-fail-swipe',
      status: 'error',
      content: 'Failed msg',
    };
    const { container, rerender } = renderWithProviders(
      createElement(ChatBubble, {
        message: failedMsg,
        isMe: true,
        outgoing: true,
        firstInRun: true,
        showSender: false,
        onReply,
      }),
    );

    const swipeRow = (el: Element | null) => {
      if (!el) return;
      fireEvent.touchStart(el, {
        touches: [{ clientX: 100, clientY: 100, identifier: 1 }],
      });
      fireEvent.touchMove(el, {
        touches: [{ clientX: 180, clientY: 100, identifier: 1 }],
      });
      fireEvent.touchEnd(el, { touches: [] });
    };

    swipeRow(container.firstElementChild);

    // Unsent message without messageId
    rerender(
      createElement(ChatBubble, {
        message: {
          ...baseMessage,
          tempId: 't-sending',
          status: 'sending',
          content: 'Sending msg',
        },
        isMe: true,
        outgoing: true,
        firstInRun: true,
        showSender: false,
        onReply,
      }),
    );
    swipeRow(container.firstElementChild);

    // Closed session (onReply omitted)
    rerender(
      createElement(ChatBubble, {
        message: {
          ...baseMessage,
          messageId: 'm-closed',
          content: 'Closed msg',
        },
        isMe: false,
        outgoing: false,
        firstInRun: true,
        showSender: false,
      }),
    );
    swipeRow(container.firstElementChild);

    expect(onReply).not.toHaveBeenCalled();
  });

  it('renders product card with thumbnail fallback, price/outOfStock/null-price states, unavailable fallback, and non-interactive failed bubble', () => {
    const onRetry = vi.fn();
    const message: ChatMessage = {
      ...baseMessage,
      messageId: 'm-prod',
      content: 'Look at this phone',
      productId: sampleProduct.id,
      product: sampleProduct,
    };

    const { rerender } = renderWithProviders(
      createElement(ChatBubble, {
        message,
        isMe: false,
        outgoing: false,
        firstInRun: true,
        showSender: false,
        productHref: `/product/${sampleProduct.slug}`,
      }),
      { locale: 'en' },
    );

    const productLink = screen.getByRole('link', { name: /Galaxy S25 Ultra/ });
    expect(productLink).toHaveAttribute('href', '/product/galaxy-s25-ultra');
    expect(screen.getByText('1850.00 TMT')).toBeInTheDocument();

    const img = screen.getByAltText('Galaxy S25 Ultra') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('/media/product/bad/s25.webp');
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).toHaveAttribute('width', '48');
    expect(img).toHaveAttribute('height', '48');
    fireEvent.error(img);
    expect(img.getAttribute('src')).toBe(PRODUCT_IMAGE_FALLBACK);

    // Out of stock replaces price
    rerender(
      createElement(ChatBubble, {
        message: {
          ...message,
          product: { ...sampleProduct, outOfStock: true },
        },
        isMe: false,
        outgoing: false,
        firstInRun: true,
        showSender: false,
        productHref: `/product/${sampleProduct.slug}`,
      }),
    );
    expect(screen.getByText(enMessages.outOfStock)).toBeInTheDocument();
    expect(screen.queryByText('1850.00 TMT')).not.toBeInTheDocument();

    // Unavailable product (productId set, product null)
    rerender(
      createElement(ChatBubble, {
        message: {
          ...message,
          productId: 'prod-gone',
          product: null,
        },
        isMe: false,
        outgoing: false,
        firstInRun: true,
        showSender: false,
        productHref: '/product/gone',
      }),
    );
    expect(
      screen.getByText(enMessages.chatProductUnavailable),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();

    // Failed bubble with product has no nested link or button
    rerender(
      createElement(ChatBubble, {
        message: {
          ...baseMessage,
          tempId: 't-fail-prod',
          status: 'error',
          content: 'Failed product mention',
          productId: sampleProduct.id,
          product: sampleProduct,
        },
        isMe: true,
        outgoing: true,
        firstInRun: true,
        showSender: false,
        productHref: `/product/${sampleProduct.slug}`,
        onRetry,
      }),
    );
    const retryBubble = screen.getByRole('button', { name: /Not sent/ });
    expect(retryBubble.querySelector('a')).toBeNull();
    expect(retryBubble.querySelector('button')).toBeNull();
  });

  it('supports swipe-to-reply over a product card and swallows the follow-up click on the product link', () => {
    const onReply = vi.fn();
    const message: ChatMessage = {
      ...baseMessage,
      messageId: 'm-swipe-prod',
      content: 'Swipe over product',
      productId: sampleProduct.id,
      product: sampleProduct,
    };

    const { container } = renderWithProviders(
      createElement(ChatBubble, {
        message,
        isMe: false,
        outgoing: false,
        firstInRun: true,
        showSender: false,
        productHref: `/product/${sampleProduct.slug}`,
        onReply,
      }),
      { locale: 'en' },
    );

    const row = container.querySelector(
      '[data-message-id="m-swipe-prod"]',
    ) as HTMLElement;
    const productLink = screen.getByRole('link', { name: /Galaxy S25 Ultra/ });

    fireEvent.touchStart(productLink, {
      touches: [{ clientX: 100, clientY: 100, identifier: 1 }],
    });
    fireEvent.touchMove(row, {
      touches: [{ clientX: 180, clientY: 100, identifier: 1 }],
    });
    fireEvent.touchEnd(row, { touches: [] });

    expect(onReply).toHaveBeenCalledTimes(1);
    const clickEvent = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
    });
    productLink.dispatchEvent(clickEvent);
    expect(clickEvent.defaultPrevented).toBe(true);
  });

  it('renders localized status label instead of content for order update messages and keeps the order card', () => {
    const message: ChatMessage = {
      ...baseMessage,
      messageId: 'm-status-1',
      tempId: orderUpdateTempId('ON_THE_WAY', 'abc'),
      senderId: 'staff-1',
      senderRole: 'ADMIN',
      content: 'raw fallback text that should be replaced',
      orderId: sampleOrder.id,
      order: sampleOrder,
    };

    renderWithProviders(
      createElement(ChatBubble, {
        message,
        isMe: false,
        outgoing: false,
        firstInRun: true,
        showSender: false,
        orderHref: '/orders/ord-1',
      }),
      { locale: 'en' },
    );

    expect(
      screen.getByText(`${enMessages.orderStatus}: ${enMessages.onTheWay}`),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('raw fallback text that should be replaced'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Order #10042/ }),
    ).toBeInTheDocument();
  });

  it('renders message.content when a customer message carries an order-update tempId', () => {
    const message: ChatMessage = {
      ...baseMessage,
      messageId: 'm-spoof',
      tempId: orderUpdateTempId('COMPLETED', 'spoof'),
      senderId: 'u1',
      senderRole: 'FREE',
      content: 'Customer plain text',
    };

    renderWithProviders(
      createElement(ChatBubble, {
        message,
        isMe: true,
        outgoing: true,
        firstInRun: true,
        showSender: false,
      }),
      { locale: 'en' },
    );

    expect(screen.getByText('Customer plain text')).toBeInTheDocument();
    expect(
      screen.queryByText(`${enMessages.orderStatus}: ${enMessages.completed}`),
    ).not.toBeInTheDocument();
  });
});
