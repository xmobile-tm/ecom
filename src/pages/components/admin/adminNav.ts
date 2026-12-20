import AnalyticsOutlinedIcon from '@mui/icons-material/BarChartOutlined';
import BrandingWatermarkOutlinedIcon from '@mui/icons-material/LocalOfferOutlined';
import CategoryOutlinedIcon from '@mui/icons-material/GridViewOutlined';
import ChatOutlinedIcon from '@mui/icons-material/ChatBubbleOutlineOutlined';
import DnsOutlinedIcon from '@mui/icons-material/ArticleOutlined';
import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import LayersOutlinedIcon from '@mui/icons-material/LayersOutlined';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import NotificationsActiveOutlinedIcon from '@mui/icons-material/NotificationsActiveOutlined';
import PaidOutlinedIcon from '@mui/icons-material/PaidOutlined';
import ShieldOutlinedIcon from '@mui/icons-material/ShieldOutlined';
import ShoppingCartOutlinedIcon from '@mui/icons-material/ShoppingCartOutlined';
import SmartToyOutlinedIcon from '@mui/icons-material/SmartToyOutlined';
import StarBorderOutlinedIcon from '@mui/icons-material/StarBorderOutlined';
import PhoneAndroidOutlinedIcon from '@mui/icons-material/PhoneAndroidOutlined';
import { SvgIconComponent } from '@mui/icons-material';

export interface AdminNavItem {
  /** i18n key of the label (a key that already exists in the locale files). */
  labelKey: string;
  href: string;
  icon: SvgIconComponent;
}

export interface AdminNavGroup {
  /** i18n key of the group heading; omit for the unlabeled main group. */
  titleKey?: string;
  /** Only SUPERUSER sees (and may open) this group. */
  superuserOnly?: boolean;
  items: AdminNavItem[];
}

// Order follows the design prototype. Links with an existing page point at
// that page; the rest are empty placeholders that later steps will fill in.
export const adminNav: AdminNavGroup[] = [
  {
    items: [
      { labelKey: 'adminNavOverview', href: '/admin', icon: HomeOutlinedIcon },
      {
        labelKey: 'adminNavOrders',
        href: '/admin/orders',
        icon: ShoppingCartOutlinedIcon,
      },
      { labelKey: 'adminNavChat', href: '/admin/chat', icon: ChatOutlinedIcon },
      {
        labelKey: 'products',
        href: '/admin/products',
        icon: Inventory2OutlinedIcon,
      },
      {
        labelKey: 'adminNavBulkEdit',
        href: '/admin/bulk-edit',
        icon: LayersOutlinedIcon,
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
        labelKey: 'recommended',
        href: '/admin/recommended',
        icon: StarBorderOutlinedIcon,
      },
      {
        labelKey: 'promoBanners',
        href: '/admin/banners',
        icon: ImageOutlinedIcon,
      },
      { labelKey: 'prices', href: '/admin/prices', icon: PaidOutlinedIcon },
      {
        labelKey: 'analytics',
        href: '/admin/analytics',
        icon: AnalyticsOutlinedIcon,
      },
      {
        labelKey: 'adminActivity',
        href: '/admin/activity',
        icon: ShieldOutlinedIcon,
      },
      {
        labelKey: 'aiApps',
        href: '/admin/ai-apps',
        icon: SmartToyOutlinedIcon,
      },
    ],
  },
  {
    titleKey: 'adminNavSystem',
    superuserOnly: true,
    items: [
      {
        labelKey: 'procurement',
        href: '/admin/procurement',
        icon: LocalShippingOutlinedIcon,
      },
      {
        labelKey: 'appVersions',
        href: '/admin/app-version',
        icon: PhoneAndroidOutlinedIcon,
      },
      {
        labelKey: 'pushRetryConfig',
        href: '/admin/push-retry-config',
        icon: NotificationsActiveOutlinedIcon,
      },
      {
        labelKey: 'serverLogs',
        href: '/admin/server-logs',
        icon: DnsOutlinedIcon,
      },
    ],
  },
];
