/**
 * Contracts between the rollup/metric code (src/lib/analytics/metrics), the
 * admin API (GET /api/admin/analytics) and the dashboard (/admin/analytics).
 *
 * Days are Asia/Ashgabat calendar days as 'YYYY-MM-DD' strings.
 */

export type MetricKind =
  | 'timeseries'
  | 'topN'
  | 'breakdown'
  | 'timing'
  | 'kpi'
  | 'funnel';
export type MetricAccess = 'staff' | 'superuser';
/** 'ms' values are durations: shown in seconds, and lower is better. */
export type MetricUnit = 'count' | 'tmt' | 'percent' | 'ms';
export type Granularity = 'day' | 'week' | 'month';

export interface MetricQueryParams {
  /** First day, inclusive. */
  from: string;
  /** Last day, inclusive. */
  to: string;
  granularity: Granularity;
  /** Row cap for topN widgets. */
  limit: number;
  /** Viewer's locale, for product/category names in topN rows. */
  locale: string;
}

export interface TimeseriesPoint {
  /** Start day of the period: the day, the Monday of the week, or the 1st of the month. */
  period: string;
  /** null: nothing was measured in this period, so the line has a gap. */
  value: number | null;
  /**
   * Set when the range covers only part of this week or month (its first or
   * last period): how many of the period's days the value includes.
   */
  partial?: { days: number; of: number };
}

export interface TimeseriesData {
  kind: 'timeseries';
  /** One entry per line, e.g. 'visitors', 'pageviews_web', 'pageviews_app'. */
  series: { key: string; labelKey: string; points: TimeseriesPoint[] }[];
}

export interface TopNRow {
  /** The grouped value: a productId, a search query, a locale code… */
  key: string;
  /** What to show. Falls back to `key`. */
  label: string;
  value: number;
  imageUrl?: string;
  href?: string;
}

export interface TopNData {
  kind: 'topN';
  rows: TopNRow[];
}

/**
 * One value of a dimension (a platform, locale or device) with the visitors,
 * sessions and page views of the page_view events that had it.
 */
export interface BreakdownRow {
  /** The raw value ('WEB', 'ru', 'mobile'…); the dashboard translates it. */
  key: string;
  visitors: number;
  sessions: number;
  pageviews: number;
}

export interface BreakdownData {
  kind: 'breakdown';
  /** Most visitors first. */
  rows: BreakdownRow[];
}

/**
 * Load times of one value of a dimension (a page type, platform, device or
 * site): 75th percentiles in ms, null when nothing was measured.
 */
export interface TimingRow {
  /** The raw value ('product', 'APP', 'relay'…); the dashboard translates it. */
  key: string;
  /** Full page loads measured. Few loads make the times unreliable. */
  loads: number;
  ttfb: number | null;
  fcp: number | null;
  lcp: number | null;
  nav: number | null;
}

export interface TimingData {
  kind: 'timing';
  /** Slowest first content first; rows without one last. */
  rows: TimingRow[];
}

export interface KpiData {
  kind: 'kpi';
  /** null: nothing was measured in the range (only 'ms' widgets). */
  value: number | null;
  /** Same metric over the equally long range just before `from`, or null if unknown. */
  previous: number | null;
}

export interface FunnelData {
  kind: 'funnel';
  /** In funnel order. Conversion between steps is derived by the dashboard. */
  steps: { key: string; labelKey: string; value: number }[];
}

export type WidgetData =
  | TimeseriesData
  | TopNData
  | BreakdownData
  | TimingData
  | KpiData
  | FunnelData;

export type WidgetDataOf<K extends MetricKind> = Extract<
  WidgetData,
  { kind: K }
>;

/** One widget in the `GET /api/admin/analytics` response. */
export interface AnalyticsWidgetResult {
  id: string;
  kind: MetricKind;
  unit: MetricUnit;
  labelKey: string;
  /** null when this widget's query failed; the rest of the response still loads. */
  data: WidgetData | null;
}

/** `data` of the `GET /api/admin/analytics` ResponseApi. */
export interface AnalyticsResponse {
  from: string;
  to: string;
  granularity: Granularity;
  /** Only the widgets the viewer may see, in catalog order. */
  widgets: AnalyticsWidgetResult[];
  /** Carried over from the old /analytics page. */
  userCount: number | null;
  telekomBalance: number | null;
}
