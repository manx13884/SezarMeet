# سامانه وبینار اختصاصی LiveKit + رمزنگاری سراسری کامل (E2EE)

یک سامانه وبینار/جلسه تیمی **فوق‌العاده سبک، کم‌تاخیر و کاملاً ایزوله** بر پایه LiveKit، بهینه‌شده برای **حداکثر ۴ کاربر هم‌زمان** روی سرور مشترک **۲ هسته CPU و ۴ گیگابایت رم** در کنار **Matrix Synapse**، **coturn**، **Element LiveKit** و **Nginx**.

## ویژگی‌های کلیدی
- **رمزنگاری سراسری کامل (Zero-Knowledge E2EE):** صدا، دوربین، اسکرین‌شیر، وایت‌برد و چت همگی در مرورگر با `AES-256-GCM` (`RTCRtpScriptTransform` + Worker رسمی LiveKit) رمزنگاری می‌شوند. کلید اتاق فقط در بخش `#k=...` لینک دعوت قرار می‌گیرد و **هرگز** به Nginx یا سرور ارسال نمی‌شود.
- **Fail-Closed و کد تایید ایمنی (Safety Code):** اگر مرورگر از E2EE پشتیبانی نکند یا کلید وارد نشده باشد، اتصال مسدود می‌شود. کد `SHA-256` داخل اتاق امکان تایید تطابق کلید بین اعضا را می‌دهد.
- **وایت‌برد برداری سبک و کم‌تاخیر:** قلم روان، نشانگر لیزری زنده (`reliable: false`)، خط، فلش، مستطیل، بیضی، متن (RTL فارسی / LTR انگلیسی)، پاک‌کن، پن و زوم، Undo/Redo مستقل هر کاربر، خروجی PNG محلی و همگام‌سازی خودکار Snapshot برای کاربر تازه‌وارد (فقط روی دیتاکانال E2EE).
- **صفر تداخل با Synapse / coturn / Element LiveKit:** بلوک پورت کاملاً جدا و غیردیفالت (`18440`, `18880`, `18881/tcp`, `18882/udp`)، بدون Redis، بدون TURN داخلی و بدون دستکاری `nginx.conf`.
- **مصرف منابع ناچیز:** فقط ۲ کانتینر سبک با سقف حافظه سخت (`512m` برای LiveKit و `192m` برای Web) — مصرف واقعی حدود ۹۰ تا ۲۰۰ مگابایت RAM.

---

## جدول پورت‌های ایزوله

| سرویس | پورت | توضیح |
| :--- | :--- | :--- |
| پنل وب و API توکن (`webinar-lk-web`) | `127.0.0.1:18440` | فقط داخلی؛ از طریق Nginx روی `443/tcp` منتشر می‌شود |
| سیگنالینگ LiveKit (`webinar-lk-sfu`) | `127.0.0.1:18880` | فقط مسیر `/rtc` در Nginx پروکسی می‌شود (`/twirp` خصوصی می‌ماند) |
| ICE/TCP Fallback | `18881/tcp` | باید در فایروال باز شود (فقط وقتی UDP بسته باشد استفاده می‌شود) |
| مدیای اصلی **UDP Mux** | `18882/udp` | باید در فایروال باز شود (تک‌پورت کم‌تاخیر، بدون تداخل با `49152-65535` کوترن) |

> هیچ تداخلی با پورت‌های `80/443` (Nginx)، `8008/8448` (Synapse)، `3478/5349/49152-65535` (coturn) و `7880-7882/50000-60000` (Element LiveKit) ندارد.

---

## نصب سریع روی سرور

### ۱. ساخت تنظیمات امن و بررسی تداخل پورت
```bash
cd /path/to/livekit-webinar
./setup.sh --domain webinar.yourdomain.com
```
> اگر سرور پشت NAT است یا STUN خروجی محدود است، IP عمومی را با `--node-ip YOUR_SERVER_IP` بدهید:
> ```bash
> ./setup.sh --domain webinar.yourdomain.com --node-ip 1.2.3.4
> ```
اسکریپت `setup.sh` قبل از نوشتن فایل‌ها، با `ss` بررسی می‌کند که چهار پورت `18440`, `18880`, `18881/tcp` و `18882/udp` آزاد باشند، کلیدهای تصادفی می‌سازد و فایل‌های `.env`، `livekit/livekit.yaml` و `nginx/livekit-webinar.conf` را آماده می‌کند.

### ۲. بازکردن فقط ۲ پورت در فایروال (UFW)
```bash
sudo ufw allow 18881/tcp comment "webinar-livekit-tcp"
sudo ufw allow 18882/udp comment "webinar-livekit-udp"
```

### ۳. اتصال فایل Nginx ایزوله و گرفتن SSL
(بدون دستکاری `nginx.conf` یا دامنه‌های ماتریکس و المنت):
```bash
sudo cp nginx/livekit-webinar.conf /etc/nginx/sites-available/livekit-webinar.conf
sudo ln -sf /etc/nginx/sites-available/livekit-webinar.conf /etc/nginx/sites-enabled/livekit-webinar.conf
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d webinar.yourdomain.com
```

### ۴. اجرا با Docker Compose
```bash
docker compose up -d --build
docker compose ps
docker stats --no-stream webinar-lk-sfu webinar-lk-web
```

---

## نحوه استفاده (برای حداکثر امنیت)
1. صفحه `https://webinar.yourdomain.com` را باز کنید.
2. نام نمایشی، نام اتاق و **رمز عبور میزبان** (از `.env`) را وارد کنید.
3. دکمه **«ساخت کلید تصادفی»** را بزنید تا یک کلید ۲۵۶ بیتی در مرورگر تولید شود.
4. روی **«کپی لینک»** بزنید؛ لینک شبیه `https://webinar.yourdomain.com/?room=team-room#k=...` خواهد بود.
5. لینک + رمز عبور مهمان (`GUEST_PASSWORD`) را برای حداکثر ۳ هم‌تیمی بفرستید.
6. داخل اتاق، روی نشانگر سبز **E2EE** کلیک کنید و **کد ایمنی (Safety Code)** را با بقیه تطبیق دهید.
7. روی نشانگر **RTT / پروتکل** در نوار بالا کلیک کنید تا مطمئن شوید مسیر روی **`UDP مستقیم`** است.

---

## نکات پیشرفته و اختیاری
- **انتقال مدیا به `443/udp` (اختیاری):** اگر روی سرور `ss -uln | grep ':443 '` خالی بود (Nginx از HTTP/3 QUIC استفاده نمی‌کرد)، می‌توانید در `.env` و `livekit/livekit.yaml` مقدار `18882` را به `443` تغییر دهید و `443/udp` را باز کنید؛ هیچ افت لیتنسی ایجاد نمی‌کند.
- **بازاستفاده اختیاری از coturn فعلی:** به‌صورت پیش‌فرض `turn.enabled: false` است. اگر کاربری پشت فایروال بسیار محدود (بستن هم‌زمان `18882/udp` و `18881/tcp`) قرار گرفت، می‌توانید در `livekit/livekit.yaml` بخش `rtc.turn_servers` را با یک `static-auth-secret` مجزا به coturn موجود وصل کنید.
- **اتصال اختیاری به LiveKit فعلی Element (کاهش رم به ~۴۰MB):** اگر زمانی نخواستید کانتینر دوم `livekit` اجرا شود، کافیست فقط سرویس `web` را اجرا کرده و `LIVEKIT_INTERNAL_URL`، `LIVEKIT_PUBLIC_URL` و `API Key/Secret` را روی LiveKit فعلی Element تنظیم کنید.

## عیب‌یابی سریع
- **وضعیت `UDP مستقیم` نمایش داده نمی‌شود:** مطمئن شوید `18882/udp` در UFW **و** فایروال پنل VPS باز است و `node_ip` یا `use_external_ip: true` درست تنظیم شده‌اند.
- **خطای `EncryptionError` / تصویر سیاه روی یک کاربر:** آن کاربر با کلید E2EE متفاوت وارد شده است. از او بخواهید دقیقاً با لینک `#k=...` وارد شود و Safety Code را مقایسه کنید.
- **عدم اتصال وب‌سوکت (`wss://`):** بررسی کنید `location /rtc` در `nginx/livekit-webinar.conf` فعال باشد و `nginx -t` بدون خطا پاس شود.
- **مشاهده لاگ‌ها:** `docker compose logs -f --tail=100`
