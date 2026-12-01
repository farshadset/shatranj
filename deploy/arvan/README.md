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

برای `/admin/scale` سه متغیر اختیاری هم هست: `ARVAN_API_KEY` (ماشین‌یوزر فقط‌خواندنی
IaaS)، `ARVAN_REGION` (پیش‌فرض `ir-northwest1`) و `ARVAN_PLAN_NAME` (پیش‌فرض
`eco-small4`). بدون کلید هم ثبت دستی قیمت سرور کار می‌کند؛ کلید فقط برای دریافت خودکار
قیمت از API آروان است و هرگز نباید `NEXT_PUBLIC` شود.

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

پلن Free سوپابیس بکاپ خودکار ندارد. بکاپ روی خود ابرک هم کافی نیست: اگر سرور حذف
شود یا کیف پول آروان صفر شود، همان فایل هم از دست می‌رود. پس سه لایه داریم:

1. **روزانه روی ابرک**: `pg_dump` از schema `public`، تأیید با `pg_restore --list`،
   نگهداری ۱۴ روز.
2. **رمزنگاری**: دامپ با `age` رمز می‌شود؛ فقط کلید عمومی روی سرور است و کلید خصوصی
   آفلاین (لپ‌تاپ/پسورد منیجر) می‌ماند.
3. **کپی بیرونی**: با `rclone` به باکت آروان؛ مسیرها `daily/`، `monthly/` و `yearly/`
   هستند و lifecycle باکت ۹۰ روز/۲۴ ماه/۵ سال را نگه می‌دارد. `rsync` به لپ‌تاپ/NAS
   هم پشتیبانی می‌شود.
4. **تست ریستور ماهانه**: دامپ در یک Postgres موقت داخل Docker ریستور می‌شود و تعداد
   `games` و `profiles` با زمان بکاپ مقایسه می‌شود.

### نصب یک‌باره

```bash
scp deploy/arvan/env.backup.example root@<IP>:/opt/chillichess/.env.backup
ssh root@<IP> 'chmod 600 /opt/chillichess/.env.backup'
# SUPABASE_DB_URL و مقصد بیرونی را در همان فایل پر کن
ssh root@<IP> 'bash /opt/chillichess/deploy/arvan/install-backup.sh'
```

`env.backup` عمداً جدا از `.env.production` است تا رمز دیتابیس وارد کانتینر وب نشود.
از connection string **Session pooler** استفاده کن اگر سرور IPv6 ندارد؛ برای نقش
سفارشی نام کاربری `backup_role.<project-ref>` است و رمز را URL-encode کن.
`pg_dump` با ایمیج `postgres:17-alpine` اجرا می‌شود، پس نسخهٔ کلاینت روی هاست مهم
نیست. Docker Hub از آروان ۴۰۳ می‌دهد؛ آینهٔ آروان را در `BACKUP_PG_IMAGE` بگذار:
`docker.arvancloud.ir/library/postgres:17-alpine`.

برای آروان، باکت `chillichess-backups` در ریجن `ir-northwest1` با endpoint
`s3.ir-northwest1.arvanstorage.ir` ساخته شده است. کاربر موقت آروان به‌طور پیش‌فرض
نمی‌تواند لیست باکت‌ها را ببیند؛ اگر `rclone` خطای `403` روی `PUT /bucket` داد، در
remotes فایل `rclone.conf` مقدار زیر را اضافه کن تا rclone به‌جای ساختن باکت، مستقیم
آبجکت را آپلود کند:

```ini
[arvan]
type = s3
provider = Other
endpoint = https://s3.ir-northwest1.arvanstorage.ir
region = ir-northwest1
no_check_bucket = true
```

`acl = private` را تنظیم نکن: باکت از قبل خصوصی است و ست‌کردن ACL آبجکت به مجوز
اضافی `s3:PutObjectAcl` نیاز دارد که کاربر بکاپ نباید داشته باشد.

`BACKUP_AGE_RECIPIENT` فقط کلید عمومی age است؛ کلید خصوصی را در
`~/.config/chillichess-backup/age.key` (یا پسورد منیجر) نگه دار و هرگز روی سرور نگذار.
بدون آن، فایل‌های `.age` در باکت قابل بازگشایی نیستند.

lifecycle باکت باید سه قانون داشته باشد: `daily/` بعد از ۹۰ روز، `monthly/` بعد از
۷۳۰ روز و `yearly/` بعد از ۱۸۲۵ روز. این قوانین با S3 API یا پنل آروان قابل تنظیم‌اند.

نقش بکاپ را یک‌بار با SQL زیر بساز (به‌جای استفاده از رمز `postgres`). `bypassrls`
لازم است چون `pg_dump` باید همهٔ ردیف‌های `public` را ببیند، نه فقط ردیف‌هایی که
سیاست‌های RLS اجازه می‌دهند:

```sql
create role backup_role login password '<password>' bypassrls;
grant connect on database postgres to backup_role;
grant usage on schema public to backup_role;
grant select on all tables in schema public to backup_role;
grant select on all sequences in schema public to backup_role;
grant insert, update on public.backup_runs to backup_role;
alter default privileges in schema public grant select on tables to backup_role;
alter default privileges in schema public grant select on sequences to backup_role;
```

### پنل مدیر

`/admin/backups` وضعیت آخرین بکاپ و تست ریستور را نشان می‌دهد. دکمهٔ «بکاپ فوری» فقط
یک ردیف `requested` در جدول `backup_runs` می‌سازد؛ cron میزبان حداکثر تا ۵ دقیقهٔ بعد
آن را برمی‌دارد. «تست ریستور» هم همین‌طور. هیچ‌کدام داخل کانتینر وب اجرا نمی‌شوند.

### ریستور دستی

اگر دامپ از باکت می‌آید، اول آن را برگردان و رمزگشایی کن:

```bash
rclone copyto arvan:chillichess-backups/daily/2026/11/30/chillichess-....dump.age .
age -d -i ~/.config/chillichess-backup/age.key \
  -o chillichess-....dump chillichess-....dump.age
```

سپس:

```bash
# روی لپ‌تاپ یا هر ماشینی که به دامپ دسترسی دارد
docker run --rm -it -v "$PWD:/backups" postgres:17-alpine sh
# داخل کانتینر:
createdb -U postgres restore_test
# دامپ فقط public را دارد و profiles.auth_user_id به auth.users اشاره می‌کند.
# public خالی را بردار تا خود دامپ بسازد، و جدول auth.users را به‌عنوان stub بساز.
psql -U postgres -d restore_test -c \
  'drop schema public cascade; create schema auth; create table auth.users (id uuid primary key);'
pg_restore -U postgres -d restore_test --no-owner --no-privileges \
  --disable-triggers --exit-on-error /backups/chillichess-....dump
```

برای ریستور کامل روی Supabase، اول پروژه را در پلن فعلی نگه دار و از `psql`/`pg_restore`
روی connection string پروژه استفاده کن. این بکاپ همهٔ schema `public` را دارد و احراز
هویت این پروژه هم داخل همان است (`profiles.password_hash` و `oauth_accounts`)؛
`auth.users` سوپابیس در حال حاضر خالی است. اگر روزی به Supabase Auth مهاجرت شد، خروجی
Auth را جدا نگه دار. Storage/آواتارها هنوز در بکاپ نیستند، و برای رمزگشایی
`account_links.token_ciphertext` به `ACCOUNT_SYNC_SECRET` نیاز است.

### نگهداری

- `.env.production`، `.env.backup` و گواهی‌ها را جای امن نگه دار.
- هر چند وقت: `docker system prune -af`.
- لاگ بکاپ: `/var/log/chillichess-backup.log`.
- اگر بکاپ `failed` شد، متن خطا در همان صفحهٔ `/admin/backups` و در لاگ است.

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


---

## ۱۲) پنل مقیاس و قیمت

`/admin/scale` هزینهٔ ماهانهٔ سرور، درآمد بالقوه، حاشیه، قیمت پلن‌ها، آستانه‌های ظرفیت و
راهنمای ارتقا را نشان می‌دهد.

- قیمت پلن‌ها در `plan_prices` است و تغییر آن ابتدا «پیشنهاد» می‌شود؛ تا ادمین تأیید
  نکند، صفحهٔ عمومی `/pricing` همان قیمت تأییدشده را می‌خواند.
- هزینهٔ سرور را می‌توان دستی ثبت کرد یا با `ARVAN_API_KEY` از endpoint منطقه‌ای
  `https://ecc.<region>.arvanapis.ir/v3/flavors` گرفت. هر دو حالت ابتدا `pending` هستند و
  بعد از تأیید مبنای حاشیهٔ سود می‌شوند.
- یوزر بکاپ موقت (`chillichess-backup-v2`) فقط دسترسی S3 دارد و برای قیمت IaaS کار
  نمی‌کند؛ باید یک ماشین‌یوزر جدا و فقط‌خواندنی ساخت.
- آستانه‌ها فقط هشدار می‌دهند؛ هیچ تغییر خودکار پلن یا خاموش‌کردن سرویسی وجود ندارد.
- مهاجرت `20261201100000_scale_pricing.sql` باید قبل از استفاده در محیط مقصد اعمال شود.
