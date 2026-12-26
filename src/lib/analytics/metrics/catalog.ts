import type { MetricAccess, MetricKind, MetricUnit } from './types';

/**
 * Every dashboard widget, in display order. This is the shared contract:
 * - src/lib/analytics/metrics implements a `query` for each id,
 * - the admin API filters by `access`,
 * - the dashboard lays widgets out by `kind` and labels them with `labelKey`
 *   (a flat key that must exist in all five src/i18n/<locale>.json files).
 *
 * Revenue widgets are `superuser`; everything else is `staff`
 * (ADMIN + SUPERUSER).
 */
export const WIDGETS = [
  // KPI row
  {
    id: 'kpi_visitors',
    kind: 'kpi',
    access: 'staff',
    unit: 'count',
    labelKey: 'analyticsVisitors',
  },
  {
    id: 'kpi_sessions',
    kind: 'kpi',
    access: 'staff',
    unit: 'count',
    labelKey: 'analyticsSessions',
  },
  {
    id: 'kpi_pageviews',
    kind: 'kpi',
    access: 'staff',
    unit: 'count',
    labelKey: 'analyticsPageviews',
  },
  {
    id: 'kpi_orders_placed',
    kind: 'kpi',
    access: 'staff',
    unit: 'count',
    labelKey: 'analyticsOrdersPlaced',
  },
  {
    id: 'kpi_conversion',
    kind: 'kpi',
    access: 'staff',
    unit: 'percent',
    labelKey: 'analyticsConversionRate',
  },
  {
    id: 'kpi_revenue',
    kind: 'kpi',
    access: 'superuser',
    unit: 'tmt',
    labelKey: 'analyticsRevenue',
  },
  {
    id: 'kpi_orders_completed',
    kind: 'kpi',
    access: 'superuser',
    unit: 'count',
    labelKey: 'analyticsOrdersCompleted',
  },
  {
    id: 'kpi_aov',
    kind: 'kpi',
    access: 'superuser',
    unit: 'tmt',
    labelKey: 'analyticsAverageOrderValue',
  },

  // Load times (75th percentiles)
  {
    id: 'kpi_load_lcp',
    kind: 'kpi',
    access: 'staff',
    unit: 'ms',
    labelKey: 'analyticsLoadLcp',
  },
  {
    id: 'kpi_load_fcp',
    kind: 'kpi',
    access: 'staff',
    unit: 'ms',
    labelKey: 'analyticsLoadFcp',
  },
  {
    id: 'kpi_load_ttfb',
    kind: 'kpi',
    access: 'staff',
    unit: 'ms',
    labelKey: 'analyticsLoadTtfb',
  },
  {
    id: 'kpi_load_nav',
    kind: 'kpi',
    access: 'staff',
    unit: 'ms',
    labelKey: 'analyticsLoadNav',
  },
  {
    id: 'kpi_app_start',
    kind: 'kpi',
    access: 'staff',
    unit: 'ms',
    labelKey: 'analyticsAppStart',
  },

  // Charts
  {
    id: 'traffic',
    kind: 'timeseries',
    access: 'staff',
    unit: 'count',
    labelKey: 'analyticsTraffic',
  },
  {
    id: 'revenue',
    kind: 'timeseries',
    access: 'superuser',
    unit: 'tmt',
    labelKey: 'analyticsRevenueOverTime',
  },
  {
    id: 'funnel',
    kind: 'funnel',
    access: 'staff',
    unit: 'count',
    labelKey: 'analyticsFunnel',
  },
  {
    id: 'load_times',
    kind: 'timeseries',
    access: 'staff',
    unit: 'ms',
    labelKey: 'analyticsLoadTimes',
  },

  // Top lists
  {
    id: 'top_products',
    kind: 'topN',
    access: 'staff',
    unit: 'count',
    labelKey: 'analyticsTopProducts',
  },
  {
    id: 'top_categories',
    kind: 'topN',
    access: 'staff',
    unit: 'count',
    labelKey: 'analyticsTopCategories',
  },
  {
    id: 'top_searches',
    kind: 'topN',
    access: 'staff',
    unit: 'count',
    labelKey: 'analyticsTopSearches',
  },
  {
    id: 'zero_result_searches',
    kind: 'topN',
    access: 'staff',
    unit: 'count',
    labelKey: 'analyticsZeroResultSearches',
  },
  {
    id: 'top_cart_adds',
    kind: 'topN',
    access: 'staff',
    unit: 'count',
    labelKey: 'analyticsTopCartAdds',
  },

  // Breakdowns: visitors, sessions and page views per value of a dimension
  {
    id: 'by_platform',
    kind: 'breakdown',
    access: 'staff',
    unit: 'count',
    labelKey: 'analyticsByPlatform',
  },
  {
    id: 'by_locale',
    kind: 'breakdown',
    access: 'staff',
    unit: 'count',
    labelKey: 'analyticsByLocale',
  },
  {
    id: 'by_device',
    kind: 'breakdown',
    access: 'staff',
    unit: 'count',
    labelKey: 'analyticsByDevice',
  },
  {
    id: 'top_referrers',
    kind: 'topN',
    access: 'staff',
    unit: 'count',
    labelKey: 'analyticsTopReferrers',
  },

  // Load times per value of a dimension
  {
    id: 'load_by_page',
    kind: 'timing',
    access: 'staff',
    unit: 'ms',
    labelKey: 'analyticsLoadByPage',
  },
  {
    id: 'load_by_platform',
    kind: 'timing',
    access: 'staff',
    unit: 'ms',
    labelKey: 'analyticsLoadByPlatform',
  },
  {
    id: 'load_by_device',
    kind: 'timing',
    access: 'staff',
    unit: 'ms',
    labelKey: 'analyticsLoadByDevice',
  },
  {
    id: 'load_by_site',
    kind: 'timing',
    access: 'staff',
    unit: 'ms',
    labelKey: 'analyticsLoadBySite',
  },
] as const satisfies readonly {
  id: string;
  kind: MetricKind;
  access: MetricAccess;
  unit: MetricUnit;
  labelKey: string;
}[];

export type WidgetMeta = (typeof WIDGETS)[number];
/** A dashboard widget id. Also the `metric` prefix used in AnalyticsDaily. */
export type MetricId = WidgetMeta['id'];

/**
 * Label keys used inside widget data (timeseries `series[].labelKey`, funnel
 * `steps[].labelKey`). They also need entries in all five locale files.
 */
export const SERIES_LABEL_KEYS = {
  visitors: 'analyticsVisitors',
  sessions: 'analyticsSessions',
  pageviews: 'analyticsPageviews',
  pageviewsWeb: 'analyticsPageviewsWeb',
  pageviewsApp: 'analyticsPageviewsApp',
  revenue: 'analyticsRevenue',
  funnelProductView: 'analyticsFunnelProductView',
  funnelCartAdd: 'analyticsFunnelCartAdd',
  funnelOrderPlaced: 'analyticsFunnelOrderPlaced',
  funnelOrderCompleted: 'analyticsFunnelOrderCompleted',
  loadLcp: 'analyticsLoadLcp',
  loadFcp: 'analyticsLoadFcp',
  loadTtfb: 'analyticsLoadTtfb',
  loadNav: 'analyticsLoadNav',
  appStart: 'analyticsAppStart',
} as const;

/**
 * A one-sentence definition shown behind an info icon next to the title, for
 * widgets whose name alone is ambiguous. Same five-locale rule as labelKey.
 */
export const WIDGET_HINT_KEYS: Partial<Record<MetricId, string>> = {
  kpi_visitors: 'analyticsVisitorsHint',
  kpi_sessions: 'analyticsSessionsHint',
  kpi_pageviews: 'analyticsPageviewsHint',
  kpi_orders_placed: 'analyticsOrdersPlacedHint',
  kpi_conversion: 'analyticsConversionRateHint',
  kpi_revenue: 'analyticsRevenueHint',
  kpi_orders_completed: 'analyticsOrdersCompletedHint',
  kpi_aov: 'analyticsAverageOrderValueHint',
  revenue: 'analyticsRevenueHint',
  funnel: 'analyticsFunnelHint',
  top_products: 'analyticsTopProductsHint',
  top_categories: 'analyticsTopCategoriesHint',
  top_searches: 'analyticsTopSearchesHint',
  zero_result_searches: 'analyticsZeroResultSearchesHint',
  top_cart_adds: 'analyticsTopCartAddsHint',
  by_platform: 'analyticsBreakdownHint',
  by_locale: 'analyticsBreakdownHint',
  by_device: 'analyticsBreakdownHint',
  top_referrers: 'analyticsTopReferrersHint',
  kpi_load_lcp: 'analyticsLoadLcpHint',
  kpi_load_fcp: 'analyticsLoadFcpHint',
  kpi_load_ttfb: 'analyticsLoadTtfbHint',
  kpi_load_nav: 'analyticsLoadNavHint',
  kpi_app_start: 'analyticsAppStartHint',
  load_times: 'analyticsLoadTimesHint',
  load_by_page: 'analyticsLoadBreakdownHint',
  load_by_platform: 'analyticsLoadBreakdownHint',
  load_by_device: 'analyticsLoadBreakdownHint',
  load_by_site: 'analyticsLoadBySiteHint',
};

export const widgetMeta = (id: string): WidgetMeta | undefined =>
  WIDGETS.find((w) => w.id === id);
