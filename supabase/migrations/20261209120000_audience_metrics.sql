-- Audience metrics for the admin dashboard.
--
-- The dashboard counts three things per time window: people seen online, accounts
-- created, and accounts bought. Signups and sessions are already dated in their own
-- tables. A purchase was not: `profiles.plan` is the current plan, and nothing kept
-- when it changed. This migration adds that history (`plan_purchases`), fills what
-- can be recovered from discount checkout records, and records every later plan
-- change with a trigger. The counting function answers the two existing metrics in
-- one round trip, so the dashboard does not fan out into a query per window.

create table if not exists public.plan_purchases (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  plan_id text not null check (plan_id in ('bronze', 'silver', 'gold')),
  amount_toman integer check (amount_toman is null or amount_toman >= 0),
  source text not null default 'plan_change'
    check (source in ('plan_change', 'redemption', 'backfill')),
  redemption_id uuid unique references public.discount_redemptions (id) on delete set null,
  -- Null for a paid account whose purchase date was never recorded: it counts in
  -- "all time" and in no dated window, rather than being filed under a made-up day.
  purchased_at timestamp with time zone,
  created_at timestamp with time zone not null default now()
);

create index if not exists plan_purchases_purchased_at_idx
  on public.plan_purchases (purchased_at desc);
create index if not exists plan_purchases_profile_idx
  on public.plan_purchases (profile_id);

alter table public.plan_purchases enable row level security;
revoke all on public.plan_purchases from anon, authenticated;
grant all on public.plan_purchases to service_role;

-- A completed checkout is the one purchase record that already has a date.
insert into public.plan_purchases
  (profile_id, plan_id, amount_toman, source, redemption_id, purchased_at)
select
  r.profile_id,
  r.plan_id,
  greatest(r.subtotal_toman - r.discount_toman, 0),
  'redemption',
  r.id,
  r.created_at
from public.discount_redemptions r
where r.status = 'completed'
on conflict (redemption_id) do nothing;

create or replace function public.record_plan_purchase()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.plan in ('bronze', 'silver', 'gold') then
    if tg_op = 'INSERT' then
      insert into public.plan_purchases (profile_id, plan_id, source, purchased_at)
      values (new.id, new.plan, 'plan_change', now());
    elsif old.plan is distinct from new.plan then
      insert into public.plan_purchases (profile_id, plan_id, source, purchased_at)
      values (new.id, new.plan, 'plan_change', now());
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists record_plan_purchase on public.profiles;
create trigger record_plan_purchase
after insert or update of plan on public.profiles
for each row execute function public.record_plan_purchase();

-- Paid accounts from before this history existed: kept, with an unknown date.
insert into public.plan_purchases (profile_id, plan_id, source, purchased_at)
select p.id, p.plan, 'backfill', null
from public.profiles p
where p.plan in ('bronze', 'silver', 'gold')
  and not exists (
    select 1 from public.plan_purchases pp where pp.profile_id = p.id
  );

create or replace function public.admin_audience_counts(p_windows jsonb)
returns table (window_id text, online bigint, signups bigint, purchases bigint)
language sql
security definer
set search_path = public
as $$
  with windows as (
    select
      entry ->> 'id' as window_id,
      nullif(entry ->> 'since', '')::timestamptz as since_at,
      nullif(entry ->> 'until', '')::timestamptz as until_at
    from jsonb_array_elements(coalesce(p_windows, '[]'::jsonb)) as entry
  )
  select
    w.window_id,
    (select count(distinct s.client_id)
       from public.game_sessions s
      where s.client_id <> ''
        and (w.since_at is null or s.last_seen_at >= w.since_at)
        and (w.until_at is null or s.last_seen_at < w.until_at))::bigint as online,
    (select count(*)
       from public.profiles p
      where (w.since_at is null or p.created_at >= w.since_at)
        and (w.until_at is null or p.created_at < w.until_at))::bigint as signups,
    -- A purchase with no date is a paid account from before the history existed:
    -- it counts in the all-time window and in no dated one.
    (select count(distinct pp.profile_id)
       from public.plan_purchases pp
      where (w.since_at is null or pp.purchased_at >= w.since_at)
        and (w.until_at is null or pp.purchased_at < w.until_at))::bigint as purchases
  from windows w;
$$;

revoke all on function public.admin_audience_counts(jsonb) from public;
grant execute on function public.admin_audience_counts(jsonb) to service_role;
