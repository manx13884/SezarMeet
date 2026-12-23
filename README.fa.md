<div align="center" dir="rtl">

# ‏🔒 SezarMeet — سامانه وبینار رمزنگاری‌شده سرتاسری (‏v2.3)‏

**یک پلتفرم وبینار فوق‌سبک، کم‌تاخیر و واقعی با رمزنگاری سرتاسری (‏Zero-Knowledge E2EE)‏ برای وب، ویندوز و لینوکس**  
پشتیبانی همزمان از **LiveKit SFU** و **سرور مستقل `coturn` داخل Docker (با TLS و DTLS)‏** — طراحی‌شده برای اجرای روان روی سرور **۲ هسته CPU و ۴ گیگابایت RAM** در کنار **Matrix Synapse، coturn اصلی، Element LiveKit و Nginx** بدون هیچ تداخلی.

<p>
  <a href="README.md"><strong>🇬🇧 English</strong></a> •
  <a href="README.fa.md"><strong>🇮🇷 فارسی (Persian)</strong></a> •
  <a href="MANUAL_SETUP_FA.md"><strong>📖 آموزش گام‌به‌گام دستی</strong></a>
</p>

<p>
  <a href="https://github.com/manx13884/SezarMeet/releases/latest">
    <img src="https://img.shields.io/badge/دانلود-نسخه_v2.3.0-14b8a6?style=for-the-badge&logo=github" alt="Download v2.3.0" />
  </a>
  <img src="https://img.shields.io/badge/E2EE-AES--256--GCM-0d9488?style=for-the-badge" alt="AES-256-GCM" />
  <img src="https://img.shields.io/badge/ظرفیت-حداکثر_۴_نفر-334155?style=for-the-badge" alt="Max 4 Users" />
  <img src="https://img.shields.io/badge/استقرار-Docker_Compose-2496ed?style=for-the-badge&logo=docker&logoColor=white" alt="Docker" />
  <img src="https://img.shields.io/badge/دسکتاپ-Windows_%7C_Linux-475569?style=for-the-badge" alt="Windows and Linux" />
</p>

</div>

<div dir="rtl">

---

## ✨ فهرست مطالب
1. [🎯 معرفی سریع پروژه](#-معرفی-سریع-پروژه)
2. [🏗️ معماری و نحوه عبور ترافیک](#️-معماری-و-نحوه-عبور-ترافیک)
3. [🛡️ امنیت و رمزنگاری سرتاسری (‏E2EE)‏](#️-امنیت-و-رمزنگاری-سرتاسری-e2ee)
4. [🔌 نقشه پورت‌های کاملاً ایزوله (بدون تداخل)](#-نقشه-پورت‌های-کاملاً-ایزوله-بدون-تداخل)
5. [⚙️ امکانات کلیدی نسخه ۲.۳](#️-امکانات-کلیدی-نسخه-۲۳)
6. [🚀 راه‌اندازی از صفر تا صد](#-راه‌اندازی-از-صفر-تا-صد)
7. [🔄 خاموش / روشن کردن مستقل هر موتور و نسخه وب](#-خاموش--روشن-کردن-مستقل-هر-موتور-و-نسخه-وب)
8. [🌐 فرق حالت‌های اتصال (‏Auto / UDP / TCP / TLS / DTLS)‏](#-فرق-حالت‌های-اتصال-auto--udp--tcp--tls--dtls)
9. [👤 مدیریت کاربران، کد تأیید سرور و لینک دعوت](#-مدیریت-کاربران-کد-تأیید-سرور-و-لینک-دعوت)
10. [💻 دانلود اپلیکیشن دسکتاپ (ویندوز و لینوکس)](#-دانلود-اپلیکیشن-دسکتاپ-ویندوز-و-لینوکس)
11. [🧪 تست خودکار رمزنگاری E2EE](#-تست-خودکار-رمزنگاری-e2ee)
12. [🧰 آپدیت، بکاپ و عیب‌یابی سریع](#-آپدیت-بکاپ-و-عیب‌یابی-سریع)
13. [🧹 حذف کامل بدون آسیب به سرویس‌های قبلی](#-حذف-کامل-بدون-آسیب-به-سرویس‌های-قبلی)

---

## 🎯 معرفی سریع پروژه

‏**SezarMeet** یک محیط وبینار اختصاصی، سریع و بدون امکانات اضافی برای تیم‌های کوچک (**حداکثر ۴ نفر همزمان**)‏ است. کل سامانه فقط از **۳ کانتینر سبک Docker** تشکیل می‌شود که دو موتور تماس آن را می‌توانید مستقل خاموش یا روشن کنید تا RAM و پورت‌های سرور آزاد بمانند:

- **🧠 `webinar-lk-web`** — سرور API و مدیریت کاربران (‏Node.js 22)‏، رابط وب اختیاری و سیگنالینگ WebSocket برای موتور TURN Mesh (سقف رم: `192m`‏).
- **⚡ `webinar-lk-sfu`** — موتور **LiveKit SFU** برای تماس فوق‌سریع و کم‌تاخیر با رمزنگاری فریم‌به‌فریم `AES-256-GCM` (سقف رم: `512m`‏).
- **🔁 `webinar-turn`** — کانتینر مستقل `coturn/coturn:4.6.3` روی پورت‌های غیرپیش‌فرض با پشتیبانی **TLS + DTLS** (سقف رم: `256m`‏) — هم به‌عنوان موتور تماس دوم (‏**TURN/TURNS Mesh** برای ۱ به ۱ تا ۴ نفر) و هم به‌عنوان Relay کمکی برای LiveKit.

---

## 🏗️ معماری و نحوه عبور ترافیک

فقط **وب، API و سیگنالینگ** از پشت **Nginx (پورت ۴۴۳)** رد می‌شوند. مدیای زنده (صدا، تصویر و اشتراک صفحه) **مستقیم** به پورت‌های ایزوله متصل می‌شود تا تأخیر (‏Latency)‏ در کمترین حالت بماند و UDP بدون مانع کار کند.

</div>

<div dir="ltr">

```mermaid
flowchart LR
    C["💻 کلاینت وب / ویندوز / لینوکس\n(کلید E2EE خودکار ۲۵۶ بیتی)"]

    subgraph VPS["🖥️ سرور اشتراکی (2 vCPU / 4 GB RAM)"]
        N["🌐 Nginx (پورت 443)\nفایل vhost مستقل"]
        W["🧠 webinar-lk-web\n127.0.0.1:18440"]
        LK["⚡ webinar-lk-sfu\n127.0.0.1:18880"]
        T["🔁 webinar-turn (coturn)\n18900 / 18901 TLS+DTLS"]
        EX["🟣 سرویس‌های قبلی شما\nSynapse • coturn اصلی • Element\n(کاملاً دست‌نخورده)"]
    end

    C -- "HTTPS / API و رابط وب" --> N
    C -- "WSS /rtc (سیگنالینگ LiveKit)" --> N
    C -- "WSS /turn-rtc (سیگنالینگ TURN Mesh)" --> N
    N -- "/" --> W
    N -- "/turn-rtc" --> W
    N -- "/rtc (/twirp خصوصی می‌ماند)" --> LK
    C <-- "UDP 18882 / TCP 18881\n(مدیای LiveKit)" --> LK
    C <-- "TURN 18900 / TURNS 18901\nRelay 18910–18940/udp" --> T
```

</div>

<div dir="rtl">

---

## 🛡️ امنیت و رمزنگاری سرتاسری (‏E2EE)‏

| لایه | موتور LiveKit SFU | موتور TURN / TURNS Mesh |
| :--- | :--- | :--- |
| **صدا، تصویر و اشتراک صفحه** | رمزنگاری فریم‌به‌فریم `AES-256-GCM` در Worker مرورگر/دسکتاپ | ‏**DTLS-SRTP** همتا‌به‌همتا (‏`coturn` فقط بسته‌های رمزنگاری‌شده را رله می‌کند) |
| **چت اتاق، وایت‌برد، دست‌بالا و واکنش** | رمزنگاری `AES-256-GCM` داخل DataChannel | رمزنگاری **PBKDF2-SHA256 (‏100k)‏ + AES-256-GCM** داخل DataChannel |
| **پیام‌رسان سبک (کاربران ثبت‌شده)** | ‏**ECDH P-256 + HKDF-SHA256 + AES-256-GCM** (کلید غیرقابل استخراج) | **ECDH P-256 + HKDF-SHA256 + AES-256-GCM** |
| **آگاهی سرور از کلید اتاق** | **صفر مطلق** (‏`#k=` هرگز به سرور نمی‌رود و ارسال کلید خطای `400` می‌گیرد) | **صفر مطلق** (‏`#k=` هرگز به سرور نمی‌رود و ارسال کلید خطای `400` می‌گیرد) |
| **تأیید اصالت (ضد MITM)‏** | نمایش **Safety Code** (‏SHA-256)‏ داخل اتاق | نمایش **Safety Code** (‏SHA-256)‏ داخل اتاق |

**سخت‌سازی‌های اضافه:**
- هدرهای امنیتی سخت‌گیرانه (‏`CSP`‏، `X-Frame-Options: DENY`‏، `no-referrer`‏، `COOP/CORP`‏، `Cache-Control: no-store` روی `/api/*`‏).
- بدون وابستگی به CDN خارجی (تمام کتابخانه‌ها به‌صورت محلی سرو می‌شوند).
- اپلیکیشن دسکتاپ روی مبدأ امن `app://sezarmeet` با `sandbox: true`‏، `contextIsolation: true` و `nodeIntegration: false` اجرا می‌شود و **نیازی به بازکردن CORS روی سرور نیست**.

---

## 🔌 نقشه پورت‌های کاملاً ایزوله (بدون تداخل)

| سرویس | پورت / بازه | پروتکل | وضعیت دسترسی |
| :--- | :--- | :--- | :--- |
| رابط وب، API و `/turn-rtc` (‏`webinar-lk-web`‏) | `127.0.0.1:18440` | TCP | فقط لوکال (پشت Nginx `443`‏) |
| سیگنالینگ LiveKit (‏`webinar-lk-sfu`‏) | `127.0.0.1:18880` | TCP | فقط لوکال (فقط مسیر `/rtc` پشت Nginx؛ `/twirp` بسته است) |
| مدیای LiveKit (‏fallback)‏ | `18881` | TCP | فایروال (فقط در صورت روشن بودن LiveKit)‏ |
| مدیای اصلی LiveKit (‏**UDP Mux**)‏ | `18882` | UDP | فایروال (فقط در صورت روشن بودن LiveKit)‏ |
| ‏`coturn` داکری STUN/TURN (‏`webinar-turn`‏) | `18900` | UDP + TCP | فایروال (فقط در صورت روشن بودن TURN)‏ |
| ‏`coturn` داکری **TURNS (‏TLS + DTLS)‏** | `18901` | TCP + UDP | فایروال (فقط با گواهی SSL در `coturn/certs/`‏) |
| بازه Relay در `coturn` داکری | `18910–18940` | UDP | فایروال (فقط ۳۱ پورت) |

✅ **هیچ تداخلی با سرویس‌های قبلی شما ندارد:** Nginx (‏`80/443`‏)، Matrix Synapse (‏`8008/8448/8090/9000`‏)، `coturn` اصلی (‏`3478/5349/49152–65535`‏)، Element LiveKit (‏`7880–7882/50000–60000`‏) و پورت‌های موقت لینوکس (‏`32768–60999`‏).

---

## ⚙️ امکانات کلیدی نسخه ۲.۳

- 🔁 **پشتیبانی دو موتوره:** انتخاب بین **LiveKit SFU** و **TURN / TURNS Mesh** در لابی؛ اگر سرور یکی را خاموش کند، کلاینت خودکار گزینه‌اش را غیرفعال می‌کند.
- 🌐 **روشن / خاموش کردن نسخه وب:** با `WEB_CLIENT_ENABLED=false` رابط مرورگر بسته می‌شود (‏`403`‏) و فقط کلاینت‌های نصبی ویندوز/لینوکس کار می‌کنند.
- 🔐 **احراز هویت دوحالته (‏`AUTH_MODE=both|registered|guest`‏):**
  - **کاربران ثبت‌شده:** آدرس سرور ← **کد تأیید سرور (‏Pairing Code)‏** ← نام کاربری/رمز عبور تعریف‌شده توسط ادمین ← امکان تغییر رمز عبور (باطل‌کردن نشست‌های قبلی).
  - **مهمان:** ورود صرفاً با لینک دعوت زمان‌دار و دارای سقف استفاده (‏`?room=...&invite=...#k=...`‏) یا رمز عبور اتاق.
- 🖥️ **اشتراک صفحه، تک‌پنجره و صدای مستقل دسکتاپ:**
  - انتخاب تصویر بندانگشتی یک پنجره یا کل صفحه در دسکتاپ.
  - دکمه اختصاصی **`Audio`** برای ارسال **صدای دسکتاپ بدون ویدیو** (پشتیبانی بومی loopback در ویندوز) یا همزمان با صفحه + اسلایدر کنترل ولوم.
- 💬 **پیام‌رسان سبک E2EE:** ویژه کاربران ثبت‌شده (سرور فقط متن رمزنگاری‌شده ذخیره می‌کند).
- ♟️ **میز شطرنج دونفره رمزنگاری‌شده (‏E2EE)‏:** پیاده‌سازی‌شده روی کتابخانه استاندارد `chess.js` بدون هیچ CDN خارجی؛ مهره‌های برداری Staunton‏، ۳ تم صفحه (`Slate`‏، `Wood`‏، `Emerald`)‏، حرکت با کلیک و Drag-and-Drop‏، نمایش خانه‌های مجاز و کیش، ارتقای پیاده، ساعت شطرنج (`∞`‏، `3+2`‏، `5+0`‏، `10+0`)‏، مهره‌های زده‌شده و برتری متریال، تاریخچه حرکات SAN‏، پیشنهاد مساوی/تسلیم/بازی مجدد با جابه‌جایی رنگ، افکت صوتی سبک و تماشای زنده برای ۲ عضو دیگر — همگی روی کانال داده رمزنگاری‌شده (‏LiveKit و TURN Mesh)‏.
- 🔑 **تولید خودکار کلید ۲۵۶ بیتی** + **ابزارهای کاربردی وبینار:** دست‌بالا، واکنش سریع، پین گوینده، لیست اعضا، **Mute All**‏، قفل اتاق، Push-to-Talk (نگه‌داشتن `Space` هنگام میوت)، تایمر جلسه و وایت‌برد برداری سبک.

---

## 🚀 راه‌اندازی از صفر تا صد

> 💡 اگر می‌خواهید بدون اسکریپت اتوماسیون و کاملاً دستی نصب کنید، راهنمای خط‌به‌خط **[MANUAL_SETUP_FA.md](MANUAL_SETUP_FA.md)** را ببینید.

### پیش‌نیازها
- سرور Ubuntu / Debian (حداقل ۲ هسته CPU و ۴ گیگ رم)
- ‏Docker و Docker Compose v2 نصب باشد
- ‏Nginx فعال باشد و یک رکورد DNS نوع `A` (مثلاً `webinar.example.com`‏) به IP سرور اشاره کند

### گام ۱ — دانلود پروژه روی سرور

</div>

<div dir="ltr">

```bash
sudo git clone https://github.com/manx13884/SezarMeet.git /opt/livekit-webinar
cd /opt/livekit-webinar
```

</div>

<div dir="rtl">

### گام ۲ — ساخت فایل‌های تنظیمات و بررسی تداخل پورت‌ها

</div>

<div dir="ltr">

```bash
chmod +x setup.sh coturn/entrypoint.sh

# نصب استاندارد (هر دو موتور + وب و دسکتاپ):
./setup.sh --domain webinar.example.com

# مثال: فقط کلاینت دسکتاپ + فقط کاربران ثبت‌شده + IP صریح سرور:
./setup.sh --domain webinar.example.com \
  --node-ip YOUR_SERVER_IP \
  --auth-mode registered \
  --web-client false
```

</div>

<div dir="rtl">

### گام ۳ — فعال‌سازی TLS و DTLS برای `coturn` داکری (اختیاری ولی پیشنهادی)

</div>

<div dir="ltr">

```bash
sudo cp /etc/letsencrypt/live/webinar.example.com/fullchain.pem coturn/certs/fullchain.pem
sudo cp /etc/letsencrypt/live/webinar.example.com/privkey.pem coturn/certs/privkey.pem
sudo chmod 644 coturn/certs/fullchain.pem coturn/certs/privkey.pem
```

</div>

<div dir="rtl">

### گام ۴ — باز کردن پورت‌های فایروال (فقط برای موتورهای فعال)

</div>

<div dir="ltr">

```bash
# Commands
# اگر LiveKit فعال است:
sudo ufw allow 18881/tcp comment "webinar-livekit-tcp"
sudo ufw allow 18882/udp comment "webinar-livekit-udp"

# اگر coturn داکری فعال است:
sudo ufw allow 18900/tcp comment "webinar-turn-tcp"
sudo ufw allow 18900/udp comment "webinar-turn-udp"
sudo ufw allow 18901/tcp comment "webinar-turns-tls"
sudo ufw allow 18901/udp comment "webinar-turns-dtls"
sudo ufw allow 18910:18940/udp comment "webinar-turn-relay"
```

</div>

<div dir="rtl">

*(اگر پنل VPS فایروال ابری جداگانه دارد، همین قوانین را آنجا هم باز کنید.)*

### گام ۵ — نصب کانفیگ مستقل Nginx و دریافت SSL

</div>

<div dir="ltr">

```bash
sudo cp nginx/livekit-webinar.conf /etc/nginx/sites-available/livekit-webinar.conf
sudo ln -sf /etc/nginx/sites-available/livekit-webinar.conf /etc/nginx/sites-enabled/livekit-webinar.conf
sudo nginx -t && sudo systemctl reload nginx

# با Certbot:
sudo certbot --nginx -d webinar.example.com
```

</div>

<div dir="rtl">

*(اگر فایل سرت دستی دارید، در بلوک `listen 443 ssl;` مسیر `ssl_certificate` و `ssl_certificate_key` را قرار دهید.)*

### گام ۶ — اجرای استک با Docker Compose

</div>

<div dir="ltr">

```bash
docker compose up -d --build
docker compose ps
docker stats --no-stream
```

</div>

<div dir="rtl">

### گام ۷ — تست سلامت

</div>

<div dir="ltr">

```bash
curl -sf https://webinar.example.com/api/health
sudo ss -tulnp | grep -E ':(18440|18880|18881|18882|18900|18901)\b'
```

</div>

<div dir="rtl">

---

## 🔄 خاموش / روشن کردن مستقل هر موتور و نسخه وب

مقادیر زیر را در فایل `.env` تنظیم کنید و سپس `docker compose up -d --build --remove-orphans` را بزنید:

| سناریو | تنظیمات `.env` |
| :--- | :--- |
| **هر دو موتور فعال** (پیش‌فرض) | `COMPOSE_PROFILES=livekit,turn` · `LIVEKIT_ENABLED=true` · `TURN_ENABLED=true` · `DEFAULT_CALL_ENGINE=livekit` |
| **فقط LiveKit** (‏`coturn` متوقف می‌شود) | `COMPOSE_PROFILES=livekit` · `LIVEKIT_ENABLED=true` · `TURN_ENABLED=false` |
| **فقط TURN/TURNS** (‏LiveKit متوقف می‌شود) | `COMPOSE_PROFILES=turn` · `LIVEKIT_ENABLED=false` · `TURN_ENABLED=true` · `DEFAULT_CALL_ENGINE=turn` |
| **خاموش کردن نسخه وب (فقط دسکتاپ)** | `WEB_CLIENT_ENABLED=false` |

---

## 🌐 فرق حالت‌های اتصال (‏`auto` / `tcp` / `tls`‏)

| حالت | پروتکل و پورت | کاربرد | توضیح |
| :--- | :--- | :--- | :--- |
| ‏**`auto`** *(پیش‌فرض)* | ‏**UDP مستقیم (‏`18882`‏)** و fallback خودکار | شبکه‌های عادی | سریع‌ترین حالت و کمترین تأخیر |
| **`tcp`** | ‏**ICE/TCP (‏`18881`‏)** یا **TURN TCP (‏`18900`‏)** | وقتی UDP بسته است | پایدارتر، با تأخیر کمی بیشتر |
| **`tls`** | ‏**TLS / DTLS** (‏`18901` یا `443` خارجی) | فایروال‌های سخت‌گیر | بسته‌ها رمزنگاری می‌شوند (روی TCP/443 شبیه HTTPS دیده می‌شود) |

- مقدار پیش‌فرض سرور در `.env` با `DEFAULT_TRANSPORT_MODE` و `FORCE_TRANSPORT_MODE` تعیین می‌شود.
- کاربر هر زمان می‌تواند از بخش **Settings ‏← Connection / Transport mode** حالت دلخواه را دستی تغییر دهد.

---

## 👤 مدیریت کاربران، کد تأیید سرور و لینک دعوت

</div>

<div dir="ltr">

```bash
# Commands
# نمایش یا تغییر کد تأیید سرور (Pairing Code)
docker exec -it webinar-lk-web node scripts/admin.js show-pairing-code
docker exec -it webinar-lk-web node scripts/admin.js rotate-pairing-code

# ساخت، مشاهده، ریست رمز و حذف کاربر
docker exec -it webinar-lk-web node scripts/admin.js add-user alice 'StrongPass123!' "Alice" admin
docker exec -it webinar-lk-web node scripts/admin.js add-user bob 'StrongPass456!' "Bob" user
docker exec -it webinar-lk-web node scripts/admin.js list-users
docker exec -it webinar-lk-web node scripts/admin.js reset-password bob 'NewPass789!'
docker exec -it webinar-lk-web node scripts/admin.js delete-user bob

# ساخت، مشاهده و لغو لینک دعوت مهمان (مثلاً ۲۴ ساعت اعتبار و ۴ بار استفاده)
docker exec -it webinar-lk-web node scripts/admin.js create-invite team-room guest 24 4
docker exec -it webinar-lk-web node scripts/admin.js list-invites
docker exec -it webinar-lk-web node scripts/admin.js revoke-invite <INVITE_ID>
```

</div>

<div dir="rtl">

---

## 💻 دانلود اپلیکیشن دسکتاپ (ویندوز و لینوکس)

فایل‌های آماده نصب به‌صورت خودکار توسط GitHub Actions بیلد و در **[بخش Releases](https://github.com/manx13884/SezarMeet/releases/latest)** منتشر می‌شوند:

| سیستم‌عامل | فایل | توضیح |
| :--- | :--- | :--- |
| 🪟 **ویندوز (نصاب)** | `SezarMeet-2.3.0-x64-Setup.exe` | نصاب کامل با شورتکات دسکتاپ و منوی استارت |
| 🪟 **ویندوز (پرتابل)** | `SezarMeet-2.3.0-x64-Portable.exe` | تک‌فایل بدون نیاز به نصب |
| 🐧 **لینوکس (‏AppImage)‏** | `SezarMeet-2.3.0-x86_64.AppImage` | اجرای مستقیم با `chmod +x` |
| 🐧 **لینوکس (‏Debian/Ubuntu)‏** | `SezarMeet-2.3.0-amd64.deb` | نصب با `sudo apt install ./SezarMeet-2.3.0-amd64.deb` |
| 🔍 **چک‌سام** | `SHA256SUMS.txt` | بررسی سلامت فایل‌ها |

**میانبرهای سریع دسکتاپ:** `Ctrl+Shift+M` (میوت میکروفون) ‏· `Ctrl+Shift+V` (قطع/وصل دوربین) · نگه‌داشتن `Space` (‏Push-to-Talk هنگام میوت).

---

## 🧪 تست خودکار رمزنگاری E2EE

</div>

<div dir="ltr">

```bash
python3 tests/verify-e2ee.py
```

</div>

<div dir="rtl">

این تست با یک `livekit-server` واقعی و ۳ مرورگر Chrome واقعی ثابت می‌کند:
- هیچ متن ساده‌ای از چت یا وایت‌برد روی شبکه ارسال نمی‌شود.
- کاربر مجاز (‏Bob)‏ صدا، تصویر، چت و وایت‌برد را با صفر خطا دیکریپت می‌کند.
- کاربر غیرمجاز (‏Eve با کلید اشتباه) **۰ فریم ویدیو**، **۰ پیکسل وایت‌برد** و **۰ پیام چت** می‌بیند و هشدار عدم تطابق کلید فعال می‌شود.

---

## 🧰 آپدیت، بکاپ و عیب‌یابی سریع

</div>

<div dir="ltr">

```bash
# Commands
# آپدیت کانتینرها (بدون پاک‌شدن .env و کاربران)
cd /opt/livekit-webinar
git pull
docker compose pull livekit coturn
docker compose up -d --build --remove-orphans

# بکاپ از فایل‌های تنظیمات
tar -czf ~/webinar-backup-$(date +%F).tar.gz \
  /opt/livekit-webinar/.env \
  /opt/livekit-webinar/livekit/livekit.yaml \
  /etc/nginx/sites-available/livekit-webinar.conf
chmod 600 ~/webinar-backup-*.tar.gz
```

</div>

<div dir="rtl">

| مشکل | علت احتمالی | راه‌حل |
| :--- | :--- | :--- |
| **`502 Bad Gateway`** | کانتینر بالا نیامده یا پورت اشتباه است | بررسی با `docker compose ps` و `docker compose logs` |
| ‏**`TCP Direct` به‌جای `UDP Direct`** | پورت `18882/udp` بسته است | بازکردن `18882/udp` در `ufw` و فایروال پنل VPS |
| ‏**`coturn` بدون TLS/DTLS بالا می‌آید** | فایل گواهی در `coturn/certs/` نیست | کپی `fullchain.pem` و `privkey.pem` با `chmod 644` و ری‌استارت |
| **`403 Web client is disabled`** | ‏`WEB_CLIENT_ENABLED=false` است | با کلاینت دسکتاپ وصل شوید یا مقدار را `true` کنید |
| **هشدار عدم تطابق کلید E2EE** | کلید `#k=` متفاوت بوده | دقیقاً با همان لینک دعوت وارد شوید و Safety Code را مقایسه کنید |

---

## 🧹 حذف کامل بدون آسیب به سرویس‌های قبلی

</div>

<div dir="ltr">

```bash
cd /opt/livekit-webinar
docker compose --profile livekit --profile turn down -v --rmi local
sudo rm -f /etc/nginx/sites-enabled/livekit-webinar.conf /etc/nginx/sites-available/livekit-webinar.conf
sudo nginx -t && sudo systemctl reload nginx
sudo ufw delete allow 18881/tcp
sudo ufw delete allow 18882/udp
sudo ufw delete allow 18900/tcp
sudo ufw delete allow 18900/udp
sudo ufw delete allow 18901/tcp
sudo ufw delete allow 18901/udp
sudo ufw delete allow 18910:18940/udp
```

</div>

<div dir="rtl">

</div>
