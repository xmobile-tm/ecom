#!/bin/bash
# Installs one environment's systemd services so they start on boot. Every deploy runs it.
#   scripts/systemd/install.sh <prod|staging>
# It starts and restarts nothing: changes apply at the next restart of each service.
set -euo pipefail

ENV_NAME="${1:-}"
case "$ENV_NAME" in
  prod) LOG_DIR=/home/ubuntu/scripts ;;
  staging) LOG_DIR=/home/ubuntu/xmobile-staging/logs ;;
  *) echo "usage: install.sh <prod|staging>" >&2; exit 2 ;;
esac

HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/$ENV_NAME"

# Check everything before changing anything.
bash -n "$HERE/services.sh"
node --check "$HERE/warm-pages.mjs"
sudo systemd-analyze verify "$SRC"/*.service

# systemd would create missing log files owned by root.
mkdir -p "$LOG_DIR"
grep -ho '^StandardOutput=append:.*' "$SRC"/*.service | cut -d: -f2- | xargs touch

sudo install -d -m 755 "/usr/local/lib/xmobile/$ENV_NAME"
sudo install -m 755 "$HERE/services.sh" "/usr/local/lib/xmobile/$ENV_NAME/services.sh"
sudo install -m 644 "$HERE/warm-pages.mjs" "/usr/local/lib/xmobile/$ENV_NAME/warm-pages.mjs"
sudo install -m 644 "$SRC/logrotate.conf" "/etc/logrotate.d/xmobile-$ENV_NAME"
sudo install -m 644 "$SRC"/*.service /etc/systemd/system/

if [ "$ENV_NAME" = prod ]; then
  # The commands people run by hand on the VM.
  for name in start-server stop-server restart-server restart-batch-runner; do
    sudo install -o ubuntu -g ubuntu -m 755 "$HERE/../prod_scripts/$name.sh" "/home/ubuntu/scripts/$name.sh"
  done
  # The old unit never managed to start the app.
  if [ -e /etc/systemd/system/xmobile.service ]; then
    sudo systemctl disable xmobile.service
    sudo rm /etc/systemd/system/xmobile.service
  fi
fi

sudo systemctl daemon-reload
for unit in "$SRC"/*.service; do
  if grep -q '^\[Install\]' "$unit"; then
    sudo systemctl enable --quiet "$(basename "$unit")"
  fi
done
echo "Installed the $ENV_NAME services; they start on boot."
