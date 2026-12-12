# استقرار سایت (آروان)

Production runs only on **ArvanCloud**: the ekon server at `193.176.243.70`,
nginx on 80/443, and the Next.js web container. The detailed procedure lives in
[`deploy/arvan/README.md`](arvan/README.md).

```bash
deploy/arvan/build-image.sh --local          # build on the laptop
CHESS_STACK=arvan deploy/up.sh               # run on the server
```

DNS: `chillichess.ir` and `www` are plain A records to `193.176.243.70`
(DNS-only, no Cloudflare proxy). The Cloudflare tunnel path has been removed from
this repository; do not re-add it. The laptop never hosts the site.

## قاعده‌ی مهم: تست فقط روی Supabase لوکال

`.env.production` به Supabase **هاست‌شده** وصل است و `cron` در آن روی دیتابیس
می‌نویسد. پس تا وقتی سایت واقعاً سرو نمی‌شود، `deploy/up.sh` را روی هاست اجرا نکن.
برای تست از `npm run db:local` + `npm test` استفاده کن. برای تست ایمیج بدون خطر،
`web` را تنها و با یک env لوکال اجرا کن (پایین، بخش «تست ایمیج»).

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
- `ENGINE_DAILY_BUDGET_SECONDS` فقط جلوی حلقه‌ی بی‌پایان یا مصرف غیرمنتظره را می‌گیرد؛
  مقدار تولیدی در `env.production.example` آمده است. مایگریشن
  `supabase/migrations/20261105_engine_budget.sql` باید روی دیتابیس هاست‌شده اعمال
  شده باشد، وگرنه لاگ هشدار می‌دهد (بازی خراب نمی‌شود).
