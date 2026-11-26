-- Letting the site bring the games in on its own.
--
-- A reader who turns this on should not have to remember the button: the scheduled
-- import worker picks up every link with `auto_sync` whose last successful import is a
-- day old. The flag lives on the row, not in the browser, because the worker runs on the
-- server and never sees that browser.
--
-- `max_games` on the job is what makes the catch-up a catch-up and not another whole
-- archive: NULL keeps its old meaning of "everything", which is what the import button
-- queues when the reader asks for all games.

alter table public.account_links
  add column if not exists auto_sync boolean not null default false;

alter table public.sync_import_jobs
  add column if not exists max_games integer check (max_games is null or max_games > 0);

create index if not exists account_links_auto_sync_due_idx
  on public.account_links (last_imported_at) where auto_sync;
