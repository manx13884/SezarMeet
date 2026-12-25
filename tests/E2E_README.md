# SezarMeet Comprehensive E2E Test Suite (`tests/e2e_full.py`)

یک تست End-to-End کامل و ماژولار در [e2e_full.py](file:///home/antigravity/livekit-webinar/tests/e2e_full.py) که **تمامی بخش‌های SezarMeet** را روی سرویس‌های واقعی (‏`LiveKit SFU`، ‏`coturn TURN/TURNS TLS+DTLS`، سرور `Node.js`، ابزار CLI و مرورگر `Chrome` واقعی + تست اختیاری کلاینت دسکتاپ `Electron`) پوشش می‌دهد.

> ℹ️ برای تست مستقل و فشرده رمزنگاری سطح بسته همچنان [verify-e2ee.py](file:///home/antigravity/livekit-webinar/tests/verify-e2ee.py) نیز در همین پوشه موجود است.

## ۱۱ مجموعه تست (Suites)

| # | نام Suite | پوشش |
| :---: | :--- | :--- |
| ۱ | `static_integrity` | هم‌خوانی نسخه (`app`/`desktop`/`server`/`index.html`)، بررسی سینتکس ۱۶ فایل JS، تطابق کامل IDهای DOM وب و دسکتاپ، تطابق byte-for-byte فایل‌های `desktop/src/shared/js/` |
| ۲ | `security_api` | هدرهای امنیتی و `CSP`، حذف `X-Powered-By`، رد فیلدهای ممنوعه کلید `E2EE` (`FORBIDDEN_E2EE_FIELDS`)، رد درخواست‌های بدون احراز هویت (`401`)، ‏`404`، محافظ ارتقای WebSocket در `/events` و `/turn-rtc`، اعتبارسنجی Pairing و sanitize ورودی‌ها |
| ۳ | `auth_admin_cli` | راه‌اندازی اولیه ادمین از UI (`#setup-admin-form`)، جلوگیری از setup دوم (`403`)، پنل گرافیکی ادمین (ساخت کاربر با hot-reload، ریست پسورد و ابطال توکن قبلی، چرخش کد Pairing، جلوگیری از حذف خود، حذف کاربر، عدم دسترسی غیر-ادمین `403`)، تغییر رمز کاربر و خروج (`logout`)، چرخه کامل لینک دعوت (ساخت/بررسی/لیست/انقضای مصرف/لغو)، تمام دستورات [admin.js](file:///home/antigravity/livekit-webinar/app/scripts/admin.js) بدون ریستارت سرور |
| ۴ | `livekit_core` | اتصال واقعی LiveKit SFU، بررسی فعال بودن E2EE Worker، **شنود بایت‌های خام DataChannel** و اثبات نبود plaintext، عدم نشت کلید در HTTP، ایزوله‌سازی Eve با کلید اشتباه (۰ پیام رمزگشایی‌شده + هشدار)، تطابق Safety Code، کنترل‌های Dock (میکروفون/دوربین/PTT/بالا بردن دست/ری‌اکشن/پین/پنل شرکت‌کنندگان/چت E2EE فارسی و انگلیسی با unread badge)، اسکرین‌شیر و اشتراک صدای دسکتاپ مستقل (بدون قطع میکروفون)، مودال‌های Security/Stats/Invite/Settings، مدیریت میزبان (Lock `423` / Mute-all / Kick)، سقف ظرفیت `MAX_PARTICIPANTS=4`، و ریست شدن آمار پس از خروج |
| ۵ | `whiteboard` | باز شدن هم‌زمان با `ui:wb`، ابزارهای Pen/Line/Arrow/Rectangle/Ellipse/Laser/Text، رنگ و ضخامت، بررسی پیکسل‌های جوهر روی گیرنده، **سنکرون Snapshot برای نفر سوم دیرهنگام**، Undo/Redo، زوم (`+`/`−`/`↺`)، Pan، پاک‌کن شیء، خروجی `PNG` و پاک‌سازی کامل تخته |
| ۶ | `chess` | تداخل نداشتن با وایت‌برد، نقطه اعلان فعالیت (`#chess-active-dot`)، هر ۳ تم (`slate`/`wood`/`emerald` با تست غیرسیاه بودن خانه‌ها)، کنترل زمان، Flip و صدا، نشستن سفید/سیاه + **تماشاگر نفر سوم**، رد حرکت غیرقانونی، ماتِ دانشمند (Scholar's Mate) روی همه کاربران، Rematch (جابه‌جایی رنگ)، پیشنهاد مساوی (رد و قبول)، تسلیم دو مرحله‌ای (`Resign → Confirm?`)، Stand up و بازی جدید |
| ۷ | `turn_mesh` | اجرای واقعی `coturn` ایزوله با TLS/DTLS: **اثبات دقیق ۳ بخش `m=`** (بدون duplicate transceiver)، `sigCounts ≤ 10` (بدون glare/storm)، ویدیو `640×480` و صوت دوطرفه، صفر signal اضافه هنگام قطع/وصل میکروفون و دوربین (`replaceTrack`)، چت E2EE روی DataChannel، اسکرین‌شیر، تست `audiooutput` در `switchActiveDevice`، هشدار کلید اشتباه، مدیریت میزبان روی TURN (Lock `423` / Mute-all / Kick)، تست حالت‌های `tcp` و `auto` و سقف ظرفیت ۴ نفر |
| ۸ | `caller_sync_calling` | حضور لحظه‌ای `/events`، **تماس `TURN+TLS` ← گیرنده `LiveKit+Auto`** (سوییچ خودکار بدون دست‌زدن به `localStorage`)، دعوت `+ Add` نفر سوم به تماس زنده، **تماس `LiveKit+TCP` ← گیرنده `TURN+Auto`**، خطای دستی `409 engineConflict` در هر دو جهت، اتاق گروهی و **لغو کارت قدیمی گروه توسط وضعیت زنده سرور**، حذف زنده گروه (`room:deleted`)، رد تماس، Cancel، **خروج تماس‌گیرنده حین زنگ خوردن** و پاسخ فقط-صوتی بدون تغییر `previewCamOn` |
| ۹ | `companion_dm` | تبادل کلید عمومی ECDH P-256، رد فیلد خصوصی `d` (`400`)، رد پیام plaintext (`400`)، ارسال/دریافت پیام E2EE فارسی و انگلیسی، **بررسی `state.json` روی دیسک** (فقط `ciphertext` + `iv`)، ایزوله‌سازی صندوق پیام نفر سوم |
| ۱۰ | `server_modes` | اجرای نمونه‌های مجزای سرور با `WEB_CLIENT_ENABLED=false` (حالت دسکتاپ-فقط `403` HTML/JSON)، `AUTH_MODE=guest` و `AUTH_MODE=registered`، `FORCE_TRANSPORT_MODE=true` + `ALLOW_CUSTOM_ROOMS=false` (هم API و هم UI)، حالت‌های تک‌موتوره (`LIVEKIT_ENABLED=false` و `TURN_ENABLED=false`) و `TURN_TLS_ENABLED=false` |
| ۱۱ | `desktop_ipc` | بررسی استاتیک قواعد امنیتی [main.js](file:///home/antigravity/livekit-webinar/desktop/src/main.js) و [preload.js](file:///home/antigravity/livekit-webinar/desktop/src/preload.js) + تست اختیاری زنده Electron از طریق `--remote-debugging-port` و `connect_over_cdp` (با `--include-desktop`) |

## نحوه اجرا (زمانی که آماده بودید)

```bash
# 1) List all suites
python3 tests/e2e_full.py --list

# 2) Run EVERYTHING (web + Docker LiveKit + Docker coturn + server modes + CLI)
python3 tests/e2e_full.py

# 3) Run specific suites only
python3 tests/e2e_full.py --suite static_integrity security_api
python3 tests/e2e_full.py --suite turn_mesh caller_sync_calling
python3 tests/e2e_full.py --suite whiteboard chess

# 4) Include live Electron desktop test + save JSON report & screenshots
python3 tests/e2e_full.py --include-desktop --report-json /tmp/e2e_report.json --screenshots-dir /tmp/e2e_shots

# 5) Test against specific Docker image tags (e.g. pinned v1.13.4 / 4.6.3)
python3 tests/e2e_full.py --livekit-image livekit/livekit-server:v1.13.4 --coturn-image coturn/coturn:4.6.3

# 6) Stop on first failure & keep temp DATA_DIR/certs for debugging
python3 tests/e2e_full.py --fail-fast --keep-artifacts
```
