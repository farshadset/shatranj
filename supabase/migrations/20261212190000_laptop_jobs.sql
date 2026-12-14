-- Work for the manager's machine: the star review of a bot game.
--
-- The star review is a whole-game engine pass, and the owner's laptop runs the
-- same engine faster and for free. The web request enqueues a job when the
-- laptop worker is on and healthy, and the laptop claims it, analyses, awards
-- the stars and marks it done. The server claims anything that has waited too
-- long, so a laptop that goes away never leaves a player without stars.
--
-- The payload holds the few values the award needs (client id, bot tier, the
-- human's colour and the finished result), never a room token.
create table if not exists public.laptop_jobs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('bot-star')),
  room_id text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued' check (status in ('queued', 'claimed', 'done', 'failed')),
  source text check (source in ('laptop', 'server')),
  claimed_by text,
  claimed_at timestamp with time zone,
  finished_at timestamp with time zone,
  attempts integer not null default 0,
  last_error text,
  result jsonb,
  created_at timestamp with time zone not null default now()
);

-- The first version of this table shipped without `result`; the panel and the
-- fallback read it, so an existing deployment gets the column too.
alter table public.laptop_jobs add column if not exists result jsonb;

-- One live job per game: a player retrying the modal must not stack reviews.
create unique index if not exists laptop_jobs_active_room_idx
  on public.laptop_jobs (kind, room_id)
  where status in ('queued', 'claimed');

create index if not exists laptop_jobs_status_idx
  on public.laptop_jobs (status, created_at);

alter table public.laptop_jobs enable row level security;

revoke all on table public.laptop_jobs from anon, authenticated;
grant select, insert, update, delete on table public.laptop_jobs to service_role;

-- The claim is one statement so two workers (the laptop and the server's
-- fallback) can never take the same job.
create or replace function public.claim_laptop_job(p_runner text)
returns setof public.laptop_jobs
language plpgsql
security definer
set search_path = public
as $function$
declare
  claimed public.laptop_jobs;
begin
  update public.laptop_jobs as job
     set status = 'claimed',
         claimed_by = p_runner,
         claimed_at = now(),
         attempts = job.attempts + 1
   where job.id = (
     select id
       from public.laptop_jobs
      where status = 'queued'
      order by created_at
      for update skip locked
      limit 1
   )
  returning * into claimed;

  if claimed.id is not null then
    return next claimed;
  end if;
  return;
end;
$function$;

revoke all on function public.claim_laptop_job(text) from public, anon, authenticated;
grant execute on function public.claim_laptop_job(text) to service_role;

-- The server's fallback: a job nobody claimed (or a claim that died) after a
-- while is taken by the server so the player still gets stars.
create or replace function public.claim_stale_laptop_job(
  p_runner text,
  p_older_than_seconds integer default 600
)
returns setof public.laptop_jobs
language plpgsql
security definer
set search_path = public
as $function$
declare
  claimed public.laptop_jobs;
  cutoff timestamp with time zone := now() - make_interval(secs => greatest(60, p_older_than_seconds));
begin
  update public.laptop_jobs as job
     set status = 'claimed',
         claimed_by = p_runner,
         claimed_at = now(),
         attempts = job.attempts + 1
   where job.id = (
     select id
       from public.laptop_jobs
      where (status = 'queued' and created_at < cutoff)
         or (status = 'claimed' and claimed_at < cutoff)
      order by created_at
      for update skip locked
      limit 1
   )
  returning * into claimed;

  if claimed.id is not null then
    return next claimed;
  end if;
  return;
end;
$function$;

revoke all on function public.claim_stale_laptop_job(text, integer)
  from public, anon, authenticated;
grant execute on function public.claim_stale_laptop_job(text, integer) to service_role;

create or replace function public.prune_laptop_jobs_batch(
  p_retain_days integer default 90,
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
  delete from public.laptop_jobs
   where id in (
     select id
       from public.laptop_jobs
      where status in ('done', 'failed')
        and created_at < now() - make_interval(days => greatest(1, coalesce(p_retain_days, 90)))
      order by created_at
      limit batch_size
   );
  get diagnostics removed = row_count;
  return removed;
end;
$function$;

revoke all on function public.prune_laptop_jobs_batch(integer, integer)
  from public, anon, authenticated;
grant execute on function public.prune_laptop_jobs_batch(integer, integer) to service_role;

notify pgrst, 'reload schema';
