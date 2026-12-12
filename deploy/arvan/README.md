# استقرار روی آروان‌کلاد

> **هشدار (دسامبر ۲۰۲۶): این سند جایش را به `AGENTS.md` داده است.**
> دامنه روی Cloudflare در حالت DNS-only است (پروکسی و CDN فعال نیستند) و سرور آروان
> هرگز build نمی‌کند. مسیر درست: `deploy/arvan/build-image.sh --local` روی لپ‌تاپ،
> انتقال ایمیج‌ها، تنظیم `WEB_IMAGE` و `GATEWAY_IMAGE` در `.env.production` سرور،
> سپس `CHESS_STACK=arvan deploy/up.sh`. بخش‌های ۶ و ۱۱ فقط برای تاریخچه‌اند.


سایت روی یک ابرک آروان اجرا می‌شود و nginx روی ۸۰/۴۴۳ جلوی آن است. دامنه روی
Cloudflare در حالت DNS-only است؛ ترافیک از Cloudflare عبور نمی‌کند. دیتابیس همان
Supabase هاست‌شده است.

```
کاربر ──HTTPS──► ابرک (nginx ← web:3000)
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

| پلن | منابع | ماهانه | + IPv4 |
|---|---|---|---|
| `g6-small1` | ۱ CPU / ۱GB / ۲۵GB | ۱٬۲۶۶٬۴۸۰ | ۱٬۵۰۰٬۴۸۰ |
| `g6-small2` | ۱ CPU / ۲GB / ۲۵GB | ۱٬۵۲۲٬۰۸۰ | ۱٬۷۵۶٬۰۸۰ |
| **`g6-small3`** | **۱ CPU / ۳GB / ۲۵GB** | **۱٬۷۷۶٬۹۶۰** | **۲٬۰۱۰٬۹۶۰** |
| `c6-medium1` | ۲ CPU / ۴GB / ۲۵GB | ۲٬۳۵۹٬۴۴۰ | ۲٬۵۹۳٬۴۴۰ |
| `g6-small4` | ۲ CPU / ۲GB / ۷۵GB | ۲٬۷۴۹٬۶۸۰ | ۲٬۹۸۳٬۶۸۰ |
| `m6-small1` | ۲ CPU / ۸GB / ۵۰GB | ۳٬۸۲۹٬۶۸۰ | ۴٬۰۶۳٬۶۸۰ |
| `g6-small5` | ۴ CPU / ۴GB / ۷۵GB | ۳٬۹۱۴٬۶۴۰ | ۴٬۱۴۸٬۶۴۰ |
| `c6-medium2` | ۴ CPU / ۸GB / ۷۵GB | ۴٬۹۳۴٬۸۸۰ | ۵٬۱۶۸٬۸۸۰ |
| `m6-small2` | ۲ CPU / ۱۶GB / ۷۵GB | ۶٬۳۲۰٬۱۶۰ | ۶٬۵۵۴٬۱۶۰ |
| `ls6-medium1` | ۴ CPU / ۸GB / ۱۲۸GB | ۶٬۸۱۰٬۴۸۰ | ۷٬۰۴۴٬۴۸۰ |

**توصیه:**

- **بهترین ارزش: `c6-medium1`** — نسل ۶، ۲ هسته و ۴ گیگ، با ۲.۵۹ میلیون در ماه. و
  اجرای آن راحت است. اگر پنل `eco-small3` (۱.۳۶M) را در ریجن تو نشان
  می‌دهد، آن ارزان‌تر است ولی نسل قدیمی‌تر و ۱ هسته.
- **کم‌هزینه‌ترین قابل‌دفاع: `g6-small3` (~۲.۰۱M)** — با ایمیج آماده (بخش ۲)؛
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

## ۲) ایمیج آماده (تنها راه)

سرور آروان هیچ‌وقت build نمی‌کند؛ بار build روی لپ‌تاپ است. هر deploy فقط دو ایمیج
`web` و `gateway` را load یا pull می‌کند. برای همین حتی پلن ۳GB هم کافی است، به‌شرط
`WEB_MEM_LIMIT=2200m`.

```bash
docker login docker.io          # یا docker login ghcr.io
IMAGE=docker.io/<user>/chillichess:latest deploy/arvan/build-image.sh
```

سپس در `.env.production` سرور `WEB_IMAGE` و `GATEWAY_IMAGE` را با تگ‌های متناظر بگذار
و `WEB_MEM_LIMIT=2200m`.

> اگر Docker Hub از سرور کند بود، آروان مخزن آینه دارد: `https://docker.arvancloud.ir`
> را در `/etc/docker/daemon.json` به‌عنوان `registry-mirrors` بگذار
> ([راهنما](https://arvanclouds.com/fa/dev/docker)).

---

## ۳) ساخت ابرک و آماده‌سازی سرور

بعد از ساخت (طبق جدول بالا):

```bash
ssh root@<IP> 'bash -s' < deploy/arvan/setup-server.sh
```

Docker، ۴GB swap، ufw (۲۲/۸۰/۴۴۳) و fail2ban را آماده می‌کند. گواهی TLS را نمی‌سازد:
جفت واقعی Let's Encrypt باید در `/etc/chillichess/certs/origin.{crt,key}` باشد (توسط
هوک تمدید certbot کپی می‌شود). گواهی self-signed نگذارید؛ مرورگرها هشدار می‌دهند.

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
# ایمیج‌هایی که روی لپ‌تاپ ساخته و به سرور منتقل می‌شوند
WEB_IMAGE=chillichess-web:local
GATEWAY_IMAGE=chillichess-gateway:local
WEB_MEM_LIMIT=2200m
```

---

## ۵) استقرار

سرور آروان هیچ‌وقت build نمی‌کند. روی لپ‌تاپ:

```bash
deploy/arvan/build-image.sh --local
docker save chillichess-web:amd64 chillichess-gateway:amd64 | gzip | ssh root@<IP> \
  'gunzip | docker load && docker tag chillichess-web:amd64 chillichess-web:local \
   && docker tag chillichess-gateway:amd64 chillichess-gateway:local'
CHESS_STACK=arvan deploy/sync-to-server.sh root@<IP>
```

اگر رجیستری داری، `IMAGE=<registry>/<repo>:<tag> deploy/arvan/build-image.sh` هر دو
ایمیج web و gateway را push می‌کند؛ در `.env.production` سرور هر دو تگ را بگذار.

## ۵.۱) ایمیج gateway و فایل‌های سنگین

از این نسخه، gateway فقط ایمیج خالی nginx نیست: `deploy/arvan/gateway.Dockerfile` ایمیجی
می‌سازد که خودِ `/models`، `/ort` و `/engine` را در `/srv/assets` دارد و فایل‌ها همان‌جا با
`gzip -9` از پیش فشرده شده‌اند. `deploy/arvan/nginx.conf` این سه مسیر را مستقیم از همان
فایل‌ها سرو می‌کند؛ دیگر از Node عبور نمی‌کنند و در هر درخواست دوباره gzip نمی‌شوند.
ایمیج `nginx:1.27-alpine` ماژول brotli ندارد، پس فقط `gzip_static` روشن است.

سرور آروان هیچ‌وقت build نمی‌کند. روی لپ‌تاپ یکی از این دو:

```bash
# با رجیستری: هم web و هم gateway push می‌شوند
IMAGE=ghcr.io/<user>/shatranj:latest deploy/arvan/build-image.sh

# بدون رجیستری: هر دو در Docker محلی load می‌شوند
deploy/arvan/build-image.sh --local
docker save chillichess-web:amd64 chillichess-gateway:amd64 | gzip | ssh root@<ip> \
  'gunzip | docker load && docker tag chillichess-web:amd64 chillichess-web:local \
   && docker tag chillichess-gateway:amd64 chillichess-gateway:local'
```

در `.env.production` سرور:

```env
WEB_IMAGE=chillichess-web:local
GATEWAY_IMAGE=chillichess-gateway:local
```

اگر `GATEWAY_IMAGE` خالی باشد compose نام `chillichess-gateway:local` را فرض می‌کند و
`deploy/up.sh` پیش از شروع، نبودن ایمیج را با پیام روشن گزارش می‌کند.

بررسی اینکه فایل‌ها از nginx می‌آیند، نه Next:

```bash
curl -skI https://127.0.0.1/models/maia3-int8.onnx -H 'Accept-Encoding: gzip'
# Content-Type: application/octet-stream
# Content-Encoding: gzip
# Cache-Control: public, max-age=2592000
# Vary: Accept-Encoding

curl -skI https://127.0.0.1/ort/ort-wasm-simd-threaded.wasm -H 'Accept-Encoding: gzip'
# Content-Type: application/wasm
```

## ۵.۲) سقف سوکت‌ها

`worker_connections` و `worker_rlimit_nofile` در context اصلی nginx هستند و در `conf.d`
تعریف‌شدنی نیستند؛ برای همین `deploy/arvan/nginx-main.conf` روی `/etc/nginx/nginx.conf`
مانت می‌شود (۸۱۹۲ اتصال برای هر worker و سقف fd ۶۵۵۳۵) و compose برای هر دو کانتینر
`gateway` و `web` مقدار `ulimit nofile` را ۶۵۵۳۵ می‌گذارد. هر اتاق باز یک سوکت در nginx و
یکی در Node نگه می‌دارد، پس سقف قدیمی ۱۰۲۴ عملاً حدود ۸۰۰ تا ۱۰۰۰ بازیکن هم‌زمان بود.

اگر روزی nginx بیرون Docker اجرا شد، معادل `/etc/nginx/nginx.conf` روی Ubuntu این است
(فقط بخش main/events/http؛ serverها در `conf.d`/`sites-enabled` می‌مانند):

```nginx
user www-data;
worker_processes auto;
worker_rlimit_nofile 65535;

events {
    worker_connections 8192;
    multi_accept on;
}

http {
    include /etc/nginx/mime.types;
    include /etc/nginx/conf.d/*.conf;
    include /etc/nginx/sites-enabled/*;
    default_type application/octet-stream;
    sendfile on;
    keepalive_timeout 65;
}
```

و برای واحد systemd یک drop-in بساز:

```ini
# /etc/systemd/system/nginx.service.d/limit-nofile.conf
[Service]
LimitNOFILE=65535
```

سپس `systemctl daemon-reload && systemctl restart nginx`. این تغییر عمداً روی هیچ سروری
اجرا نشده است.

---

## ۶) [منسوخ] CDN آروان

این بخش دیگر معتبر نیست. دامنه در Cloudflare حالت DNS-only است و ترافیک از CDN
عبور نمی‌کند. رکورد `A/AAAA` را مستقیم به IP سرور بده و پروکسی را خاموش بگذار.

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

همان دستور deploy (بخش ۵). ساخت ایمیج روی لپ‌تاپ است؛ روی سرور فقط load/pull و
restart انجام می‌شود.

---

## ۹) بکاپ و نگهداری

پلن Free سوپابیس بکاپ خودکار ندارد. بکاپ روی خود ابرک هم کافی نیست: اگر سرور حذف
شود یا کیف پول آروان صفر شود، همان فایل هم از دست می‌رود. پس سه لایه داریم:

1. **روزانه روی ابرک**: `pg_dump` از schema `public` و یک اسنپ‌شات کامل از باکت
   `profile-avatars` (آواتارها در Storage هستند، نه در دیتابیس)، تأیید با
   `pg_restore --list`، نگهداری ۱۴ روز.
2. **رمزنگاری**: دامپ با `age` رمز می‌شود؛ فقط کلید عمومی روی سرور است و کلید خصوصی
   آفلاین (لپ‌تاپ/پسورد منیجر) می‌ماند.
3. **کپی بیرونی**: با `rclone` به باکت آروان؛ مسیرها `daily/`، `monthly/` و `yearly/`
   هستند و lifecycle باکت ۹۰ روز/۲۴ ماه/۵ سال را نگه می‌دارد. `rsync` به لپ‌تاپ/NAS
   هم پشتیبانی می‌شود.
4. **تست ریستور ماهانه**: دامپ در یک Postgres موقت داخل Docker ریستور می‌شود و تعداد
   `games` و `profiles` با زمان بکاپ مقایسه می‌شود.

**حداقل دادهٔ قابل از دست رفتن (RPO):** روی پلن فعلی Supabase، بازیابی نقطه‌ای (PITR)
در دسترس نیست؛ PITR فقط روی پلن Pro با افزونهٔ پولی و compute حداقل Small فعال می‌شود.
پس RPO برابر فاصلهٔ دامپ‌هاست: `BACKUP_INTERVAL_HOURS` در `.env.backup` (پیش‌فرض ۲۴
ساعت). اگر یک روز تاریخ زیاد است، آن را کم کن (مثلاً ۶)؛ هر دامپ اضافه، یک کپی بیرونی
بیشتر است و فضای باکت را مصرف می‌کند.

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

### نسخهٔ لپ‌تاپ

باکت آروان تنها کپی بیرونی نیست: لپ‌تاپ اپراتور هم همان دامپ‌های رمزنگاری‌شده را آینه
می‌کند. کلید خصوصی `age` روی لپ‌تاپ است، پس این تنها نسخه‌ای است که مستقیم قابل
رمزگشایی و ریستور است.

```bash
scripts/pull-backups.sh
launchctl bootstrap gui/$(id -u) \
  ~/Library/LaunchAgents/ir.chillichess.backup-pull.plist
```

فایل plist در `deploy/macos/` است؛ آن را در `~/Library/LaunchAgents/` بگذار تا هر ۶
ساعت اجرا شود. فقط `.dump.age` منتقل می‌شود؛ دامپ خام روی دیسک root-only سرور می‌ماند.
برای توقف: `launchctl bootout gui/$(id -u)/ir.chillichess.backup-pull`.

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
Auth را جدا نگه دار. آواتارها هم هر اجرا از Storage برداشته و همراه دامپ آرشیو
می‌شوند (`chillichess-storage-*.tar.gz.age`)، و برای رمزگشایی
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
| خطای ۵۰۲ از nginx | `curl -s http://<IP>/api/live`؛ اگر جواب نداد gateway یا فایروال |
| همه‌چیز ۵۰۲ | `docker compose -f deploy/arvan/docker-compose.yml logs --tail 80 gateway web` |
| بازی ذخیره نمی‌شود | `/api/health` و لاگ `web`؛ معمولاً کلید Supabase |
| کمبود حافظه/OOM | `docker stats`؛ `WEB_MEM_LIMIT` و swap را بررسی کن |
| فایل‌های ربات کند می‌آیند | کش ۳۰ روزهٔ gateway در بخش ۵.۱ |
| ریدایرکت بی‌پایان | پروکسی Cloudflare باید خاموش (DNS-only) باشد و گواهی nginx معتبر |
| Supabase کند است | `curl -w '%{time_total}\n' https://<project>.supabase.co/rest/v1/` |

---

## ۱۱) [منسوخ] پروکسی کلادفلر

پروکسی Cloudflare نباید روشن شود؛ برای کاربران ایرانی سایت را کند یا غیرقابل‌دسترس
می‌کند. رکوردها DNS-only می‌مانند و گواهی، Let's Encrypt روی nginx است.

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
