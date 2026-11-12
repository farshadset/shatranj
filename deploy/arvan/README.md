# استقرار روی آروان‌کلاد + CDN آروان

سایت روی یک ابرک آروان اجرا می‌شود، nginx روی ۸۰/۴۴۳ جلوی آن است، و CDN آروان (پلن
رایگان) TLS و کش را در لبه انجام می‌دهد. دیتابیس همان Supabase هاست‌شده است.

```
کاربر ──HTTPS──► لبهٔ CDN آروان ──HTTP:80──► ابرک (nginx ← web:3000)
                                                  │
                                                  └──HTTPS──► Supabase
```

سه کانتینر: `web`، `gateway` (nginx) و `cron` (تحلیل ضدتقلب هر ۱۵ دقیقه و بستن بازی‌های
رهاشده هر ۶ ساعت).

> **زنگ در اتاق از خود سرور می‌آید.** صفحهٔ بازی یک درخواست
> `/api/chess/rooms/<id>/events` را باز نگه می‌دارد و سرور با هر نوشتن (حرکت، چت، پیشنهاد
> مساوی) همان لحظه جوابش را می‌دهد. یعنی حرکت حریف از Supabase Realtime عبور نمی‌کند و اگر
> WebSocket ـ Supabase از شبکهٔ ایران کند/بسته باشد، بازی به پول ۳۰۰ms نمی‌افتد. چون این
> زنگ در در حافظهٔ همان پروسه است، این استک باید **تک‌نمونه** بماند: یک کانتینر `web`.

> nginx روی ۴۴۳ هم گوش می‌دهد؛ اگر روزی خواستی به کلادفلر برگردی، فقط DNS عوض می‌شود و
> استقرار دست نمی‌خورد.

---

## ۱) کدام پلن؟

قیمت‌های پنل (ریال/روز × ۳۰ = ماهانه) + IPv4 که ۲۳۴٬۰۰۰ تومان در ماه است:

| پلن | منابع | ماهانه | + IPv4 | build روی سرور؟ |
|---|---|---|---|---|
| `g6-small1` | ۱ CPU / ۱GB / ۲۵GB | ۱٬۲۶۶٬۴۸۰ | ۱٬۵۰۰٬۴۸۰ | ❌ |
| `g6-small2` | ۱ CPU / ۲GB / ۲۵GB | ۱٬۵۲۲٬۰۸۰ | ۱٬۷۵۶٬۰۸۰ | ❌ |
| **`g6-small3`** | **۱ CPU / ۳GB / ۲۵GB** | **۱٬۷۷۶٬۹۶۰** | **۲٬۰۱۰٬۹۶۰** | فقط با ایمیج آماده |
| `c6-medium1` | ۲ CPU / ۴GB / ۲۵GB | ۲٬۳۵۹٬۴۴۰ | ۲٬۵۹۳٬۴۴۰ | ✅ |
| `g6-small4` | ۲ CPU / ۲GB / ۷۵GB | ۲٬۷۴۹٬۶۸۰ | ۲٬۹۸۳٬۶۸۰ | ❌ |
| `m6-small1` | ۲ CPU / ۸GB / ۵۰GB | ۳٬۸۲۹٬۶۸۰ | ۴٬۰۶۳٬۶۸۰ | ✅✅ |
| `g6-small5` | ۴ CPU / ۴GB / ۷۵GB | ۳٬۹۱۴٬۶۴۰ | ۴٬۱۴۸٬۶۴۰ | ✅ |
| `c6-medium2` | ۴ CPU / ۸GB / ۷۵GB | ۴٬۹۳۴٬۸۸۰ | ۵٬۱۶۸٬۸۸۰ | ✅✅ |
| `m6-small2` | ۲ CPU / ۱۶GB / ۷۵GB | ۶٬۳۲۰٬۱۶۰ | ۶٬۵۵۴٬۱۶۰ | ✅✅ |
| `ls6-medium1` | ۴ CPU / ۸GB / ۱۲۸GB | ۶٬۸۱۰٬۴۸۰ | ۷٬۰۴۴٬۴۸۰ | ✅✅ |

**توصیه:**

- **بهترین ارزش: `c6-medium1`** — نسل ۶، ۲ هسته و ۴ گیگ، با ۲.۵۹ میلیون در ماه. هم
  می‌تواند build کند، هم اجرا راحت است. اگر پنل `eco-small3` (۱.۳۶M) را در ریجن تو نشان
  می‌دهد، آن ارزان‌تر است ولی نسل قدیمی‌تر و ۱ هسته.
- **کم‌هزینه‌ترین قابل‌دفاع: `g6-small3` (~۲.۰۱M)** — به‌شرط ایمیج آماده (بخش ۵)؛
  ۱ هسته تحلیل موتور را کند می‌کند و `WEB_MEM_LIMIT=2200m` می‌خواهد.
- `g6-small1/2` و `g6-small4` (۱ تا ۲ گیگ) را نگیر.
- `g6-small5` (۴ هسته ولی ۴ گیگ) ارزش `c6-medium1` را ندارد؛ اگر CPU بیشتر می‌خواهی
  `c6-medium2` منطقی‌تر است.

**در فرم ساخت ابرک:**

| فیلد | انتخاب |
|---|---|
| ریجن | ایران (هر ریجن نزدیک کاربرانت) |
| سیستم‌عامل | **Ubuntu 24.04 LTS** (اگر هست؛ 26.04 هم کار می‌کند ولی Docker ممکن است یک قدم عقب باشد) |
| دسترسی | **کلید SSH**، نه پسورد |
| فایروال | ۲۲ و ۸۰ و ۴۴۳ باز باشند (Default کافی نیست) |
| بکاپ هفتگی | اختیاری؛ ~۱۸٬۰۰۰ تومان/GB/ماه |
| مانیتورینگ | فعال |
| تخصیص دامنه | غیرفعال (DNS دست ماست) |

---

## ۲) «ایمیج آماده» یا build روی سرور؟

هر دو همان اپ کامپایل‌شده را اجرا می‌کنند؛ تفاوت در زمان deploy است:

| | build روی سرور | ایمیج آماده |
|---|---|---|
| بار روی سرور | هر deploy یک build ۵–۱۰ دقیقه‌ای | فقط `docker pull` |
| پلن لازم | ۴GB به بالا | از ۳GB |
| پیش‌نیاز | — | رجیستری + یک‌بار build روی لپ‌تاپ |

اگر `g6-small3` می‌گیری، حتماً ایمیج آماده. اگر `c6-medium1`، build روی سرور ساده‌تر است.

```bash
docker login docker.io          # یا docker login ghcr.io
IMAGE=docker.io/<user>/chillichess:latest deploy/arvan/build-image.sh
```

سپس در `.env.production` سرور: `WEB_IMAGE=...` و `WEB_MEM_LIMIT=2200m`.

> اگر Docker Hub از سرور کند بود، آروان مخزن آینه دارد: `https://docker.arvancloud.ir`
> را در `/etc/docker/daemon.json` به‌عنوان `registry-mirrors` بگذار
> ([راهنما](https://arvanclouds.com/fa/dev/docker)).

---

## ۳) ساخت ابرک و آماده‌سازی سرور

بعد از ساخت (طبق جدول بالا):

```bash
ssh root@<IP> 'bash -s' < deploy/arvan/setup-server.sh
```

Docker، ۲GB swap، ufw (۲۲/۸۰/۴۴۳)، fail2ban و یک گواهی self-signed در
`/etc/chillichess/certs` می‌سازد (برای ۴۴۳؛ لبهٔ آروان از ۸۰ می‌خواند و به آن کاری ندارد).

---

## ۴) فایل محیطی

```bash
scp .env.production root@<IP>:/opt/chillichess/.env.production
ssh root@<IP> 'chmod 600 /opt/chillichess/.env.production'
```

کلیدهای لازم: `SUPABASE_URL`، `SUPABASE_SERVICE_ROLE_KEY`، `NEXT_PUBLIC_SUPABASE_URL`،
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`، `CRON_SECRET`، `ADMIN_PASSWORD`،
`ACCOUNT_SYNC_SECRET` و:

```env
# حالت الف (build روی سرور)
WEB_MEM_LIMIT=2800m

# حالت ب (ایمیج آماده)
# WEB_IMAGE=docker.io/<user>/chillichess:latest
# WEB_MEM_LIMIT=2200m
```

---

## ۵) استقرار

```bash
# حالت الف — build روی سرور
CHESS_STACK=arvan deploy/sync-to-server.sh root@<IP>

# حالت ب — ایمیج آماده
IMAGE=docker.io/<user>/chillichess:latest deploy/arvan/build-image.sh   # روی لپ‌تاپ
CHESS_STACK=arvan deploy/sync-to-server.sh root@<IP>
```

---

## ۶) انتقال دامنه به CDN آروان

دامنه `chillichess.ir` الان روی کلادفلر است. برای استفاده از لبهٔ آروان:

1. **رکوردهای فعلی را از کلادفلر بردار** (A/AAAA/CNAME/MX/TXT) — خصوصاً MX ایمیل.
2. در پنل آروان: **CDN → افزودن دامنهٔ جدید** → `chillichess.ir` (بدون www) →
   روش **NS Delegation** → پلن **پایه (رایگان)** → رکوردها را بساز:
   - `A @` → IP سرور
   - `A www` → IP سرور
   - بقیهٔ رکوردها (MX/TXT/…) را همان‌طور که بودند.
3. در **irnic** (ثبت‌کننده) نیم‌سرورهای دامنه را به NSهای آروان تغییر بده (پنل آروان
   نشانشان می‌دهد). انتشار تا ۲۴ ساعت.
4. **SSL/TLS**: HTTPS را روشن کن و گواهی **Let's Encrypt رایگان** را بگیر؛ پروتکل مبدأ
   را **HTTP** و پورت **۸۰** بگذار. (nginx همین حالا روی ۸۰ جواب می‌دهد.)
5. **HTTPS پیش‌فرض** را روشن کن تا HTTP ریدایرکت شود.

نکته: تا وقتی NS عوض نشده، سایت روی کلادفلر کار می‌کند و nginx روی ۴۴۳ هم همان سایت را
سرو می‌کند؛ یعنی تغییر DNS بدون قطعی است. اگر خواستی برگردی، فقط NS را به کلادفلر
برمی‌گردانی.

### کش در لبهٔ آروان

در دامنه → **تنظیمات Caching** یا **قوانین صفحات**:

| مسیر | کش |
|---|---|
| `/_next/static/*` | ۳۰ روز |
| `/models/*`، `/ort/*`، `/engine/*` | ۳۰ روز |
| `*.svg/png/webp/woff2` | ۷ روز |
| `/api/*` | **Bypass** |
| HTML | بدون کش |

بدون قانون `/api/*`، پاسخ بازی‌ها کش می‌شود و «حرکت انجام شد ولی صفحه عوض نشد» می‌گیری.
بدون قانون فایل‌های سنگین، مدل ۴۵ مگابایتی و ort ۳۶ مگابایتی هر بار از سرور می‌آیند.

---

## ۷) بررسی

```bash
ssh root@<IP> 'cd /opt/chillichess && deploy/arvan/verify.sh'
# ok   live
# ok   health (database reachable)
```

بعد `https://chillichess.ir/api/health` باید `"ok":true` بدهد.

---

## ۸) به‌روزرسانی

همان دستور deploy (بخش ۵). حالت الف چند دقیقه build، حالت ب یک pull سریع.

---

## ۹) بکاپ و نگهداری

- **Supabase**: بکاپ روزانه در پنل خودش.
- **ابرک**: اسنپ‌شات هفتگی (یا همان بکاپ هفتگی پنل).
- `.env.production` و گواهی‌ها را جای امن نگه دار.
- هر چند وقت: `docker system prune -af`.

---

## ۱۰) عیب‌یابی

| نشانه | بررسی |
|---|---|
| خطای ۵۰۲ از CDN | `curl -s http://<IP>/api/live`؛ اگر جواب نداد gateway یا فایروال |
| همه‌چیز ۵۰۲ | `docker compose -f deploy/arvan/docker-compose.yml logs --tail 80 gateway web` |
| بازی ذخیره نمی‌شود | `/api/health` و لاگ `web`؛ معمولاً کلید Supabase |
| build با OOM کشته می‌شود | swap یا پلن بالاتر، یا ایمیج آماده |
| فایل‌های ربات کند می‌آیند | قانون کش بخش ۶ |
| ریدایرکت بی‌پایان | حالت HTTPS در پنل آروان و اینکه مبدأ HTTP:80 است |
| Supabase کند است | `curl -w '%{time_total}\n' https://<project>.supabase.co/rest/v1/` |

---

## ۱۱) اگر روی کلادفلر ماندی

nginx روی ۴۴۳ همان سایت را می‌دهد. فقط:
- `A @` و `A www` → IP سرور، **Proxied**
- SSL/TLS → **Full** (گواهی self-signed مبدأ کافی است)
- `Always Use HTTPS` روشن
- Cache Rules: `/api/*` بای‌پس، بقیهٔ مسیرهای سنگین کش

برای `Full (strict)` می‌توانی از `SSL/TLS → Origin Server` یک Origin Certificate بگیری و
جای `/etc/chillichess/certs/origin.{crt,key}` بگذاری.
