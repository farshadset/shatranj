# مهاجرت به Vercel + Supabase

این سند طرح اجرایی انتقال پروژه `chillichess` به Vercel و مهاجرت ذخیره‌سازی به Supabase است.

> **هشدار کلیدی:** پروژه در وضعیت فعلی **هیچ دیتابیسی ندارد**. تمام داده‌ها در فایل JSON و حافظه لامبدا هستند و هر سه روی Vercel خراب می‌شوند. تا وقتی گام‌های ۱ تا ۴ انجام نشده، دیپلوی روی Vercel یعنی از دست رفتن داده‌ها.

---

## ۰. وضعیت فعلی (یافته‌های ممیزی)

| مورد | وضعیت | فایل |
|---|---|---|
| ذخیره پروفایل | فایل `.profile-data/users.json` — روی Vercel فقط‌خواندنی، خطا بی‌صدا | `src/lib/profile/file-persistence.ts:5` |
| استور کاربران | `Map` داخل `global` — بین لامبداها مشترک نیست | `src/lib/profile/user-store.ts:87` |
| استور اتاق شطرنج | `Map` + نمونه‌یزنده `chess.js` — بین لامبداها مشترک نیست | `src/lib/chess/room-store.ts:156` |
| SSE | انتشار درون‌پروسه‌ای، با `maxDuration: 60` | `src/app/api/chess/rooms/[roomId]/events/route.ts:16` |
| احراز هویت پروفایل | فقط نام کاربری بدون توکن، کاملاً مورد اعتماد کلاینت | `src/lib/profile/user-store.ts:379` |
| هش پسورد | `sha256` بدون salt | `src/lib/profile/user-store.ts:159` |
| پنل ادمین | `retro`/`majid` به‌صورت متن ساده در مرورگر | `src/components/admin/admin-login.tsx:142` |
| کلاینت دیتابیس | **هیچ‌کدام** (`supabase`, `pg`, `prisma`, `redis` وجود ندارد) | `package.json` |
| `vercel.json` | ریجن `cdg1` معتبر است (پاریس، `eu-west-3`)؛ دیتابیس در `lhr1` (لندن) است | `vercel.json:5` |
| `next.config.js` | `output: 'standalone'` برای Docker لازم است ولی `npm start` را می‌شکند | `next.config.js:3` |

نکته مهم: علاوه بر `src/app/api/profile/route.ts`، دوازده مسیر دیگر (`login`, `register`, `friends/*`, `notifications` و ...) فقط حافظه را تغییر می‌دهند و اصلاً ذخیره نمی‌کنند؛ حتی در حالت محلی نوشتن از این مسیرها از بین می‌رود. این مسیرها باید در مهاجرت اصلاح شوند.

---

## گام ۱: اتصال MCP ساپابیس (انجام شد)

کانفیگ در `~/.config/opencode/opencode.jsonc` اضافه شد:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "supabase": {
      "type": "remote",
      "url": "https://mcp.supabase.com/mcp",
      "enabled": true
    }
  }
}
```

مراحل باقی‌مانده برای شما:

```bash
opencode mcp auth supabase     # پنجره مرورگر باز می‌شود، با اکانت ساپابیس لاگین کنید
```

سپس **opencode را کامل ببندید و دوباره باز کنید** (کانفیگ در زمان اجرا لود می‌شود).

بررسی وضعیت:

```bash
opencode mcp list              # باید ● supabase (authenticated) نشان دهد
```

محدود کردن به یک پروژه و فقط‌خواندنی (توصیه‌شده برای شروع):

```
https://mcp.supabase.com/mcp?project_ref=xxxxxxxxxxxx&read_only=true
```

> طبق مستندات ساپابیس: MCP را به دیتابیس production وصل نکنید. اول روی پروژه‌ی توسعه کار کنید.

---

## گام ۲: ساخت پروژه و جدول‌ها در ساپابیس

۱. از [supabase.com](https://supabase.com) یک پروژه بسازید (ناحیه نزدیک کاربران: اروپا `eu-central-1` یا آسیا).
۲. `Project Settings → API` را باز کنید و این سه مقدار را یادداشت کنید:
   - `Project URL`
   - `Publishable key` (کلید `anon`)
   - `Secret key` یا `service_role key`
۳. در SQL Editor این اسکیما را اجرا کنید:

```sql
-- پروفایل‌ها
create table public.profiles (
  id                   uuid primary key default gen_random_uuid(),
  username             text not null,
  normalized_username  text not null unique,
  password_hash        text,
  created_at           timestamptz not null default now(),
  last_active_at       timestamptz
);

-- دوستی‌ها (آرایه friends و درخواست‌ها را جایگزین می‌کند)
create table public.friendships (
  requester_id  uuid not null references public.profiles(id) on delete cascade,
  addressee_id  uuid not null references public.profiles(id) on delete cascade,
  status        text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at    timestamptz not null default now(),
  responded_at  timestamptz,
  primary key (requester_id, addressee_id)
);

-- دعوت بازی
create table public.game_invites (
  id                   uuid primary key default gen_random_uuid(),
  from_id              uuid not null references public.profiles(id) on delete cascade,
  to_id                uuid not null references public.profiles(id) on delete cascade,
  room_id              text not null,
  time_control_minutes int  not null,
  increment_seconds    int  not null,
  status               text not null default 'pending',
  created_at           timestamptz not null default now()
);

-- اعلان‌ها
create table public.profile_notifications (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles(id) on delete cascade,
  type            text not null,
  actor_username  text not null,
  read            boolean not null default false,
  created_at      timestamptz not null default now()
);

create index on public.friendships(addressee_id, status);
create index on public.game_invites(to_id, status);
create index on public.profile_notifications(user_id, read);
```

۴. RLS را روشن و سخت‌گیرانه نگه دارید؛ تمام دسترسی از سمت سرور با `service_role` انجام می‌شود:

```sql
alter table public.profiles             enable row level security;
alter table public.friendships          enable row level security;
alter table public.game_invites         enable row level security;
alter table public.profile_notifications enable row level security;
-- هیچ policy برای anon تعریف نمی‌شود؛ یعنی کلید anon از مرورگر هیچ دسترسی ندارد
```

---

## گام ۳: لایه ذخیره‌سازی Supabase

نصب:

```bash
npm i @supabase/supabase-js
```

فایل جدید `src/lib/profile/supabase-persistence.ts` که همان قرارداد `file-persistence.ts` را پیاده می‌کند (`readSnapshotFromFile` / `writeSnapshotToFile` / `isFilePersistenceAvailable`) تا کمترین تغییر ممکن لازم باشد:

```ts
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

let cached: SupabaseClient | null = null

export function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL?.trim()
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!url || !serviceRoleKey) return null
  cached ??= createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return cached
}

export function isSupabasePersistenceAvailable(): boolean {
  return getSupabaseAdmin() !== null
}
```

نگاشت مدل داده:

| فیلد فعلی (`RegisteredUser`) | جدول Supabase |
|---|---|
| `username`, `passwordHash`, `createdAt`, `lastActiveAt` | `profiles` |
| `friends: string[]` | ردیف‌های `friendships` با `status = 'accepted'` |
| `incomingRequests` / `outgoingRequests` | ردیف‌های `friendships` با `status = 'pending'` |
| `incomingGameInvites: GameInvite[]` | `game_invites` |
| `notifications` | `profile_notifications` |

تغییرات لازم در `src/app/api/profile/route.ts`:

- `hydrateStoreFromPersistence` اول `isSupabasePersistenceAvailable()` را امتحان کند، بعد فایل محلی، و در نهایت `PROFILE_STORE_URL`.
- `saveStoreToPersistence` روی Vercel **فقط** ساپابیس را بنویسد؛ فراخوانی `writeSnapshotToFile` باید داخل `if (process.env.VERCEL_ENV !== 'production')` باشد تا خطای بی‌صدای `EROFS` حذف شود (`route.ts:154`).
- دوازده مسیر دیگر که `getUserStore()` را صدا می‌زنند باید پس از هر تغییر، `saveStoreToPersistence()` را صدا بزنند وگرنه تغییرات در ساپابیس ثبت نمی‌شود.

نکته: کلید `service_role` هرگز نباید با پیشوند `NEXT_PUBLIC_` تعریف شود؛ فقط در محیط سرور.

---

## گام ۴: احراز هویت (امنیتی و جدا از دیتابیس)

وضعیت فعلی یک مشکل امنیتی است، نه فقط یک مشکل معماری: هر مسیر پروفایل نام کاربری را از پارامتر می‌گیرد و هیچ بررسی سمت سرور انجام نمی‌شود (`src/app/api/profile/route.ts:210`). یعنی هر کسی می‌تواند با تغییر یک پارامتر، پروفایل هر کس دیگری را بخواند یا تغییر دهد.

برای Vercel پیشنهاد: مهاجرت به **Supabase Auth**.

- `profiles.id` را به `auth.users.id` وصل کنید (حذف ستون مجزا و استفاده از `id references auth.users(id)`).
- هش پسورد دستی (`sha256` بدون salt) را حذف کنید و از `supabase.auth.signUp` / `signInWithPassword` استفاده کنید.
- در پنل ادمین، به‌جای مقایسه متن ساده، از RLS و یک ستون `role` در پروفایل استفاده کنید.

اگر این گام خارج از دامنه فعلی است، حداقل کاری که باید انجام شود این است که **پنل ادمین و مسیرهای پروفایل پشت احراز هویت واقعی قرار بگیرند** قبل از اینکه سایت عمومی شود.

---

## گام ۵: اتاق‌های شطرنج

اتاق شطرنج نمونه‌ی زنده `chess.js` را نگه می‌دارد، در `Map` نگه‌داری می‌شود و SSE آن درون‌پروسه‌ای است. روی Vercel این سه به‌طور مستقل می‌شکنند:

1. `getRoomOrThrow` به‌محض رسیدن درخواست به لامبدای دیگر، `404` می‌دهد.
2. SSE نمی‌تواند حرکتِ بازیکن روی اینستنس دیگر را به طرف مقابل برساند.
3. صفحه‌ی quick match همه‌ی اتاق‌ها را در همان پروسه می‌گردد.

سه گزینه، به‌ترتیب توصیه:

| گزینه | توضیح | ارزیابی |
|---|---|---|
| **الف (توصیه‌شده)** | بک‌اند Go را روی VPS فعلی (یا هر هاست دائمی) نگه دارید و `NEXT_PUBLIC_CHESS_API_BASE_URL` را به آن بدهید | کم‌هزینه‌ترین و مطمئن‌ترین؛ کد Go همین حالا پاریتی کامل دارد |
| ب | بازطراحی استور با Postgres + `Supabase Realtime` | پرکار: باید مدل داده‌ی اتاق بازنویسی شود و موتور بازی سریالیزه شود |
| ج | نگه‌داشتن Next روی Vercel و انتقال استور به Redis (Upstash) با پیاده‌سازی `redis` که الان عمداً خطا می‌دهد | متوسط؛ SSE همچنان محدودیت ۶۰ ثانیه‌ی پلن Hobby دارد |

پیشنهاد عملی: گزینه **الف** را اجرا کنید و گام‌های ۲ تا ۴ را برای پروفایل‌ها انجام دهید. نتیجه: سایت روی Vercel میزبانی می‌شود، پروفایل‌ها در Supabase پایدارند، و شطرنج آنلاین از بک‌اند Go سرویس می‌گیرد.

---

## گام ۶: اصلاح کانفیگ Vercel

`vercel.json` فعلی:

```json
{
  "buildCommand": "npm run build",
  "outputDirectory": ".next",
  "framework": "nextjs",
  "regions": ["cdg1"],
  "functions": {
    "src/app/api/chess/rooms/[roomId]/events/route.ts": {
      "maxDuration": 60
    }
  }
}
```

**اصلاح یک اشتباه قبلی:** ریجن `cdg1` ریجن OVH نیست؛ ریجن معتبر Vercel برای پاریس (`eu-west-3`) است و باید بماند. تنظیم پیشنهادی Vercel این است که تابع هم‌ریجن دیتابیس باشد؛ پروژه‌ی Supabase در `eu-west-2` یعنی `lhr1` (لندن). بنابراین گزینه‌ی بهینه:

```diff
-  "regions": ["cdg1"],
+  "regions": ["lhr1"],
```

هر دو اروپایی و با تأخیر کم هستند، پس تغییر اجباری نیست.

**`output: 'standalone'` را حذف نکنید.** رانتایم Next روی Vercel آن را نادیده می‌گیرد و برای دیپلوی مشکلی ایجاد نمی‌کند، اما `docker/web.Dockerfile` به `.next/standalone` نیاز دارد. تنها پیامدش این است که `npm start` محلی هشدار می‌دهد و باید با `node .next/standalone/server.js` اجرا شود (یا فقط برای تست، `output` را موقتاً بردارید).

همچنین بررسی کنید که `.vercelignore`، پوشه `go-server` را از آپلود کنار بگذارد (در حال حاضر هست و خوب است) تا `npm run go:build` روی Vercel اجرا نشود. این فایل اکنون `.env*` و `.profile-data` را هم مستثنا می‌کند تا کلید و هش پسورد آپلود نشود.

---

## گام ۷: متغیرهای محیطی

در Vercel → Project → Settings → Environment Variables:

```
SUPABASE_URL=https://xxxxxxxxxxxx.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<secret key>       # فقط سرور، هرگز NEXT_PUBLIC_
NEXT_PUBLIC_SUPABASE_ANON_KEY=<publishable key>   # فقط اگر Realtime سمت مرورگر لازم شد
NEXT_PUBLIC_CHESS_API_BASE_URL=https://api.your-domain.ir
```

پروژه از قبل به Vercel لینک است (`.vercel/project.json` با `projectName: chillichess`)، پس فقط `vercel env add` یا تنظیم از داشبورد لازم است.

---

## گام ۷.۵: دارایی‌های ربات Maia روی Vercel

**این گام را رد نکنید.** `npm run build` روی Vercel این دو دستور را اجرا نمی‌کند و
هیچ خطایی هم نمی‌دهد اگر جا بمانند.

| فایل | حجم | از کجا |
| --- | --- | --- |
| `public/models/maia3.onnx` | ۴۵MB | `MAIA_MODEL_URL` |
| `public/models/maia3-int8.onnx` | ۲۵MB | **خودمان می‌سازیم** — `npm run model:quantize` |
| `public/ort/ort-wasm-simd-threaded.{wasm,mjs}` | ۱۱MB | از `node_modules` |
| `public/ort/ort-wasm-simd-threaded.asyncify.{wasm,mjs}` | ۲۵MB | از `node_modules` |

`public/models/` و `public/ort/` در `.gitignore` هستند، پس روی Vercel وجود ندارند
مگر اینکه در build ساخته شوند یا در یک asset host آپلود شوند.

### راه پیشنهادی: build command را عوض کنید

```json
{
  "buildCommand": "npm run assets:fetch && npm run build"
}
```

ولی `assets:fetch` برای فایل int8 چیزی برای دانلود ندارد. یا:

- فایل int8 را روی یک asset host بگذارید و `MAIA_INT8_MODEL_URL` را ست کنید، یا
- در `buildCommand` قبل از `assets:fetch` بنویسید `pip install onnx onnxruntime==1.23.2 chess && npm run model:quantize` (اگر image بیلد پایتون دارد)، یا
- **ساده‌ترین و بی‌دردسر:** فایل را محلی با `npm run model:quantize` بسازید و در
  Vercel → Project → Settings → Build & Deployment اضافه کنید، یا در
  `.vercelignore` دست نزنید و به‌عنوان asset استاتیک از جایی سرو کنید.

اگر هیچ‌کدام نشد، دیپلوی خراب نیست: engine خودش به وزن‌های float16 برمی‌گردد و ربات
بازی می‌کند، فقط ۲۰ مگابایت سنگین‌تر برای کسانی که WebGPU ندارند.

### بعد از دیپلوی چک کنید

```bash
# ۲۰۰ یعنی وزن‌های int8 منتشر شده‌اند؛ ۴۰۴ یعنی نیستند
curl -sI https://your-domain.ir/models/maia3-int8.onnx | head -1
curl -sI https://your-domain.ir/ort/ort-wasm-simd-threaded.asyncify.wasm | head -1
```

**پین `onnxruntime==1.23.2` مهم است:** نسخه‌های جدیدتر کوانتیزر گرافی می‌نویسند که
`onnxruntime-web` نسخه‌ی ۱.۲۳ که سایت استفاده می‌کند نمی‌تواند باز کند.

---

## گام ۸: اعتبارسنجی

بعد از هر مرحله، همان چهار مجموعه تست موجود را اجرا کنید تا رگرسیون‌ها دیده شوند:

```bash
npm run build
PORT=3210 npm start                       # حالت production
BASE=http://127.0.0.1:3210 node /tmp/online-verify/api-verify.mjs      # ۹۳ تست
BASE=http://127.0.0.1:3210 node /tmp/online-verify/timeout-verify.mjs  # ۱۰ تست
BASE=http://127.0.0.1:3210 node /tmp/online-verify/fixes-verify.mjs    # ۱۱ تست
cd /tmp/online-verify/ui && BASE=http://127.0.0.1:3210 npx playwright test   # ۱۰ تست
```

تست دوم و سوم را هم روی خود بک‌اند Go اجرا کنید (`BASE=http://127.0.0.1:4000`) تا پاریتی حفظ شود.

---

## ترتیب پیشنهادی اجرا

1. `opencode mcp auth supabase` و تأیید اتصال
2. ساخت پروژه ساپابیس + اجرای اسکیما (گام ۲)
3. تصمیم درباره‌ی گزینه‌ی الف در گام ۵ (نگه‌داشتن Go روی VPS)
4. اصلاح `vercel.json` و `next.config.js` (گام ۶)
5. **انتشار دارایی‌های Maia (گام ۷.۵)** — بدون این، ربات حرکت نمی‌کند
6. پیاده‌سازی لایه ساپابیس (گام ۳) + اصلاح دوازده مسیر بدون ذخیره‌سازی
7. بازسازی احراز هویت (گام ۴)
8. تنظیم متغیرهای محیطی و دیپلوی
9. اجرای تست‌ها روی دامنه‌ی staging