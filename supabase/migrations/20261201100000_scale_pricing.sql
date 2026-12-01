-- The prices the site charges and the costs it pays, kept in the database rather than
-- in a component. A plan price change is proposed first and applied only after an
-- administrator approves it, so a mistaken edit cannot become the public price by
-- saving a form. The same applies to the Arvan server cost: a fetched or typed number
-- is a snapshot until it is approved.

create table if not exists public.plan_prices (
  plan_id text primary key check (plan_id in ('bronze', 'silver', 'gold')),
  monthly_toman integer not null check (monthly_toman > 0),
  yearly_toman integer not null check (yearly_toman > 0),
  discount_percent integer not null default 0
    check (discount_percent between 0 and 90),
  discount_note text,
  discount_ends_at timestamp with time zone,
  updated_at timestamp with time zone not null default now()
);

insert into public.plan_prices
  (plan_id, monthly_toman, yearly_toman)
values
  ('bronze', 99000, 79000),
  ('silver', 199000, 159000),
  ('gold', 299000, 239000)
on conflict (plan_id) do nothing;

create table if not exists public.plan_price_changes (
  id uuid primary key default gen_random_uuid(),
  plan_id text not null check (plan_id in ('bronze', 'silver', 'gold')),
  monthly_toman integer not null check (monthly_toman > 0),
  yearly_toman integer not null check (yearly_toman > 0),
  discount_percent integer not null default 0
    check (discount_percent between 0 and 90),
  discount_note text,
  discount_ends_at timestamp with time zone,
  note text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  proposed_at timestamp with time zone not null default now(),
  decided_at timestamp with time zone
);

create unique index if not exists plan_price_changes_one_pending_idx
  on public.plan_price_changes (plan_id)
  where status = 'pending';

create index if not exists plan_price_changes_proposed_at_idx
  on public.plan_price_changes (proposed_at desc);

create table if not exists public.arvan_cost_snapshots (
  id uuid primary key default gen_random_uuid(),
  captured_at timestamp with time zone not null default now(),
  source text not null check (source in ('manual', 'api')),
  plan_name text not null default 'eco-small4',
  monthly_toman integer not null check (monthly_toman > 0),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  note text,
  details jsonb not null default '{}'::jsonb,
  approved_at timestamp with time zone
);

create index if not exists arvan_cost_snapshots_captured_at_idx
  on public.arvan_cost_snapshots (captured_at desc);

create table if not exists public.scale_capacity_limits (
  metric text primary key,
  label text not null,
  limit_value numeric not null check (limit_value > 0),
  warning_percent integer not null default 70
    check (warning_percent between 1 and 99),
  critical_percent integer not null default 90
    check (critical_percent between 2 and 100),
  updated_at timestamp with time zone not null default now(),
  check (critical_percent > warning_percent)
);

insert into public.scale_capacity_limits
  (metric, label, limit_value, warning_percent, critical_percent)
values
  ('profiles', 'کل پروفایل‌ها', 500, 70, 90),
  ('daily_analyses', 'تحلیل روزانه', 200, 70, 90),
  ('daily_keys', 'کلید روزانه', 200, 70, 90),
  ('daily_games', 'بازی روزانه', 300, 70, 90),
  ('daily_puzzles', 'پازل روزانه', 500, 70, 90),
  ('active_games', 'بازی فعال', 50, 70, 90),
  ('queue_depth', 'صف تحلیل', 100, 70, 90),
  ('engine_seconds', 'ثانیه موتور', 7200, 70, 90),
  ('online_sessions', 'نشست آنلاین', 100, 70, 90)
on conflict (metric) do nothing;

alter table public.plan_prices enable row level security;
alter table public.plan_price_changes enable row level security;
alter table public.arvan_cost_snapshots enable row level security;
alter table public.scale_capacity_limits enable row level security;

revoke all on public.plan_prices from anon, authenticated;
revoke all on public.plan_price_changes from anon, authenticated;
revoke all on public.arvan_cost_snapshots from anon, authenticated;
revoke all on public.scale_capacity_limits from anon, authenticated;

grant all on public.plan_prices to service_role;
grant all on public.plan_price_changes to service_role;
grant all on public.arvan_cost_snapshots to service_role;
grant all on public.scale_capacity_limits to service_role;

create or replace function public.approve_plan_price_change(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_change public.plan_price_changes%rowtype;
begin
  select *
  into v_change
  from public.plan_price_changes
  where id = p_id and status = 'pending'
  for update;

  if not found then
    raise exception 'pending price change not found';
  end if;

  update public.plan_prices
  set monthly_toman = v_change.monthly_toman,
      yearly_toman = v_change.yearly_toman,
      discount_percent = v_change.discount_percent,
      discount_note = v_change.discount_note,
      discount_ends_at = v_change.discount_ends_at,
      updated_at = now()
  where plan_id = v_change.plan_id;

  if not found then
    raise exception 'plan price row not found';
  end if;

  update public.plan_price_changes
  set status = 'approved', decided_at = now()
  where id = p_id;
end;
$$;

revoke all on function public.approve_plan_price_change(uuid) from public;
grant execute on function public.approve_plan_price_change(uuid) to service_role;

create or replace function public.scale_capacity_usage()
returns table (metric text, used numeric)
language sql
security definer
set search_path = public
as $$
  with today as (
    select (now() at time zone 'Asia/Tehran')::date as day
  )
  select 'profiles'::text, count(*)::numeric
  from public.profiles
  union all
  select 'bronze_profiles', count(*)::numeric
  from public.profiles where plan = 'bronze'
  union all
  select 'silver_profiles', count(*)::numeric
  from public.profiles where plan = 'silver'
  union all
  select 'gold_profiles', count(*)::numeric
  from public.profiles where plan = 'gold'
  union all
  select 'paid_profiles', count(*)::numeric
  from public.profiles where plan in ('bronze', 'silver', 'gold')
  union all
  select 'daily_analyses', coalesce(sum(du.used), 0)::numeric
  from public.daily_usage du, today
  where du.feature = 'analysis' and du.day = today.day
  union all
  select 'daily_keys', coalesce(sum(du.used), 0)::numeric
  from public.daily_usage du, today
  where du.feature = 'key' and du.day = today.day
  union all
  select 'daily_games', count(*)::numeric
  from public.games g, today
  where (g.created_at at time zone 'Asia/Tehran')::date = today.day
  union all
  select 'daily_puzzles', count(*)::numeric
  from public.puzzle_attempts pa, today
  where (pa.created_at at time zone 'Asia/Tehran')::date = today.day
  union all
  select 'active_games', count(*)::numeric
  from public.games where status = 'active'
  union all
  select 'queue_depth', count(*)::numeric
  from public.game_analysis_queue where attempts < 5
  union all
  select 'engine_seconds',
         coalesce((
           select eb.seconds
           from public.engine_budget eb
           where eb.day = (now() at time zone 'utc')::date
         ), 0)::numeric
  union all
  select 'online_sessions', count(distinct gs.client_id)::numeric
  from public.game_sessions gs
  where gs.client_id <> ''
    and gs.last_seen_at >= now() - interval '5 minutes';
$$;

revoke all on function public.scale_capacity_usage() from public;
grant execute on function public.scale_capacity_usage() to service_role;

create or replace function public.scale_daily_series(p_days integer default 14)
returns table (
  day date,
  games bigint,
  analyses bigint,
  keys bigint,
  puzzles bigint,
  engine_seconds numeric
)
language sql
security definer
set search_path = public
as $$
  with params as (
    select least(greatest(coalesce(p_days, 14), 1), 90) as days
  ),
  days as (
    select generate_series(
      (now() at time zone 'Asia/Tehran')::date - (params.days - 1),
      (now() at time zone 'Asia/Tehran')::date,
      interval '1 day'
    )::date as day
    from params
  )
  select
    d.day,
    (select count(*)
     from public.games g
     where (g.created_at at time zone 'Asia/Tehran')::date = d.day)::bigint as games,
    coalesce((select sum(du.used)
      from public.daily_usage du
      where du.feature = 'analysis' and du.day = d.day), 0)::bigint as analyses,
    coalesce((select sum(du.used)
      from public.daily_usage du
      where du.feature = 'key' and du.day = d.day), 0)::bigint as keys,
    (select count(*)
     from public.puzzle_attempts pa
     where (pa.created_at at time zone 'Asia/Tehran')::date = d.day)::bigint as puzzles,
    coalesce((select eb.seconds
      from public.engine_budget eb
      where eb.day = d.day), 0)::numeric as engine_seconds
  from days d
  order by d.day;
$$;

revoke all on function public.scale_daily_series(integer) from public;
grant execute on function public.scale_daily_series(integer) to service_role;
