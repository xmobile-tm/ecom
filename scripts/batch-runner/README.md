# Batch Runner

Central process that runs all periodic (cron/interval) jobs. Deploy once; it runs healthcheck, telekom-balance, and any jobs you add to the registry.

## Jobs

| Job                      | Schedule                       | Description                                                                                                                                                                                                                               |
| ------------------------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| healthcheck              | Every 5s                       | Pings `/api/ping`; Slack after 3 failures in a row and on recovery, marked `[vm]`. A message Slack refuses is tried again                                                                                                                 |
| relay-healthcheck        | Every 30s                      | The same for the VPN relay, through its own page `xmobiletm.com/relay-ok`                                                                                                                                                                 |
| system-resources         | Every 1 min                    | Checks CPU (90%), memory (85%), disk space (90%) and inodes (90%), each on its own; Slack after 3 high checks in a row and after 5 normal ones, marked `[vm]`. A message Slack refuses is tried again                                     |
| telekom-balance          | Daily 09:00 (Asia/Ashgabat)    | Reads the balance pushed by the laptop (`tools/telekom-balance-pusher/`); Slack + in-app/push to admins and superusers if below `TELEKOM_BALANCE_ALERT_THRESHOLD_TMT`, or if no report arrived for 36 h                                   |
| admin-activity-retention | Daily 05:00                    | Deletes admin activity older than 13 months, in batches                                                                                                                                                                                   |
| price-staleness          | Daily 09:00 (Asia/Ashgabat)    | Counts products whose prices were not confirmed for 30+ / 90+ days; sends an in-app + push notification to admins (opens `/admin/prices/update`); the title rotates daily through `PRICE_STALENESS_TITLES`. Skips when both counts are 0  |
| analytics-rollup         | Every 10 min (and at start-up) | Recomputes today's analytics rollups (`AnalyticsDaily`); also yesterday during the first hour after Ashgabat midnight                                                                                                                     |
| analytics-rollup-nightly | Daily 01:30 (Asia/Ashgabat)    | Finalizes yesterday, computes week/month unique visitors, and refreshes order-based metrics (revenue, completed orders, funnel) for the raw window                                                                                        |
| analytics-retention      | Daily 04:30 (Asia/Ashgabat)    | Deletes raw `AnalyticsEvent` rows older than 90 days, in batches                                                                                                                                                                          |
| suggestions-cleanup      | Hourly, at :20                 | Helper suggestions: expires ones waiting for 14 days, marks approvals stuck for 5+ minutes as failed, deletes history decided more than 13 months ago (never waiting ones), in batches; then deletes waiting pictures no suggestion needs |

## Adding a job

1. Create `scripts/batch-runner/jobs/<name>.ts` that exports a `BatchJob` (see `jobs/types.ts`).
2. Use `schedule: { type: 'interval', ms: N }` or `schedule: { type: 'cron', expr: '0 9 * * *' }`.
3. Register it in `scripts/batch-runner/jobs/registry.ts`.

## Env (on VM)

- `SLACK_HEALTH_BOT_WEBHOOK` – used by healthcheck, system-resources and telekom-balance alerts.
- `TELEKOM_BALANCE_ALERT_THRESHOLD_TMT` – optional; if set, alerts when the balance &lt; this (TMT) or the report is stale. Unset = the job does nothing.
- The balance itself comes from the DB (`TelekomBalance`), pushed to `POST /api/telekom/balance`, which needs `TELEKOM_BALANCE_PUSH_SECRET` in the app's `.env`.

## Run locally

```bash
yarn build:batch-runner
yarn start:batch-runner
```

Ensure `.env` has the vars above (and that `TELEKOM_BALANCE_ALERT_THRESHOLD_TMT` is set if you want daily alerts).
