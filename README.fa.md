<div align="center" dir="rtl">

# ‏🔒 SezarMeet — سامانه وبینار رمزنگاری‌شده سرتاسری (‏v4.1)‏

**یک پلتفرم وبینار فوق‌سبک، کم‌تاخیر و واقعی با رمزنگاری سرتاسری (‏Zero-Knowledge E2EE)‏ برای وب، دسکتاپ Electron و نسخه‌ی بومی Rust + Flutter (ویندوز و لینوکس)**  
پشتیبانی همزمان از **LiveKit SFU**، **سرور مستقل `coturn` داخل Docker (با TLS)‏** و **تماس اختیاری P2P یک‌به‌یک** — طراحی‌شده برای اجرای روان روی سرور **۲ هسته CPU و ۴ گیگابایت RAM** در کنار **Matrix Synapse، coturn اصلی، Element LiveKit و Nginx** بدون هیچ تداخلی.

<p>
  <a href="README.md"><strong>🇬🇧 English</strong></a> •
  <a href="README.fa.md"><strong>🇮🇷 فارسی (Persian)</strong></a> •
  <a href="MANUAL_SETUP_FA.md"><strong>📖 آموزش گام‌به‌گام دستی</strong></a> •
  <a href="native/flutter_app/README.md"><strong>🦀 نسخه بومی (Rust + Flutter)</strong></a>
</p>

<p>
  <a href="https://github.com/manx13884/SezarMeet/releases/latest">
    <img src="https://img.shields.io/badge/دانلود-نسخه_v4.1.0-14b8a6?style=for-the-badge&logo=github" alt="Download v4.1.0" />
  </a>
  <img src="https://img.shields.io/badge/E2EE-AES--128_%2F_256--GCM-0d9488?style=for-the-badge" alt="AES-128/256-GCM" />
  <img src="https://img.shields.io/badge/ظرفیت-حداکثر_۱۰_نفر-334155?style=for-the-badge" alt="Max 10 Users" />
  <img src="https://img.shields.io/badge/کلاینت‌ها-Web_%7C_Electron_%7C_Rust%2BFlutter-2496ed?style=for-the-badge" alt="Clients" />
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
5. [⚙️ امکانات کلیدی نسخه ۴.۱](#️-امکانات-کلیدی-نسخه-۴۱)
6. [🚀 راه‌اندازی از صفر تا صد](#-راه‌اندازی-از-صفر-تا-صد)
7. [🔄 خاموش / روشن کردن مستقل هر موتور و نسخه وب](#-خاموش--روشن-کردن-مستقل-هر-موتور-و-نسخه-وب)
8. [🌐 فرق حالت‌های اتصال (‏Auto / UDP / TCP / TURNS TLS)‏](#-فرق-حالت‌های-اتصال-auto--udp--tcp--turns-tls)
9. [👤 ویزارد راه‌اندازی ادمین، مدیریت کاربران و لینک دعوت](#-ویزارد-راه‌اندازی-ادمین-مدیریت-کاربران-و-لینک-دعوت)
10. [💻 دانلود اپلیکیشن‌ها (‏Electron و Rust + Flutter)‏](#-دانلود-اپلیکیشن‌ها-electron-و-rust--flutter)
11. [🧪 تست خودکار رمزنگاری E2EE](#-تست-خودکار-رمزنگاری-e2ee)
12. [🧰 آپدیت، بکاپ و عیب‌یابی سریع](#-آپدیت-بکاپ-و-عیب‌یابی-سریع)
13. [🧹 حذف کامل بدون آسیب به سرویس‌های قبلی](#-حذف-کامل-بدون-آسیب-به-سرویس‌های-قبلی)

---

## 🎯 معرفی سریع پروژه

‏**SezarMeet** یک محیط وبینار اختصاصی، سریع و بدون امکانات اضافی برای تیم‌های کوچک (**حداکثر ۱۰ نفر همزمان**)‏ است که در **سه کلاینت وب، Electron و بومی Rust + Flutter** با ظاهر دقیقاً **۱ به ۱** ارائه می‌شود. کل سرور فقط از **۳ کانتینر سبک Docker** تشکیل شده که دو موتور تماس آن را می‌توانید مستقل خاموش یا روشن کنید تا RAM و پورت‌های سرور آزاد بمانند:

- **🧠 `webinar-lk-web`** — سرور API و ذخیره‌ساز کاربران با **Hot-Reload** خودکار (‏Node.js 22)‏، پنل گرافیکی ادمین، سیگنالینگ WebSocket حضور آنلاین و زنگ خوردن تماس (`/events`)، سیگنالینگ TURN Mesh (`/turn-rtc`)، آواتار کاربران (حداکثر `4MB`‏) و رابط وب اختیاری (سقف رم: `192m`‏).
- **⚡ `webinar-lk-sfu`** — موتور **LiveKit SFU** برای تماس فوق‌سریع و کم‌تاخیر با رمزنگاری فریم‌به‌فریم **`AES-128-GCM` / `AES-256-GCM`** (سقف رم: `512m`‏).
- **🔁 `webinar-turn`** — کانتینر مستقل `coturn` روی پورت‌های غیرپیش‌فرض با پشتیبانی **TLS** (سقف رم: `384m`‏) — هم به‌عنوان موتور تماس دوم (**TURN/TURNS Mesh** تا ۳ نفر با ارتقای خودکار به LiveKit در ۴+ نفر) و هم به‌عنوان Relay کمکی.

---

## 🏗️ معماری و نحوه عبور ترافیک

فقط **وب، API و سیگنالینگ** از پشت **Nginx (پورت ۴۴۳)** رد می‌شوند. مدیای زنده (صدا، تصویر و اشتراک صفحه) **مستقیم** به پورت‌های ایزوله متصل می‌شود تا تأخیر (‏Latency)‏ در کمترین حالت بماند و UDP بدون مانع کار کند.

</div>

<div dir="ltr">

```mermaid
flowchart LR
    C["💻 Web / Windows / Linux Client\n(Auto ECDH Key Wrapping + AES-256-GCM)"]

    subgraph VPS["🖥️ Shared VPS (2 vCPU / 4 GB RAM)"]
        N["🌐 Nginx (Port 443)\nIsolated vhost"]
        W["🧠 webinar-lk-web\n127.0.0.1:18440"]
        LK["⚡ webinar-lk-sfu\n127.0.0.1:18880"]
        T["🔁 webinar-turn (coturn)\n18900 / 18901 TLS"]
        EX["🟣 Existing Services\nSynapse • Host coturn • Element\n(100% untouched)"]
    end

    C -- "HTTPS / API & Web UI" --> N
    C -- "WSS /events (Presence & Ringing)" --> N
    C -- "WSS /rtc (LiveKit Signaling)" --> N
    C -- "WSS /turn-rtc (TURN Mesh Signaling)" --> N
    N -- "/" --> W
    N -- "/events" --> W
    N -- "/turn-rtc" --> W
    N -- "/rtc (/twirp stays private)" --> LK
    C <-- "UDP 18882 / TCP 18881\n(LiveKit Media)" --> LK
    C <-- "TURN 18900 / TURNS 18901\nRelay 18910–18999/udp" --> T
```

</div>

<div dir="rtl">

---

## 🛡️ امنیت و رمزنگاری سرتاسری (‏E2EE)‏

| لایه | موتور LiveKit SFU | موتور TURN / TURNS Mesh |
| :--- | :--- | :--- |
| **صدا، تصویر و اشتراک صفحه** | رمزنگاری فریم‌به‌فریم `AES-256-GCM` در Worker مرورگر/دسکتاپ | ‏**DTLS-SRTP** همتا‌به‌همتا (‏`coturn` فقط بسته‌های رمزنگاری‌شده را رله می‌کند) |
| **چت اتاق، وایت‌برد، شطرنج، دست‌بالا و واکنش** | رمزنگاری `AES-256-GCM` داخل DataChannel | رمزنگاری **PBKDF2-SHA256 (‏100k)‏ + AES-256-GCM** داخل DataChannel |
| **تبادل خودکار کلید اتاق (تماس ۱‌به‌۱ و گروهی)** | ‏**ECDH P-256 + HKDF-SHA256 + AES-256-GCM** (کلید غیرقابل استخراج) | ‏**ECDH P-256 + HKDF-SHA256 + AES-256-GCM** |
| **پیام‌رسان سبک (کاربران ثبت‌شده)** | ‏**ECDH P-256 + HKDF-SHA256 + AES-256-GCM** | ‏**ECDH P-256 + HKDF-SHA256 + AES-256-GCM** |
| **آگاهی سرور از کلید اتاق** | **صفر مطلق** (فقط `#k=` یا پاکت رمزنگاری‌شده؛ کلید ساده با `400` رد می‌شود) | **صفر مطلق** (فقط `#k=` یا پاکت رمزنگاری‌شده؛ کلید ساده با `400` رد می‌شود) |
| **تأیید اصالت (ضد MITM)‏** | نمایش **Safety Code** (‏SHA-256)‏ داخل اتاق | نمایش **Safety Code** (‏SHA-256)‏ داخل اتاق |

**سخت‌سازی‌های اضافه:**
- هدرهای امنیتی سخت‌گیرانه (‏`CSP`‏، `X-Frame-Options: DENY`‏، `no-referrer`‏، `COOP/CORP`‏، `Cache-Control: no-store` روی `/api/*`‏).
- بدون وابستگی به CDN خارجی (تمام کتابخانه‌ها به‌صورت محلی سرو می‌شوند).
- اپلیکیشن دسکتاپ روی مبدأ امن `app://sezarmeet` با `sandbox: true`‏، `contextIsolation: true` و `nodeIntegration: false` اجرا می‌شود و **نیازی به بازکردن CORS روی سرور نیست**.

---

## 🔌 نقشه پورت‌های کاملاً ایزوله (بدون تداخل)

| سرویس | پورت / بازه | پروتکل | وضعیت دسترسی |
| :--- | :--- | :--- | :--- |
| رابط وب، API‏، `/events` و `/turn-rtc` (‏`webinar-lk-web`‏) | `127.0.0.1:18440` | TCP | فقط لوکال (پشت Nginx `443`‏) |
| سیگنالینگ LiveKit (‏`webinar-lk-sfu`‏) | `127.0.0.1:18880` | TCP | فقط لوکال (فقط مسیر `/rtc` پشت Nginx؛ `/twirp` بسته است) |
| مدیای LiveKit (‏fallback)‏ | `18881` | TCP | فایروال (فقط در صورت روشن بودن LiveKit)‏ |
| مدیای اصلی LiveKit (‏**UDP Mux**)‏ | `18882` | UDP | فایروال (فقط در صورت روشن بودن LiveKit)‏ |
| ‏`coturn` داکری STUN/TURN (‏`webinar-turn`‏) | `18900` | UDP + TCP | فایروال (فقط در صورت روشن بودن TURN)‏ |
| ‏`coturn` داکری **TURNS (‏TLS)‏** | `18901` | TCP (+ UDP) | فایروال (فقط با گواهی SSL در `coturn/certs/`‏) |
| بازه Relay در `coturn` داکری | `18910–18999` | UDP | فایروال (۹۰ پورت کاملاً ایزوله) |

✅ **هیچ تداخلی با سرویس‌های قبلی شما ندارد:** Nginx (‏`80/443`‏)، Matrix Synapse (‏`8008/8448/8090/9000`‏)، `coturn` اصلی (‏`3478/5349/49152–65535`‏)، Element LiveKit (‏`7880–7882/50000–60000`‏) و پورت‌های موقت لینوکس (‏`32768–60999`‏).

---

## ⚙️ امکانات کلیدی نسخه ۴.۱

- 🗂️ **هاب ۳بخشی (حداکثر ۱۰ نفر):** ‏`1) CONTACTS / DIRECT CALL`، ‏`2) GROUP CALL` (پروفایل‌های تماس گروهی آماده با زنگ همزمان) و `3) GROUP WEBINAR ROOMS` (اتاق‌های پایدار قابل پیوستن) با کنترل دسترسی ویرایش اعضا مخصوص سازنده (‏RBAC‏) و گزینه‌ی اختیاری `P2P 1:1`.
- 🦀 **دو کلاینت دسکتاپ با ظاهر دقیقاً ۱ به ۱:** انتخاب بین **Electron** (‏`desktop/`‏) و نسخه‌ی بومی **Rust + Flutter** (‏`native/flutter_app/`‏) با همان آیکون‌ها، تم‌های Dark/Light/System و پروتکل‌ها روی سرور مشترک — همراه با شناسایی واقعی میکروفون/دوربین/اسپیکر و Hot-Refresh (‏`winmm`/`setupapi`/DirectShow در ویندوز و `pactl`/ALSA/V4L2 در لینوکس)، پارسر لینک دعوت و رمز اتاق مهمان، افزودن حین تماس (`+ Add`) و Push-to-Talk با `Space`. *(وضعیت دقیق ویدیو و اسکرین‌شیر بومی در [`native/flutter_app/README.md`](native/flutter_app/README.md) درج شده است.)*
- 🔐 **رمزنگاری پویا (`AES-128-GCM` / `AES-256-GCM`) و تبادل خودکار کلید:** انتخاب الگوریتم از سمت سرور و همگام‌سازی خودکار بین تمام کلاینت‌ها؛ تبادل کلید اتاق با **ECDH P-256 + HKDF-SHA256 + AES-GCM** بدون نیاز به کپی دستی رمز.
- 🚀 **ویزارد ادمین، Hot-Reload و مدیریت کاربران:** ساخت اولین حساب ادمین به‌صورت گرافیکی، به‌روزرسانی آنی `state.json` بدون ری‌استارت، نقش‌های **`User` / `Host` / `Admin`**، ریست رمز و دکمه‌ی **`Copy`** برای کد راه‌اندازی.
- 🎨 **وایت‌بورد InkZero (‏`.inkz v3`‏):** بوم دولایه‌ی بدون ربیلد، ۳ جایگاه قلم، اشکال هندسی و خط‌چین، هایلایتر، لیزر محوشونده، بزرگنمایی و جابه‌جایی بدون پرش، انتخاب/حذف، پالت رنگ و نرم‌کنندگی، پشتیبانی از قلم نوری ویندوز (`stylus_history`)، میانبرهای فیزیکی فارسی/انگلیسی، چندصفحه‌ای با Undo/Redo/حذف همگام‌شده (`wb:*`)، یادداشت چسبان، نشانگر همکاران، تاییدیه اختصاصی پاک‌کردن و خروجی واقعی **PNG 3x** و **`.inkz v3`** روی دیسک.
- 🕰️ **۶ ساعت دیواری آنالوگ و شطرنج دونفره E2EE:** ۶ مدل ساعت قابل جابه‌جایی و تغییر اندازه (`SWP`/`TCK`/`S`/`×`) و شطرنج در ۳ تم (`Slate`/`Wood`/`Emerald`) با مختصات پرتضاد `1–8` و `a–h`.
- 🖥️ **اسکرین‌شیر دومرحله‌ای، Mirror Shield و چت RTL:** انتخاب کیفیت (`720p·15fps` / `1080p·30fps` / `1440p·60fps`)، پرده‌ی محافظ `Off`/`Blur`/`SezarMeet` همراه با دکمه‌ی **`Stop Sharing`**، چت فارسی/انگلیسی با فونت **Vazirmatn** و پیام‌های خصوصی رمزنگاری‌شده.
- 🔁 **دو موتوره با ارتقای خودکار:** استفاده از **TURN Mesh** تا ۳ نفر و ارتقای خودکار به **LiveKit SFU** از نفر چهارم به بالا، فیلتر کامل `ICE/TCP`، همگام‌سازی خودکار تداخل موتور و دکمه‌ی **`Switch Protocol`** در بنر خطای شبکه.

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
sudo ufw allow 18910:18999/udp comment "webinar-turn-relay"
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

> **در حال ارتقا از نسخه ۲.x هستید؟** حتماً بلاک جدید `location /events` را از فایل `nginx/livekit-webinar.conf.tpl` به `/etc/nginx/sites-available/livekit-webinar.conf` اضافه و Nginx را reload کنید تا وضعیت آنلاین و زنگ خوردن تماس یک‌به‌یک فعال شوند.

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
| ‏**`auto`** *(پیش‌فرض)* | ‏**UDP مستقیم (‏`18882`‏)** بدون تزریق relay و با یک استریم سبک | شبکه‌های عادی | سریع‌ترین حالت و کمترین تأخیر |
| **`tcp`** | ‏**ICE/TCP دوطرفه سخت‌گیرانه (‏`18881`‏)** (مسدودسازی کاندیدهای UDP محلی و راه‌دور) | وقتی UDP بسته است | پایدارتر و بدون دورزدن `prflx` |
| **`tls`** | ‏**TLS روی TCP** (‏`18901` یا `443` خارجی) | فایروال‌های سخت‌گیر | بسته‌ها رمزنگاری می‌شوند (روی TCP/443 شبیه HTTPS دیده می‌شود) |

- مقدار پیش‌فرض سرور در `.env` با `DEFAULT_TRANSPORT_MODE` و `FORCE_TRANSPORT_MODE` تعیین می‌شود.
- کاربر هر زمان می‌تواند از بخش **Settings ‏← Connection / Transport mode** حالت دلخواه را دستی تغییر دهد (مگر اینکه سرور با `FORCE_TRANSPORT_MODE=true` آن را اجباری کرده باشد).

> **نکته صادقانه درباره DTLS در برابر TCP/TLS:** مرورگرهای Chromium و Electron آدرس `turns:...?transport=udp` (‏DTLS‏) را نادیده گرفته و به‌صورت خاموش روی `turns:...?transport=tcp` (**TCP/TLS**) وصل می‌شوند. نسخه ۳.۰ آدرس‌های تکراری `?transport=udp` را حذف کرد تا allocationهای `coturn` نصف شوند (‏`≤12` به جای `24`‏) و وضعیت اتصال را صادقانه نمایش دهد.

---

## 👤 ویزارد راه‌اندازی ادمین، مدیریت کاربران و لینک دعوت

**روش پیشنهادی (نسخه ۳.۰ — بدون نیاز به CLI):**
1. کلاینت وب یا دسکتاپ را به سرور تازه (`0` کاربر) متصل کنید.
2. کد تأیید سرور را یک‌بار وارد کرده و **اولین حساب ادمین** را گرافیکی بسازید.
3. از دکمه **`Users`** داخل لابی، کاربران جدید بسازید، رمزشان را ریست یا حذف کنید. کاربران عادی فقط با **نام کاربری و رمز عبور** وارد می‌شوند!

**روش اختیاری با CLI** *(بدون نیاز به ری‌استارت کانتینر — `state.json` به‌صورت خودکار Hot-Reload می‌شود)*:

</div>

<div dir="ltr">

```bash
# Commands
# نمایش یا تغییر کد تأیید سرور (Pairing/Setup Code)
docker exec -it webinar-lk-web node scripts/admin.js show-pairing-code
docker exec -it webinar-lk-web node scripts/admin.js rotate-pairing-code

# ساخت، مشاهده، ریست رمز و حذف کاربر
# Syntax: add-user <username> <password> [admin|host|user] [displayName]
docker exec -it webinar-lk-web node scripts/admin.js add-user alice 'StrongPass123!' admin "Alice"
docker exec -it webinar-lk-web node scripts/admin.js add-user bob 'StrongPass456!' user "Bob"
docker exec -it webinar-lk-web node scripts/admin.js list-users
docker exec -it webinar-lk-web node scripts/admin.js reset-password bob 'NewPass789!'
docker exec -it webinar-lk-web node scripts/admin.js delete-user bob

# ساخت، مشاهده و لغو لینک دعوت مهمان (مثلاً ۲۴ ساعت اعتبار و ۴ بار استفاده)
# Syntax: create-invite <room> [ttlHours=24] [maxUses=4] [guest|host]
docker exec -it webinar-lk-web node scripts/admin.js create-invite team-room 24 4 guest
docker exec -it webinar-lk-web node scripts/admin.js list-invites
docker exec -it webinar-lk-web node scripts/admin.js revoke-invite <INVITE_ID>
```

</div>

<div dir="rtl">

---

## 💻 دانلود اپلیکیشن‌ها (‏Electron و Rust + Flutter)‏

فایل‌های آماده نصب برای **هر دو نسخه** به‌صورت خودکار توسط GitHub Actions بیلد و در **[بخش Releases](https://github.com/manx13884/SezarMeet/releases/latest)** منتشر می‌شوند:

| کلاینت | سیستم‌عامل | فایل | توضیح |
| :--- | :--- | :--- | :--- |
| **Electron** | 🪟 ویندوز (نصاب) | `SezarMeet-4.1.0-x64-Setup.exe` | نصاب کامل با شورتکات دسکتاپ و استارت |
| **Electron** | 🪟 ویندوز (پرتابل) | `SezarMeet-4.1.0-x64-Portable.exe` | تک‌فایل بدون نیاز به نصب |
| **Electron** | 🐧 لینوکس (‏AppImage)‏ | `SezarMeet-4.1.0-x86_64.AppImage` | اجرای مستقیم با `chmod +x` |
| **Electron** | 🐧 لینوکس (‏Debian/Ubuntu)‏ | `SezarMeet-4.1.0-amd64.deb` | نصب با `sudo apt install ./SezarMeet-4.1.0-amd64.deb` |
| **بومی (‏Rust + Flutter)‏** | 🪟 ویندوز (نصاب) | `SezarMeet-native-4.1.0-x64-Setup.exe` | نصاب Inno Setup با ثبت `sezarmeet://` |
| **بومی (‏Rust + Flutter)‏** | 🪟 ویندوز (پرتابل) | `SezarMeet-native-windows-x64.zip` | اکسترکت و اجرای `sezarmeet_app.exe` |
| **بومی (‏Rust + Flutter)‏** | 🐧 لینوکس (‏AppImage)‏ | `SezarMeet-native-4.1.0-x86_64.AppImage` | اجرای مستقیم با `chmod +x` |
| **بومی (‏Rust + Flutter)‏** | 🐧 لینوکس (‏Debian/Ubuntu)‏ | `SezarMeet-native-4.1.0-amd64.deb` | نصب با `sudo apt install ./SezarMeet-native-4.1.0-amd64.deb` |
| **بومی (‏Rust + Flutter)‏** | 🐧 لینوکس (‏Tarball)‏ | `SezarMeet-native-linux-x86_64.tar.gz` | اکسترکت و اجرای `./sezarmeet_app` |
| **راستی‌آزمایی** | 🔍 چک‌سام | `SHA256SUMS.txt` / `SHA256SUMS-native.txt` | بررسی سلامت فایل‌ها |

**میانبرهای سریع دسکتاپ:** `Ctrl+Shift+M` (میوت میکروفون) ‏· `Ctrl+Shift+V` (قطع/وصل دوربین) · نگه‌داشتن `Space` (‏Push-to-Talk هنگام میوت).
**وضعیت نسخه بومی (‏Rust + Flutter)‏:** ضبط و نمایش زنده دوربین و اشتراک صفحه (در هر دو موتور `LiveKit` و `TURN/P2P`‏)، آمار واقعی `get_stats()`‏، لوپ‌بک صدای دسکتاپ روی لینوکس (`parec`)‏، آیکون Tray با منو، نوتیفیکیشن دسکتاپ و بازشدن خودکار لینک‌های `sezarmeet://` پیاده‌سازی شده‌اند *(محدودیت‌های باقی‌مانده: ارسال PCM لوپ‌بک WASAPI روی ویندوز و میانبر سراسری خارج از فوکوس روی لینوکس هنوز پیاده‌سازی نشده‌اند؛ دوربین لینوکس نیازمند `ffmpeg` است)*.
**راهنمای بیلد از سورس:** [desktop/README.md](desktop/README.md) · [native/flutter_app/README.md](native/flutter_app/README.md)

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
| **تماس ورودی زنگ نمی‌خورد / نقطه آنلاین نیست** | بلاک `/events` در Nginx اضافه نشده | افزودن `location /events` از `nginx/livekit-webinar.conf.tpl` و reload کردن Nginx |
| ‏**`TCP Direct` به‌جای `UDP Direct`** | پورت `18882/udp` بسته است | بازکردن `18882/udp` در `ufw` و فایروال پنل VPS |
| ‏**`coturn` بدون TLS بالا می‌آید** | فایل گواهی در `coturn/certs/` نیست | کپی `fullchain.pem` و `privkey.pem` با `chmod 644` و ری‌استارت |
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
sudo ufw delete allow 18910:18999/udp
```

</div>

<div dir="rtl">

</div>
