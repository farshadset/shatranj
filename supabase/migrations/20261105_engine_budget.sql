-- The engine's caches must key on the question, not only on the board position.
--
-- With the bare position as the primary key, an answer written at one depth upserts
-- over the row another depth had just written: live evaluation writes depth 10,
-- best-move writes depth 16, the review reads 14 and 16. Every overwrite turned the
-- other reader's cache hit into a miss, so the same position was searched again and
-- again — a silent, structural cache-thrash that charged the whole cost to Active CPU.
alter table public.engine_answers
  drop constraint if exists engine_answers_pkey;

alter table public.engine_answers
  drop constraint if exists engine_answers_identity_key;

alter table public.engine_answers
  add constraint engine_answers_identity_key
  unique (position_key, engine_depth, engine_variant, answer_version);

-- The stored reviews have the same shape: one room's review at each depth and version.
alter table public.game_reviews
  drop constraint if exists game_reviews_pkey;

alter table public.game_reviews
  drop constraint if exists game_reviews_identity_key;

alter table public.game_reviews
  add constraint game_reviews_identity_key
  unique (room_id, engine_depth, review_version);

alter table public.provider_game_reviews
  drop constraint if exists provider_game_reviews_pkey;

alter table public.provider_game_reviews
  drop constraint if exists provider_game_reviews_identity_key;

alter table public.provider_game_reviews
  add constraint provider_game_reviews_identity_key
  unique (room_id, engine_depth, review_version);

-- The engine seconds the site has spent, per UTC day.
--
-- The one hard stop against a repeating account pause: Vercel pauses a Hobby team when
-- its rolling 30-day Active CPU passes four hours, and almost all of this project's
-- Active CPU is Stockfish searching inside serverless functions. A counter here lets
-- the request paths refuse an engine search before it runs and fall back to the
-- reader's own browser instead.
create table if not exists public.engine_budget (
  day date primary key default (now() at time zone 'utc')::date,
  seconds integer not null default 0,
  updated_at timestamp with time zone not null default now()
);

alter table public.engine_budget enable row level security;

grant all on public.engine_budget to service_role;

-- Adds p_seconds to today's total and returns the new total in one statement, so a
-- concurrent charge cannot lose its seconds.
--
-- Fractions, not whole seconds. A depth-8 anti-cheat search is 80ms; rounding that up
-- to one second per position charged a sixty-ply game forty times its real cost and
-- the daily budget would be spent on nothing.
create or replace function public.charge_engine_seconds(p_seconds numeric)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_seconds numeric;
begin
  insert into engine_budget (day, seconds)
    values ((now() at time zone 'utc')::date, greatest(0.0, p_seconds))
  on conflict (day) do update
    set seconds = engine_budget.seconds + greatest(0.0, p_seconds),
        updated_at = now()
  returning seconds into v_seconds;
  return v_seconds;
end;
$$;

-- Reads today's spent seconds, so a search is refused before the CPU is paid, not
-- discovered afterwards. Returns 0 on a day with no row yet.
create or replace function public.read_engine_seconds()
returns numeric
language sql
security definer
set search_path = public
as $$
  select coalesce(
    (select seconds from engine_budget
     where day = (now() at time zone 'utc')::date),
    0.0)
$$;

-- Old days are a record, not a token to reclaim; rows older than a month drop off here.
create or replace function public.prune_engine_budget()
returns void
language sql
security definer
set search_path = public
as $$
  delete from engine_budget
    where day < (now() at time zone 'utc')::date - interval '35 days';
$$;

revoke all on function public.charge_engine_seconds(numeric) from anon, authenticated;
revoke all on function public.read_engine_seconds() from anon, authenticated;
revoke all on function public.prune_engine_budget() from anon, authenticated;

grant execute on function public.charge_engine_seconds(numeric) to service_role;
grant execute on function public.read_engine_seconds() to service_role;
grant execute on function public.prune_engine_budget() to service_role;
