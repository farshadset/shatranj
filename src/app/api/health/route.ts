import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { isSupabasePersistenceAvailable } from '@/lib/profile/supabase-persistence'
import { getChessRuntimeConfig } from '@/lib/chess/runtime-config'

export const dynamic = 'force-dynamic'

/**
 * Reports how the chess API is currently storing state.
 *
 * The store mode matters operationally: rooms used to live in a process-local Map,
 * which silently lost every game whenever a function instance was recycled. Now
 * they live in Postgres, and `supabaseConfigured: false` is the signal that the
 * service role key is missing and the API will refuse writes.
 */
export async function GET(): Promise<Response> {
  const runtime = getChessRuntimeConfig()
  const supabaseConfigured = isSupabasePersistenceAvailable()

  let reachable = false
  let detail: string | null = null

  if (supabaseConfigured) {
    try {
      // Reading a room that does not exist is enough to prove the round trip works.
      await getSupabaseRoomService().getRoomSnapshot('__healthcheck__')
      reachable = true
    } catch (error: unknown) {
      const apiError = error as { code?: string }
      // ROOM_NOT_FOUND still proves the database answered the query.
      reachable = apiError?.code === 'ROOM_NOT_FOUND'
      detail = reachable ? null : (apiError?.code ?? 'UNREACHABLE')
    }
  } else {
    detail = 'MISSING_CREDENTIALS'
  }

  return Response.json(
    {
      ok: reachable,
      now: new Date().toISOString(),
      nodeEnv: process.env.NODE_ENV ?? 'unknown',
      runtime: {
        storeMode: 'supabase-postgres',
        singleInstanceOnly: false,
        supabaseConfigured,
        supabaseReachable: reachable,
        detail,
        // Concurrent writes are serialized per room by a Postgres advisory lock and
        // guarded by a version compare, so no extra instance coordination is needed.
        concurrentWritesSafe: supabaseConfigured && reachable,
      },
      legacyInMemoryConfig: {
        note: 'Retained only for the removed process-local store; unused in production.',
        enforceSingleInstance: runtime.enforceSingleInstance,
        webConcurrency: runtime.webConcurrency,
        roomStoreMaxRooms: runtime.roomStoreMaxRooms,
        roomStoreTtlMs: runtime.roomStoreTtlMs,
        redisConfigured: Boolean(runtime.redisUrl),
      },
    },
    { status: reachable ? 200 : 503 }
  )
}
