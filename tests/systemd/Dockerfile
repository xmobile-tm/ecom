# Like the VM: Ubuntu 24.04 with systemd as PID 1, node 20 in /usr/bin and an ubuntu
# user with passwordless sudo.
FROM node:20-bookworm-slim AS node
FROM ubuntu:24.04
RUN apt-get update -q && apt-get install -y -q --no-install-recommends \
    systemd systemd-sysv dbus sudo curl iproute2 procps logrotate && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/bin/node
RUN echo 'ubuntu ALL=(ALL) NOPASSWD:ALL' >/etc/sudoers.d/ubuntu \
  && install -d -o ubuntu -g ubuntu /home/ubuntu/scripts /home/ubuntu/xmobile-v1 /home/ubuntu/xmobile-staging
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
