-- Bot stars: the 1–3 stars a player's card shows under a bot's name.
--
-- Chess.com's crowns for its own bots are the model, with one substitution: their
-- count rides on the assistance a player used, ours rides on the accuracy the
-- review engine judged the winning game at (chess.com's own review pipeline is the
-- same idea, ran at game end). A star is only won by beating the bot, so the
-- strongest game's result is the one that matters and re-wins can raise the count
-- but never lower it.
--
-- The bands are thirds of the 0–100 accuracy scale so no band is rarer by design:
--   1–33   → 1 star
--   34–66  → 2 stars
--   67–100 → 3 stars
-- The split lives in the awarding route rather than in the table, so tuning it is
-- code review, not a migration.

create table if not exists public.bot_stars (
  client_id text not null,
  bot_tier_id text not null,
  stars smallint not null check (stars between 1 and 3),
  accuracy numeric(5, 2) check (accuracy between 0 and 100),
  room_id text not null,
  updated_at timestamp with time zone not null default now(),
  primary key (client_id, bot_tier_id)
);

revoke all on public.bot_stars from anon, authenticated;
grant select, insert, update, delete on public.bot_stars to service_role;

comment on table public.bot_stars is
  'Stars earned by beating a bot rung, one row per player identity per rung. stars is the best ever earned; a weaker re-win never lowers it.';

-- ---------------------------------------------------------------------------
-- award_bot_star: upsert with a ceiling-greatest, so a re-win cannot take a
-- star back. Returns the stored count, which the caller echoes as the badge.
-- ---------------------------------------------------------------------------
create or replace function public.award_bot_star(
  p_client_id text,
  p_bot_tier_id text,
  p_stars smallint,
  p_accuracy numeric,
  p_room_id text
)
returns smallint
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_stars smallint;
begin
  insert into public.bot_stars (client_id, bot_tier_id, stars, accuracy, room_id)
    values (p_client_id, p_bot_tier_id, p_stars, p_accuracy, p_room_id)
    on conflict (client_id, bot_tier_id) do update
      set stars = greatest(public.bot_stars.stars, excluded.stars),
          accuracy = excluded.accuracy,
          room_id = excluded.room_id,
          updated_at = now()
    returning stars into v_stars;
  return v_stars;
end;
$function$;

revoke execute on function public.award_bot_star(text, text, smallint, numeric, text)
  from public, anon, authenticated;
grant execute on function public.award_bot_star(text, text, smallint, numeric, text)
  to service_role;
