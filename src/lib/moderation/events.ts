import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import type { ChatBlockCategory } from './chat-filter'

/**
 * A record that the content filter refused something.
 *
 * What is kept: the seat or account that tried, the category, the kind of field,
 * the room and the time. What is never kept: the text (or image) itself. An
 * administrator can therefore see that one account has been refused thirty times
 * this week, and in which category, without the panel becoming a second copy of
 * the material the filter exists to keep out.
 *
 * Written from the request path, so it must never fail the request: a missing
 * database or a failed insert is a warning in the server log, not an error the
 * player sees. The insert is service-role only; the table has no public grant.
 */
export type ModerationScope =
  | 'chat'
  | 'username'
  | 'player-name'
  | 'club'
  | 'club-hub'
  | 'classroom'
  | 'classroom-name'

export interface ModerationBlockInput {
  scope: ModerationScope
  category: ChatBlockCategory
  /** The durable identity: a seat key (`u:`/`g:`) or an account username. Never a token. */
  actorKey?: string | null
  /** The display name at the time, so the panel's row is readable. */
  actorName?: string | null
  roomId?: string | null
}

export async function recordModerationBlock(input: ModerationBlockInput): Promise<void> {
  const admin = getSupabaseAdmin()
  if (!admin) return
  try {
    const { error } = await admin
      .from('moderation_events' as never)
      .insert({
        scope: input.scope,
        category: input.category,
        actor_key: input.actorKey ?? null,
        actor_name: input.actorName ?? null,
        room_id: input.roomId ?? null,
      } as never)
    if (error) {
      console.warn('[moderation] block not recorded:', error.message)
    }
  } catch (error) {
    console.warn('[moderation] block not recorded:', error)
  }
}
