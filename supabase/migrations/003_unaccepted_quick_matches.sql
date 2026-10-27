-- The dashboard's "درخواست‌های بی‌پاسخ" card: quick-match requests no one sat down in.
--
-- The trace already exists in `games`. A quick match is created with `matchmaking_open`
-- and an expiry stamped at ten minutes; when nobody has taken the second seat by then,
-- the site's own maintenance closes it with the reason "aborted: no opponent joined" and
-- the row — the player who asked and the control they asked for — stays readable. This
-- function is that read, in one place:
--
--   - a closed quick match whose reason says nobody came, or
--   - a still-waiting one whose expiry has passed but maintenance has not run yet,
--     counted too, so the panel does not pretend a request never existed just because
--     nothing has folded it.
--
-- Lobby games are excluded on purpose (`matchmaking_open` is what tells a queued request
-- from a published one) and so are requests that are still live and could still be
-- accepted — those are what /admin/games?status=waiting already shows.
--
-- `limit 300` bounds the panel: a week-old page the reader will not scroll is a read the
-- hosted project can ill afford.

create or replace function unaccepted_quick_matches()
returns table (
  room_id text,
  player_id text,
  player_name text,
  time_control_ms integer,
  increment_ms integer,
  requested_at timestamptz,
  closed_at timestamptz,
  still_waiting boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    g.room_id,
    g.white_player_id,
    g.white_player->>'name',
    g.time_control_ms,
    g.increment_ms,
    g.created_at,
    case when g.status = 'waiting' then null else g.updated_at end,
    g.status = 'waiting'
  from games g
  where g.matchmaking_open
    and coalesce(g.opponent_is_bot, false) = false
    and (
      (g.status = 'waiting' and g.matchmaking_expires_at < now())
      or (
        g.status <> 'waiting'
        and g.draw_reason = 'aborted: no opponent joined'
      )
    )
  order by g.created_at desc
  limit 300;
$$;

revoke all on function unaccepted_quick_matches() from anon, authenticated;
