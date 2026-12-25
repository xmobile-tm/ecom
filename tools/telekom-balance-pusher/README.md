# Telekom balance pusher

The Telekom API (`os.telecom.tm:5000`) answers 403 to the xmobile VM's IP, so the
server can't read the account balance itself. This script runs on a laptop inside
Turkmenistan, reads the balance and POSTs it to `POST /api/telekom/balance`. The
server stores it (`TelekomBalance`), shows it on the analytics page, and its daily
`telekom-balance` job alerts (Slack + push to admins) when it is low or when no
report has arrived for 36 hours.

```
laptop (Task Scheduler, daily 08:00)
  push-balance.ps1 --> Telekom login + clients/self --> balance
                   --> POST https://xmobile.com.tm/api/telekom/balance  (Bearer secret)
```

## Files

| File                  | What it is                                                              |
| --------------------- | ----------------------------------------------------------------------- |
| `push-balance.ps1`    | Reads the balance and pushes it. 3 attempts, logs to `push-balance.log` |
| `install-task.ps1`    | Registers (or removes) the daily Task Scheduler job                     |
| `config.example.psd1` | Template for `config.psd1` (the real one is git-ignored)                |

## Setup on the laptop

Needs Windows PowerShell 5.1 (built in) and a network that reaches both
`os.telecom.tm:5000` and `xmobile.com.tm`.

1. Copy this folder to the laptop, for example `C:\xmobile-balance`.
2. Copy `config.example.psd1` to `config.psd1` and fill in `TelekomPassword` and
   `PushSecret` (the server's `TELEKOM_BALANCE_PUSH_SECRET`; ask the person who
   deploys). Don't commit it or paste it anywhere.
3. Check the Telekom login. This prints the balance and pushes nothing:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\push-balance.ps1 -DryRun
   ```
4. Push once for real: `powershell -ExecutionPolicy Bypass -File .\push-balance.ps1`
   and look for `OK: pushed ... TMT.` in `push-balance.log`.
5. Schedule it (run as the user who stays logged in, no admin needed):
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\install-task.ps1 -RunNow
   ```
   Options: `-Time 08:30` (laptop local time, keep it before 09:00 Ashgabat time),
   `-Uninstall` to remove it.

The task runs only while that user is logged on. If the laptop was off or asleep
at the scheduled time it runs as soon as it is back and online. Check it with
`Get-ScheduledTaskInfo -TaskName XmobileTelekomBalancePush` or read `push-balance.log`.

## Server setup (once)

1. Generate a secret: `openssl rand -hex 32`.
2. Put it in the app's `.env` on the VM as `TELEKOM_BALANCE_PUSH_SECRET` and
   restart the app. Without it the endpoint refuses everything (401).
3. Remove `TELEKOM_USERNAME` and `TELEKOM_PASSWORD` from the VM's `.env`; the
   server no longer uses them.
4. Keep `TELEKOM_BALANCE_ALERT_THRESHOLD_TMT` set: without it the batch job does
   nothing.

Rotate the secret by changing it in both places.

## Troubleshooting

| In `push-balance.log`                                 | Meaning                                                                  |
| ----------------------------------------------------- | ------------------------------------------------------------------------ |
| `... while reading the Telekom balance: HTTP 401/400` | wrong Telekom username/password                                          |
| `... while reading the Telekom balance:` (timeout)    | this network can't reach `os.telecom.tm:5000`                            |
| `... while pushing ...: HTTP 401`                     | `PushSecret` differs from the server's `TELEKOM_BALANCE_PUSH_SECRET`     |
| `... while pushing ...: HTTP 400`                     | the balance was not a number; Telekom's response format may have changed |
| `... while pushing ...:` (timeout)                    | the laptop can't reach `xmobile.com.tm`                                  |
