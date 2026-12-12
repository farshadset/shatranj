-- What the moderation filter refused, and who tried.
--
-- The refused text itself is deliberately absent: the row says which seat or
-- account tried, which category it fell in, where and when. That is enough to
-- notice a repeat offender and to decide about a ban without keeping a second
-- copy of exactly what the filter exists to keep out. `scope` is the kind of
-- field (chat, username, player-name, club, classroom, classroom-name).
create table if not exists public.moderation_events (
  id bigint generated always as identity primary key,
  created_at timestamp with time zone not null default now(),
  scope text not null,
  category text not null check (category in ('sexual', 'abuse', 'forbidden')),
  actor_key text,
  actor_name text,
  room_id text
);

create index if not exists moderation_events_created_at_idx
  on public.moderation_events (created_at desc);

create index if not exists moderation_events_actor_idx
  on public.moderation_events (actor_key, created_at desc)
  where actor_key is not null;

create index if not exists moderation_events_scope_idx
  on public.moderation_events (scope, created_at desc);

alter table public.moderation_events enable row level security;

revoke all on table public.moderation_events from anon, authenticated;
grant select, insert, delete on table public.moderation_events to service_role;
grant usage, select on sequence public.moderation_events_id_seq to service_role;

-- Who handled a report and when, so the panel can show a decision rather than
-- only a status a later reader has to trust.
alter table public.chat_reports add column if not exists reviewed_by text;
alter table public.chat_reports add column if not exists reviewed_at timestamp with time zone;

-- Retention. Both tables are moderation evidence, not history: the filter's
-- refusals are useful for a few months of pattern, a report until it is read and
-- for a while after in case it is disputed. Batched like client_events so a
-- backlog cannot hold one transaction past the statement timeout.
create or replace function public.prune_moderation_events_batch(
  p_retain_days integer default 180,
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
  delete from public.moderation_events
   where id in (
     select id
       from public.moderation_events
      where created_at < now() - make_interval(days => greatest(1, coalesce(p_retain_days, 180)))
      order by created_at, id
      limit batch_size
   );
  get diagnostics removed = row_count;
  return removed;
end;
$function$;

revoke all on function public.prune_moderation_events_batch(integer, integer)
  from public, anon, authenticated;
grant execute on function public.prune_moderation_events_batch(integer, integer) to service_role;

create or replace function public.prune_chat_reports_batch(
  p_retain_days integer default 365,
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
  delete from public.chat_reports
   where id in (
     select id
       from public.chat_reports
      where created_at < now() - make_interval(days => greatest(1, coalesce(p_retain_days, 365)))
      order by created_at, id
      limit batch_size
   );
  get diagnostics removed = row_count;
  return removed;
end;
$function$;

revoke all on function public.prune_chat_reports_batch(integer, integer)
  from public, anon, authenticated;
grant execute on function public.prune_chat_reports_batch(integer, integer) to service_role;

notify pgrst, 'reload schema';
