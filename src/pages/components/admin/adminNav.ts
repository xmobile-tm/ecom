import AnalyticsOutlinedIcon from '@mui/icons-material/BarChartOutlined';
import BrandingWatermarkOutlinedIcon from '@mui/icons-material/LocalOfferOutlined';
import CategoryOutlinedIcon from '@mui/icons-material/GridViewOutlined';
import ChatOutlinedIcon from '@mui/icons-material/ChatBubbleOutlineOutlined';
import DirectionsRunOutlinedIcon from '@mui/icons-material/DirectionsRunOutlined';
import DnsOutlinedIcon from '@mui/icons-material/ArticleOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import NotificationsActiveOutlinedIcon from '@mui/icons-material/NotificationsActiveOutlined';
import PaidOutlinedIcon from '@mui/icons-material/PaidOutlined';
import PaletteOutlinedIcon from '@mui/icons-material/PaletteOutlined';
import RecyclingOutlinedIcon from '@mui/icons-material/RecyclingOutlined';
import ShieldOutlinedIcon from '@mui/icons-material/ShieldOutlined';
import ShoppingCartOutlinedIcon from '@mui/icons-material/ShoppingCartOutlined';
import SmartToyOutlinedIcon from '@mui/icons-material/SmartToyOutlined';
import StarBorderOutlinedIcon from '@mui/icons-material/StarBorderOutlined';
import PhoneAndroidOutlinedIcon from '@mui/icons-material/PhoneAndroidOutlined';
import { SvgIconComponent } from '@mui/icons-material';

export type AdminBadgeKey = 'orders' | 'approvals' | 'chat' | 'prices';

export interface AdminNavChild {
  /** i18n key of the label. */
  labelKey: string;
  href: string;
  /** Only SUPERUSER sees (and may open) this sub-page. */
  superuserOnly?: boolean;
  /** Repeats the parent's counter on the sub-page it comes from. */
  badge?: AdminBadgeKey;
}

export interface AdminNavItem {
  /** i18n key of the label (a key that already exists in the locale files). */
  labelKey: string;
  href: string;
  icon: SvgIconComponent;
  /** Which shared counter (useAdminBadges) shows next to this item. */
  badge?: AdminBadgeKey;
  /** Only SUPERUSER sees (and may open) this page. */
  superuserOnly?: boolean;
  /** What a HELPER sees instead: their own view of the page, no counter. */
  helperLabelKey?: string;
  /** Real staff only: hidden from a HELPER, who otherwise sees all ADMIN does. */
  staffOnly?: boolean;
  /**
   * Sub-pages. The parent only expands/collapses (it has no page of its own)
   * and starts open, highlighted, while one of its sub-pages is the current
   * page. A sub-page may live outside the parent's URL prefix.
   */
  children?: AdminNavChild[];
}

export interface AdminNavGroup {
  /** i18n key of the group heading. */
  titleKey: string;
  items: AdminNavItem[];
}

/** Whether `pathname` is the item's own page or inside its section. */
export function isNavPathActive(href: string, pathname: string): boolean {
  if (href === '/admin') return pathname === '/admin';
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Whether the item, or one of its sub-pages, is the current page. */
export function isNavItemActive(item: AdminNavItem, pathname: string): boolean {
  return (
    isNavPathActive(item.href, pathname) ||
    (item.children ?? []).some((c) => isNavPathActive(c.href, pathname))
  );
}

// To add a menu item: add it here (and a label key in all 5 locale files).
export const adminNav: AdminNavGroup[] = [
  {
    titleKey: 'adminNavMain',
    items: [
      { labelKey: 'adminNavOverview', href: '/admin', icon: HomeOutlinedIcon },
      {
        labelKey: 'adminNavOrders',
        href: '/admin/orders',
        icon: ShoppingCartOutlinedIcon,
        badge: 'orders',
      },
      {
        labelKey: 'approvalsTitle',
        href: '/admin/approvals',
        icon: FactCheckOutlinedIcon,
        badge: 'approvals',
        // A Helper has nothing to decide: they follow their own changes there.
        helperLabelKey: 'mySuggestionsTitle',
      },
      {
        labelKey: 'adminNavChat',
        href: '/admin/chat',
        icon: ChatOutlinedIcon,
        badge: 'chat',
      },
      {
        labelKey: 'prices',
        href: '/admin/prices',
        icon: PaidOutlinedIcon,
        badge: 'prices',
        children: [
          {
            labelKey: 'updatePrices',
            href: '/admin/prices/update',
            badge: 'prices',
          },
          { labelKey: 'bulkUpload', href: '/admin/prices/bulk-upload' },
          { labelKey: 'adminNavPriceList', href: '/admin/prices/list' },
        ],
      },
      {
        labelKey: 'products',
        href: '/admin/products',
        icon: Inventory2OutlinedIcon,
        children: [
          { labelKey: 'adminNavEditProducts', href: '/admin/products/edit' },
          {
            labelKey: 'adminNavHiddenProducts',
            href: '/admin/products/hidden',
          },
          { labelKey: 'deletedProducts', href: '/admin/products/deleted' },
          {
            labelKey: 'adminNavBulkEdit',
            href: '/admin/bulk-edit',
            superuserOnly: true,
          },
        ],
      },
      {
        labelKey: 'adminNavSecondHand',
        href: '/admin/second-hand',
        staffOnly: true,
        icon: RecyclingOutlinedIcon,
      },
      {
        labelKey: 'categories',
        href: '/admin/categories',
        icon: CategoryOutlinedIcon,
      },
      {
        labelKey: 'brands',
        href: '/admin/brands',
        icon: BrandingWatermarkOutlinedIcon,
      },
      {
        labelKey: 'adminNavColors',
        href: '/admin/colors',
        icon: PaletteOutlinedIcon,
      },
      {
        labelKey: 'recommended',
        href: '/admin/recommended',
        icon: StarBorderOutlinedIcon,
      },
      {
        labelKey: 'promoBanners',
        href: '/admin/banners',
        icon: ImageOutlinedIcon,
      },
      {
        labelKey: 'analytics',
        href: '/admin/analytics',
        icon: AnalyticsOutlinedIcon,
      },
    ],
  },
  {
    titleKey: 'adminNavSystem',
    items: [
      {
        labelKey: 'adminActivity',
        href: '/admin/activity',
        superuserOnly: true,
        icon: ShieldOutlinedIcon,
      },
      {
        labelKey: 'aiApps',
        href: '/admin/ai-apps',
        staffOnly: true,
        icon: SmartToyOutlinedIcon,
      },
      {
        labelKey: 'procurement',
        href: '/admin/procurement',
        superuserOnly: true,
        icon: LocalShippingOutlinedIcon,
      },
      {
        labelKey: 'appVersions',
        href: '/admin/app-version',
        superuserOnly: true,
        icon: PhoneAndroidOutlinedIcon,
      },
      {
        labelKey: 'pushRetryConfig',
        href: '/admin/push-retry-config',
        superuserOnly: true,
        icon: NotificationsActiveOutlinedIcon,
      },
      {
        labelKey: 'mascotConfig',
        href: '/admin/mascot',
        icon: DirectionsRunOutlinedIcon,
      },
      {
        labelKey: 'serverLogs',
        href: '/admin/server-logs',
        superuserOnly: true,
        icon: DnsOutlinedIcon,
      },
    ],
  },
];

/** The menu a given grade sees. A group left without entries is dropped. */
export function visibleAdminNav(
  isSuperuser: boolean,
  isHelper = false,
): AdminNavGroup[] {
  if (isSuperuser) return adminNav;
  return adminNav
    .map((group) => ({
      ...group,
      items: group.items
        .filter((item) => !item.superuserOnly && !(isHelper && item.staffOnly))
        .map((item) =>
          isHelper && item.helperLabelKey
            ? { ...item, labelKey: item.helperLabelKey, badge: undefined }
            : item,
        )
        .map((item) =>
          item.children
            ? {
                ...item,
                children: item.children.filter((c) => !c.superuserOnly),
              }
            : item,
        ),
    }))
    .filter((group) => group.items.length > 0);
}
