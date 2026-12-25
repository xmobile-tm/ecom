import type { KpiData, TimeseriesData, TimingData } from './types';
import type { WidgetGroup } from './widget';

// Stub so the contract type-checks; replaced by the storage teammate.
const kpi = async (): Promise<KpiData> => ({
  kind: 'kpi',
  value: null,
  previous: null,
});
const timing = async (): Promise<TimingData> => ({ kind: 'timing', rows: [] });

export const performanceWidgets = {
  kpi_load_lcp: kpi,
  kpi_load_fcp: kpi,
  kpi_load_ttfb: kpi,
  kpi_load_nav: kpi,
  kpi_app_start: kpi,
  load_times: async (): Promise<TimeseriesData> => ({
    kind: 'timeseries',
    series: [],
  }),
  load_by_page: timing,
  load_by_platform: timing,
  load_by_device: timing,
  load_by_site: timing,
} satisfies WidgetGroup;
