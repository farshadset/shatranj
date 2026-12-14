-- Which games were audited, by which engine, by whom.
--
-- The anti-cheat review itself lives where it always has (game_strength_analyses
-- and the player histories). This table is the record around it: it is what the
-- daily sampler reads to avoid doing the same game twice, what the server reads
-- to know whether the owner's laptop already covered the day, and what an
-- administrator can show later to answer "who ran this analysis, when, with
-- which engine".
--
-- No message or player content is here: a room id, a day, a source, a runner
-- name and the engine's identity.
create table if not exists public.anti_cheat_audit_games (
  room_id text primary key,
  audit_day date not null,
  source text not null check (source in ('laptop', 'server')),
  runner text not null,
  engine_variant text not null,
  engine_sha256 text,
  engine_depth integer not null,
  created_at timestamp with time zone not null default now()
);

create index if not exists anti_cheat_audit_games_day_idx
  on public.anti_cheat_audit_games (audit_day, source);

alter table public.anti_cheat_audit_games enable row level security;

revoke all on table public.anti_cheat_audit_games from anon, authenticated;
grant select, insert, update, delete on table public.anti_cheat_audit_games to service_role;

-- Metadata, but still kept bounded: two years is longer than any ban it could
-- have justified, and the daily sample is a handful of rows.
create or replace function public.prune_anti_cheat_audit_games_batch(
  p_retain_days integer default 730,
  p_batch_size integer default 2000
)
returns integer
language plpgsql
security definer
set search_path = public
as $function$
declare
  removed integer;
  batch_size integer := greatest(1, least(coalesce(p_batch_size, 2000), 10000));
begin
  delete from public.anti_cheat_audit_games
   where room_id in (
     select room_id
       from public.anti_cheat_audit_games
      where created_at < now() - make_interval(days => greatest(1, coalesce(p_retain_days, 730)))
      order by created_at
      limit batch_size
   );
  get diagnostics removed = row_count;
  return removed;
end;
$function$;

revoke all on function public.prune_anti_cheat_audit_games_batch(integer, integer)
  from public, anon, authenticated;
grant execute on function public.prune_anti_cheat_audit_games_batch(integer, integer) to service_role;

notify pgrst, 'reload schema';
