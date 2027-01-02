import type { ChatReaction } from '@/lib/chatReactions';
import {
  Brand,
  CartItem,
  Category,
  Color,
  DollarRate,
  Prices,
  Product,
  User,
  UserOrderStatus,
  UserRole,
} from '@prisma/client';
import { JwtPayload } from 'jsonwebtoken';
import { Dispatch, ReactElement, SetStateAction } from 'react';

import { SORT_OPTIONS } from './constants';

export interface ResponseApi<K = any> {
  success: boolean;
  data?: K;
  message?: string;
  /** Machine-readable reason, for refusals the UI has to translate. */
  code?: string;
}

export interface BrandProps {
  id: string;
  name: string;
  productCount: number;
  createdAt: string | Date;
}

export type SortOption = (typeof SORT_OPTIONS)[keyof typeof SORT_OPTIONS];

export interface ExtendedCategory extends Category {
  products?: Product[];
  successorCategories?: ExtendedCategory[];
}

export interface ProductSale {
  /** Biggest discount, in whole percent, among the in-stock prices on sale. */
  bestPercent: number;
  /**
   * Set only when the base price itself is on sale and in stock. `oldPrice` is
   * its normal manat price; `product.price` already carries the sale one.
   */
  base: { oldPrice: string; percent: number } | null;
}

export interface ExtendedProduct extends Product {
  brand?: Brand | null;
  /** Null when sold out or nothing is on sale. */
  sale?: ProductSale | null;
  /** The shown price is a variant's, because the main one is unusable. */
  mainPriceBroken?: boolean;
}

export interface ProtectedUser extends Omit<User, 'password'> {}

export interface ChatReplyPreview {
  messageId: string;
  senderId: string;
  senderRole: UserRole;
  senderName?: string; // staff only; stripped for customers
  content: string; // first 200 chars
}

export interface ChatOrderRef {
  id: string;
  orderNumber: string;
  status: UserOrderStatus;
  totalPrice: string;
  createdAt: Date | string;
  productNames: string[];
  customerName?: string; // staff group chat only
}

export interface ChatProductRef {
  id: string;
  slug: string;
  name: string; // raw multi-locale JSON, parseName on the client
  imgUrl: string | null; // imgUrls[0], raw stored value; client uses productThumbnailUrl
  price: number | null; // Product.cachedPrice (shown TMT); null when missing or <= 0
  outOfStock: boolean;
}

/** Side panel of the staff group chat. Mentions are newest first. */
export interface ChatGroupInfo {
  members: Array<{ id: string; name: string }>;
  orders: ChatOrderRef[];
  products: ChatProductRef[];
}

export interface ChatMessage {
  type: 'message';
  sessionId: string;
  senderId: string;
  senderRole: UserRole;
  senderName?: string;
  content: string;
  tempId?: string;

  replyToId?: string | null;
  orderId?: string | null;
  productId?: string | null;
  replyTo?: ChatReplyPreview | null;
  order?: ChatOrderRef | null;
  product?: ChatProductRef | null;

  isRead?: boolean;
  id?: string;
  messageId?: string;
  date?: Date | string;
  timestamp?: string;
  updatedAt?: Date | string;
  createdAt?: Date | string;
  reactions?: ChatReaction[];
  status?: 'sending' | 'sent' | 'error';
}

export interface ChatSession {
  id: string;
  status: 'PENDING' | 'ACTIVE' | 'CLOSED';
  createdAt: string | Date;
  updatedAt: string | Date;
  users?: ProtectedUser[];
  messages?: Partial<ChatMessage>[];
  match?: string;
  ratedGood?: boolean | null;
  ratingComment?: string | null;
}

export interface ChatPinnedMessage {
  messageId: string;
  content: string;
  senderName?: string;
}

export interface CustomerNoteInfo {
  id: string;
  content: string;
  createdAt: Date | string;
  authorId: string | null;
  authorName: string | null;
}

export interface HistoryResponseMessage {
  type: 'history';
  sessionId: string;
  /** The cursor that was asked for; null for the newest page. */
  cursorId?: string | null;
  messages: ChatMessage[];
  /** Staff group only, with its newest page. */
  pinned?: ChatPinnedMessage | null;
}

export interface InAppNotification {
  id: string;
  userId: string;
  sessionId?: string | null; // Optional - only for CHAT_MESSAGE type
  orderId?: string | null; // Optional - only for ORDER_STATUS_UPDATE type
  type:
    | 'CHAT_MESSAGE'
    | 'ORDER_STATUS_UPDATE'
    | 'PRICE_STALENESS'
    | 'TELEKOM_BALANCE';
  title?: string | null;
  content: string;
  isRead: boolean;
  createdAt: Date | string;
  updatedAt: Date | string;
  readAt?: Date | string | null;
  session?: ChatSession; // Optional, when included in API response
  order?: {
    id: string;
    orderNumber: string;
    status: string;
  }; // Optional, when included in API response
}

export type ChatEvent =
  | ChatMessage
  | {
      type: 'ack';
      tempId?: string;
      timestamp?: string;
      success: boolean;

      date?: Date;
      messageId?: string;
      error?: string;
      replyToId?: string | null;
      orderId?: string | null;
      productId?: string | null;
      replyTo?: ChatReplyPreview | null;
      order?: ChatOrderRef | null;
      product?: ChatProductRef | null;
    }
  | {
      type: 'read';
      sessionId: string;
      messageIds: string[];
    }
  | {
      type: 'read_ack';
      sessionId: string;
      messageIds: string[];
    }
  | {
      type: 'session_update';
      sessionId: string;
      status: 'PENDING' | 'ACTIVE' | 'CLOSED';
      users?: ProtectedUser[];
    }
  | {
      type: 'new_session';
      session: ChatSession;
    }
  | {
      type: 'typing';
      sessionId: string;
      senderName?: string; // staff recipients only
    }
  /** Staff messages read by the customer, or by the other admin in a DM. */
  | {
      type: 'messages_seen';
      sessionId: string;
      messageIds: string[];
    }
  | {
      type: 'reactions';
      sessionId: string;
      messageId: string;
      reactions: ChatReaction[];
    }
  | {
      type: 'pinned_message';
      sessionId: string;
      pinned: ChatPinnedMessage | null;
    }
  | {
      type: 'forward_ack';
      tempId?: string;
      success: boolean;
    }
  | {
      type: 'error';
      errorMessage: string;
      errorCode?: number;
    }
  | {
      type: 'auth_refresh';
      accessToken: string;
      refreshToken: string;
    }
  | {
      type: 'notification';
      notification: InAppNotification;
    }
  | {
      type: 'notifications';
      notifications: InAppNotification[];
      unreadCount: number;
    }
  | {
      type: 'mark_notification_read';
      notificationIds: string[];
    }
  | {
      type: 'mark_notification_read_ack';
      notificationIds: string[];
      success: boolean;
    }
  /**
   * Sent to a staff member when another staff reply answered a chat: these
   * CHAT_MESSAGE notifications were marked read on the server.
   */
  | {
      type: 'notifications_resolved';
      sessionId: string;
      notificationIds: string[];
    }
  /**
   * Presence snapshot, sent once to every client right after it connects so a
   * freshly opened dashboard is not blind until the next transition happens.
   *
   * `onlineUserIds` is populated for admins only: a customer has no business
   * learning which other customers are connected, so their copy is always
   * empty and `supportOnline` is the only field they act on.
   */
  | {
      type: 'presence_state';
      onlineUserIds: string[];
      supportOnline: boolean;
    }
  /** One user's presence flipped. Admin recipients only, for the same reason. */
  | {
      type: 'presence_update';
      userId: string;
      online: boolean;
    }
  /** At least one ADMIN/SUPERUSER is connected. Sent to non-admin clients. */
  | {
      type: 'support_presence';
      supportOnline: boolean;
    }
  /** Reply to a client heartbeat `{ type: 'ping' }`. */
  | { type: 'pong' }
  | HistoryResponseMessage;

// Legacy alias to ease refactoring (deprecated)
export type ChatMessageProps = ChatEvent;

export type CategoryLayers = { [key: number]: ExtendedCategory[] };

export type CategoryStack = [ExtendedCategory, string][]; // [category, name][]

export type JwtExpiration = number | `${number}${'s' | 'm' | 'h' | 'd' | 'w'}`;
export interface JwtPayloadData extends JwtPayload {
  id: string;
}

export interface CategoryContextProps {
  categories: ExtendedCategory[];
  setCategories: Dispatch<SetStateAction<ExtendedCategory[]>>;
  selectedCategoryId?: string;
  setSelectedCategoryId: Dispatch<SetStateAction<string | undefined>>;
}

export interface UserContextProps {
  user?: User;
  setUser: Dispatch<SetStateAction<ProtectedUser>>;
  accessToken: string;
  setAccessToken: Dispatch<SetStateAction<string>>;
  isLoading: boolean;
  initialCartCount?: number;
  initialFavoriteIds?: string[];
}

export interface DollarRateProps {
  rate: number;
  setRate: Dispatch<SetStateAction<number>>;
}

export interface EditCategoriesProps {
  open: boolean;
  dialogType?: 'add' | 'edit';
  categoryId?: string;
  categoryName?: string;
  imageUrl?: string | null;
  popular?: boolean;
  parentId?: string;
}

/** Locale -> stored image path/URL. `default` always present; locale keys optional. */
export type BannerImgUrls = { default: string } & Record<string, string>;

/** Slim, serializable banner for storefront rendering (one image per locale). */
export interface StorefrontBanner {
  id: string;
  imgUrl: string;
  /** Stored path of the smaller copy for phones, or null when there is none. */
  mobileImgUrl?: string | null;
  redirectUrl: string | null;
}

/** Full banner shape as returned by the API (dates are JSON strings on the client). */
export interface PromoBannerData {
  id: string;
  imgUrls: BannerImgUrls;
  redirectType: 'CATEGORY' | 'PRODUCT' | null;
  redirectId: string | null;
  isActive: boolean;
  sortOrder: number;
  startsAt: string | null;
  endsAt: string | null;
  redirectUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AddEditProductProps {
  open: boolean;
  dialogType?: 'add' | 'edit';
  id?: string;
  name?: string;
  imageUrls: string[];
  description?: string | null;
  price?: string | null;
  tags?: string[];
  videoUrls?: string[];
  categoryId?: string;
  brandId?: string;
  isOutOfStock?: boolean;
  isRecommended?: boolean;
}

export interface DeleteCategoriesProps {
  categoryId?: string;
  open: boolean;
}

export interface ProductContextProps {
  products: Product[];
  setProducts: Dispatch<SetStateAction<Product[]>>;
  selectedProduct?: Product;
  setSelectedProduct: Dispatch<SetStateAction<Product | undefined>>;
  searchKeyword?: string | undefined;
  setSearchKeyword: Dispatch<SetStateAction<string | undefined>>;
  colorsMap: Map<string, Color>;
}

export interface PrevProductContextProps {
  prevProducts: Product[];
  setPrevProducts: Dispatch<SetStateAction<Product[]>>;
  prevSearchKeyword: string | undefined;
  setPrevSearchKeyword: Dispatch<SetStateAction<string | undefined>>;
  prevCategory: string | undefined;
  setPrevCategory: Dispatch<SetStateAction<string | undefined>>;
  prevPage: number | undefined;
  setPrevPage: Dispatch<SetStateAction<number | undefined>>;
}

export interface NavigatorConnection {
  effectiveType: 'slow-2g' | '2g' | '3g' | '4g';
  type:
    | 'bluetooth'
    | 'cellular'
    | 'ethernet'
    | 'none'
    | 'other'
    | 'unknown'
    | 'wifi'
    | 'wimax';
  onchange: () => void;
}

export interface NavigatorExtended extends Navigator {
  connection: NavigatorConnection;
}

type NetworkType = 'slow' | 'fast' | 'unknown';
export interface NetworkContextProps {
  network: NetworkType;
  setNetwork: Dispatch<SetStateAction<NetworkType>>;
}

export interface AbortControllerContextProp {
  abortControllersRef: React.MutableRefObject<Set<AbortController>>;
  createAbortController: () => AbortController;
  clearAbortController: (controller: AbortController) => void;
  clearAllAborts: () => void;
}

export interface CategoryName {
  en: string;
  ru: string;
  tk: string;
  tr: string;
  ch: string;
}

export interface AddToCartProps {
  cartItemId?: string;
  userId?: string;
  quantity?: number;
  productId?: string;
  cartAction: 'add' | 'delete' | 'detail';
  price?: string;
  selectedVariant?: string;
  variantLabel?: string;
  onDelete?: (message: string) => void;
  setTotalPrice?: Dispatch<SetStateAction<number>>;
}

export interface SnackbarProps {
  message: string;
  severity: 'success' | 'error' | 'info' | 'warning';
  variantLabel?: string;
}

export interface CarouselArrowProps {
  className?: string;
  style?: React.CSSProperties;
  onClick?: () => void;
}

export interface CarouselSettings {
  accessibility?: boolean; // Default: true; Enable tabbing and arrow key navigation
  adaptiveHeight?: boolean; // Default: false; Adjust the slide's height automatically
  arrows?: boolean; // Default: true; Display arrow navigation
  autoplay?: boolean; // Default: false; Enable auto play
  autoplaySpeed?: number; // Default: 3000; Auto play speed in milliseconds
  centerMode?: boolean; // Default: false; Enable center mode
  centerPadding?: string; // Default: '50px'; Side padding when center mode is enabled
  dots?: boolean; // Default: false; Display dot navigation
  dotsClass?: string; // Default: 'slick-dots'; Class name for the dot navigation container
  draggable?: boolean; // Default: true; Enable dragging/swiping
  fade?: boolean; // Default: false; Enable fade effect
  infinite?: boolean; // Default: true; Infinite loop sliding
  initialSlide?: number; // Default: 0; Index of the initial slide
  lazyLoad?: 'ondemand' | 'progressive'; // Default: 'ondemand'; Lazy load images
  pauseOnHover?: boolean; // Default: true; Pause auto play on hover
  responsive?: Array<{
    breakpoint: number; // Breakpoint value in pixels
    settings: Partial<CarouselSettings>; // Settings for the specific breakpoint
  }>;
  rtl?: boolean; // Default: false; Enable right-to-left mode
  slidesToShow?: number; // Default: 1; Number of slides to show at a time
  slidesToScroll?: number; // Default: 1; Number of slides to scroll at a time
  speed?: number; // Default: 500; Transition speed in milliseconds
  swipe?: boolean; // Default: true; Enable swipe navigation
  swipeToSlide?: boolean; // Default: false; Swipe to slide regardless of slidesToScroll
  touchMove?: boolean; // Default: true; Enable touch swipe/dragging
  touchThreshold?: number; // Default: 5; Amount of touch movement required to scroll
  useCSS?: boolean; // Default: true; Use CSS transitions/animations
  variableWidth?: boolean; // Default: false; Enable variable width slides
  vertical?: boolean; // Default: false; Enable vertical mode
  waitForAnimate?: boolean; // Default: true; Wait for animations to complete before allowing user interaction
  prevArrow?: ReactElement<CarouselArrowProps>; // Custom previous arrow
  nextArrow?: ReactElement<CarouselArrowProps>; // Custom previous arrow
}

export type FetchWithCredsType = <K>({
  accessToken,
  path,
  method,
  body,
}: {
  accessToken: string;
  path: string;
  method: string;
  body?: object;
}) => Promise<ResponseApi<K>>;

export interface DollarRateContextProps {
  rates: DollarRate[];
  setRates: Dispatch<SetStateAction<DollarRate[]>>;
}

// ============================================
// SEO TYPE DEFINITIONS
// ============================================

interface JsonLdDayRange {
  '@type': 'QuantitativeValue';
  minValue: number;
  maxValue: number;
  unitCode: 'DAY';
}

/**
 * @see https://schema.org/Offer
 */
export interface ProductOfferJsonLd {
  '@type': 'Offer';
  price: string;
  priceCurrency: 'TMT';
  priceValidUntil: string;
  url: string;
  availability: 'https://schema.org/InStock' | 'https://schema.org/OutOfStock';
  itemCondition: 'https://schema.org/NewCondition';
  seller: {
    '@type': 'Organization';
    '@id': string;
    name: string;
    url: string;
  };
  shippingDetails: {
    '@type': 'OfferShippingDetails';
    shippingRate: {
      '@type': 'MonetaryAmount';
      value: number;
      currency: 'TMT';
    };
    shippingDestination: {
      '@type': 'DefinedRegion';
      addressCountry: 'TM';
    };
    deliveryTime: {
      '@type': 'ShippingDeliveryTime';
      handlingTime: JsonLdDayRange;
      transitTime: JsonLdDayRange;
    };
  };
  hasMerchantReturnPolicy: {
    '@type': 'MerchantReturnPolicy';
    applicableCountry: 'TM';
    returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted';
  };
}

/**
 * @see https://schema.org/Product
 */
export interface ProductJsonLdData {
  '@context': 'https://schema.org';
  '@type': 'Product';
  name: string;
  description?: string;
  brand?: {
    '@type': 'Brand';
    name: string;
  };
  sku: string;
  category?: string;
  offers: ProductOfferJsonLd;
  image: string[];
}

/**
 * @see https://schema.org/BreadcrumbList
 */
export interface BreadcrumbJsonLdItem {
  '@type': 'ListItem';
  position: number;
  name: string;
  item?: string; // URL - only present for non-current pages
}

/**
 * @see https://schema.org/BreadcrumbList
 */
export interface BreadcrumbListJsonLd {
  '@context': 'https://schema.org';
  '@type': 'BreadcrumbList';
  itemListElement: BreadcrumbJsonLdItem[];
}

export interface HreflangLink {
  locale: string;
  url: string;
}

export interface PageSeoData {
  // meta tags
  title: string;
  description: string;
  canonicalUrl: string;
  noIndex?: boolean; // If true, rendering <meta name="robots" content="noindex" />

  // og (social media sharing)
  ogTitle: string;
  ogDescription: string;
  ogImage?: string;
  ogLocale: string;
  ogType?: string;

  // multilanguage links
  hreflangLinks: HreflangLink[];

  // JSON-LD
  productJsonLd?: ProductJsonLdData | null;
  breadcrumbJsonLd?: BreadcrumbListJsonLd;
  organizationJsonLd?: Record<string, any>;
  websiteJsonLd?: Record<string, any>;
  localBusinessJsonLd?: Record<string, any> | Record<string, any>[];
}

// A cart line as /api/cart returns it. `variantOutOfStock` is resolved
// server-side from the price the selected variant points at — a product can be
// available while the specific variant in the cart is not, so both flags have
// to be checked before letting the line through to checkout.
export type CartItemWithProduct = CartItem & {
  product: Product;
  variantOutOfStock?: boolean;
};

// A price as /api/prices returns it, carrying the product that owns it (null
// when unassigned). The product form's picker needs the owner to grey out
// prices another product already holds and name the culprit, which is why the
// endpoint includes it rather than making the client resolve ids.
export type PriceWithOwner = Prices & {
  product?: { id: string; name: string } | null;
};
