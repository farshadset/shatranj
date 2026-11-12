# استقرار روی آروان‌کلاد (دامنه روی کلادفلر)

همان ایمیج سایت، این‌بار روی یک ابرک آروان با nginx روی ۴۴۳. دامنه `chillichess.ir`
روی کلادفلر می‌ماند: کلادفلر TLS را برای کاربر تمام می‌کند و به nginx روی ۴۴۳ وصل می‌شود.
دیتابیس همان Supabase هاست‌شده است.

```
کاربر ──HTTPS──► کلادفلر (پروکسی) ──HTTPS:443──► ابرک آروان (nginx ← web:3000)
                                                        │
                                                        └──HTTPS──► Supabase
```

سه کانتینر: `web`، `gateway` (nginx) و `cron` (تحلیل ضدتقلب هر ۱۵ دقیقه، بستن بازی‌های
رهاشده هر ۶ ساعت).

---

## ۱) کدام پلن؟

قیمت‌ها از [صفحهٔ سرور ابری](https://arvanclouds.com/fa/pricing/cloud-server) (آبان ۱۴۰۵،
معمولاً بدون مالیات) + IPv4 که ۲۳۴٬۰۰۰ تومان در ماه است.

| پلن | منابع | قیمت ماهانه | + IPv4 | ساخت روی سرور؟ |
|---|---|---|---|---|
| `eco-small1` | ۱ CPU / ۱GB / ۲۵GB | ۹۹۷٬۷۴۰ | ۱٬۲۳۱٬۷۴۰ | ❌ |
| `eco-small2` | ۱ CPU / ۲GB / ۲۵GB | ۱٬۱۳۵٬۰۸۰ | ۱٬۳۶۹٬۰۸۰ | ❌ |
| **`eco-small3`** | **۱ CPU / ۳GB / ۳۰GB** | **۱٬۳۶۲٬۴۲۰** | **۱٬۵۹۶٬۴۲۰** | فقط با ایمیج آماده |
| `eco-small4` | ۲ CPU / ۲GB / ۳۰GB | ۱٬۴۰۱٬۴۸۰ | ۱٬۶۳۵٬۴۸۰ | ❌ |
| `c2-medium1` | ۲ CPU / ۴GB / ۲۵GB | ۲٬۳۵۹٬۴۴۰ | ۲٬۵۹۳٬۴۴۰ | ✅ |
| `c1-medium1` | ۲ CPU / ۴GB / ۲۵GB | ۲٬۴۱۱٬۲۰۰ | ۲٬۶۴۵٬۲۰۰ | ✅ |
| `m6-small1` | ۲ CPU / ۸GB / ۵۰GB | ۳٬۸۲۹٬۶۸۰ | ۴٬۰۶۳٬۶۸۰ | ✅✅ |

**توصیه:**

- **کم‌هزینه‌ترین گزینهٔ قابل‌دفاع: `eco-small3`** — به‌شرط اینکه ایمیج از قبل ساخته شده
  باشد (بخش ۵). ۳ گیگ رم برای اجرا کافی است (سقف کانتینر را `WEB_MEM_LIMIT=2200m` بگذار)،
  ولی ۱ هسته تحلیل موتور را کند می‌کند و **نباید** روی همین سرور build بزنی.
- **بهترین تعادل: `c2-medium1`** — با ۴ گیگ و ۲ هسته، خودِ سرور می‌تواند build کند؛
  ساده‌ترین مسیر.
- `eco-small1` و `eco-small2` (۱ تا ۲ گیگ) را نگیر: اجرای TensorFlow و موتور روی آن‌ها
  لبه‌ی OOM است.

`s6`/`eco` بودن هم مهم است: پلن‌های `eco` ارزان‌ترند ولی CPU اشتراکی‌تر و قدیمی‌تر.

---

## ۲) «ایمیج آماده» بهتر است یا build روی سرور؟

هر دو در نهایت همان اپ کامپایل‌شده را اجرا می‌کنند؛ تفاوت در **زمان استقرار** است، نه در
سرعت سایت:

| | build روی سرور | ایمیج آماده |
|---|---|---|
| فشار روی سرور | هر deploy یک `next build` ۵–۱۰ دقیقه‌ای با چند گیگ رم | فقط `docker pull` |
| پلن لازم | ۴GB به بالا | از ۳GB |
| پیش‌نیاز | هیچ | یک رجیستری (Docker Hub/GHCR) + یک‌بار build روی لپ‌تاپ |
| سرعت deploy | ۵–۱۰ دقیقه | ۱–۲ دقیقه |

پس حرف دوستت درست است، ولی فقط وقتی ارزش دارد که بخواهی روی پلن ارزان‌تر بمانی. اگر
`c2-medium1` بگیری، build روی سرور ساده‌تر است و همان کار را می‌کند.

نکتهٔ فنی: لپ‌تاپ تو arm64 است و سرور x86؛ پس ایمیج باید با `--platform linux/amd64`
ساخته شود. OrbStack این را با Rosetta انجام می‌دهد (کندتر از native، ولی بدون ماشین دوم).
اسکریپت آماده است:

```bash
# یک‌بار login به رجیستری (Docker Hub یا GHCR)
docker login docker.io        # یا: docker login ghcr.io

IMAGE=docker.io/<user>/chillichess:latest deploy/arvan/build-image.sh
```

بعد در `.env.production` روی سرور:

```env
WEB_IMAGE=docker.io/<user>/chillichess:latest
WEB_MEM_LIMIT=2200m
```

و deploy؛ سرور فقط pull می‌کند.

> اگر Docker Hub از سرور کند بود، آروان یک **مخزن آینهٔ داکر** دارد:
> `https://docker.arvancloud.ir` را در `/etc/docker/daemon.json` به‌عنوان
> `registry-mirrors` بگذار ([راهنما](https://arvanclouds.com/fa/dev/docker)).

---

## ۳) ساخت ابرک

پنل → **سرور ابری** → **ساخت ابرک جدید**:

1. **دیتاسنتر**: ایران.
2. **سیستم‌عامل**: Ubuntu 24.04 (x86_64).
3. **اندازه**: طبق بخش ۱.
4. **IPv4**: یک عدد.
5. **کلید SSH**: کلید عمومی خودت.
6. **فایروال**: ۲۲، ۸۰، ۴۴۳.

---

## ۴) آماده‌سازی سرور (یک بار)

```bash
ssh root@<IP> 'bash -s' < deploy/arvan/setup-server.sh
```

Docker، ۲GB swap (برای build در حالت اول)، ufw و fail2ban را می‌چیند و یک گواهی
self-signed در `/etc/chillichess/certs/` می‌سازد که کلادفلر در حالت **Full** قبولش دارد.

---

## ۵) فایل محیطی

```bash
scp .env.production root@<IP>:/opt/chillichess/.env.production
ssh root@<IP> 'chmod 600 /opt/chillichess/.env.production'
```

کلیدهای لازم: `SUPABASE_URL`، `SUPABASE_SERVICE_ROLE_KEY`، `NEXT_PUBLIC_SUPABASE_URL`،
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`، `CRON_SECRET`، `ADMIN_PASSWORD`،
`ACCOUNT_SYNC_SECRET` و یکی از این دو:

```env
# حالت الف: سرور خودش build می‌کند
WEB_MEM_LIMIT=2800m

# حالت ب: ایمیج آماده
# WEB_IMAGE=docker.io/<user>/chillichess:latest
# WEB_MEM_LIMIT=2200m
```

نمونهٔ کامل: `deploy/arvan/env.production.example`.

---

## ۶) استقرار

**حالت الف — build روی سرور:**

```bash
CHESS_STACK=arvan deploy/sync-to-server.sh root@<IP>
```

**حالت ب — ایمیج آماده:**

```bash
# روی لپ‌تاپ، یک‌بار
IMAGE=docker.io/<user>/chillichess:latest deploy/arvan/build-image.sh

# و هر بار که کد عوض شد
CHESS_STACK=arvan deploy/sync-to-server.sh root@<IP>
```

اسکریپت sync کد و `deploy/` را می‌فرستد (بدون `.env*` و `node_modules`)، بعد روی سرور
`deploy/up.sh` اجرا می‌شود که در حالت ب اول `docker compose pull web` می‌زند و بعد بالا
می‌آورد.

---

## ۷) کلادفلر

دامنه از قبل روی کلادفلر است؛ فقط این چهار قدم:

1. **DNS → Records**
   - `A` برای `@` → IP سرور، **Proxied** (ابر نارنجی)
   - `A` برای `www` → IP سرور، Proxied (یا `CNAME www → chillichess.ir`)
2. **SSL/TLS → Overview → Full**. (چون گواهی مبدأ self-signed است؛ `Flexible` امن نیست و
   `Full (strict)` فقط بعد از گذاشتن Origin Certificate.)
3. **SSL/TLS → Edge Certificates**: `Always Use HTTPS` روشن، `Automatic HTTPS Rewrites`
   روشن، حداقل TLS 1.2.
4. **Caching → Cache Rules** (حداقل دو قانون):
   - `/api/*` → **Bypass cache** (وگرنه پاسخ بازی‌ها کش می‌شود)
   - مسیرهایی که با `/_next/static/`، `/models/`، `/ort/`، `/engine/` شروع می‌شوند →
     **Eligible for cache**، Edge TTL یک ماه (nginx هم همان را اعلام می‌کند)

بدون قانون دوم، فایل ۴۵ مگابایتی ربات و ۳۶ مگابایت ort هر بار از سرور می‌آید؛ با آن، یک‌بار
می‌آید و بعد از لبه سرو می‌شود.

**ارتقا به Full (strict) — اختیاری ولی توصیه‌شده:** در کلادفلر
`SSL/TLS → Origin Server → Create Certificate` برای `chillichess.ir` و `*.chillichess.ir`،
فایل‌ها را روی سرور در `/etc/chillichess/certs/origin.crt` و `origin.key` بگذار
(`chmod 600`)، کانتینر gateway را restart کن و حالت را `Full (strict)` کن.

---

## ۸) بررسی

```bash
ssh root@<IP> 'cd /opt/chillichess && deploy/arvan/verify.sh'
# ok   live
# ok   health (database reachable)
```

بعد `https://chillichess.ir/api/health` را در مرورگر ببین: باید `"ok":true` بدهد.

---

## ۹) به‌روزرسانی

همان دستور deploy (بخش ۶). در حالت الف چند دقیقه build، در حالت ب یک pull سریع.

---

## ۱۰) بکاپ و نگهداری

- **Supabase**: بکاپ روزانه در پنل خودش.
- **ابرک**: اسنپ‌شات هفتگی (حدود ۱۸٬۰۰۰ تومان/GB در ماه).
- `.env.production` و گواهی‌ها را جای امن نگه دار.
- هر چند وقت: `docker system prune -af` (کش build و ایمیج‌های قدیمی).

---

## ۱۱) عیب‌یابی

| نشانه | بررسی |
|---|---|
| خطای ۵۲۱/۵۲۲ کلادفلر | `curl -k https://<IP>/api/live`؛ اگر جواب نداد gateway یا فایروال |
| همه‌چیز ۵۰۲ | `docker compose -f deploy/arvan/docker-compose.yml logs --tail 80 gateway web` |
| بازی ذخیره نمی‌شود | `/api/health` و لاگ `web`؛ معمولاً کلید Supabase |
| build با OOM کشته می‌شود | swap یا پلن بالاتر، یا برو سراغ ایمیج آماده |
| فایل‌های ربات کند می‌آیند | Cache Rule بخش ۷ |
| ریدایرکت بی‌پایان | حالت SSL کلادفلر باید `Full` باشد، نه `Flexible` |
| Supabase کند است | `curl -w '%{time_total}\n' https://<project>.supabase.co/rest/v1/` |

---

## ۱۲) اگر بعداً CDN آروان خواستی

برای کاربر ایرانی، لبهٔ آروان از کلادفلر نزدیک‌تر است. آن مسیر: NS دامنه در irnic را به
آروان بده، دامنه را در CDN آروان با پلن «پایه» (رایگان) ثبت کن، و مبدأ را HTTP روی ۸۰
بگذار — در `deploy/arvan/nginx.conf` بلوک پورت ۸۰ باید به‌جای redirect، proxy کند. این
تغییر را وقتی انجام بده که سرور و سایت پایدار شده باشند.
