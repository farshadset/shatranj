import { cookies } from 'next/headers'

import { jsonResponse, normalizeRoomId, parseJson } from '@/lib/chess/http'
import { PLAYER_SESSION_COOKIE, verifyPlayerToken } from '@/lib/auth/session'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import {
  recordClientAnalysis,
  type ClientSideClaim,
} from '@/lib/chess/anti-cheat/fair-play'

/**
 * A browser's analysis of one of its own finished games.
 *
 * Stored as a claim, not a verdict: the row is marked against the server's own
 * measurement later, and a disagreement is evidence for a person, never an
 * automatic punishment. The endpoint only accepts a claim from an account that
 * actually sat in the room, so one player cannot attach a claim to another's game.
 *
 * One in ten claims, and every claim that describes unusually accurate play, is
 * queued for the server's full engine pass. That is the audit: the browser saves
 * the engine time on the rest, and a tampered claim has a real chance of being
 * measured anyway.
 */
export const dynamic = 'force-dynamic'

/** Share of ordinary claims the server re-measures. */
const AUDIT_SAMPLE_RATE = 0.1
/** Mean centipawn loss below this is accurate enough to deserve a server look. */
const AUDIT_ACCURACY_CP = 15

function numberIn(value: unknown, min: number, max: number): number | null {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return null
  return Math.round(parsed * 100) / 100
}

function sideClaim(value: unknown): ClientSideClaim {
  const source = (value ?? {}) as Record<string, unknown>
  return {
    meanCpLoss: numberIn(source.meanCpLoss, 0, 2000),
    p25Elo: numberIn(source.p25Elo, -1000, 4000),
    thinkCv: numberIn(source.thinkCv, 0, 100),
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ roomId: string }> },
): Promise<Response> {
  const roomId = normalizeRoomId((await context.params).roomId)
  if (!roomId) {
    return jsonResponse({ error: { code: 'INVALID_ROOM', message: 'roomId is required.' } }, 400)
  }

  const username = await verifyPlayerToken((await cookies()).get(PLAYER_SESSION_COOKIE)?.value)
  if (!username) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'برای ثبت تحلیل باید وارد حساب شوید.' } },
      401,
    )
  }

  const admin = getSupabaseAdmin()
  if (!admin) {
    return jsonResponse(
      { error: { code: 'PERSISTENCE_UNAVAILABLE', message: 'دیتابیس در دسترس نیست.' } },
      503,
    )
  }

  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('rating_key')
    .eq('normalized_username', username.toLowerCase())
    .maybeSingle()
  const ratingKey = (profile as { rating_key?: string | null } | null)?.rating_key
  if (profileError || !ratingKey) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'حساب پیدا نشد.' } },
      401,
    )
  }
  const playerKey = `u:${ratingKey}`

  // Only a player who sat in this room may file a claim about it.
  const { data: sessions } = await admin
    .from('game_sessions')
    .select('client_id')
    .eq('room_id', roomId)
  const seated = (sessions ?? []).some(
    (row) => (row as { client_id?: string | null }).client_id === playerKey,
  )
  if (!seated) {
    return jsonResponse(
      { error: { code: 'NOT_SEATED', message: 'شما در این بازی جایگاه ندارید.' } },
      403,
    )
  }

  const body = await parseJson<{
    engine?: unknown
    depth?: unknown
    moveCount?: unknown
    white?: unknown
    black?: unknown
    detail?: unknown
  }>(request)

  const engine =
    typeof body.engine === 'string' && body.engine.trim().length > 0
      ? body.engine.trim().slice(0, 60)
      : 'stockfish-19-lite-single'
  const depth = numberIn(body.depth, 1, 40)
  const moveCount = numberIn(body.moveCount, 0, 1000)
  const white = sideClaim(body.white)
  const black = sideClaim(body.black)
  const detail =
    body.detail && typeof body.detail === 'object' && !Array.isArray(body.detail)
      ? (body.detail as Record<string, unknown>)
      : null

  try {
    await recordClientAnalysis({
      roomId,
      playerKey,
      engine,
      depth: depth === null ? null : Math.round(depth),
      moveCount: moveCount === null ? null : Math.round(moveCount),
      white,
      black,
      detail,
    })
  } catch (error) {
    console.warn('[fair-play] could not store a client analysis', roomId, error)
    return jsonResponse(
      { error: { code: 'STORE_FAILED', message: 'ثبت تحلیل ممکن نشد.' } },
      500,
    )
  }

  // The audit: re-measure a sample, and anything that looks too accurate.
  const accurate =
    (white.meanCpLoss !== null && white.meanCpLoss < AUDIT_ACCURACY_CP) ||
    (black.meanCpLoss !== null && black.meanCpLoss < AUDIT_ACCURACY_CP)
  const audit = accurate || Math.random() < AUDIT_SAMPLE_RATE
  if (audit) {
    const { data: game } = await admin
      .from('games')
      .select('status')
      .eq('room_id', roomId)
      .maybeSingle()
    if (game?.status && game.status !== 'active' && game.status !== 'waiting') {
      try {
        const { queueAnalysis } = await import('@/lib/chess/anti-cheat/worker')
        await queueAnalysis(roomId)
      } catch (error) {
        console.warn('[fair-play] could not queue the audit of', roomId, error)
      }
    }
  }

  return jsonResponse({ ok: true, audit }, 202)
}
