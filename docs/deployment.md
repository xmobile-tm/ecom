# Deployment (GitHub Actions)

This page documents the GitHub Actions workflows for building, deploying, and backing up the app on the VM.

## Build and Deploy

The workflow **Build and Deploy** (`.github/workflows/build-and-deploy.yml`) builds a commit and deploys it to the VM on Telekom Cloud.

## Flow

1. **Resolve** – The input ref (branch or commit hash) is resolved to a short commit SHA.
2. **Check VM** – The build job checks whether `/home/ubuntu/tar-file/xmobile-v1-<short-sha>.tar.gz` already exists on the VM.
3. **Build** (only if tar is missing) – In CI: checkout, `yarn install`, `npx prisma generate`, `yarn build`, `yarn build:ws`. CI prerenders categories and the 50 most viewed products in 5 languages; the rest are built on first visit or by the page warm-up. The tar includes source, `node_modules`, and **pre-built** `.next` and `dist`, so no build runs on the VM. The build calls the live API through an SSH tunnel to the VM, so that nginx's API rate limits don't count it, and fails if the tunnel drops.
4. **Deploy** – Extract the tar on the VM, copy files to `/home/ubuntu/xmobile-v1`, run `yarn db:generate-prod`, `yarn db:migrate-prod`, restart the server, then start the page warm-up in the background. No `yarn build` / `yarn build:ws` on the VM.
5. **Prune** – Only the 3 most recent tar files (by modification time) are kept on the VM; older ones are deleted.

**Rollback:** Run the workflow with an older commit hash. If that commit's tar is still on the VM, the build is skipped and only deploy runs.

**One at a time:** The workflow has a `build-and-deploy` concurrency group, so a run started during another one waits for it to finish, rollbacks included. GitHub keeps only one run waiting: starting a third cancels the one that was waiting. For an urgent rollback, check what the current run is doing first. Cancelling it is safe until its **Deploy on VM** step starts.

## Required repository secrets

Configure these in **Settings → Secrets and variables → Actions** (only users with write/admin access can view or edit them):

| Secret                  | Description                                                               |
| ----------------------- | ------------------------------------------------------------------------- |
| `VM_HOST`               | VM hostname or IP (e.g. `1.2.3.4` or `vm.example.com`)                    |
| `VM_USER`               | SSH user (e.g. `ubuntu`)                                                  |
| `VM_SSH_PORT`           | SSH port (e.g. `2222`)                                                    |
| `VM_SSH_PRIVATE_KEY`    | Full contents of the private key used to SSH to the VM                    |
| `VM_SSH_KEY_PASSPHRASE` | Passphrase for the private key (leave empty if the key has no passphrase) |

## How to run

1. Go to **Actions → Build and Deploy**.
2. Click **Run workflow**.
3. Enter a **branch name** (e.g. `main`) or a **commit hash** in "Branch name or commit hash to deploy". Default is `main`.
4. Click **Run workflow** (green button).

## VM paths

- Tar files: `/home/ubuntu/tar-file/`
- App directory: `/home/ubuntu/xmobile-v1/`
- Restart script: `/home/ubuntu/scripts/restart-server.sh` (see [Services](#services-systemd))

Tar retention is controlled by `TAR_FILES_TO_KEEP` in the workflow (default: 3).

## Services (systemd)

systemd runs every process on the VM: it starts them on boot, restarts them 5 seconds after a crash, and never gives up. The units are in `scripts/systemd/`.

| Service                  | Runs                           | Log                                                      |
| ------------------------ | ------------------------------ | -------------------------------------------------------- |
| `xmobile-next`           | Web app and API, port 3000     | `/home/ubuntu/scripts/next-server.log`                   |
| `xmobile-ws`             | Chat server, port 4000         | `/home/ubuntu/scripts/websocket-server.log`              |
| `xmobile-batch`          | Batch runner                   | `/home/ubuntu/scripts/batch-runner.log`                  |
| `xmobile-warmup`         | Page warm-up (oneshot)         | `journalctl -u xmobile-warmup`                           |
| `xmobile-staging-next`   | Staging web app, port 3001     | `/home/ubuntu/xmobile-staging/logs/next-server.log`      |
| `xmobile-staging-ws`     | Staging chat, port 4001        | `/home/ubuntu/xmobile-staging/logs/websocket-server.log` |
| `xmobile-staging-warmup` | Staging page warm-up (oneshot) | `journalctl -u xmobile-staging-warmup`                   |

On the VM:

- Restart the site: `/home/ubuntu/scripts/restart-server.sh`. It waits until the app answers and fails if it doesn't, which also fails a deploy.
- Restart the batch runner: `/home/ubuntu/scripts/restart-batch-runner.sh`
- See what's running: `systemctl status 'xmobile-*'`
- See starts, stops and crashes: `journalctl -u xmobile-next`

Don't start these processes by hand (`yarn start &`): systemd wouldn't restart them, and they would hold the ports. The restart scripts stop any they find.

Every deploy runs `scripts/systemd/install.sh prod` (or `staging`), which installs the units, the scripts above and log rotation outside the app folder. Deploying a commit from before systemd therefore keeps the installed services. To change a service, edit its unit and deploy. A changed `xmobile-batch` unit applies when the batch runner next restarts.

`yarn test:systemd` tests this in a container that boots a real systemd: reboot, crashes, taking over from processes started by hand, and rollback.

## Page warm-up

CI only prerenders categories and the 50 most viewed products, so the rest would otherwise be slow on their first visit. `xmobile-warmup` is a systemd oneshot service that requests every page once after a deploy, 2 at a time, starting with the most viewed products.

Every production deploy starts it automatically in the background (using `restart`, so a newer deploy replaces a warm-up that is still running). If it fails to start or fails while running, the deploy still succeeds.

On the VM:

- See progress and logs: `journalctl -u xmobile-warmup`
- Run by hand: `sudo systemctl restart --no-block xmobile-warmup`
- Stop a running warm-up: `sudo systemctl stop xmobile-warmup`
- Run staging by hand: `sudo systemctl restart --no-block xmobile-staging-warmup` (nothing starts it automatically because staging shares production's CPU)

## Staging

**Staging Build and Deploy** (`.github/workflows/staging-build-and-deploy.yml`) follows the same flow for `https://dev.xmobile.com.tm`, which runs on the production VM from `/home/ubuntu/xmobile-staging/` (ports 3001 and 4001).

- Staging has its own database (`staging`, on the same Postgres server as production). A deploy only runs migrations on it, unless `copy_prod_data` is ticked: then `scripts/staging_scripts/copy-prod-data.sh` first replaces its data with a fresh copy of production's catalog: products, categories, brands, colors, prices and banners. Users, orders, chats and every other table are left empty, so accounts have to be created again on staging after a copy. Staging is down while it copies.
- Staging uses production's image folders in `/home/ubuntu/images/`: its `.env` and nginx both point there. Uploading, replacing or deleting an image in the staging admin changes production's files, so don't change images on staging.
- `https://dev.xmobile.com.tm` has a self-signed certificate. `scripts/systemd/staging/xmobile-staging-next.service` passes it to Node in `NODE_EXTRA_CA_CERTS` so pages can fetch from their own address; update that path when the certificate is replaced (it expires 2027-09-18).

## Deploy Batch Runner

The workflow **Deploy Batch Runner** (`.github/workflows/deploy-batch-runner.yml`) builds and deploys the central batch/cron runner to the VM. This single process runs:

- **healthcheck** – Pings the app every 5s; sends Slack on down/recovery. Messages start with `[vm]`.
- **relay-healthcheck** – The same for the VPN relay (`xmobiletm.com`), every 30s.
- **system-resources** – Checks CPU, memory, disk space and inodes every minute; sends Slack when one stays above its limit for 3 checks, and when it is back to normal. Limits are in `scripts/batch-runner/jobs/system-resources.ts`.
- **telekom-balance** – Runs daily at 09:00 (Asia/Ashgabat); reads the balance a laptop pushed to the app (the Telekom API refuses the VM's IP) and, if it is below `TELEKOM_BALANCE_ALERT_THRESHOLD_TMT` (env) or older than 36 h, sends a Slack alert and a push to admins and superusers. Pusher setup: `tools/telekom-balance-pusher/README.md`.

### Flow

1. Checkout, install deps, run `yarn build:batch-runner`.
2. Upload `batch-runner-dist/` to `$APP_DIR_ON_VM/batch-runner-dist/` on the VM.
3. Run `/home/ubuntu/scripts/restart-batch-runner.sh` on the VM.

### VM setup

The main **Build and Deploy** installs the `xmobile-batch` service and its restart script (see [Services](#services-systemd)).

These checks can't report the VM itself being off. The relay does that: it checks the VM from outside and sends the same alerts marked `[relay]` (`relay/healthcheck` in [`xmobile-tm/infra`](https://github.com/xmobile-tm/infra)).

Required env (in `.env` on the VM): `SLACK_HEALTH_BOT_WEBHOOK`, and for telekom alerts: `TELEKOM_BALANCE_ALERT_THRESHOLD_TMT` (number in TMT; alert is sent when balance is below this). The Next app also needs `TELEKOM_BALANCE_PUSH_SECRET`.

## Pictures waiting for approval

Helper uploads wait in `/home/ubuntu/xmobile-v1/waiting-images/` (`/home/ubuntu/xmobile-staging/waiting-images/` on staging); see `WAITING_IMAGES_DIR` in [environment.md](environment.md).

- Nothing to set up: the app creates the folder as `ubuntu`, the user both `xmobile-next` and `xmobile-batch` run as, and the units do not sandbox the file system. A unit that later gets `ProtectSystem` needs it in `ReadWritePaths`.
- Deploys keep it: they replace only the folders they name.
- nginx needs no change and must not serve it. The app does, to signed-in staff and the uploader only.
- It is not backed up. The pictures are short-lived; if the VM is rebuilt, the waiting picture changes cannot be approved and the Helper uploads again.
- The batch runner deletes unused pictures hourly. A changed job reaches the VM with **Deploy Batch Runner**, not with Build and Deploy.

## nginx

The VM's nginx config (TLS, `/media`, chat, the language redirect and the MCP rate limit) lives in the private [`xmobile-tm/infra`](https://github.com/xmobile-tm/infra) repo, under `ecom/nginx`. That repo also holds the VPN relay's config. Change it there: a merge to its `main` tests the config, deploys it, and rolls back automatically if `nginx -t` or the smoke test fails. Don't edit `/etc/nginx` on the VM by hand, because the next deploy overwrites it.

## Daily Backup to Drive

The workflow **Daily Backup to Drive** (`.github/workflows/backup-to-drive.yml`) has **three independent jobs** that run in parallel: the DB dump, images, and script logs. If one job fails or times out (e.g. VM/network issues), the others can still succeed.

### Triggers

- **DB:** every **3 hours** — 00:00, 03:00, 06:00, 09:00, 12:00, 15:00, 18:00, 21:00 UTC.
- **Images and script logs:** once a day at **00:00 UTC** only.
- **Manual:** **Actions → Daily Backup to Drive → Run workflow** (runs all three jobs).

Scheduled runs on GitHub are frequently delayed under load, so treat the times above as "no later than roughly 20 minutes after". Which artifacts a run produces is decided by the cron expression that triggered it, not by the clock, so a delayed midnight run still backs up images and logs.

### Flow (each job runs in parallel)

**Job: Backup DB to Drive**

1. SSH to VM → run `backup-data.sh db` → copy `db_backup.sql` to runner → configure rclone → upload to `gdrive:<date>/` → prune (daily run only, keep `BACKUP_RETENTION_COUNT` = 30 folders) → delete `db_backup.sql` from VM.

The midnight run uploads the canonical **`db_backup.sql`**; the seven intraday runs upload **`db_backup_<HHMM>.sql`** (e.g. `db_backup_1500.sql`) alongside it. The restore scripts (`scripts/apply-backup.sh`, `scripts/apply-backup-local.sh`) expect the file at `backup/db_backup.sql`, so **to restore from an intraday dump, download it and rename it to `db_backup.sql` first.**

The job uses a `backup-db` concurrency group so a slow run and the next 3-hourly tick queue instead of racing on the VM's single `db_backup.sql`.

**Job: Backup images to Drive**

1. SSH to VM → run `backup-data.sh images` → copy `images.tar.gz` to runner → configure rclone → upload to `gdrive:<date>/` → prune (keep 30) → delete `images.tar.gz` from VM.

**Job: Backup script logs to Drive**

1. Copy `/home/ubuntu/scripts/*.log` to runner → configure rclone → upload to `gdrive:<date>/` → truncate `nginx.access.log` and `nginx.error.log` on the VM → prune (keep 30).

All jobs write to the same date folder (e.g. `2025-03-09/`), so a full day produces `db_backup.sql`, seven `db_backup_<HHMM>.sql` files, `images.tar.gz`, and the log files in that folder. Retention is **30 date folders**, so intraday dumps are kept for the same 30 days as everything else. Each job has its own 45-minute timeout.

### Required repository secrets (in addition to VM secrets)

| Secret               | Description                                                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `GDRIVE_FOLDER_ID`   | Google Drive folder ID. Open your backup folder in the browser; the ID is in the URL: `https://drive.google.com/drive/folders/<FOLDER_ID>`. |
| `GDRIVE_OAUTH_TOKEN` | rclone OAuth token (JSON). See below to obtain it.                                                                                          |

### Google Drive setup (OAuth)

The workflow uses **OAuth** (your Google account) so uploads use your Drive quota. Service accounts cannot use quota when creating new files in shared folders.

1. **Get the folder ID**  
   In Google Drive, open the folder where backups should go (e.g. `xmobile/backup`). Copy the folder ID from the URL: `https://drive.google.com/drive/folders/<FOLDER_ID>`. Add it as the `GDRIVE_FOLDER_ID` secret.

2. **Get the OAuth token**  
   On your machine, install [rclone](https://rclone.org/), then run:
   ```bash
   rclone config
   ```
   - Choose **n** (new remote), name it **gdrive**.
   - Storage: **Google Drive**.
   - Leave client_id and client_secret blank (use rclone’s defaults).
   - Scope: **1** (Full access).
   - Use **auto** config (opens the browser); sign in with the Google account that owns the backup folder.
   - Finish the wizard, then run:
   ```bash
   rclone config show gdrive
   ```
   Copy the entire **token** value (the JSON object on one line, e.g. `{"access_token":"...","refresh_token":"..."}`). Add it as the `GDRIVE_OAUTH_TOKEN` secret in GitHub (paste as a single line, no newlines).

### VM requirements

- `/home/ubuntu/scripts/backup-data.sh` must exist and be executable.
- Script writes: `/home/ubuntu/db_backup/db_backup.sql`, `/home/ubuntu/tar-file/images.tar.gz`.

## Alerts Report

The workflow **Alerts Report** (`.github/workflows/alerts-report.yml`) runs every day at 20:07 Asia/Ashgabat. It reads the Slack alerts channel since the last successful report, has Claude trace the errors to the code, and posts a short summary to the Slack dev channel: one or two lines per problem, with the likely cause or the next step. It only reports; it doesn't open issues or PRs.

- **Run it now:** Actions → Alerts Report → Run workflow. "hours" covers the last N hours instead of the time since the last report.
- **Change what the report says:** `scripts/alerts-report/prompt.md`.
- **Teach it something:** edit `notes.md` in the private repository [`xmobile-tm/alerts-journal`](https://github.com/xmobile-tm/alerts-journal). The report reads it every day and treats it as background, not proof.
- **Change the time:** the `cron` line in the workflow (UTC). GitHub can start a run late, sometimes by more than an hour.
- **No alerts:** it posts one line, so silence means the workflow didn't run. **Failed run:** it posts a link to the run, and the next one covers the missed period (up to 7 days).
- **This repository is public, and so are its Actions logs.** Never make the workflow print an alert or the report, or upload them as an artifact.
- Claude can only read the two checkouts. The Slack token and the journal key are given to the script, not to Claude, because alerts can contain text typed by shoppers. The script removes emails, `+993` phone numbers and login tokens before Claude sees an alert.

### Journal

The report remembers earlier days through the private repository `xmobile-tm/alerts-journal`. The workflow commits to it after each report:

| File          | Written by | What it holds                                                                             |
| ------------- | ---------- | ----------------------------------------------------------------------------------------- |
| `notes.md`    | Engineers  | What the team knows about recurring alerts. The bot never changes it                      |
| `journal.md`  | Claude     | Open, expected and resolved problems, with dates, causes and what would be a warning sign |
| `history.tsv` | The script | Alert counts per day and kind, so trends are counted, not guessed                         |
| `reports/`    | The script | Every report as posted                                                                    |

A wrong journal entry: correct it in the file, or restore an earlier version from the git history. The journal stays out of this repository because it describes production problems and this repository is public.

Set these in **Settings → Secrets and variables → Actions**:

| Name                        | Kind     | Description                                                                                                    |
| --------------------------- | -------- | -------------------------------------------------------------------------------------------------------------- |
| `ALERTS_REPORT_SLACK_TOKEN` | Secret   | Bot token (`xoxb-…`) of the Slack app. The bot must be a member of both channels                               |
| `CLAUDE_CODE_OAUTH_TOKEN`   | Secret   | From `claude setup-token`. Uses that person's Claude plan and lasts one year                                   |
| `ANTHROPIC_API_KEY`         | Secret   | Optional, instead of the token above: an API key billed to the team. It wins if both are set                   |
| `ALERTS_JOURNAL_DEPLOY_KEY` | Secret   | Private SSH key. Its public half is a deploy key with write access on `alerts-journal`, and opens nothing else |
| `SLACK_ALERTS_CHANNEL_ID`   | Variable | Channel to read (`C…`). In Slack: channel name → About → Channel ID                                            |
| `SLACK_DEV_CHANNEL_ID`      | Variable | Channel to post to                                                                                             |

The Slack app needs the bot scopes `channels:history`, `groups:history` (private channels) and `chat:write`. Don't invite the bot to the orders channel: it holds customer names, phone numbers and addresses.
