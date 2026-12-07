-- Browser analysis as a triage claim, and a way to keep a confirmed offender out.
--
-- The browser can measure a game far more cheaply than the server, but its
-- answer is produced by code the player controls. So it is stored as a claim,
-- never as a verdict: `agreement` stays null until the server's own engine pass
-- has measured the same game, and only then is it marked as matching or not.
-- Nothing in the product reads a client claim as evidence on its own.
--
-- What is kept is the measurement, not the claim's own conclusion: mean
-- centipawn loss, the implied Elo and the think-time regularity per side. Those
-- are the numbers the server also measures, so a disagreement can be seen
-- without trusting the client's arithmetic.
--
-- The submission is keyed by the player's stable identity (`u:<rating key>` or
-- `g:<client id>`), the same key ratings and anti-cheat history use.
create table if not exists public.client_analysis_submissions (
  id bigserial primary key,
  room_id text not null,
  player_key text not null,
  submitted_at timestamp with time zone not null default now(),
  engine text not null default 'stockfish-19-lite-single',
  depth integer,
  move_count integer,
  white_mean_cp_loss numeric,
  black_mean_cp_loss numeric,
  white_p25_elo numeric,
  black_p25_elo numeric,
  white_think_cv numeric,
  black_think_cv numeric,
  detail jsonb,
  -- Filled in by the worker after the server measured the same game.
  server_verdict text,
  server_white_mean_cp_loss numeric,
  server_black_mean_cp_loss numeric,
  server_white_deviation numeric,
  server_black_deviation numeric,
  agreement text,
  checked_at timestamp with time zone,
  constraint client_analysis_submissions_room_player_key
    unique (room_id, player_key),
  constraint client_analysis_submissions_agreement_check
    check (agreement is null or agreement in ('match', 'overclaim', 'mismatch'))
);

create index if not exists client_analysis_submissions_mismatch_idx
  on public.client_analysis_submissions (submitted_at desc)
  where agreement = 'mismatch';

alter table public.client_analysis_submissions enable row level security;

-- A ban on online play, issued by an administrator after fair-play review.
--
-- Deliberately not automatic. The evidence that a player tampered with an
-- analysis is statistical, and a wrong ban locks an honest person out for six
-- months; the panel shows the disagreement and a human decides.
create table if not exists public.online_play_bans (
  id bigserial primary key,
  player_key text not null,
  banned_until timestamp with time zone not null,
  reason text not null,
  created_at timestamp with time zone not null default now(),
  lifted_at timestamp with time zone,
  lifted_reason text
);

create index if not exists online_play_bans_active_idx
  on public.online_play_bans (player_key, banned_until desc)
  where lifted_at is null;

alter table public.online_play_bans enable row level security;

/**
 * The running ban for one identity, if any.
 *
 * Called on room creation and joins, so it is one indexed lookup and no writes.
 */
create or replace function public.active_play_ban(p_player_key text)
returns table(banned_until timestamp with time zone, reason text)
language sql
stable
security definer
set search_path = public
as $function$
  select b.banned_until, b.reason
    from public.online_play_bans b
   where b.player_key = p_player_key
     and b.lifted_at is null
     and b.banned_until > now()
   order by b.banned_until desc
   limit 1
$function$;

revoke all on function public.active_play_ban(text) from public, anon, authenticated;
grant execute on function public.active_play_ban(text) to service_role;
