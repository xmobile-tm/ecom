import { getViewedChatSession } from '@/pages/lib/chatViewing';
import { parseBridgeMessage, rnWindow } from '@/pages/lib/nativeBridge';
import { ownSitePath } from '@/pages/lib/utils';
import { fontClassName, navy } from '@/styles/theme';
import Slide from '@mui/material/Slide';
import { Bell, MessageCircle, Tag, Truck, Wallet, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import {
  type TouchEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

const DISPLAY_MS = 5000;
const SWIPE_DISMISS_PX = 30;
const SLIDE_MS = 220;

interface BannerItem {
  key: string;
  notificationId?: string;
  type?: string;
  title: string;
  body: string;
  clickAction?: string;
  sessionId?: string;
  orderId?: string;
}

/* eslint-disable no-underscore-dangle */
const hasWebBannerFlag = (): boolean =>
  Boolean(rnWindow()?.__XMOBILE_WEB_BANNER__);
/* eslint-enable no-underscore-dangle */

function dropViewedHead(items: BannerItem[]): BannerItem[] {
  const viewed = getViewedChatSession();
  if (!viewed) return items;
  let idx = 0;
  while (idx < items.length && items[idx].sessionId === viewed) {
    idx += 1;
  }
  return idx === 0 ? items : items.slice(idx);
}

function renderIcon(type?: string) {
  switch (type) {
    case 'CHAT_MESSAGE':
      return <MessageCircle size={20} color="#fff" />;
    case 'ORDER_STATUS_UPDATE':
      return <Truck size={20} color="#fff" />;
    case 'PRICE_STALENESS':
      return <Tag size={20} color="#fff" />;
    case 'TELEKOM_BALANCE':
      return <Wallet size={20} color="#fff" />;
    default:
      return <Bell size={20} color="#fff" />;
  }
}

function resolveTarget(item: BannerItem): string | null {
  if (item.clickAction) {
    const own = ownSitePath(item.clickAction);
    if (own) return own;
  }
  if (item.orderId) return `/orders/${item.orderId}`;
  if (item.sessionId) {
    return `/chat?sessionId=${encodeURIComponent(item.sessionId)}`;
  }
  return null;
}

export default function InAppBanner() {
  const router = useRouter();
  const t = useTranslations();
  const [queue, setQueue] = useState<BannerItem[]>([]);
  const nextKeyRef = useRef(0);
  const readyPostedRef = useRef(false);
  const touchStartYRef = useRef<number | null>(null);

  const dismiss = useCallback(() => {
    setQueue((prev) => dropViewedHead(prev.slice(1)));
  }, []);

  useEffect(() => {
    const win = rnWindow();
    if (!win || !hasWebBannerFlag()) {
      return undefined;
    }

    if (!readyPostedRef.current) {
      readyPostedRef.current = true;
      win.ReactNativeWebView?.postMessage(
        JSON.stringify({ type: 'WEB_BANNER_READY' }),
      );
    }

    const handleMessage = (event: MessageEvent) => {
      const data = parseBridgeMessage(event.data);
      if (
        data?.type !== 'FCM_FOREGROUND_MESSAGE' ||
        !data.payload ||
        typeof data.payload !== 'object'
      ) {
        return;
      }

      const payload = data.payload as Record<string, unknown>;
      const type = typeof payload.type === 'string' ? payload.type : undefined;
      if (type === 'CHAT_ANSWERED') return;

      const title = typeof payload.title === 'string' ? payload.title : '';
      const body = typeof payload.body === 'string' ? payload.body : '';
      if (!title.trim() && !body.trim()) return;

      const sessionId =
        typeof payload.sessionId === 'string' && payload.sessionId
          ? payload.sessionId
          : undefined;
      if (sessionId && sessionId === getViewedChatSession()) return;

      const notificationId =
        typeof payload.notificationId === 'string' && payload.notificationId
          ? payload.notificationId
          : undefined;
      const orderId =
        typeof payload.orderId === 'string' && payload.orderId
          ? payload.orderId
          : undefined;
      const clickAction =
        typeof payload.click_action === 'string' && payload.click_action
          ? payload.click_action
          : undefined;

      setQueue((prev) => {
        if (
          notificationId &&
          prev.some((item) => item.notificationId === notificationId)
        ) {
          return prev;
        }
        nextKeyRef.current += 1;
        return [
          ...prev,
          {
            key: notificationId ?? `banner-${nextKeyRef.current}`,
            notificationId,
            type,
            title,
            body,
            clickAction,
            sessionId,
            orderId,
          },
        ];
      });
    };

    win.addEventListener('message', handleMessage);
    return () => win.removeEventListener('message', handleMessage);
  }, []);

  const active = queue[0] ?? null;

  useEffect(() => {
    if (!active) return undefined;
    const timer = setTimeout(dismiss, DISPLAY_MS);
    return () => clearTimeout(timer);
  }, [active, dismiss]);

  if (!hasWebBannerFlag() || !active) {
    return null;
  }

  const handleTap = () => {
    const target = resolveTarget(active);
    dismiss();
    if (target) {
      router.push(target);
    }
  };

  const handleTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    touchStartYRef.current = event.touches[0]?.clientY ?? null;
  };

  const handleTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    if (touchStartYRef.current == null) return;
    const currentY = event.touches[0]?.clientY;
    if (
      currentY != null &&
      touchStartYRef.current - currentY > SWIPE_DISMISS_PX
    ) {
      touchStartYRef.current = null;
      dismiss();
    }
  };

  const handleTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    if (touchStartYRef.current == null) return;
    const endY = event.changedTouches[0]?.clientY;
    const startY = touchStartYRef.current;
    touchStartYRef.current = null;
    if (endY != null && startY - endY > SWIPE_DISMISS_PX) {
      dismiss();
    }
  };

  return (
    <Slide key={active.key} direction="down" in appear timeout={SLIDE_MS}>
      <div
        role="status"
        className={fontClassName.className}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={() => {
          touchStartYRef.current = null;
        }}
        style={{
          position: 'fixed',
          top: 'calc(env(safe-area-inset-top, 0px) + 10px)',
          left: '10px',
          right: '10px',
          maxWidth: '480px',
          margin: '0 auto',
          zIndex: 1500,
          backgroundColor: navy,
          border: '1px solid rgba(255,255,255,0.14)',
          borderRadius: '16px',
          boxShadow: '0 10px 30px rgba(23,22,29,0.28)',
          padding: '12px',
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          touchAction: 'none',
        }}
      >
        <button
          type="button"
          onClick={handleTap}
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            background: 'transparent',
            border: 'none',
            padding: 0,
            textAlign: 'left',
            cursor: 'pointer',
            color: '#fff',
            font: 'inherit',
          }}
        >
          <span
            aria-hidden="true"
            style={{
              width: '40px',
              height: '40px',
              borderRadius: '11px',
              backgroundColor: 'rgba(255,255,255,0.14)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            {renderIcon(active.type)}
          </span>
          <span style={{ flex: 1, minWidth: 0 }}>
            {active.title && (
              <span
                style={{
                  display: 'block',
                  fontSize: '15px',
                  fontWeight: 600,
                  color: '#fff',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {active.title}
              </span>
            )}
            {active.body && (
              <span
                style={{
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                  fontSize: '14px',
                  color: 'rgba(255,255,255,0.82)',
                }}
              >
                {active.body}
              </span>
            )}
          </span>
        </button>
        <button
          type="button"
          aria-label={t('close')}
          onClick={dismiss}
          style={{
            width: '40px',
            height: '40px',
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'transparent',
            border: 'none',
            padding: 0,
            cursor: 'pointer',
            color: '#fff',
          }}
        >
          <X size={20} color="#fff" />
        </button>
      </div>
    </Slide>
  );
}
