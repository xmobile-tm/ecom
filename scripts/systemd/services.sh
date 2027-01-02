#!/bin/bash
# Starts, stops and restarts the app's systemd services on the VM.
#   services.sh <prod|staging> <start|stop|restart|restart-batch>
# install.sh copies this to /usr/local/lib/xmobile/<env>/, outside the app folder, so
# deploying an older commit can't bring back scripts that fight systemd over the ports.
set -euo pipefail

usage() {
  echo "usage: services.sh <prod|staging> <start|stop|restart|restart-batch>" >&2
  exit 2
}

ENV_NAME="${1:-}"
ACTION="${2:-}"
READY_TIMEOUT="${READY_TIMEOUT:-60}"

case "$ENV_NAME" in
  prod) NEXT=xmobile-next NEXT_PORT=3000 WS=xmobile-ws WS_PORT=4000 ;;
  staging) NEXT=xmobile-staging-next NEXT_PORT=3001 WS=xmobile-staging-ws WS_PORT=4001 ;;
  *) usage ;;
esac

# Pids listening on a port, one per line.
listeners() {
  sudo ss -ltnpH "sport = :$1" | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u || true
}

# Is the port served by this unit, and not by a process left over from before systemd?
served_by() { # unit, port
  local pid
  for pid in $(listeners "$2"); do
    grep -q "/$1\.service" "/proc/$pid/cgroup" 2>/dev/null && return 0
  done
  return 1
}

# Processes started by hand aren't stopped by systemctl and would keep the port.
free_port() {
  local pids=() i
  for i in $(seq 1 20); do
    mapfile -t pids < <(listeners "$1")
    [ "${#pids[@]}" = 0 ] && return 0
    if [ "$i" = 1 ]; then
      echo "Port $1 is held by a process outside systemd, stopping it: ${pids[*]}"
      sudo kill "${pids[@]}" 2>/dev/null || true
    elif [ "$i" = 16 ]; then
      sudo kill -9 "${pids[@]}" 2>/dev/null || true
    fi
    sleep 0.5
  done
  echo "Port $1 is still in use by: ${pids[*]}" >&2
  return 1
}

stop() {
  sudo systemctl stop "$NEXT" "$WS"
  free_port "$NEXT_PORT"
  free_port "$WS_PORT"
  echo "Stopped $NEXT and $WS."
}

ready() {
  served_by "$NEXT" "$NEXT_PORT" && served_by "$WS" "$WS_PORT" &&
    [ "$(curl -s -o /dev/null -m 5 -w '%{http_code}' "http://127.0.0.1:$NEXT_PORT/api/ping")" = 200 ]
}

start() {
  sudo systemctl start "$NEXT" "$WS"
  local deadline=$((SECONDS + READY_TIMEOUT))
  until ready; do
    if [ "$SECONDS" -ge "$deadline" ]; then
      echo "$NEXT and $WS were not ready within ${READY_TIMEOUT}s." >&2
      sudo systemctl status --no-pager --lines=20 "$NEXT" "$WS" >&2 || true
      return 1
    fi
    sleep 1
  done
  echo "$NEXT and $WS are up."
}

restart_batch() {
  sudo systemctl stop xmobile-batch
  # One started by hand would run every job twice.
  sudo pkill -f '[b]atch-runner-dist/scripts/batch-runner/batch-runner\.js' || true
  sudo systemctl start xmobile-batch
  sleep 3
  if ! sudo systemctl is-active --quiet xmobile-batch; then
    echo "xmobile-batch did not stay up." >&2
    sudo systemctl status --no-pager --lines=20 xmobile-batch >&2 || true
    return 1
  fi
  echo "xmobile-batch is up."
}

case "$ACTION" in
  start) start ;;
  stop) stop ;;
  # Not `stop && start`: bash ignores `set -e` inside a function called that way.
  restart)
    stop
    start
    ;;
  restart-batch)
    [ "$ENV_NAME" = prod ] || { echo "Only production runs the batch runner." >&2; exit 2; }
    restart_batch
    ;;
  *) usage ;;
esac
