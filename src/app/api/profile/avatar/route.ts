import { getUserStore } from '@/lib/profile/user-store'
import { hydrateProfileStore } from '@/lib/profile/persistence'
import {
  moderateAvatarImage,
  type AvatarModerationResult,
} from '@/lib/profile/avatar-moderation'
import {
  getSupabaseAdmin,
  stableProfileId,
} from '@/lib/profile/supabase-persistence'
import { guardPlayerSession } from '@/lib/auth/player-session-guard'
import {
  TaskLimitError,
  TaskLimiter,
  taskLimiterEnvInt,
} from '@/lib/server/task-limiter'

/**
 * The avatar route: one deterministic object per account in the Supabase Storage
 * `profile-avatars` bucket, keyed by the stable profile uuid and served back
 * through this route so the browser never learns the bucket's location or the
 * service role behind it.
 *
 * Security posture:
 * - The caller must own the player session named in the form, so knowing a
 *   username is not enough to replace that account's face.
 * - The uploaded bytes are sniffed by signature, not by the client's claimed
 *   content type — a `.png` of HTML or a polyglot is refused before it leaves
 *   the request.
 * - A hard size ceiling rejects oversized uploads before they are read whole.
 * - A per-username upload budget blunts scripted abuse between hydrations.
 * - The object key is a server-derived uuid, so a hostile username can never
 *   steer a write outside the avatar folder.
 */

const BUCKET_NAME = 'profile-avatars'
/** A 512×512 WebP at a sane quality lands far under this; anything larger is a signal. */
const MAX_IMAGE_BYTES = 512 * 1024
const MAX_UPLOADS_PER_WINDOW = 5
const UPLOAD_WINDOW_MS = 10 * 60 * 1000

// The model runs on the pure-JS CPU backend, so one inference already occupies most
// of a core. Queue at most one upload behind it and refuse the rest rather than
// letting a burst of avatars starve the rest of the process.
const avatarModerationLimiter = new TaskLimiter({
  limit: taskLimiterEnvInt('AVATAR_MODERATION_CONCURRENCY', 1, 1, 2),
  maxQueue: taskLimiterEnvInt('AVATAR_MODERATION_QUEUE', 1, 0, 4),
  waitTimeoutMs: taskLimiterEnvInt('AVATAR_MODERATION_WAIT_MS', 5_000, 1_000, 30_000),
  retryAfterSeconds: 5,
})

type ImageKind = { ext: 'webp' | 'jpg' | 'png'; contentType: string }

/** Reads the file's own opening bytes; the client's type header is not trusted. */
function detectImageKind(bytes: Uint8Array): ImageKind | null {
  const isJpeg =
    bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  if (isJpeg) {
    return { ext: 'jpg', contentType: 'image/jpeg' }
  }
  const isPng =
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  if (isPng) {
    return { ext: 'png', contentType: 'image/png' }
  }
  const isWebp =
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  if (isWebp) {
    return { ext: 'webp', contentType: 'image/webp' }
  }
  return null
}

/** In-process upload budget per normalized username; restart resets it. */
const uploadLog = new Map<string, number[]>()

function isOverUploadBudget(normalized: string): boolean {
  const now = Date.now()
  const stamps = (uploadLog.get(normalized) ?? []).filter(
    (stamp) => now - stamp < UPLOAD_WINDOW_MS
  )
  if (stamps.length >= MAX_UPLOADS_PER_WINDOW) {
    uploadLog.set(normalized, stamps)
    return true
  }
  stamps.push(now)
  uploadLog.set(normalized, stamps)
  return false
}

let avatarBucketChecked = false

/** Creates the public read bucket the first time an upload needs it. */
async function ensureAvatarBucket(
  client: NonNullable<ReturnType<typeof getSupabaseAdmin>>
): Promise<boolean> {
  if (avatarBucketChecked) {
    return true
  }
  const { data: existing } = await client.storage.getBucket(BUCKET_NAME)
  if (!existing) {
    const { error } = await client.storage.createBucket(BUCKET_NAME, {
      public: true,
      fileSizeLimit: MAX_IMAGE_BYTES,
    })
    if (error) {
      // A parallel request may have won the create; only a real failure stops us.
      const { data: racy } = await client.storage.getBucket(BUCKET_NAME)
      if (!racy) {
        console.error(`[Avatar] bucket create failed: ${error.message}`)
        return false
      }
    }
  }
  avatarBucketChecked = true
  return true
}

function avatarObjectPath(normalizedUsername: string, ext: string): string {
  return `${stableProfileId(normalizedUsername)}/avatar.${ext}`
}

export const runtime = 'nodejs'

export async function GET(request: Request): Promise<Response> {
  const { searchParams } = new URL(request.url)
  const username = (searchParams.get('username') ?? '').trim().toLowerCase()
  if (!username) {
    return Response.json(
      { error: { code: 'INVALID_REQUEST', message: 'نام کاربری الزامی است.' } },
      { status: 400 }
    )
  }

  const client = getSupabaseAdmin()
  if (!client) {
    return Response.json(
      { error: { code: 'UNAVAILABLE', message: 'سرویس تصاویر در دسترس نیست.' } },
      { status: 503 }
    )
  }

  // The extensions an upload may have left behind. The newest is the one that
  // exists after the replace step, but the older one is kept until that step
  // prunes it, so both are probed rather than guessed.
  for (const ext of ['webp', 'png', 'jpg'] as const) {
    const { data, error } = await client.storage
      .from(BUCKET_NAME)
      .download(avatarObjectPath(username, ext))
    if (!error && data) {
      const bytes = await data.arrayBuffer()
      const kind: Record<typeof ext, string> = {
        webp: 'image/webp',
        png: 'image/png',
        jpg: 'image/jpeg',
      }
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': kind[ext],
          // Replaced objects keep their key, so readers get a short freshness
          // window and revalidate rather than caching a replaced face for a day.
          'Cache-Control': 'public, max-age=120',
        },
      })
    }
  }

  return Response.json(
    { error: { code: 'NOT_FOUND', message: 'تصویری برای این حساب نیست.' } },
    { status: 404 }
  )
}

export async function POST(request: Request): Promise<Response> {
  const client = getSupabaseAdmin()
  if (!client) {
    return Response.json(
      { error: { code: 'UNAVAILABLE', message: 'سرویس تصاویر در دسترس نیست.' } },
      { status: 503 }
    )
  }

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return Response.json(
      { error: { code: 'INVALID_REQUEST', message: 'درخواست باید multipart/form-data باشد.' } },
      { status: 400 }
    )
  }

  const username = String(form.get('username') ?? '').trim().toLowerCase()
  const file = form.get('file')

  if (!username || !(file instanceof Blob)) {
    return Response.json(
      { error: { code: 'INVALID_REQUEST', message: 'نام کاربری و فایل تصویر الزامی است.' } },
      { status: 400 }
    )
  }

  const guard = await guardPlayerSession(request, username, { mutation: true })
  if (guard) {
    return guard
  }

  const hydrationError = await hydrateProfileStore()
  if (hydrationError) {
    return hydrationError
  }

  // The account has to exist — the same question registration asks a new name.
  const existence = getUserStore().checkUsername({ username })
  if (existence.available) {
    return Response.json(
      { error: { code: 'USER_NOT_FOUND', message: 'کاربر موردنظر پیدا نشد.' } },
      { status: 404 }
    )
  }

  if (isOverUploadBudget(username)) {
    return Response.json(
      {
        error: {
          code: 'RATE_LIMITED',
          message: 'تعداد تلاش‌ها زیاد است؛ کمی بعد دوباره تلاش کنید.',
        },
      },
      { status: 429 }
    )
  }

  if (file.size === 0 || file.size > MAX_IMAGE_BYTES) {
    return Response.json(
      {
        error: {
          code: 'FILE_TOO_LARGE',
          message: 'حجم تصویر باید کمتر از ۵۱۲ کیلوبایت باشد.',
        },
      },
      { status: 400 }
    )
  }

  const bytes = new Uint8Array(await file.arrayBuffer())
  const kind = detectImageKind(bytes)
  if (!kind) {
    return Response.json(
      {
        error: {
          code: 'UNSUPPORTED_TYPE',
          message: 'فقط تصاویر WebP، JPEG یا PNG پذیرفته می‌شوند.',
        },
      },
      { status: 415 }
    )
  }

  // Moderation runs before the upload, so a refused face never lands in the
  // bucket and never replaces the old one. A model failure fails closed: the
  // alternative is a filter that silently accepts whatever broke detection.
  let moderation: AvatarModerationResult
  try {
    moderation = await avatarModerationLimiter.run(() => moderateAvatarImage(bytes))
  } catch (error) {
    if (error instanceof TaskLimitError) {
      return Response.json(
        {
          error: {
            code: error.code,
            message: 'بررسی تصویر در حال حاضر ظرفیت آزاد ندارد؛ کمی بعد دوباره تلاش کنید.',
          },
        },
        { status: error.status, headers: { 'Retry-After': String(error.retryAfterSeconds) } }
      )
    }
    console.error(`[Avatar] moderation failed: ${String(error)}`)
    return Response.json(
      {
        error: {
          code: 'UNAVAILABLE',
          message: 'بررسی تصویر در حال حاضر در دسترس نیست؛ کمی بعد دوباره تلاش کنید.',
        },
      },
      { status: 503 }
    )
  }
  if (!moderation.allowed) {
    if (moderation.reason === 'explicit') {
      console.warn(
        `[Avatar] rejected explicit upload for ${username}: ${JSON.stringify(moderation.scores)}`
      )
    }
    return Response.json(
      {
        error: {
          code: moderation.reason === 'explicit' ? 'IMAGE_REJECTED' : 'INVALID_IMAGE',
          message:
            moderation.reason === 'explicit'
              ? 'این تصویر برای تصویر پروفایل مناسب نیست. لطفاً تصویر دیگری انتخاب کنید.'
              : 'این تصویر قابل بررسی نیست؛ لطفاً تصویر دیگری انتخاب کنید.',
        },
      },
      { status: 422 }
    )
  }

  if (!(await ensureAvatarBucket(client))) {
    return Response.json(
      { error: { code: 'UNAVAILABLE', message: 'سرویس تصاویر در دسترس نیست.' } },
      { status: 503 }
    )
  }

  const newPath = avatarObjectPath(username, kind.ext)
  const { error: uploadError } = await client.storage
    .from(BUCKET_NAME)
    .upload(newPath, bytes, {
      contentType: kind.contentType,
      upsert: true,
    })
  if (uploadError) {
    console.error(`[Avatar] upload failed: ${uploadError.message}`)
    return Response.json(
      { error: { code: 'UPLOAD_FAILED', message: 'بارگذاری تصویر انجام نشد.' } },
      { status: 503 }
    )
  }

  // One face per account: an extension the upload superseded is pruned, so the
  // GET's three-way probe above always reads the fresh object from then on.
  for (const ext of ['webp', 'png', 'jpg'] as const) {
    if (ext === kind.ext) {
      continue
    }
    await client.storage
      .from(BUCKET_NAME)
      .remove([avatarObjectPath(username, ext)])
  }

  const version = Date.now()
  return Response.json(
    {
      ok: true,
      version,
      avatarUrl: `/api/profile/avatar?username=${encodeURIComponent(username)}&v=${version}`,
    },
    { status: 200 }
  )
}
