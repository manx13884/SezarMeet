#!/bin/sh
set -eu

CONF_OUT="/tmp/turnserver.conf"
TURN_HOST="${TURN_HOST:-}"
TURN_REALM="${TURN_REALM:-${APP_DOMAIN:-webinar.local}}"
TURN_PORT="${TURN_PORT:-18900}"
TURN_TLS_PORT="${TURN_TLS_PORT:-18901}"
TURN_MIN_PORT="${TURN_MIN_PORT:-18910}"
TURN_MAX_PORT="${TURN_MAX_PORT:-18999}"
TURN_SECRET="${TURN_SECRET:-}"
TURN_EXTERNAL_IP="${TURN_EXTERNAL_IP:-}"
TURN_CERT_FILE="${TURN_CERT_FILE:-/certs/fullchain.pem}"
TURN_KEY_FILE="${TURN_KEY_FILE:-/certs/privkey.pem}"
TURN_TLS_ENABLED="${TURN_TLS_ENABLED:-true}"
TURN_ALLOW_LOOPBACK="${TURN_ALLOW_LOOPBACK:-false}"

if [ -z "$TURN_SECRET" ]; then
  echo "FATAL: TURN_SECRET must be set for the isolated coturn container." >&2
  exit 1
fi

# Generate runtime config strictly in /tmp (supports read-only rootfs)
cat > "$CONF_OUT" <<EOF
# Isolated Docker coturn configuration (zero conflict with host Matrix/Element coturn)
listening-port=${TURN_PORT}
min-port=${TURN_MIN_PORT}
max-port=${TURN_MAX_PORT}
realm=${TURN_REALM}
server-name=${TURN_REALM}
fingerprint
use-auth-secret
static-auth-secret=${TURN_SECRET}
stale-nonce=600
total-quota=200
user-quota=32
max-bps=8000000
no-cli
no-multicast-peers
log-file=stdout
simple-log
# Disable Prometheus/admin listeners to keep port footprint strictly minimal
no-tlsv1
no-tlsv1_1
no-sslv3
EOF

if [ -n "$TURN_EXTERNAL_IP" ]; then
  echo "external-ip=${TURN_EXTERNAL_IP}" >> "$CONF_OUT"
fi

if [ "$TURN_ALLOW_LOOPBACK" != "true" ]; then
  cat >> "$CONF_OUT" <<'EOF'
no-loopback-peers
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=::1
denied-peer-ip=fc00::-fdff::
denied-peer-ip=fe80::-febf::
EOF
else
  echo "allow-loopback-peers" >> "$CONF_OUT"
fi

if [ "$TURN_TLS_ENABLED" = "true" ] && [ -s "$TURN_CERT_FILE" ] && [ -s "$TURN_KEY_FILE" ]; then
  cat >> "$CONF_OUT" <<EOF
tls-listening-port=${TURN_TLS_PORT}
cert=${TURN_CERT_FILE}
pkey=${TURN_KEY_FILE}
cipher-list=ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES256-GCM-SHA384
EOF
  echo "webinar-turn: TLS/DTLS enabled on port ${TURN_TLS_PORT} (cert=${TURN_CERT_FILE})"
else
  echo "no-tls" >> "$CONF_OUT"
  echo "no-dtls" >> "$CONF_OUT"
  echo "webinar-turn: TLS/DTLS disabled (cert/key not found at ${TURN_CERT_FILE}; running TURN/STUN on port ${TURN_PORT})"
fi

exec turnserver -c "$CONF_OUT"
