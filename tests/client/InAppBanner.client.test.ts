// @vitest-environment jsdom
/* eslint-disable no-underscore-dangle, react/no-children-prop */
import InAppBanner from '@/pages/components/InAppBanner';
import type { RNWindow } from '@/pages/lib/nativeBridge';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import mockRouter from 'next-router-mock';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getViewedChatSessionMock } = vi.hoisted(() => ({
  getViewedChatSessionMock: vi.fn<() => string | null>(() => null),
}));

vi.mock('@/pages/lib/chatViewing', () => ({
  getViewedChatSession: getViewedChatSessionMock,
  setViewedChatSession: vi.fn(),
}));

const rnWin = () => window as RNWindow;

function renderBanner() {
  return render(
    React.createElement(NextIntlClientProvider, {
      locale: 'en',
      messages: { close: 'Close' },
      children: React.createElement(InAppBanner),
    }),
  );
}

function sendFcm(payload: Record<string, unknown>) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'FCM_FOREGROUND_MESSAGE', payload },
      }),
    );
  });
}

describe('InAppBanner', () => {
  let postMessage: ReturnType<typeof vi.fn<(message: string) => void>>;

  beforeEach(() => {
    vi.useFakeTimers();
    postMessage = vi.fn<(message: string) => void>();
    getViewedChatSessionMock.mockReturnValue(null);
    delete rnWin().__XMOBILE_WEB_BANNER__;
    rnWin().ReactNativeWebView = { postMessage };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    delete rnWin().__XMOBILE_WEB_BANNER__;
    delete rnWin().ReactNativeWebView;
  });

  it('posts nothing and shows nothing when the flag is absent', () => {
    renderBanner();

    expect(postMessage).not.toHaveBeenCalled();

    sendFcm({
      notificationId: 'n1',
      type: 'ORDER_STATUS_UPDATE',
      title: 'Order shipped',
      body: 'Your order is on the way',
    });

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('posts WEB_BANNER_READY once when the flag is set', () => {
    rnWin().__XMOBILE_WEB_BANNER__ = 1;
    renderBanner();

    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith(
      JSON.stringify({ type: 'WEB_BANNER_READY' }),
    );
  });

  it('shows title and body for a foreground message', () => {
    rnWin().__XMOBILE_WEB_BANNER__ = 1;
    renderBanner();

    sendFcm({
      notificationId: 'n1',
      type: 'ORDER_STATUS_UPDATE',
      title: 'Order #42',
      body: 'Ready for pickup',
    });

    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByText('Order #42')).toBeInTheDocument();
    expect(screen.getByText('Ready for pickup')).toBeInTheDocument();
  });

  it('ignores viewed session, CHAT_ANSWERED, and empty payloads', () => {
    rnWin().__XMOBILE_WEB_BANNER__ = 1;
    getViewedChatSessionMock.mockReturnValue('sess-1');
    renderBanner();

    sendFcm({
      notificationId: 'n-viewed',
      type: 'CHAT_MESSAGE',
      title: 'Support',
      body: 'Hello',
      sessionId: 'sess-1',
    });
    sendFcm({
      notificationId: 'n-answered',
      type: 'CHAT_ANSWERED',
      title: 'Support',
      body: 'Answered',
      sessionId: 'sess-2',
    });
    sendFcm({
      notificationId: 'n-empty',
      type: 'ORDER_STATUS_UPDATE',
      title: '',
      body: '   ',
    });

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('deduplicates queued notifications by notificationId', () => {
    rnWin().__XMOBILE_WEB_BANNER__ = 1;
    renderBanner();

    sendFcm({
      notificationId: 'dup-1',
      type: 'ORDER_STATUS_UPDATE',
      title: 'First',
      body: 'Body 1',
    });
    sendFcm({
      notificationId: 'dup-1',
      type: 'ORDER_STATUS_UPDATE',
      title: 'Duplicate',
      body: 'Should be ignored',
    });

    expect(screen.getByText('First')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows the next queued notification after 5 seconds and skips newly viewed sessions', () => {
    rnWin().__XMOBILE_WEB_BANNER__ = 1;
    renderBanner();

    sendFcm({
      notificationId: 'q1',
      type: 'ORDER_STATUS_UPDATE',
      title: 'First',
      body: 'Body 1',
    });
    sendFcm({
      notificationId: 'q2',
      type: 'CHAT_MESSAGE',
      title: 'Skipped chat',
      body: 'Now viewed',
      sessionId: 'sess-opened',
    });
    sendFcm({
      notificationId: 'q3',
      type: 'PRICE_STALENESS',
      title: 'Third',
      body: 'Body 3',
    });

    expect(screen.getByText('First')).toBeInTheDocument();

    getViewedChatSessionMock.mockReturnValue('sess-opened');

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(screen.queryByText('Skipped chat')).not.toBeInTheDocument();
    expect(screen.getByText('Third')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('pushes own-site click_action, orderId, and sessionId paths on tap', () => {
    rnWin().__XMOBILE_WEB_BANNER__ = 1;
    const pushSpy = vi.spyOn(mockRouter, 'push');
    renderBanner();

    sendFcm({
      notificationId: 't1',
      type: 'ORDER_STATUS_UPDATE',
      title: 'Own site',
      body: 'Open product',
      click_action: 'https://xmobile.com.tm/product/iphone-16?ref=push',
    });
    fireEvent.click(screen.getByText('Own site'));
    expect(pushSpy).toHaveBeenLastCalledWith('/product/iphone-16?ref=push');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    sendFcm({
      notificationId: 't2',
      type: 'ORDER_STATUS_UPDATE',
      title: 'Order',
      body: 'View order',
      orderId: '99',
    });
    fireEvent.click(screen.getByText('Order'));
    expect(pushSpy).toHaveBeenLastCalledWith('/orders/99');

    sendFcm({
      notificationId: 't3',
      type: 'CHAT_MESSAGE',
      title: 'Chat',
      body: 'New message',
      sessionId: 'abc-123',
    });
    fireEvent.click(screen.getByText('Chat'));
    expect(pushSpy).toHaveBeenLastCalledWith('/chat?sessionId=abc-123');
  });

  it('does not push external click_action on tap', () => {
    rnWin().__XMOBILE_WEB_BANNER__ = 1;
    const pushSpy = vi.spyOn(mockRouter, 'push');
    renderBanner();

    sendFcm({
      notificationId: 'ext-1',
      type: 'ORDER_STATUS_UPDATE',
      title: 'External',
      body: 'Should only dismiss',
      click_action: 'https://evil.example/phish',
    });

    fireEvent.click(screen.getByText('External'));

    expect(pushSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('closes when the X button is clicked', () => {
    rnWin().__XMOBILE_WEB_BANNER__ = 1;
    renderBanner();

    sendFcm({
      notificationId: 'close-1',
      type: 'TELEKOM_BALANCE',
      title: 'Balance',
      body: 'Low balance',
    });

    expect(screen.getByRole('status')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('dismisses on upward swipe greater than 30px', () => {
    rnWin().__XMOBILE_WEB_BANNER__ = 1;
    renderBanner();

    sendFcm({
      notificationId: 'swipe-1',
      type: 'CHAT_MESSAGE',
      title: 'Swipe me',
      body: 'Up to dismiss',
    });

    const banner = screen.getByRole('status');
    fireEvent.touchStart(banner, { touches: [{ clientY: 100 }] });
    fireEvent.touchMove(banner, { touches: [{ clientY: 60 }] });

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
