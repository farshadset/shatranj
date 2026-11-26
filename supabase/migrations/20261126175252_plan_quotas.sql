-- Plans and the daily counters behind them.
--
-- A plan is a column on the profile rather than a subscription table: there is no
-- billing lifecycle to model yet, and the routes only need to answer "what may this
-- person do today". When a real subscription exists it can live beside this column
-- and keep writing it, instead of every read having to join a second table.
--
-- The counters are keyed by the identity the quota belongs to (`u:<username>`,
-- `g:<clientId>`, `ip:<hash>`), not by a profile id, because guests and signed-out
-- browsers use the same features. `daily_usage_events` exists for one key press that
-- asks several engine questions: the whole press shares one event id, so it consumes
-- one key rather than one per position in the line.

alter table public.profiles
  add column if not exists plan text not null default 'free';

alter table public.profiles
  drop constraint if exists profiles_plan_check;

alter table public.profiles
  add constraint profiles_plan_check
  check (plan in ('free', 'bronze', 'silver', 'gold'));

create table if not exists public.daily_usage (
  identity text not null,
  feature text not null,
  day date not null,
  used integer not null default 0 check (used >= 0),
  updated_at timestamptz not null default now(),
  primary key (identity, feature, day)
);

create index if not exists daily_usage_day_idx on public.daily_usage (day);

create table if not exists public.daily_usage_events (
  identity text not null,
  feature text not null,
  event_id text not null,
  day date not null,
  created_at timestamptz not null default now(),
  primary key (identity, feature, event_id, day)
);

create index if not exists daily_usage_events_day_idx on public.daily_usage_events (day);

alter table public.daily_usage enable row level security;
alter table public.daily_usage_events enable row level security;

-- One atomic read-modify-write. The advisory lock is what makes two requests for
-- the same identity serialise: without it, two cache misses can both read `used`
-- as the limit minus one and both be allowed, which is the one overrun a quota
-- must not have.
create or replace function public.consume_daily_usage(
  p_identity text,
  p_feature text,
  p_limit integer,
  p_event_id text default null
)
returns table (allowed boolean, used integer, max_allowed integer, reset_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day date := (now() at time zone 'Asia/Tehran')::date;
  v_used integer;
  v_reset timestamptz := ((v_day + 1)::timestamp at time zone 'Asia/Tehran');
begin
  if p_identity is null or length(trim(p_identity)) = 0
     or p_feature is null or length(trim(p_feature)) = 0 then
    raise exception 'identity and feature are required';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(p_identity || ':' || p_feature || ':' || v_day::text, 0)
  );

  -- A repeated event is the same use, not another one. This is how the key's
  -- continuation searches share the one key the reader pressed.
  if p_event_id is not null and length(p_event_id) > 0 then
    if exists (
      select 1
      from public.daily_usage_events e
      where e.identity = p_identity
        and e.feature = p_feature
        and e.event_id = p_event_id
        and e.day = v_day
    ) then
      select du.used into v_used
      from public.daily_usage du
      where du.identity = p_identity and du.feature = p_feature and du.day = v_day;

      return query
        select true, coalesce(v_used, 0), greatest(coalesce(p_limit, 0), 0), v_reset;
      return;
    end if;
  end if;

  if coalesce(p_limit, 0) < 1 then
    return query select false, 0, 0, v_reset;
    return;
  end if;

  select du.used into v_used
  from public.daily_usage du
  where du.identity = p_identity and du.feature = p_feature and du.day = v_day;

  if coalesce(v_used, 0) >= p_limit then
    return query select false, coalesce(v_used, 0), p_limit, v_reset;
    return;
  end if;

  v_used := coalesce(v_used, 0) + 1;

  insert into public.daily_usage (identity, feature, day, used, updated_at)
  values (p_identity, p_feature, v_day, v_used, now())
  on conflict (identity, feature, day) do update
    set used = excluded.used,
        updated_at = now();

  if p_event_id is not null and length(p_event_id) > 0 then
    insert into public.daily_usage_events (identity, feature, event_id, day)
    values (p_identity, p_feature, p_event_id, v_day)
    on conflict do nothing;
  end if;

  return query select true, v_used, p_limit, v_reset;
end;
$$;

revoke all on function public.consume_daily_usage(text, text, integer, text) from public;
grant execute on function public.consume_daily_usage(text, text, integer, text) to service_role;

-- The rows are only interesting for the current day, plus enough history to
-- explain yesterday. The cron calls this rather than growing the table forever.
create or replace function public.prune_daily_usage()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.daily_usage where day < (current_date - 35);
  delete from public.daily_usage_events where day < (current_date - 35);
$$;

revoke all on function public.prune_daily_usage() from public;
grant execute on function public.prune_daily_usage() to service_role;
