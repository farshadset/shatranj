-- Discount codes: one model for the code a visitor copies from the pricing page,
-- the personal code an administrator mints for one account, and the code a
-- campaign sends to a group.
--
-- The rules every coupon system eventually needs are columns here rather than
-- hidden in the checkout: percentage or fixed amount, minimum basket, plan and
-- billing scope, a date window, a global cap, and a per-account cap. The caps are
-- enforced by `redeem_discount_code`, which locks the code row before it counts,
-- because two simultaneous checkouts both reading "99 of 100" is how a campaign
-- ends at 101. Unique order references keep one discount per order.
--
-- Targeted codes are only redeemable by profiles named in
-- `discount_code_assignments`; public codes are redeemable by anyone. A code that
-- should not be on the site is simply a public code with `is_featured = false`.
--
-- Notifications are stored in their own table instead of `profile_notifications`
-- on purpose: the legacy profile store rewrites that table from its in-memory
-- snapshot, so a notification inserted there directly would survive only until
-- the next profile write. The discount notification also carries the code text,
-- which the generic social notification shape has no column for.

create table if not exists public.discount_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (code = upper(code) and length(code) between 3 and 40),
  label text,
  audience text not null default 'public'
    check (audience in ('public', 'targeted')),
  is_featured boolean not null default false,
  public_note text,
  discount_type text not null default 'percent'
    check (discount_type in ('percent', 'amount')),
  percent_off integer
    check (percent_off between 1 and 100),
  amount_off_toman integer
    check (amount_off_toman > 0),
  max_discount_toman integer
    check (max_discount_toman is null or max_discount_toman > 0),
  min_subtotal_toman integer not null default 0
    check (min_subtotal_toman >= 0),
  plan_ids text[] not null default '{}'::text[],
  billing_period text not null default 'both'
    check (billing_period in ('both', 'monthly', 'yearly')),
  starts_at timestamp with time zone not null default now(),
  ends_at timestamp with time zone,
  max_redemptions integer
    check (max_redemptions is null or max_redemptions > 0),
  max_redemptions_per_user integer not null default 1
    check (max_redemptions_per_user > 0),
  redeemed_count integer not null default 0
    check (redeemed_count >= 0),
  active boolean not null default true,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint discount_codes_value_check check (
    (discount_type = 'percent' and percent_off is not null and amount_off_toman is null)
    or
    (discount_type = 'amount' and amount_off_toman is not null and percent_off is null)
  ),
  constraint discount_codes_plan_ids_check check (
    plan_ids <@ array['bronze', 'silver', 'gold']::text[]
  ),
  constraint discount_codes_window_check check (
    ends_at is null or ends_at > starts_at
  ),
  constraint discount_codes_featured_public_check check (
    not is_featured or audience = 'public'
  )
);

create index if not exists discount_codes_created_at_idx
  on public.discount_codes (created_at desc);
create index if not exists discount_codes_featured_idx
  on public.discount_codes (is_featured, active);

create table if not exists public.discount_code_assignments (
  code_id uuid not null references public.discount_codes (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  assigned_at timestamp with time zone not null default now(),
  primary key (code_id, profile_id)
);

create index if not exists discount_code_assignments_profile_idx
  on public.discount_code_assignments (profile_id, assigned_at desc);

create table if not exists public.discount_redemptions (
  id uuid primary key default gen_random_uuid(),
  code_id uuid not null references public.discount_codes (id) on delete restrict,
  profile_id uuid not null references public.profiles (id) on delete restrict,
  plan_id text not null
    check (plan_id in ('bronze', 'silver', 'gold')),
  billing_period text not null
    check (billing_period in ('monthly', 'yearly')),
  subtotal_toman integer not null
    check (subtotal_toman >= 0),
  discount_toman integer not null
    check (discount_toman >= 0 and discount_toman <= subtotal_toman),
  order_ref text unique,
  status text not null default 'completed'
    check (status in ('completed', 'cancelled')),
  created_at timestamp with time zone not null default now(),
  cancelled_at timestamp with time zone
);

create index if not exists discount_redemptions_code_idx
  on public.discount_redemptions (code_id, created_at desc);
create index if not exists discount_redemptions_profile_idx
  on public.discount_redemptions (profile_id, created_at desc);
create index if not exists discount_redemptions_created_at_idx
  on public.discount_redemptions (created_at desc);

create table if not exists public.discount_code_broadcasts (
  id uuid primary key default gen_random_uuid(),
  code_id uuid not null references public.discount_codes (id) on delete cascade,
  audience jsonb not null default '{}'::jsonb,
  recipients integer not null default 0,
  message text,
  created_at timestamp with time zone not null default now()
);

create index if not exists discount_code_broadcasts_code_idx
  on public.discount_code_broadcasts (code_id, created_at desc);

create table if not exists public.discount_notifications (
  id uuid primary key default gen_random_uuid(),
  code_id uuid not null references public.discount_codes (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  code text not null,
  title text not null default 'کد تخفیف',
  message text not null,
  read boolean not null default false,
  created_at timestamp with time zone not null default now()
);

create index if not exists discount_notifications_profile_idx
  on public.discount_notifications (profile_id, read, created_at desc);

alter table public.discount_codes enable row level security;
alter table public.discount_code_assignments enable row level security;
alter table public.discount_redemptions enable row level security;
alter table public.discount_code_broadcasts enable row level security;
alter table public.discount_notifications enable row level security;

revoke all on public.discount_codes from anon, authenticated;
revoke all on public.discount_code_assignments from anon, authenticated;
revoke all on public.discount_redemptions from anon, authenticated;
revoke all on public.discount_code_broadcasts from anon, authenticated;
revoke all on public.discount_notifications from anon, authenticated;

grant all on public.discount_codes to service_role;
grant all on public.discount_code_assignments to service_role;
grant all on public.discount_redemptions to service_role;
grant all on public.discount_code_broadcasts to service_role;
grant all on public.discount_notifications to service_role;

-- Validates a code against the same rules the checkout will apply.
--
-- `p_lock = true` takes the code row for update; `redeem_discount_code` uses that
-- so its final per-user and global checks cannot interleave with another
-- redemption of the same code. Read-only callers leave it false.
create or replace function public.validate_discount_code(
  p_code text,
  p_profile_id uuid,
  p_plan_id text,
  p_billing_period text,
  p_subtotal_toman integer,
  p_lock boolean default false
)
returns table (
  valid boolean,
  reason text,
  code_id uuid,
  discount_toman integer,
  final_toman integer,
  ends_at timestamp with time zone
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_promo public.discount_codes%rowtype;
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_subtotal integer := greatest(coalesce(p_subtotal_toman, 0), 0);
  v_discount integer := 0;
  v_used integer := 0;
  v_assigned boolean := false;
begin
  if v_code = '' then
    return query select false, 'invalid', null::uuid, 0, v_subtotal, null::timestamptz;
    return;
  end if;

  if p_lock then
    select * into v_promo
    from public.discount_codes
    where code = v_code
    for update;
  else
    select * into v_promo
    from public.discount_codes
    where code = v_code;
  end if;

  if not found or not v_promo.active then
    return query select false, 'invalid', null::uuid, 0, v_subtotal, null::timestamptz;
    return;
  end if;

  if v_promo.starts_at > now() then
    return query select false, 'not_started', v_promo.id, 0, v_subtotal, v_promo.ends_at;
    return;
  end if;

  if v_promo.ends_at is not null and v_promo.ends_at <= now() then
    return query select false, 'expired', v_promo.id, 0, v_subtotal, v_promo.ends_at;
    return;
  end if;

  if cardinality(v_promo.plan_ids) > 0 and not (p_plan_id = any(v_promo.plan_ids)) then
    return query select false, 'plan', v_promo.id, 0, v_subtotal, v_promo.ends_at;
    return;
  end if;

  if v_promo.billing_period <> 'both' and v_promo.billing_period <> p_billing_period then
    return query select false, 'billing', v_promo.id, 0, v_subtotal, v_promo.ends_at;
    return;
  end if;

  if v_subtotal < v_promo.min_subtotal_toman then
    return query select false, 'minimum', v_promo.id, 0, v_subtotal, v_promo.ends_at;
    return;
  end if;

  if v_promo.max_redemptions is not null and v_promo.redeemed_count >= v_promo.max_redemptions then
    return query select false, 'exhausted', v_promo.id, 0, v_subtotal, v_promo.ends_at;
    return;
  end if;

  if v_promo.audience = 'targeted' then
    if p_profile_id is null then
      return query select false, 'login_required', v_promo.id, 0, v_subtotal, v_promo.ends_at;
      return;
    end if;
    select exists (
      select 1
      from public.discount_code_assignments a
      where a.code_id = v_promo.id and a.profile_id = p_profile_id
    ) into v_assigned;
    if not v_assigned then
      return query select false, 'not_assigned', v_promo.id, 0, v_subtotal, v_promo.ends_at;
      return;
    end if;
  end if;

  -- A read-only check may run without an account so an administrator can test
  -- the arithmetic. Redemption always supplies the profile (p_lock is true), and
  -- a public code with a per-account limit is therefore still gated at checkout.
  if p_profile_id is not null then
    select count(*) into v_used
    from public.discount_redemptions r
    where r.code_id = v_promo.id
      and r.profile_id = p_profile_id
      and r.status = 'completed';

    if v_used >= v_promo.max_redemptions_per_user then
      return query select false, 'used', v_promo.id, 0, v_subtotal, v_promo.ends_at;
      return;
    end if;
  elsif p_lock then
    return query select false, 'login_required', v_promo.id, 0, v_subtotal, v_promo.ends_at;
    return;
  end if;

  if v_promo.discount_type = 'percent' then
    v_discount := floor(v_subtotal::numeric * v_promo.percent_off / 100.0)::integer;
    if v_promo.max_discount_toman is not null then
      v_discount := least(v_discount, v_promo.max_discount_toman);
    end if;
  else
    v_discount := v_promo.amount_off_toman;
  end if;

  v_discount := greatest(0, least(v_discount, v_subtotal));

  return query select true, 'ok', v_promo.id, v_discount, v_subtotal - v_discount, v_promo.ends_at;
end;
$$;

-- Applies a code to an order, atomically.
--
-- The caller is the trusted checkout (service role), never a browser. Runs in one
-- transaction: the code row is locked, every rule is re-checked, the redemption is
-- recorded and the code's counter moves. A failed check raises, so no order can
-- be saved with a discount the rules did not allow.
create or replace function public.redeem_discount_code(
  p_code text,
  p_profile_id uuid,
  p_plan_id text,
  p_billing_period text,
  p_subtotal_toman integer,
  p_order_ref text default null
)
returns table (
  redemption_id uuid,
  discount_toman integer,
  final_toman integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_check record;
  v_id uuid;
begin
  if p_profile_id is null then
    raise exception 'discount login_required' using errcode = 'P0001';
  end if;

  select * into v_check
  from public.validate_discount_code(
    p_code,
    p_profile_id,
    p_plan_id,
    p_billing_period,
    p_subtotal_toman,
    true
  );

  if not coalesce(v_check.valid, false) then
    raise exception 'discount %', coalesce(v_check.reason, 'invalid') using errcode = 'P0001';
  end if;

  if p_order_ref is not null and exists (
    select 1 from public.discount_redemptions where order_ref = p_order_ref
  ) then
    raise exception 'discount order_already_discounted' using errcode = 'P0001';
  end if;

  insert into public.discount_redemptions (
    code_id,
    profile_id,
    plan_id,
    billing_period,
    subtotal_toman,
    discount_toman,
    order_ref
  ) values (
    v_check.code_id,
    p_profile_id,
    p_plan_id,
    p_billing_period,
    greatest(coalesce(p_subtotal_toman, 0), 0),
    v_check.discount_toman,
    p_order_ref
  )
  returning id into v_id;

  update public.discount_codes
  set redeemed_count = redeemed_count + 1,
      updated_at = now()
  where id = v_check.code_id;

  return query select v_id, v_check.discount_toman, v_check.final_toman;
end;
$$;

-- Cancelling an order gives the use back, so a cancelled checkout cannot burn a
-- limited campaign's last redemption.
create or replace function public.release_discount_redemption(p_redemption_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code_id uuid;
begin
  update public.discount_redemptions
  set status = 'cancelled',
      cancelled_at = now()
  where id = p_redemption_id
    and status = 'completed'
  returning code_id into v_code_id;

  if v_code_id is null then
    return false;
  end if;

  update public.discount_codes
  set redeemed_count = greatest(redeemed_count - 1, 0),
      updated_at = now()
  where id = v_code_id;

  return true;
end;
$$;

create or replace function public.discount_code_totals()
returns table (
  redemptions bigint,
  discount_toman bigint
)
language sql
security definer
set search_path = public
as $$
  select
    count(*)::bigint,
    coalesce(sum(discount_toman), 0)::bigint
  from public.discount_redemptions
  where status = 'completed';
$$;

revoke all on function public.validate_discount_code(text, uuid, text, text, integer, boolean)
  from anon, authenticated;
revoke all on function public.redeem_discount_code(text, uuid, text, text, integer, text)
  from anon, authenticated;
revoke all on function public.release_discount_redemption(uuid)
  from anon, authenticated;
revoke all on function public.discount_code_totals()
  from anon, authenticated;

grant execute on function public.validate_discount_code(text, uuid, text, text, integer, boolean)
  to service_role;
grant execute on function public.redeem_discount_code(text, uuid, text, text, integer, text)
  to service_role;
grant execute on function public.release_discount_redemption(uuid)
  to service_role;
grant execute on function public.discount_code_totals()
  to service_role;
