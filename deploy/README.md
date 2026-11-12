# استقرار سایت (لپتاپ ← Hetzner) با Cloudflare Tunnel

> برای استقرار روی **آروان‌کلاد** (ابرک + CDN، بدون تانل) راهنمای جداگانه هست:
> [`deploy/arvan/README.md`](arvan/README.md) — با `CHESS_STACK=arvan deploy/sync-to-server.sh`.

یک `docker-compose.yml` برای همه‌ی ماشین‌ها. فقط `.env.production` هر ماشین فرق دارد
(`TUNNEL_TOKEN` مخصوص همان ماشین).

سه سرویس: `web` (سایت)، `cloudflared` (تانل خروجی؛ هیچ پورتی باز نمی‌شود)، `cron` (جایگزین
cron های Vercel: تحلیل ضدتقلب هر ۱۵ دقیقه، بستن بازی‌های رهاشده هر ۶ ساعت).

## قاعده‌ی مهم: تست فقط روی Supabase لوکال

`.env.production` به Supabase **هاست‌شده** وصل است و `cron` در آن هر ۱۵ دقیقه روی دیتابیس
می‌نویسد. پس تا وقتی سایت واقعاً سرو نمی‌شود، `deploy/up.sh` را اجرا نکن. برای تست از
`npm run db:local` + `npm test` استفاده کن. برای تست ایمیج بدون خطر، `web` را تنها و با یک
env لوکال اجرا کن (پایین، بخش «تست ایمیج»).

## راه‌اندازی روی لپتاپ

1. **ساخت تانل** (Cloudflare، حساب خودت): Zero Trust ← Networks ← Tunnels ← Create tunnel ←
   Cloudflared. اسم: `laptop`. توکن را کپی کن.
2. **Public hostname** همان تانل: `chillichess.ir` و `www.chillichess.ir`، سرویس
   `HTTP` ← `web:3000`. (آدرس `web` یعنی سرویس داخل compose.)
3. `cp deploy/env.production.example .env.production` و مقدارها را پر کن
   (`TUNNEL_TOKEN` و کلیدهای Supabase **هاست‌شده**). `.env.production` از قبل ساخته شده و فقط
   `TUNNEL_TOKEN` را کم دارد.
4. `deploy/up.sh` (اولین build چند دقیقه طول می‌کشد).
5. `deploy/laptop-keepawake.sh on` تا لپتاپ نخوابد. OrbStack را روی «Start at login» بگذار.

بررسی: `curl -s http://127.0.0.1:3000/api/live` و `docker compose ps`.

## کش فایل‌های سنگین در Cloudflare

مدل ربات و wasm حدود ۵۰ تا ۸۰ مگابایت‌اند و `.onnx` جزو پسوندهای کش‌شده‌ی پیش‌فرض نیست.
Caching ← Cache Rules ← Create rule: وقتی `URI Path` با `/models/` یا `/ort/` یا `/engine/` شروع
شود، «Eligible for cache» و «Respect origin TTL». بدون این، هر دانلود از لپتاپ رد می‌شود.

## اضافه کردن Hetzner (بعداً)

سرور **x86** (CX/CPX) بگیر، Debian/Ubuntu.

```bash
ssh root@<ip> 'bash -s' < deploy/hetzner-setup.sh      # یک بار
# روی سرور: /opt/chillichess/.env.production  (با توکن یک تانل جدید به اسم hetzner)
deploy/sync-to-server.sh root@<ip>                      # هر بار که کد عوض شد
```

### Failover با اولویت (لپتاپ اول، Hetzner پشتیبان)

دو تانل را در یک Load Balancer بگذار (افزونه‌ی پولی Cloudflare):

1. هر تانل یک hostname داخلی بگیرد: `origin-laptop.chillichess.ir`، `origin-hetzner.chillichess.ir`
   (سرویس `web:3000`). رکوردهای CNAME خودکار `chillichess.ir` و `www` را از تانل‌ها پاک کن.
2. دو Pool: `laptop` (اولویت ۱) و `hetzner` (اولویت ۲). Endpoint هر کدام
   `<UUID تانل>.cfargotunnel.com` و Host header برابر hostname داخلی همان تانل.
3. Monitor: HTTPS، مسیر `/api/live`، کد 200، Host header همان hostname داخلی.
4. Load Balancer روی `chillichess.ir` و `www`، Steering = Off (failover).

چرا یک تانل با دو connector نه: کلادفلر ترافیک را بین هر دو پخش می‌کند، ولی اپ فقط یک سرور
فعال را تحمل می‌کند (پروفایل کاربران در حافظه‌ی هر پروسه ساخته و کامل بازنویسی می‌شود).

## تست ایمیج روی دیتابیس لوکال

```bash
# env لوکال: همان کلیدهای .env.local با host.docker.internal به جای 127.0.0.1 (ignore شده در git)
docker run -d --name web-localtest --env-file .env.docker-local \
  -p 127.0.0.1:3010:3000 --add-host host.docker.internal:host-gateway chillichess-web:local
curl -s http://127.0.0.1:3010/api/health
docker rm -f web-localtest
```

## محدودیت‌ها

- نسخه‌ی ایمیج روی آرم (Apple Silicon) و x86 هر دو کار می‌کند؛ فیلتر آواتار با TensorFlow.js
  خالص JavaScript اجرا می‌شود، نه `tfjs-node`، چون آن فقط روی x86 با AVX کار می‌کند.
- `ENGINE_DAILY_BUDGET_SECONDS` برای Vercel بود؛ روی سرور خودت فقط جلوی حلقه‌ی بی‌پایان را بگیرد.
  مایگریشن `supabase/migrations/20261105_engine_budget.sql` باید روی دیتابیس هاست‌شده اعمال
  شده باشد، وگرنه لاگ هشدار می‌دهد (بازی خراب نمی‌شود).
