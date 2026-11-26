-- Imported games move the stored rating now, not only the profile read.
--
-- The merge is applied by rewriting the rating rows and remembered as a delta per
-- player and category, so turning it off (or recomputing after another import) can
-- subtract exactly the contribution that was added instead of guessing a baseline.
-- The per-category chart points of imported games live in the existing history table
-- with an `imported:` room id, which is what makes them removable on the next pass.
create table if not exists public.player_rating_merge_adjustments (
  player_key text not null,
  category text not null check (category in ('global'::text, 'bullet'::text, 'blitz'::text, 'rapid'::text, 'daily'::text)),
  delta integer not null default 0,
  extra_games integer not null default 0,
  updated_at timestamp with time zone not null default now(),
  primary key (player_key, category)
);

revoke all on public.player_rating_merge_adjustments from anon, authenticated;
grant select, insert, update, delete on public.player_rating_merge_adjustments to service_role;

-- apply_rating_merge: writes one recompute result atomically.
--
-- p_global_rating / p_global_games are the final profiles row; p_categories the final
-- per-category rows; p_adjustments what this merge added to each row; p_imported_history
-- the imported-only chart points. An empty adjustment list means the merge is off: the
-- imported points are removed and the stored rows carry the site-only numbers.
create or replace function public.apply_rating_merge(
  p_player_key text,
  p_global_rating integer,
  p_global_games integer,
  p_categories jsonb,
  p_adjustments jsonb,
  p_imported_history jsonb
) returns void
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_rating_key text := substr(p_player_key, 3);
begin
  if p_player_key not like 'u:%' then
    raise exception 'rating merge expects a profile key, got %', p_player_key;
  end if;

  update public.profiles
     set rating = greatest(1, p_global_rating),
         games_played = greatest(0, p_global_games)
   where rating_key = v_rating_key;

  insert into public.player_category_ratings (player_key, category, rating, games_played, updated_at)
  select p_player_key,
         entry->>'category',
         greatest(1, coalesce((entry->>'rating')::integer, 1200)),
         greatest(0, coalesce((entry->>'games_played')::integer, 0)),
         now()
    from jsonb_array_elements(coalesce(p_categories, '[]'::jsonb)) as entry
  on conflict (player_key, category) do update
    set rating = excluded.rating,
        games_played = excluded.games_played,
        updated_at = excluded.updated_at;

  delete from public.player_category_rating_history
   where player_key = p_player_key
     and room_id like 'imported:%';

  insert into public.player_category_rating_history (player_key, category, rating, room_id, recorded_at)
  select p_player_key,
         entry->>'category',
         greatest(1, (entry->>'rating')::integer),
         entry->>'room_id',
         (entry->>'recorded_at')::timestamptz
    from jsonb_array_elements(coalesce(p_imported_history, '[]'::jsonb)) as entry
  on conflict (player_key, category, recorded_at) do nothing;

  delete from public.player_rating_merge_adjustments where player_key = p_player_key;

  insert into public.player_rating_merge_adjustments (player_key, category, delta, extra_games, updated_at)
  select p_player_key,
         entry->>'category',
         coalesce((entry->>'delta')::integer, 0),
         coalesce((entry->>'extra_games')::integer, 0),
         now()
    from jsonb_array_elements(coalesce(p_adjustments, '[]'::jsonb)) as entry
  on conflict (player_key, category) do update
    set delta = excluded.delta,
        extra_games = excluded.extra_games,
        updated_at = excluded.updated_at;
end;
$function$;

revoke all on function public.apply_rating_merge(text, integer, integer, jsonb, jsonb, jsonb) from public;
grant execute on function public.apply_rating_merge(text, integer, integer, jsonb, jsonb, jsonb) to service_role;
