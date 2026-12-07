-- The stale-room sweep on every database, including the local stack.
--
-- Production already runs `close_stale_games()` hourly through pg_cron, but the
-- local Supabase stack had no scheduler, so every room a developer opened sat
-- forever and the admin's manual button was the only way to clear them. The
-- extension is available in the local image too; only the job was missing.
--
-- Idempotent: the hosted database already has the job, so this creates nothing
-- there, and a second local reset finds it too. The schedule is left alone if a
-- job exists, whatever its interval.
--
-- Deleting rows stays out of this: `prune_abandoned_rooms` is destructive and
-- remains an administrator's decision.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    execute 'create extension if not exists pg_cron';
    if not exists (
      select 1 from cron.job where command ilike '%close_stale_games%'
    ) then
      perform cron.schedule(
        'close-stale-games',
        '7 * * * *',
        'select public.close_stale_games()'
      );
    end if;
  end if;
end
$$;
