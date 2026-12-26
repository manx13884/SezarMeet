# Isolated Nginx virtual host for LiveKit Webinar (E2EE)
# Place at: /etc/nginx/sites-available/livekit-webinar.conf
# Enable:   sudo ln -s /etc/nginx/sites-available/livekit-webinar.conf /etc/nginx/sites-enabled/
# Test:     sudo nginx -t && sudo systemctl reload nginx
# SSL:      sudo certbot --nginx -d __APP_DOMAIN__
#
# Does NOT touch nginx.conf, Matrix Synapse, coturn, or Element LiveKit blocks.

map $http_upgrade $webinar_lk_connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 80;
    listen [::]:80;
    server_name __APP_DOMAIN__;

    server_tokens off;
    client_max_body_size 1m;

    # Security headers (Certbot adds TLS 443; uncomment HSTS once HTTPS is verified)
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "no-referrer" always;
    add_header Cross-Origin-Opener-Policy "same-origin" always;
    add_header Cross-Origin-Resource-Policy "same-origin" always;
    add_header Permissions-Policy "camera=(self), microphone=(self), display-capture=(self)" always;
    # add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    # LiveKit WebSocket signaling ONLY (do NOT expose /twirp publicly)
    location /rtc {
        proxy_pass http://127.0.0.1:__LIVEKIT_PORT__;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $webinar_lk_connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_connect_timeout 10s;
        proxy_buffering off;
        proxy_request_buffering off;
        tcp_nodelay on;
    }

    # WebRTC TURN/TURNS Mesh WebSocket signaling
    location /turn-rtc {
        proxy_pass http://127.0.0.1:__APP_PORT__;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $webinar_lk_connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_connect_timeout 10s;
        proxy_buffering off;
        proxy_request_buffering off;
        tcp_nodelay on;
    }

    # Authenticated user presence, 1:1 call ringing & group invite events
    location /events {
        proxy_pass http://127.0.0.1:__APP_PORT__;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $webinar_lk_connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_connect_timeout 10s;
        proxy_buffering off;
        proxy_request_buffering off;
        tcp_nodelay on;
    }

    # Profile avatar upload (max 4 MB binary image; global limit remains 1m)
    location = /api/profile/avatar {
        client_max_body_size 5m;
        proxy_pass http://127.0.0.1:__APP_PORT__;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
        proxy_send_timeout 60s;
    }

    # Webinar web UI and token API
    location / {
        proxy_pass http://127.0.0.1:__APP_PORT__;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
        proxy_send_timeout 60s;
    }
}
