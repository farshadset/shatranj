# راهنمای توسعه

## پیش‌نیازها

- Node.js 20+
- Docker یا OrbStack برای اجرای Supabase لوکال

## راه‌اندازی

```bash
npm install
npm run db:local     # Supabase لوکال را بالا می‌آورد و .env.local را به آن وصل می‌کند
npm run dev          # http://localhost:3001
```

## دستورات مفید

```bash
npm run dev:fresh      # ری‌استارت تمیز سرور توسعه و .next
npm run dev:doctor     # وضعیت CPU/RAM سرور و حجم .next
npm run db:local:status
npx tsc --noEmit
npm run lint
npm test               # E2E؛ فقط روی Supabase لوکال
```

## قواعد

- تست‌های E2E فقط روی Supabase لوکال اجرا می‌شوند؛ هرگز روی پروژهٔ hosted.
- `.env.local` و `.env.local.hosted` را commit نکن.
- قبل از کار پرخطر و در پایان هر session که فایل تغییر کرده: `npm run snapshot`.
- مستندات اصلی: `AGENTS.md` و `SUPABASE_LOCAL.md`.
