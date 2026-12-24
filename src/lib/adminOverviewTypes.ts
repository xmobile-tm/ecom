// Response shape of GET /api/admin/overview, shared by the endpoint and the
// Overview page. Dates are ISO strings (they travel as JSON).

export type OverviewChat = {
  sessionId: string;
  customerName: string;
  /** First characters of the customer's last message. */
  preview: string;
  /** When the unanswered customer message was sent. */
  waitingSince: string;
};

export type OverviewChats = {
  /** Every chat still waiting for a staff reply, not just the listed ones. */
  total: number;
  /** Longest wait first, capped. */
  items: OverviewChat[];
};

/** Order statuses that still need staff action. */
export type ActionableOrderStatus = 'PENDING' | 'IN_PROGRESS' | 'ON_THE_WAY';

export type OverviewOrder = {
  id: string;
  orderNumber: string;
  status: ActionableOrderStatus;
  totalPrice: string;
  customerName: string | null;
  createdAt: string;
};

export type OverviewOrders = {
  countsByStatus: Record<ActionableOrderStatus, number>;
  /** Latest orders needing action, newest first. */
  /** Unfinished orders, longest waiting first. */
  oldest: OverviewOrder[];
  /** Orders created since local midnight in the shop's timezone. */
  today: number;
};

export type OverviewStaleSubcategory = {
  id: string;
  name: string;
  count: number;
};

export type OverviewPrices = {
  /** In-stock products with a stale price (orange + red tiers). */
  staleCount: number;
  staleRed: number;
  staleOrange: number;
  /** Stale products per subcategory, most first, capped. */
  staleBySubcategory: OverviewStaleSubcategory[];
};

/** Why the storefront hides a product (see whereListableProduct). */
export type HiddenReason = 'noImage' | 'noPrice';

export type OverviewHiddenProduct = {
  id: string;
  slug: string;
  name: string;
  /** Thumbnail URL, null when the product has no image. */
  imageUrl: string | null;
  /** Shown price (cachedPrice), null when there is none. */
  price: number | null;
};

export type OverviewHiddenGroup = {
  reason: HiddenReason;
  /** Every product with this reason, not just the listed ones. */
  count: number;
  items: OverviewHiddenProduct[];
};

export type HiddenGroupReason = HiddenReason | 'outOfStock';

export type HiddenProductGroup = {
  reason: HiddenGroupReason;
  count: number;
  items: OverviewHiddenProduct[];
};

export type AdminOverview = {
  chats: OverviewChats;
  orders: OverviewOrders;
  prices: OverviewPrices;
  /** One group per reason, always both present (count may be 0). */
  hiddenProducts: OverviewHiddenGroup[];
};
