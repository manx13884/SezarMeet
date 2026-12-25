# 🚀 راهنمای جامع راه‌اندازی دستی SezarMeet (از صفر، بدون اسکریپت اتوماسیون)

![Stack](https://img.shields.io/badge/Stack-LiveKit%20v1.13.4%20%2B%20Node.js%2022-14b8a6?style=flat-square)
![Encryption](https://img.shields.io/badge/E2EE-AES--256--GCM%20Zero--Knowledge-0d9488?style=flat-square)
![Capacity](https://img.shields.io/badge/Capacity-Max%204%20Users-2563eb?style=flat-square)
![Hardware](https://img.shields.io/badge/VPS-2%20vCPU%20%2F%204%20GB%20RAM-334155?style=flat-square)
![Isolation](https://img.shields.io/badge/Ports-18440%20%2F%2018880--18882%20Isolated-10b981?style=flat-square)

این راهنما مخصوص زمانی است که می‌خواهید **بدون اجرای `setup.sh`** و به‌صورت **کاملاً دستی، شفاف و مهندسی** تمام اجزای سامانه وبینار رمزنگاری‌شده (‏**LiveKit SFU**‏، **پنل وب و API توکن**، **فایروال**، **Nginx** و **SSL**)‏ را روی سرور اوبونتو/دبیان خود راه‌اندازی کنید — طوری که **هیچ تداخلی** با **Matrix Synapse**‏، **coturn**‏، **Element LiveKit** و **Nginx فعلی** ایجاد نشود.

---

## 📑 فهرست مطالب

- [🧭 معماری و نقشه پورت‌های ایزوله](#-معماری-و-نقشه-پورتهای-ایزوله)
- [✅ پیش‌نیازها و بررسی اولیه سرور](#-پیشنیازها-و-بررسی-اولیه-سرور)
- [🔍 مرحله ۱: بررسی تداخل نداشتن پورت‌ها](#-مرحله-۱-بررسی-تداخل-نداشتن-پورتها)
- [🐳 مرحله ۲: نصب Docker و Docker Compose](#-مرحله-۲-نصب-docker-و-docker-compose)
- [📂 مرحله ۳: آماده‌سازی پوشه پروژه و فایل‌ها](#-مرحله-۳-آمادهسازی-پوشه-پروژه-و-فایلها)
- [🔑 مرحله ۴: تولید کلیدها و رمزهای امن با OpenSSL](#-مرحله-۴-تولید-کلیدها-و-رمزهای-امن-با-openssl)
- [⚙️ مرحله ۵: ساخت دستی فایل `.env`](#️-مرحله-۵-ساخت-دستی-فایل-env)
- [📡 مرحله ۶: ساخت دستی فایل `livekit/livekit.yaml`](#-مرحله-۶-ساخت-دستی-فایل-livekitlivekityaml)
- [🧱 مرحله ۷: تنظیم فایروال (‏UFW و پنل سرور)](#-مرحله-۷-تنظیم-فایروال-ufw-و-پنل-سرور)
- [🌐 مرحله ۸: تنظیم دستی Nginx (ایزوله و بدون دستکاری سایت‌های قبلی)](#-مرحله-۸-تنظیم-دستی-nginx-ایزوله-و-بدون-دستکاری-سایتهای-قبلی)
- [🔒 مرحله ۹: دریافت گواهی SSL با Certbot و فعال‌سازی HSTS](#-مرحله-۹-دریافت-گواهی-ssl-با-certbot-و-فعالسازی-hsts)
- [▶️ مرحله ۱۰: اجرای استک با Docker Compose و تست سلامت](#️-مرحله-۱۰-اجرای-استک-با-docker-compose-و-تست-سلامت)
- [💻 مرحله ۱۱: اتصال با وب و اپلیکیشن دسکتاپ (‏Windows / Linux)‏](#-مرحله-۱۱-اتصال-با-وب-و-اپلیکیشن-دسکتاپ-windows--linux)
- [🛡️ چک‌لیست تایید امنیت E2EE و کم‌تاخیر بودن](#️-چکلیست-تایید-امنیت-e2ee-و-کمتاخیر-بودن)
- [🧰 نگهداری، آپدیت و بکاپ‌گیری](#-نگهداری-آپدیت-و-بکاپگیری)
- [🛠️ عیب‌یابی سریع (‏Troubleshooting)‏](#️-عیبیابی-سریع-troubleshooting)
- [⚡ تنظیمات پیشرفته و اختیاری](#-تنظیمات-پیشرفته-و-اختیاری)
- [🧹 حذف کامل (‏Uninstall / Rollback)‏](#-حذف-کامل-uninstall--rollback)

---

## 🧭 معماری و نقشه پورت‌های ایزوله

```text
SezarMeet Architecture
  کاربران (وب یا دسکتاپ Windows/Linux — حداکثر ۴ نفر)
          │
          ├── HTTPS / WSS (TCP 443) ──► Nginx فعلی سرور
          │                                ├── "/"    ──► 127.0.0.1:18440 (webinar-lk-web)
          │                                └── "/rtc" ──► 127.0.0.1:18880 (webinar-lk-sfu)
          │                                    (مسیر /twirp عمومی نمی‌شود!)
          │
          └── مدیای E2EE (UDP مستقیم) ──► 18882/udp (webinar-lk-sfu)
              (در صورت مسدود بودن UDP)  ──► 18881/tcp (ICE/TCP Fallback)
```

> [!IMPORTANT]
> **چرا این بلوک پورت انتخاب شده؟**
> پورت‌های **`18440`** و **`18880–18882`** کاملاً خارج از بازه تمام سرویس‌های فعلی سرور شما و بازه ephemeral لینوکس هستند:

| سرویس | پورت / بازه | وضعیت |
| :--- | :--- | :--- |
| ‏Nginx فعلی سرور | `80/tcp`, `443/tcp` | دست‌نخورده (فقط یک `vhost` مجزا اضافه می‌شود) |
| Matrix Synapse | `8008`, `8448`, `8090`, `9000` | دست‌نخورده |
| coturn | `3478/tcp+udp`, `5349/tcp+udp`, `49152-65535/udp` | دست‌نخورده (‏`turn.enabled: false` در LiveKit ما) |
| Element LiveKit | `7880`, `7881`, `7882`, `50000-60000/udp` | دست‌نخورده |
| ‏ephemeral لینوکس | `32768-60999` | دست‌نخورده |
| **پنل وب جدید (‏`webinar-lk-web`‏)** | **`127.0.0.1:18440`** | فقط localhost |
| **سیگنالینگ LiveKit جدید (‏`webinar-lk-sfu`‏)** | **`127.0.0.1:18880`** | فقط localhost |
| **ICE/TCP Fallback** | **`18881/tcp`** | باز در فایروال |
| **مدیای اصلی UDP Mux** | **`18882/udp`** | باز در فایروال (تک‌پورت فوق‌کم‌تاخیر) |

---

## ✅ پیش‌نیازها و بررسی اولیه سرور

1. یک سرور **Ubuntu 22.04 / 24.04** یا **Debian 12** (حداقل ۲ هسته CPU و ۴ گیگابایت رم).
2. یک ساب‌دامین اختصاصی (مثلاً `webinar.example.com`‏) که رکورد **DNS نوع A** آن به **IP عمومی سرور** اشاره کند:
   ```bash
# Commands
   # بررسی در سرور یا سیستم خودتان:
   dig +short webinar.example.com
   ```
3. دسترسی SSH با کاربر دارای `sudo`‏.
4. ‏Nginx و Certbot از قبل روی سرور نصب و فعال هستند (برای Matrix Synapse)‏.

> [!TIP]
> اگر از CDN مثل **Cloudflare** استفاده می‌کنید، تیک **Proxy (ابر نارنجی)** را برای ساب‌دامین `webinar.example.com` **خاموش (‏DNS Only / ابر خاکستری)** بگذارید تا ترافیک **UDP `18882`** و **WebRTC** مستقیم و کم‌تاخیر به سرورتان برسد!

---

## 🔍 مرحله ۱: بررسی تداخل نداشتن پورت‌ها

قبل از هر کاری مطمئن شوید ۴ پورت ما روی سرور آزاد هستند:

```bash
sudo ss -tulnp | grep -E ':(18440|18880|18881|18882)\b' || echo "✅ All webinar ports are FREE!"
```

اگر خروجی پیام `All webinar ports are FREE!` بود، می‌توانید با خیال راحت ادامه دهید.
*(اگر هر پورتی اشغال بود، یک عدد آزاد دیگر مثلاً `19440 / 19880 / 19881 / 19882` انتخاب کنید و در مراحل ۵، ۶، ۷ و ۸ همان عدد را بگذارید.)*

همچنین برای اطلاع از وضعیت `443/udp` (برای بخش اختیاری انتهای راهنما) و رم آزاد سرور:

```bash
sudo ss -uln | grep ':443 ' || echo "ℹ️ UDP 443 is free (Nginx is not using HTTP/3 QUIC)."
free -h
```

---

## 🐳 مرحله ۲: نصب Docker و Docker Compose

اگر از قبل Docker نصب است، فقط نسخه آن را چک کنید:

```bash
docker --version && docker compose version
```

اگر نصب **نیست**، با روش رسمی Docker نصب کنید (در Ubuntu/Debian)‏:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg openssl
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg

echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
```

*(روی Debian در آدرس بالا به‌جای `ubuntu` عبارت `debian` بگذارید.)*

---

## 📂 مرحله ۳: آماده‌سازی پوشه پروژه و فایل‌ها

فایل ZIP پروژه را به سرور منتقل و در مسیر `/opt/livekit-webinar` استخراج کنید:

```bash
# Commands
# روی سیستم خودتان (آپلود با scp):
scp livekit-webinar.zip user@YOUR_SERVER_IP:/tmp/

# روی سرور:
sudo apt-get install -y unzip
sudo mkdir -p /opt/livekit-webinar
sudo unzip /tmp/livekit-webinar.zip -d /opt/
sudo chown -R "$USER":"$USER" /opt/livekit-webinar
cd /opt/livekit-webinar
ls -la
```

باید ساختار اصلی را ببینید: `docker-compose.yml`‏، `app/`‏، `livekit/`‏، `nginx/`‏، `desktop/` و `tests/`‏.

> [!NOTE]
> در ادامه تمام مثال‌ها با فرض حضور شما در `/opt/livekit-webinar` نوشته شده‌اند.

---

## 🔑 مرحله ۴: تولید کلیدها و رمزهای امن با OpenSSL

چهار مقدار تصادفی بسازید و جایی امن (مثل Password Manager)‏ یادداشت کنید:

```bash
echo "LIVEKIT_API_KEY=wk_$(openssl rand -hex 8)"
echo "LIVEKIT_API_SECRET=$(openssl rand -hex 24)"
echo "HOST_PASSWORD=$(openssl rand -base64 18 | tr -d '/+=\n' | cut -c1-16)"
echo "GUEST_PASSWORD=$(openssl rand -base64 18 | tr -d '/+=\n' | cut -c1-16)"
```

> [!CAUTION]
> **فرق مهم `PASSWORD` با `E2EE KEY`‏:**
> - `HOST_PASSWORD` و `GUEST_PASSWORD` روی سرور ذخیره می‌شوند و فقط جلوی ورود افراد ناشناس و مصرف پهنای باند را می‌گیرند.
> - **کلید رمزنگاری سراسری (‏E2EE)‏** **هرگز** در سرور یا فایل `.env` قرار نمی‌گیرد! این کلید فقط داخل مرورگر یا اپ دسکتاپ شما ساخته می‌شود و از طریق بخش `#k=...` لینک دعوت بین حداکثر ۴ نفر رد و بدل می‌شود.

---

## ⚙️ مرحله ۵: ساخت دستی فایل `.env`

دامنه خود (مثلاً `webinar.example.com`‏) و مقادیر مرحله ۴ را در فایل `.env` قرار دهید:

```bash
nano /opt/livekit-webinar/.env
```

محتوای زیر را جای‌گذاری کنید و مقادیر `CHANGE_ME` را تغییر دهید:

```env
# SezarMeet environment configuration
# دامنه اختصاصی وبینار
APP_DOMAIN=webinar.example.com

# بلوک پورت کاملاً ایزوله (صفر تداخل با Synapse / coturn / Element LiveKit / Nginx)
APP_PORT=18440
LIVEKIT_PORT=18880
LIVEKIT_TCP_PORT=18881
LIVEKIT_UDP_PORT=18882

# اختیاری: اگر سرور پشت NAT است یا STUN خروجی محدود است، IP عمومی سرور را وارد کنید
LIVEKIT_NODE_IP=

# آدرس عمومی WebSocket برای کلاینت‌ها
LIVEKIT_PUBLIC_URL=wss://webinar.example.com

# کلیدهای API تولیدشده در مرحله ۴ (باید دقیقاً با livekit.yaml یکی باشند!)
LIVEKIT_API_KEY=CHANGE_ME_API_KEY
LIVEKIT_API_SECRET=CHANGE_ME_API_SECRET

# رمزهای عبور دوگانه سمت سرور
HOST_PASSWORD=CHANGE_ME_HOST_PASSWORD
GUEST_PASSWORD=CHANGE_ME_GUEST_PASSWORD

# محدودیت‌های جلسه
MAX_PARTICIPANTS=4
DEFAULT_ROOM=team-room
ALLOW_CUSTOM_ROOMS=true
```

سطح دسترسی فایل `.env` را محدود کنید تا فقط مالک آن بتواند بخواند:

```bash
chmod 600 /opt/livekit-webinar/.env
```

---

## 📡 مرحله ۶: ساخت دستی فایل `livekit/livekit.yaml`

فایل تنظیمات LiveKit SFU را بسازید:

```bash
nano /opt/livekit-webinar/livekit/livekit.yaml
```

> [!WARNING]
> **دقت کنید:** `LIVEKIT_API_KEY` و `LIVEKIT_API_SECRET` اینجا باید **دقیقاً** همان مقادیری باشند که در `.env` نوشتید.

```yaml
# Single-node, zero-Redis, zero-TURN LiveKit config
# Fully isolated from Matrix Synapse, coturn, Element LiveKit, and Nginx

port: 18880
bind_addresses:
  - "127.0.0.1"

rtc:
  tcp_port: 18881
  udp_port: 18882
  # حالت پیش‌فرض (اکتشاف خودکار IP عمومی با STUN):
  use_external_ip: true
  # اگر STUN خروجی محدود است، خط بالا را false کنید و خط پایین را از کامنت درآورید:
  # node_ip: 203.0.113.10

room:
  auto_create: true
  max_participants: 4
  empty_timeout: 300

turn:
  # عمداً غیرفعال تا با coturn فعلی سرور (3478 / 5349 / 49152-65535) تداخل نکند
  enabled: false

logging:
  level: warn

keys:
  CHANGE_ME_API_KEY: CHANGE_ME_API_SECRET
```

سطح دسترسی را قفل کنید:

```bash
chmod 600 /opt/livekit-webinar/livekit/livekit.yaml
```

---

## 🧱 مرحله ۷: تنظیم فایروال (‏UFW و پنل سرور)

فقط **۲ پورت** برای مدیای مستقیم و fallback باز کنید. پورت‌های `18440` و `18880` **نباید** باز شوند چون فقط روی `127.0.0.1` گوش می‌دهند:

```bash
sudo ufw allow 18881/tcp comment "webinar-livekit-tcp"
sudo ufw allow 18882/udp comment "webinar-livekit-udp"
sudo ufw status numbered
```

> [!IMPORTANT]
> اگر سرویس‌دهنده سرور (مثل Hetzner / DigitalOcean / AWS / ArvanCloud)‏ **فایروال ابری جداگانه (‏Security Group / Cloud Firewall)‏** دارد، همان دو قانون (‏`18881/tcp` و `18882/udp` ورودی) را آنجا هم اضافه کنید.

---

## 🌐 مرحله ۸: تنظیم دستی Nginx (ایزوله و بدون دستکاری سایت‌های قبلی)

یک فایل `vhost` کاملاً مستقل می‌سازیم تا **`nginx.conf` و سایت‌های Matrix Synapse / Element دست‌نخورده باقی بمانند**:

```bash
sudo nano /etc/nginx/sites-available/livekit-webinar.conf
```

محتوای زیر را جای‌گذاری و `webinar.example.com` را با دامنه واقعی خود عوض کنید:

```nginx
# SezarMeet Nginx configuration
# نام map یکتا است تا با هیچ map دیگری در کانفیگ‌های Synapse تداخل نکند
map $http_upgrade $webinar_lk_connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 80;
    listen [::]:80;
    server_name webinar.example.com;

    server_tokens off;
    client_max_body_size 1m;

    # هدرهای امنیتی پایه
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "no-referrer" always;
    add_header Cross-Origin-Opener-Policy "same-origin" always;
    add_header Cross-Origin-Resource-Policy "same-origin" always;
    add_header Permissions-Policy "camera=(self), microphone=(self), display-capture=(self)" always;
    # پس از فعال شدن HTTPS توسط Certbot می‌توانید خط زیر را فعال کنید:
    # add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    # فقط مسیر WebSocket سیگنالینگ LiveKit (مسیر /twirp عمومی نمی‌شود!)
    location /rtc {
        proxy_pass http://127.0.0.1:18880;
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

    # سیگنالینگ WebSocket موتور دوم TURN/TURNS Mesh
    location /turn-rtc {
        proxy_pass http://127.0.0.1:18440;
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

    # حضور آنلاین کاربران و زنگ خوردن تماس‌های یک‌به‌یک و گروهی (v3.0)
    location /events {
        proxy_pass http://127.0.0.1:18440;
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

    # رابط وب و API صدور توکن
    location / {
        proxy_pass http://127.0.0.1:18440;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
        proxy_send_timeout 60s;
    }
}
```

فایل را فعال، بررسی و اعمال کنید:

```bash
sudo ln -sf /etc/nginx/sites-available/livekit-webinar.conf /etc/nginx/sites-enabled/livekit-webinar.conf
sudo nginx -t
sudo systemctl reload nginx
```

> [!TIP]
> اگر `nginx -t` خطایی درباره تکراری بودن `map` نداد و `syntax is ok` نمایش داده شد، همه‌چیز تمیز است. (‏`reload` هیچ اتصال فعال Synapse را قطع نمی‌کند.)

---

## 🔒 مرحله ۹: دریافت گواهی SSL با Certbot و فعال‌سازی HSTS

```bash
sudo certbot --nginx -d webinar.example.com
```

پس از موفقیت، توصیه می‌شود خط `Strict-Transport-Security` را در `/etc/nginx/sites-available/livekit-webinar.conf` (در بلوک `listen 443 ssl;`‏) از حالت کامنت خارج کنید و دوباره ریلود نمایید:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

> [!NOTE]
> رمزنگاری E2EE در مرورگر (‏`crypto.subtle` و `RTCRtpScriptTransform`‏) **حتماً** نیازمند HTTPS است — بدون گواهی معتبر SSL کار نمی‌کند.

---

## ▶️ مرحله ۱۰: اجرای استک با Docker Compose و تست سلامت

```bash
cd /opt/livekit-webinar

# بررسی صحت نهایی docker-compose.yml و متغیرهای .env
docker compose config >/dev/null && echo "✅ Compose config OK"

# بیلد ایمیج سبک Node.js 22 و بالا آوردن فقط ۲ کانتینر ایزوله
docker compose up -d --build

# بررسی وضعیت و سلامت
docker compose ps
```

باید دو کانتینر را ببینید:
- ‏`webinar-lk-sfu` (‏`livekit/livekit-server:v1.13.4`‏ — سقف `512m`‏)
- ‏`webinar-lk-web` (‏`node:22-alpine`‏ — سقف `192m`‏ — وضعیت `healthy`‏)

تست‌های سلامت سریع روی سرور:

```bash
# Commands
# ۱) سلامت وب‌اپ
curl -sf http://127.0.0.1:18440/api/health && echo ""

# ۲) سلامت HTTPS از طریق Nginx
curl -sf https://webinar.example.com/api/health && echo ""

# ۳) بررسی پورت‌ها (مطمئن شوید فقط 18440 و 18880 روی 127.0.0.1 هستند!)
sudo ss -tulnp | grep -E ':(18440|18880|18881|18882)\b'

# ۴) بررسی مصرف واقعی RAM و CPU
docker stats --no-stream webinar-lk-sfu webinar-lk-web

# ۵) بررسی لاگ‌ها برای نبود خطا
docker compose logs --tail=50
```

> [!TIP]
> **اطمینان از سالم ماندن Matrix Synapse:** همین الان یک تماس یا پیام در Element/Matrix امتحان کنید تا مطمئن شوید سرویس‌های قبلی شما کاملاً بی‌تغییر کار می‌کنند.

---

## 💻 مرحله ۱۱: اتصال با وب و اپلیکیشن دسکتاپ (‏Windows / Linux)‏

### 🌐 نسخه وب
1. آدرس `https://webinar.example.com` را باز کنید.
2. ‏**Display name**‏، **Room ID** و **`HOST_PASSWORD`** (از فایل `.env`‏) را وارد کنید.
3. روی **`Generate 256-bit key`** کلیک کنید.
4. روی **`Copy Invite`** بزنید — لینک چیزی شبیه این خواهد بود:
   ```text
   https://webinar.example.com/?room=team-room#k=XXXXXXXXXXXXXXXXXXXXXXXXXXXX
   ```
5. این لینک را به همراه **`GUEST_PASSWORD`** از یک کانال امن برای حداکثر ۳ هم‌تیمی بفرستید.

### 🖥️ نسخه دسکتاپ (‏Windows & Linux)‏
- ‏**Windows (نصاب):** `SezarMeet-2.2.0-x64-Setup.exe`
- ‏**Windows (پرتابل تک‌فایل):** `SezarMeet-2.2.0-x64-Portable.exe`
- ‏**Linux (پرتابل):** `chmod +x SezarMeet-2.2.0-x64.AppImage && ./SezarMeet-2.2.0-x64.AppImage`
- **Linux (Debian / Ubuntu):** `sudo apt install ./SezarMeet-2.2.0-x64.deb`

> فایل‌های آماده نصب از بخش [GitHub Releases](https://github.com/manx13884/SezarMeet/releases) قابل دانلود هستند.

در نسخه دسکتاپ v2.0، آدرس سرور را **فقط یک بار** وارد می‌کنید (و هر زمان خواستید از بخش **Settings** تغییر می‌دهید). در حالت کاربری ثبت‌شده (‏`AUTH_MODE=registered` یا `both`‏) پس از واردکردن **کد تأیید سرور (‏Pairing Code)‏** و نام کاربری/رمز عبور متصل می‌شوید و کلیدهای E2EE به‌صورت خودکار ساخته می‌شوند.

| میانبر سراسری | عملکرد |
| :--- | :--- |
| `Ctrl+Shift+M` | قطع / وصل میکروفون |
| `Ctrl+Shift+V` | روشن / خاموش دوربین |
| `Ctrl+Z` / `Ctrl+Y` | واگرد / ازنو در وایت‌برد (مستقل برای هر کاربر) |

---

## 🛡️ چک‌لیست تایید امنیت E2EE و کم‌تاخیر بودن

- [ ] در لابی، نشانگر سبز **`E2EE Ready (AES-256-GCM)`** نمایش داده می‌شود.
- [ ] داخل اتاق، روی دکمه سبز **`E2EE XXXX-XXXX`** کلیک کنید و **Safety Code** را با بقیه اعضا تطبیق دهید (اگر یکی بود، MITM رخ نداده).
- [ ] در نوار بالا، نشانگر پینگ باید **`UDP Direct`** (با تاخیر پایین) را نشان دهد.
- [ ] *(تست منفی اختیاری)* یک نفر عمداً با کلید E2EE متفاوت وارد شود — نباید صدا/تصویر/چت/وایت‌برد را ببیند و باید هشدار قرمز عدم تطابق کلید نمایش داده شود.
- [ ] مسیر `https://webinar.example.com/twirp/` نباید در دسترس عمومی باشد (چون در Nginx تعریف نشده).

---

## 🧰 نگهداری، آپدیت و بکاپ‌گیری

### 🔄 آپدیت کردن کانتینرها (بدون دستکاری `.env` و `livekit.yaml`‏)
```bash
cd /opt/livekit-webinar
docker compose pull livekit
docker compose up -d --build
docker image prune -f
```

### 🔑 تغییر رمزهای عبور یا کلید API
1. مقادیر را در `.env` (و در صورت تغییر کلید API، در `livekit/livekit.yaml` هم) ویرایش کنید.
2. ری‌استارت کنید:
   ```bash
   docker compose up -d --force-recreate
   ```

### 💾 بکاپ‌گیری (بسیار سبک — چند کیلوبایت!)
هیچ دیتابیسی وجود ندارد؛ فقط از ۳ فایل تنظیمات بکاپ بگیرید:
```bash
tar -czf ~/webinar-config-backup-$(date +%F).tar.gz \
  /opt/livekit-webinar/.env \
  /opt/livekit-webinar/livekit/livekit.yaml \
  /etc/nginx/sites-available/livekit-webinar.conf
chmod 600 ~/webinar-config-backup-*.tar.gz
```

---

## 🛠️ عیب‌یابی سریع (‏Troubleshooting)‏

| مشکل / خطا | علت احتمالی | راه‌حل |
| :--- | :--- | :--- |
| ‏**`could not resolve external IP`** در لاگ LiveKit | ‏STUN خروجی سرور محدود است | در `livekit/livekit.yaml` مقدار `use_external_ip: false` و `node_ip: YOUR_PUBLIC_IP` را تنظیم و `docker compose restart livekit` بزنید |
| در پنل شبکه **`TCP Direct`** به‌جای `UDP Direct` دیده می‌شود | پورت `18882/udp` بسته است | ‏`sudo ufw allow 18882/udp` و بازکردن `18882/udp` در فایروال پنل VPS را چک کنید (و مطمئن شوید Cloudflare proxy خاموش است) |
| خطای **`502 Bad Gateway`** در Nginx | سرویس `web` یا `livekit` هنوز بالا نیامده یا پورت فرق دارد | ‏`docker compose ps` و `docker compose logs` را چک کنید |
| خطای **`401 Unauthorized`** روی `/api/token` | رمز اتاق اشتباه است | ‏`HOST_PASSWORD` / `GUEST_PASSWORD` در `.env` را چک کنید |
| هشدار **`E2EE decryption failed`** / تصویر سیاه یک نفر | آن شخص کلید E2EE متفاوت وارد کرده | دقیقاً با همان لینک `#k=...` وارد شود و **Safety Code** را مقایسه کنید |
| خطای **`E2EE Unsupported`** در مرورگر | بازکردن با `http://` یا مرورگر خیلی قدیمی | حتماً از `https://` و آخرین نسخه Chrome/Edge/Firefox/Safari استفاده کنید |
| چک کردن مصرف رم کل سرور | اطمینان از فضای کافی برای Synapse | `free -h && docker stats --no-stream` |

---

## ⚡ تنظیمات پیشرفته و اختیاری

### ۱. انتقال مدیا به `443/udp` (شبیه پورت HTTP/3 وب بدون افت لیتنسی)
اگر `sudo ss -uln | grep ':443 '` **خالی** است (‏Nginx از HTTP/3/QUIC استفاده نمی‌کند)، می‌توانید پورت `18882` را در `.env`‏، `livekit/livekit.yaml` و `ufw` به **`443/udp`** تغییر دهید تا مدیای UDP روی پورت استاندارد وب عبور کند (بدون هیچ افت سرعتی).

### ۲. بازاستفاده اختیاری از `coturn` فعلی سرور
اگر کاربری پشت فایروال بسیار محدود بود (بستن هم‌زمان `18882/udp` و `18881/tcp`‏)، می‌توانید به‌جای راه‌اندازی TURN دوم، در `livekit/livekit.yaml` بخش زیر را اضافه کنید (با یک `static-auth-secret` اختصاصی که در `turnserver.conf` اضافه کرده‌اید):
```yaml
rtc:
  turn_servers:
    - host: turn.yourdomain.com
      port: 3478
      protocol: udp
      secret: YOUR_SEPARATE_COTURN_SECRET
      ttl: 86400
```

### ۳. کاهش مصرف رم با استفاده از LiveKit فعلی Element
اگر زمانی خواستید حتی ۱۳–۱۰۰ مگابایت رم کانتینر `webinar-lk-sfu` هم آزاد شود، می‌توانید فقط سرویس `web` را اجرا کنید (‏`docker compose up -d web`‏) و در `.env` مقادیر `LIVEKIT_INTERNAL_URL`‏، `LIVEKIT_PUBLIC_URL` و `API Key/Secret` را به LiveKit فعلی Element متصل نمایید (در این حالت نیازی به پورت‌های `18880–18882` نیست).

---

### ۴. تنظیمات جدید نسخه ۲.۰ (حالت‌های احراز هویت، خاموش‌کردن نسخه وب، TURN/TLS و مدیریت کاربران)

در فایل `.env` می‌توانید رفتار سرور را دقیق کنترل کنید:

```env
# SezarMeet environment configuration
# نام نمایشی سرور در کلاینت
SERVER_NAME=SezarMeet

# روشن/خاموش کردن نسخه وب (برای سرورهای صرفاً کلاینت نصبی روی false بگذارید)
WEB_CLIENT_ENABLED=true

# حالت دسترسی:
#   both       = کاربران ثبت‌شده + لینک دعوت مهمان
#   registered = فقط کاربران ثبت‌شده توسط ادمین (کد تأیید + نام کاربری/رمز)
#   guest      = فقط مهمان با لینک دعوت یا رمز اتاق
AUTH_MODE=both
REQUIRE_PAIRING_CODE=true
SERVER_PAIRING_CODE=

# ساخت ادمین اولیه (فقط اگر state.json خالی باشد)
ADMIN_USERNAME=admin
ADMIN_PASSWORD=CHANGE_ME_STRONG_PASSWORD

# مدیریت حالت اتصال پیش‌فرض / اجباری: auto | tcp | tls
DEFAULT_TRANSPORT_MODE=auto
FORCE_TRANSPORT_MODE=false

# تنظیم اختیاری TURN/TLS روی پورت 443 (برای شبکه‌های محدود؛ با coturn موجود)
TURN_TLS_HOST=
TURN_TLS_PORT=443
TURN_TLS_SECRET=
```

> [!TIP]
> وقتی `WEB_CLIENT_ENABLED=false` باشد، بازکردن دامنه در مرورگر پیام `403 — Web client is disabled` می‌دهد، اما تمامی مسیرهای `/api/*` و `/rtc` برای **کلاینت‌های نصبی Windows و Linux** کاملاً فعال باقی می‌مانند.

**مدیریت کاربران، کد تأیید سرور و لینک‌های دعوت با CLI (اختیاری — تغییرات بدون نیاز به ری‌استارت Hot-Reload می‌شوند):**

```bash
# Commands
# نمایش یا چرخاندن کد تأیید سرور (Pairing/Setup Code)
docker exec -it webinar-lk-web node scripts/admin.js show-pairing-code
docker exec -it webinar-lk-web node scripts/admin.js rotate-pairing-code

# افزودن کاربر / مشاهده لیست / ریست رمز عبور
# Syntax: add-user <username> <password> [admin|host|user] [displayName]
docker exec -it webinar-lk-web node scripts/admin.js add-user ali 'StrongPass123!' user "Ali"
docker exec -it webinar-lk-web node scripts/admin.js list-users
docker exec -it webinar-lk-web node scripts/admin.js reset-password ali 'NewPass456!'

# ساخت لینک دعوت مهمان زمان‌دار (مثلاً 24 ساعت، حداکثر 4 بار استفاده)
# Syntax: create-invite <room> [ttlHours=24] [maxUses=4] [guest|host]
docker exec -it webinar-lk-web node scripts/admin.js create-invite team-room 24 4 guest
docker exec -it webinar-lk-web node scripts/admin.js list-invites
```

---

### ۵. موتور دوم تماس: سرور `coturn` مستقل داخل Docker (نسخه ۳.۰ — با TLS)‏

برای مواقعی که **LiveKit** به‌دلیل محدودیت شبکه یا هر دلیل دیگری عملکرد مناسبی ندارد، یک سرور **coturn کاملاً مستقل داخل Docker** (‏`webinar-turn`‏) با پورت‌های غیردیفالت و بدون هیچ تداخلی با `coturn` اصلی سرور (متصل به Matrix/Element)‏ اضافه شده است:

| سرویس / پورت | مقدار پیش‌فرض | توضیح |
| :--- | :--- | :--- |
| ‏STUN / TURN (‏UDP و TCP)‏ | `18900` | پورت غیرپیش‌فرض (تداخلی با `3478` ندارد) |
| ‏**TURNS (‏TLS/TCP)‏** | `18901` | رمزنگاری‌شده با گواهی SSL (تداخلی با `5349` ندارد؛ Chromium از TCP/TLS استفاده می‌کند) |
| بازه پورت Relay | `18910–18999/udp` | ۹۰ پورت کاملاً ایزوله (خارج از بازه `49152–65535` و `50000–60000`‏) |

**راه‌اندازی TLS برای `coturn` داکری:**
```bash
sudo cp /etc/letsencrypt/live/webinar.example.com/fullchain.pem /opt/livekit-webinar/coturn/certs/fullchain.pem
sudo cp /etc/letsencrypt/live/webinar.example.com/privkey.pem /opt/livekit-webinar/coturn/certs/privkey.pem
sudo chmod 644 /opt/livekit-webinar/coturn/certs/fullchain.pem /opt/livekit-webinar/coturn/certs/privkey.pem

# بازکردن پورت‌های فایروال فقط در صورت فعال‌بودن TURN:
sudo ufw allow 18900/tcp comment "webinar-turn-tcp"
sudo ufw allow 18900/udp comment "webinar-turn-udp"
sudo ufw allow 18901/tcp comment "webinar-turns-tls"
sudo ufw allow 18910:18999/udp comment "webinar-turn-relay"
```

**خاموش / روشن کردن مستقل هر موتور (صرفه‌جویی در RAM و پورت):**
در فایل `.env`‏:
```env
# SezarMeet environment configuration
# هر دو فعال (پیش‌فرض):
COMPOSE_PROFILES=livekit,turn
LIVEKIT_ENABLED=true
TURN_ENABLED=true
DEFAULT_CALL_ENGINE=livekit

# فقط LiveKit فعال (coturn متوقف می‌شود):
# COMPOSE_PROFILES=livekit
# LIVEKIT_ENABLED=true
# TURN_ENABLED=false

# فقط TURN/TURNS فعال (LiveKit متوقف می‌شود):
# COMPOSE_PROFILES=turn
# LIVEKIT_ENABLED=false
# TURN_ENABLED=true
# DEFAULT_CALL_ENGINE=turn
```

سپس اعمال کنید:
```bash
docker compose up -d --build --remove-orphans
```

> [!NOTE]
> در Nginx باید بلاک‌های `location /turn-rtc` و `location /events` (مطابق `nginx/livekit-webinar.conf.tpl`‏) به `http://127.0.0.1:18440` فوروارد شوند تا سیگنالینگ TURN/TURNS Mesh و حضور آنلاین/زنگ خوردن تماس‌های یک‌به‌یک روی همان پورت `443` عبور کنند. کلاینت‌های وب و دسکتاپ به‌صورت خودکار با سرور هماهنگ می‌شوند و اگر یکی از دو موتور خاموش باشد، دکمه‌اش را غیرفعال می‌کنند.

---

## 🧹 حذف کامل (‏Uninstall / Rollback)‏

برای پاک‌کردن کامل این استک (بدون هیچ اثری روی Matrix Synapse، coturn و Element)‏:

```bash
cd /opt/livekit-webinar
docker compose down --rmi local
sudo rm -f /etc/nginx/sites-enabled/livekit-webinar.conf /etc/nginx/sites-available/livekit-webinar.conf
sudo nginx -t && sudo systemctl reload nginx
sudo ufw delete allow 18881/tcp
sudo ufw delete allow 18882/udp
# در صورت تمایل به حذف کل پوشه:
# sudo rm -rf /opt/livekit-webinar
```

---

> ✨ **موفق باشید!** با رعایت دقیق این مراحل، یک سامانه وبینار اختصاصی، فوق‌سبک، کم‌تاخیر و واقعاً End-to-End Encrypted در کنار سرویس‌های فعلی سرورتان خواهید داشت.
