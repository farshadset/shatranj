-- Per-category Elo ratings (bullet / blitz / rapid / daily), inspired by chess.com's
-- per-time-control ratings. The site's single Elo (profiles.rating /
-- guest_ratings.rating, updated by apply_rated_result) remains the matchmaking
-- rating; this table adds one parallel series per time-control category, fed from
-- the same result deltas. Games classify per chess.com's published rule ("Chess
-- Clocks: An Introduction"): estimated total = time_control_ms + 40 * increment_ms,
--   bullet  <  3 min   |   blitz  <  10 min   |   rapid  otherwise,
-- and Daily is correspondence only (per-move days), never a slow live clock.

create table if not exists public.player_category_ratings (
  player_key text not null,
  category text not null check (category in ('bullet'::text, 'blitz'::text, 'rapid'::text, 'daily'::text)),
  rating integer not null default 1200,
  games_played integer not null default 0,
  updated_at timestamp with time zone not null default now(),
  primary key (player_key, category)
);

revoke all on public.player_category_ratings from anon, authenticated;
grant select, insert, update, delete on public.player_category_ratings to service_role;

-- ---------------------------------------------------------------------------
-- player_category_rating_history: one row per rated game, recording the rating a
-- player had in that category after it. This is what the profile cards' sparkline
-- draws (chess.com's overview chart): the rating series over the last month.
-- ---------------------------------------------------------------------------
create table if not exists public.player_category_rating_history (
  player_key text not null,
  category text not null,
  rating integer not null,
  room_id text not null default ''::text,
  recorded_at timestamp with time zone not null default now(),
  primary key (player_key, category, recorded_at)
);

create index if not exists player_category_rating_history_key_time_idx
  on public.player_category_rating_history (player_key, category, recorded_at);

revoke all on public.player_category_rating_history from anon, authenticated;
grant select, insert, update, delete on public.player_category_rating_history to service_role;

-- ---------------------------------------------------------------------------
-- apply_rated_result: identical Elo math, extended with the per-category upsert.
-- The deltas land in both the global rating and the game's time-control category.
-- ---------------------------------------------------------------------------
create or replace function public.apply_rated_result(p_room_id text, p_result text)
 returns void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_game         public.games%rowtype;
  v_white_raw    text;
  v_black_raw    text;
  v_white_key    text;
  v_black_key    text;
  v_white_rating integer;
  v_white_games  integer;
  v_black_rating integer;
  v_black_games  integer;
  v_white_score  numeric;
  v_black_score  numeric;
  v_white_e      numeric;
  v_black_e      numeric;
  v_white_k      integer;
  v_black_k      integer;
  v_white_delta  integer;
  v_black_delta  integer;
  v_category     text;
begin
  select * into v_game from public.games where room_id = p_room_id for update;

  if not found then
    raise exception 'room % not found', p_room_id;
  end if;

  if v_game.rated_applied then
    return;
  end if;

  -- A voided game never becomes rated again. Checked here as well as at the end so
  -- that a retry after a void cannot resurrect it.
  if v_game.rating_voided then
    update public.games set rated_applied = true where room_id = p_room_id;
    return;
  end if;

  if p_result = 'white' then
    v_white_score := 1; v_black_score := 0;
  elsif p_result = 'black' then
    v_white_score := 0; v_black_score := 1;
  elsif p_result = 'draw' then
    v_white_score := 0.5; v_black_score := 0.5;
  else
    raise exception 'result must be white, black or draw';
  end if;

  select
    max(case when color = 'white' then client_id end),
    max(case when color = 'black' then client_id end)
  into v_white_raw, v_black_raw
  from public.game_sessions
  where room_id = p_room_id;

  v_white_key := case
    when v_white_raw is null then null
    when v_white_raw like 'u:%' or v_white_raw like 'g:%' then v_white_raw
    else 'g:' || v_white_raw
  end;
  v_black_key := case
    when v_black_raw is null then null
    when v_black_raw like 'u:%' or v_black_raw like 'g:%' then v_black_raw
    else 'g:' || v_black_raw
  end;

  if v_white_key is null or v_black_key is null then
    update public.games set rated_applied = true where room_id = p_room_id;
    return;
  end if;

  -- Chess.com's live categories: correspondence is daily; everything else is
  -- classified by the estimated total time (base plus 40 moves of increment).
  v_category := case
    when v_game.correspondence then 'daily'
    when v_game.time_control_ms + 40 * v_game.increment_ms < 180000 then 'bullet'
    when v_game.time_control_ms + 40 * v_game.increment_ms < 600000 then 'blitz'
    else 'rapid'
  end;

  if v_white_key like 'u:%' then
    select rating, games_played into v_white_rating, v_white_games
      from public.profiles where rating_key = substr(v_white_key, 3);
  else
    select rating, games_played into v_white_rating, v_white_games
      from public.guest_ratings where client_id = substr(v_white_key, 3);
  end if;

  if v_black_key like 'u:%' then
    select rating, games_played into v_black_rating, v_black_games
      from public.profiles where rating_key = substr(v_black_key, 3);
  else
    select rating, games_played into v_black_rating, v_black_games
      from public.guest_ratings where client_id = substr(v_black_key, 3);
  end if;

  v_white_rating := coalesce(v_white_rating, 1200);
  v_white_games  := coalesce(v_white_games, 0);
  v_black_rating := coalesce(v_black_rating, 1200);
  v_black_games  := coalesce(v_black_games, 0);

  v_white_e := 1 / (1 + power(10, ((v_black_rating - v_white_rating)::numeric / 400)));
  v_black_e := 1 - v_white_e;

  v_white_k := case when v_white_games < 30 then 40
                    when v_white_rating >= 2400 then 10
                    else 20 end;
  v_black_k := case when v_black_games < 30 then 40
                    when v_black_rating >= 2400 then 10
                    else 20 end;

  v_white_delta := (case when (v_white_k * (v_white_score - v_white_e)) >= 0
                          then floor(v_white_k * (v_white_score - v_white_e) + 0.5)
                          else -floor(-(v_white_k * (v_white_score - v_white_e)) + 0.5) end)::int;
  v_black_delta := (case when (v_black_k * (v_black_score - v_black_e)) >= 0
                          then floor(v_black_k * (v_black_score - v_black_e) + 0.5)
                          else -floor(-(v_black_k * (v_black_score - v_black_e)) + 0.5) end)::int;

  if v_white_key like 'u:%' then
    update public.profiles
       set rating = greatest(1, rating + v_white_delta),
           games_played = games_played + 1
     where rating_key = substr(v_white_key, 3);
  else
    update public.guest_ratings
       set rating = greatest(1, rating + v_white_delta),
           games_played = games_played + 1
     where client_id = substr(v_white_key, 3);
  end if;

  if v_black_key like 'u:%' then
    update public.profiles
       set rating = greatest(1, rating + v_black_delta),
           games_played = games_played + 1
     where rating_key = substr(v_black_key, 3);
  else
    update public.guest_ratings
       set rating = greatest(1, rating + v_black_delta),
           games_played = games_played + 1
     where client_id = substr(v_black_key, 3);
  end if;

  -- Per-category series. The stored absolute rating equals the global one because
  -- categories are seeded from the same 1200 base and always see the same deltas.
  -- The count is the series' own games, not the shared global games row: a fresh
  -- category starts at 1 and the conflict path counts within itself.
  insert into public.player_category_ratings (player_key, category, rating, games_played, updated_at)
  values
    (v_white_key, v_category, greatest(1, v_white_rating + v_white_delta), 1, now()),
    (v_black_key, v_category, greatest(1, v_black_rating + v_black_delta), 1, now())
  on conflict (player_key, category) do update
    set rating = greatest(1, excluded.rating),
        games_played = player_category_ratings.games_played + 1,
        updated_at = excluded.updated_at;

  -- The same two results append to the category history the profile cards chart.
  insert into public.player_category_rating_history (player_key, category, rating, room_id, recorded_at)
  values
    (v_white_key, v_category, greatest(1, v_white_rating + v_white_delta), p_room_id, now()),
    (v_black_key, v_category, greatest(1, v_black_rating + v_black_delta), p_room_id, now())
  on conflict (player_key, category, recorded_at) do nothing;

  -- The deltas are stored so void_game_rating can subtract exactly what was added,
  -- rather than recomputing from ratings that have since moved.
  update public.games
     set rated_applied = true,
         rating_white_delta = v_white_delta,
         rating_black_delta = v_black_delta
   where room_id = p_room_id;
end;
$function$
;
revoke all on function public.apply_rated_result(text, text) from public;
grant execute on function public.apply_rated_result(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- get_category_ratings: the four category series for a player key
-- ("u:<rating_key>" or "g:<client id>"). Categories without games come back
-- seeded at 1200 with zero games so the profile cards never blank out.
-- ---------------------------------------------------------------------------
create or replace function public.get_category_ratings(p_player_key text)
 returns table (category text, rating integer, games_played integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select c.category::text,
         coalesce(r.rating, 1200)::integer as rating,
         coalesce(r.games_played, 0)::integer as games_played
  from (values ('bullet'::text), ('blitz'::text), ('rapid'::text), ('daily'::text)) as c(category)
  left join public.player_category_ratings as r
    on r.player_key = p_player_key
   and r.category = c.category
$function$
;
revoke all on function public.get_category_ratings(text) from public;
grant execute on function public.get_category_ratings(text) to service_role, authenticated, anon;

-- ---------------------------------------------------------------------------
-- get_category_rating_history: the rating points of one series (a player key's
-- category) inside the last p_days days, oldest first — the chart input.
-- ---------------------------------------------------------------------------
create or replace function public.get_category_rating_history(p_player_key text, p_days integer default 30)
 returns table (category text, rating integer, recorded_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select h.category::text, h.rating::integer, h.recorded_at
  from public.player_category_rating_history as h
  where h.player_key = p_player_key
    and h.recorded_at >= now() - make_interval(days => coalesce(p_days, 30))
  order by h.recorded_at
$function$
;
revoke all on function public.get_category_rating_history(text, integer) from public;
grant execute on function public.get_category_rating_history(text, integer) to service_role, authenticated, anon;

-- ---------------------------------------------------------------------------
-- void_game_rating: the stock void reverses the stored deltas from the global
-- rating; this version also reverses them from the category series and drops the
-- voided game's history points, so a card never keeps a phantom rating.
-- ---------------------------------------------------------------------------
create or replace function public.void_game_rating(p_room_id text, p_reason text)
 returns boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_game public.games%rowtype;
  v_white_raw text;
  v_black_raw text;
  v_white_key text;
  v_black_key text;
  v_category text;
begin
  select * into v_game from public.games where room_id = p_room_id for update;
  if not found then
    return false;
  end if;

  -- Already handled either way. Voiding an unrated game is a no-op rather than an
  -- error: a bot game or a game that never reached the rating stage has nothing
  -- to protect.
  if v_game.rating_voided or not v_game.rated_applied then
    return false;
  end if;

  select
    max(case when color = 'white' then client_id end),
    max(case when color = 'black' then client_id end)
  into v_white_raw, v_black_raw
  from public.game_sessions
  where room_id = p_room_id;

  v_white_key := case
    when v_white_raw is null then null
    when v_white_raw like 'u:%' or v_white_raw like 'g:%' then v_white_raw
    else 'g:' || v_white_raw
  end;
  v_black_key := case
    when v_black_raw is null then null
    when v_black_raw like 'u:%' or v_black_raw like 'g:%' then v_black_raw
    else 'g:' || v_black_raw
  end;

  -- Mirror of apply_rated_result's category rule, so the subtraction lands where
  -- the addition did.
  v_category := case
    when v_game.correspondence then 'daily'
    when v_game.time_control_ms + 40 * v_game.increment_ms < 180000 then 'bullet'
    when v_game.time_control_ms + 40 * v_game.increment_ms < 600000 then 'blitz'
    else 'rapid'
  end;

  if v_white_key is not null and v_black_key is not null then
    -- Each player's stored delta is subtracted rather than recomputed, so the
    -- reversal is exact. Recomputing from the current ratings would produce a
    -- different number, because both players' ratings have changed since.
    if v_white_key like 'u:%' then
      update public.profiles
         set rating = rating - coalesce(v_game.rating_white_delta, 0),
             games_played = greatest(0, games_played - 1)
       where rating_key = substr(v_white_key, 3);
    else
      update public.guest_ratings
         set rating = rating - coalesce(v_game.rating_white_delta, 0),
             games_played = greatest(0, games_played - 1)
       where client_id = substr(v_white_key, 3);
    end if;

    if v_black_key like 'u:%' then
      update public.profiles
         set rating = rating - coalesce(v_game.rating_black_delta, 0),
             games_played = greatest(0, games_played - 1)
       where rating_key = substr(v_black_key, 3);
    else
      update public.guest_ratings
         set rating = rating - coalesce(v_game.rating_black_delta, 0),
             games_played = greatest(0, games_played - 1)
       where client_id = substr(v_black_key, 3);
    end if;

    -- The category series gets its own copy of the same reversal so a card never
    -- shows a rating the void has since taken away. A series row seeded by this
    -- game falls back to its 1200 start rather than vanishing.
    update public.player_category_ratings
       set rating = greatest(1, rating - coalesce(v_game.rating_white_delta, 0)),
           games_played = greatest(0, games_played - 1),
           updated_at = now()
     where player_key = v_white_key and category = v_category;

    update public.player_category_ratings
       set rating = greatest(1, rating - coalesce(v_game.rating_black_delta, 0)),
           games_played = greatest(0, games_played - 1),
           updated_at = now()
     where player_key = v_black_key and category = v_category;

    delete from public.player_category_rating_history
     where room_id = p_room_id
       and category = v_category
       and player_key in (v_white_key, v_black_key);
  end if;

  update public.games
     set rating_voided = true,
         rating_void_reason = coalesce(p_reason, 'reported'),
         rating_voided_at = now()
   where room_id = p_room_id;

  return true;
end;
$function$
;
revoke all on function public.void_game_rating(text, text) from public;
grant execute on function public.void_game_rating(text, text) to service_role;
