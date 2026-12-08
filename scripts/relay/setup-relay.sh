#!/usr/bin/env bash
# Sets up a relay that forwards xmobile.com.tm traffic (ports 80 and 443) to the xmobile VM.
# TLS passes through untouched, so the site's certificate and key never live on the relay.
# Requests for any other name (e.g. the bare relay IP) get a "Relay reachable" test page.
# See docs/vpn-access-relay.md. Run as root on a fresh Ubuntu server:
#   ssh root@<relay-ip> 'bash -s' < scripts/relay/setup-relay.sh
set -euo pipefail

ORIGIN_IP="${ORIGIN_IP:-216.250.13.115}"
RELAY_IP="$(curl -s -4 -m 10 https://ifconfig.me || hostname -I | awk '{print $1}')"

echo "== Checking the relay can reach the origin ($ORIGIN_IP)"
for port in 443 80; do
  if timeout 8 bash -c "</dev/tcp/$ORIGIN_IP/$port" 2>/dev/null; then
    echo "port $port: reachable"
  else
    echo "port $port: NOT reachable from this server. Stopping." >&2
    exit 1
  fi
done

echo "== Installing nginx with the stream module"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q nginx libnginx-mod-stream
rm -f /etc/nginx/sites-enabled/default

echo "== Test page for requests that don't name xmobile"
mkdir -p /etc/nginx/relay-test /var/www/relay-test
openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj "/CN=$RELAY_IP" \
  -addext "subjectAltName=IP:$RELAY_IP" \
  -keyout /etc/nginx/relay-test/key.pem -out /etc/nginx/relay-test/cert.pem 2>/dev/null
cat >/var/www/relay-test/index.html <<'EOF'
<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Relay OK</title><body style="font-family:sans-serif;text-align:center;padding:3em">
<h1 style="color:green">&#10004; Relay reachable</h1><p>xmobile relay test page. You can close this tab.</p></body>
EOF

# Port 443: route by the TLS hostname (SNI) without decrypting.
cat >/etc/nginx/relay-stream.conf <<EOF
stream {
    log_format relay '\$remote_addr [\$time_local] \$server_port sni=\$ssl_preread_server_name -> \$upstream_addr '
                     '\$status sent=\$bytes_sent recv=\$bytes_received \$session_time';
    access_log /var/log/nginx/relay.log relay;

    map \$ssl_preread_server_name \$relay_upstream {
        xmobile.com.tm      $ORIGIN_IP:443;
        www.xmobile.com.tm  $ORIGIN_IP:443;
        default             127.0.0.1:8443;
    }

    server {
        listen 443;
        listen [::]:443;
        ssl_preread on;
        proxy_pass \$relay_upstream;
        proxy_connect_timeout 5s;
    }
}
EOF
grep -q 'relay-stream.conf' /etc/nginx/nginx.conf ||
  echo 'include /etc/nginx/relay-stream.conf;' >>/etc/nginx/nginx.conf

# Port 80: forward the xmobile names to the VM, answer anything else with the test page.
cat >/etc/nginx/conf.d/relay-test.conf <<EOF
upstream xmobile_origin_http { server $ORIGIN_IP:80; }
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    root /var/www/relay-test;
}
server {
    listen 80;
    listen [::]:80;
    server_name xmobile.com.tm www.xmobile.com.tm;
    location / {
        proxy_pass http://xmobile_origin_http;
        proxy_set_header Host \$host;
    }
}
server {
    listen 127.0.0.1:8443 ssl;
    ssl_certificate /etc/nginx/relay-test/cert.pem;
    ssl_certificate_key /etc/nginx/relay-test/key.pem;
    root /var/www/relay-test;
}
EOF

nginx -t
systemctl enable nginx
systemctl restart nginx
sleep 1

if command -v ufw >/dev/null; then
  ufw allow 22/tcp
  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw --force enable
fi

echo "== Smoke tests"
curl -sk -m 10 https://127.0.0.1/ | grep -q 'Relay reachable' && echo "test page: ok"
curl -sS -o /dev/null -m 15 -w 'xmobile via relay: HTTP %{http_code} in %{time_total}s\n' \
  --resolve "xmobile.com.tm:443:127.0.0.1" https://xmobile.com.tm/
echo "Relay ready."
