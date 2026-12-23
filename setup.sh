#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FORCE=0
DOMAIN=""
NODE_IP=""
APP_PORT="${APP_PORT:-18440}"
LIVEKIT_PORT="${LIVEKIT_PORT:-18880}"
LIVEKIT_TCP_PORT="${LIVEKIT_TCP_PORT:-18881}"
LIVEKIT_UDP_PORT="${LIVEKIT_UDP_PORT:-18882}"
MAX_PARTICIPANTS="${MAX_PARTICIPANTS:-4}"
WEB_CLIENT_ENABLED="${WEB_CLIENT_ENABLED:-true}"
AUTH_MODE="${AUTH_MODE:-both}"

usage() {
  cat <<EOF
Usage: ./setup.sh --domain webinar.example.com [options]

Options:
  --domain <domain>       Subdomain for webinar app (required)
  --node-ip <ip>          Public server IP (optional; avoids outbound STUN at startup)
  --app-port <port>       Local web app port (default: 18440)
  --lk-port <port>        Local LiveKit signaling port (default: 18880)
  --lk-tcp <port>         LiveKit ICE/TCP fallback port (default: 18881)
  --lk-udp <port>         LiveKit ICE/UDP mux port (default: 18882)
  --max-users <n>         Max concurrent participants (default: 4)
  --auth-mode <mode>      Access mode: both | registered | guest (default: both)
  --web-client <bool>     Enable browser web client: true | false (default: true)
  --force                 Overwrite existing .env and livekit/livekit.yaml
  -h, --help              Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain) DOMAIN="${2:-}"; shift 2 ;;
    --node-ip) NODE_IP="${2:-}"; shift 2 ;;
    --app-port) APP_PORT="${2:-}"; shift 2 ;;
    --lk-port) LIVEKIT_PORT="${2:-}"; shift 2 ;;
    --lk-tcp) LIVEKIT_TCP_PORT="${2:-}"; shift 2 ;;
    --lk-udp) LIVEKIT_UDP_PORT="${2:-}"; shift 2 ;;
    --max-users) MAX_PARTICIPANTS="${2:-}"; shift 2 ;;
    --auth-mode) AUTH_MODE="${2:-}"; shift 2 ;;
    --web-client) WEB_CLIENT_ENABLED="${2:-}"; shift 2 ;;
    --force) FORCE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage; exit 1 ;;
  esac
done

if [[ -z "$DOMAIN" ]]; then
  read -r -p "Enter webinar subdomain (e.g. webinar.example.com): " DOMAIN
fi

if [[ -z "$DOMAIN" ]]; then
  echo "Error: --domain is required." >&2
  exit 1
fi

for p in "$APP_PORT" "$LIVEKIT_PORT" "$LIVEKIT_TCP_PORT" "$LIVEKIT_UDP_PORT"; do
  if ! [[ "$p" =~ ^[0-9]+$ ]] || (( p < 1 || p > 65535 )); then
    echo "Error: invalid port '$p'." >&2
    exit 1
  fi
done

if [[ "$APP_PORT" == "$LIVEKIT_PORT" || "$APP_PORT" == "$LIVEKIT_TCP_PORT" || "$LIVEKIT_PORT" == "$LIVEKIT_TCP_PORT" ]]; then
  echo "Error: TCP ports ($APP_PORT, $LIVEKIT_PORT, $LIVEKIT_TCP_PORT) must all be distinct." >&2
  exit 1
fi

if [[ -f "$ROOT_DIR/.env" && "$FORCE" -ne 1 ]]; then
  echo "Error: .env already exists. Re-run with --force to regenerate secrets and configs." >&2
  exit 1
fi

check_port_free() {
  local proto="$1"
  local port="$2"
  local label="$3"
  if command -v ss >/dev/null 2>&1; then
    local flag="-tln"
    [[ "$proto" == "udp" ]] && flag="-uln"
    if ss "$flag" | awk '{print $4}' | grep -Eq "[:.]${port}$"; then
      echo "ERROR: $proto port $port ($label) is ALREADY IN USE on this server!" >&2
      ss "$flag"p 2>/dev/null | grep -E "[:.]${port}\b" || true
      return 1
    fi
  else
    echo "Warning: 'ss' not found; skipping port check for $proto/$port." >&2
  fi
  return 0
}

echo "Checking for port conflicts with Synapse / coturn / Element LiveKit / Nginx..."
CONFLICT=0
check_port_free tcp "$APP_PORT" "webinar-lk-web" || CONFLICT=1
check_port_free tcp "$LIVEKIT_PORT" "webinar-lk-sfu signaling" || CONFLICT=1
check_port_free tcp "$LIVEKIT_TCP_PORT" "webinar-lk-sfu ICE/TCP" || CONFLICT=1
check_port_free udp "$LIVEKIT_UDP_PORT" "webinar-lk-sfu ICE/UDP mux" || CONFLICT=1

if (( CONFLICT )); then
  echo "" >&2
  echo "Aborting before modifying any files. Pick free ports using --app-port / --lk-port / --lk-tcp / --lk-udp." >&2
  exit 1
fi

if command -v ss >/dev/null 2>&1; then
  if ss -uln | awk '{print $4}' | grep -Eq "[:.]443$"; then
    echo "Info: UDP/443 is already in use (likely Nginx HTTP/3 QUIC). Keeping safe UDP port $LIVEKIT_UDP_PORT."
  else
    echo "Info: UDP/443 appears free, keeping isolated default UDP port $LIVEKIT_UDP_PORT (can be changed later in .env)."
  fi
fi

if ! command -v openssl >/dev/null 2>&1; then
  echo "Error: openssl is required to generate random keys." >&2
  exit 1
fi

LIVEKIT_API_KEY="wk_$(openssl rand -hex 8)"
LIVEKIT_API_SECRET="$(openssl rand -hex 24)"
TURN_SECRET="$(openssl rand -hex 24)"
HOST_PASSWORD="$(openssl rand -base64 18 | tr -d '/+=\n' | cut -c1-16)"
GUEST_PASSWORD="$(openssl rand -base64 18 | tr -d '/+=\n' | cut -c1-16)"

if [[ -n "$NODE_IP" ]]; then
  IP_BLOCK="  use_external_ip: false
  node_ip: ${NODE_IP}"
else
  IP_BLOCK="  use_external_ip: true"
fi

umask 077
cat > "$ROOT_DIR/.env" <<EOF
APP_DOMAIN=${DOMAIN}
SERVER_NAME=Secure Room
WEB_CLIENT_ENABLED=${WEB_CLIENT_ENABLED}
COMPOSE_PROFILES=livekit,turn
LIVEKIT_ENABLED=true
TURN_ENABLED=true
DEFAULT_CALL_ENGINE=livekit
APP_PORT=${APP_PORT}
LIVEKIT_PORT=${LIVEKIT_PORT}
LIVEKIT_TCP_PORT=${LIVEKIT_TCP_PORT}
LIVEKIT_UDP_PORT=${LIVEKIT_UDP_PORT}
LIVEKIT_NODE_IP=${NODE_IP}
LIVEKIT_PUBLIC_URL=wss://${DOMAIN}
LIVEKIT_API_KEY=${LIVEKIT_API_KEY}
LIVEKIT_API_SECRET=${LIVEKIT_API_SECRET}
TURN_HOST=${DOMAIN}
TURN_REALM=${DOMAIN}
TURN_PORT=18900
TURN_TLS_PORT=18901
TURN_MIN_PORT=18910
TURN_MAX_PORT=18940
TURN_EXTERNAL_IP=${NODE_IP}
TURN_TLS_ENABLED=true
TURN_TTL_SECONDS=43200
TURN_SECRET=${TURN_SECRET}
TURN_ALLOW_LOOPBACK=false
AUTH_MODE=${AUTH_MODE}
REQUIRE_PAIRING_CODE=true
SERVER_PAIRING_CODE=
ADMIN_USERNAME=
ADMIN_PASSWORD=
HOST_PASSWORD=${HOST_PASSWORD}
GUEST_PASSWORD=${GUEST_PASSWORD}
DEFAULT_TRANSPORT_MODE=auto
FORCE_TRANSPORT_MODE=false
TURN_TLS_HOST=
TURN_TLS_SECRET=
MAX_PARTICIPANTS=${MAX_PARTICIPANTS}
DEFAULT_ROOM=team-room
ALLOW_CUSTOM_ROOMS=true
EOF

cat > "$ROOT_DIR/livekit/livekit.yaml" <<EOF
# Single-node, zero-Redis, zero-TURN LiveKit config isolated from Synapse/coturn/Element LiveKit
port: ${LIVEKIT_PORT}
bind_addresses:
  - "127.0.0.1"

rtc:
  tcp_port: ${LIVEKIT_TCP_PORT}
  udp_port: ${LIVEKIT_UDP_PORT}
${IP_BLOCK}

room:
  auto_create: true
  max_participants: ${MAX_PARTICIPANTS}
  empty_timeout: 300

turn:
  # Disabled intentionally to avoid colliding with existing coturn (3478 / 5349 / 49152-65535)
  enabled: false

logging:
  level: warn

keys:
  ${LIVEKIT_API_KEY}: ${LIVEKIT_API_SECRET}
EOF

umask 022
sed \
  -e "s|__APP_DOMAIN__|${DOMAIN}|g" \
  -e "s|__APP_PORT__|${APP_PORT}|g" \
  -e "s|__LIVEKIT_PORT__|${LIVEKIT_PORT}|g" \
  "$ROOT_DIR/nginx/livekit-webinar.conf.tpl" > "$ROOT_DIR/nginx/livekit-webinar.conf"

chmod 600 "$ROOT_DIR/.env" "$ROOT_DIR/livekit/livekit.yaml"
chmod 644 "$ROOT_DIR/nginx/livekit-webinar.conf"

cat <<EOF

==========================================================
  Configuration generated safely (no existing services touched)
==========================================================
  Domain:          https://${DOMAIN}
  Web (local):     127.0.0.1:${APP_PORT}
  LiveKit (local): 127.0.0.1:${LIVEKIT_PORT} (/rtc only via Nginx)
  ICE/TCP:         ${LIVEKIT_TCP_PORT}/tcp
  ICE/UDP Mux:     ${LIVEKIT_UDP_PORT}/udp
  Max Users:       ${MAX_PARTICIPANTS}

  Server Access Passwords (also saved in .env):
    Host Password:  ${HOST_PASSWORD}
    Guest Password: ${GUEST_PASSWORD}

  (Note: E2EE encryption key is NEVER generated or stored on the server.
   Create it in your browser lobby and share via the #k=... invite link.)

Next steps:
  1) Open ONLY these two firewall ports:
     sudo ufw allow ${LIVEKIT_TCP_PORT}/tcp comment "webinar-livekit-tcp"
     sudo ufw allow ${LIVEKIT_UDP_PORT}/udp comment "webinar-livekit-udp"

  2) Install the isolated Nginx vhost:
     sudo cp nginx/livekit-webinar.conf /etc/nginx/sites-available/livekit-webinar.conf
     sudo ln -sf /etc/nginx/sites-available/livekit-webinar.conf /etc/nginx/sites-enabled/livekit-webinar.conf
     sudo nginx -t && sudo systemctl reload nginx

  3) Obtain TLS certificate:
     sudo certbot --nginx -d ${DOMAIN}

  4) Start the stack:
     docker compose up -d --build
     docker compose ps
     docker stats --no-stream webinar-lk-sfu webinar-lk-web
EOF
