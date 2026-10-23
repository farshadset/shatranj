-- Seed test games for farshad777 from the simulated rating history.
-- One games row per player_category_rating_history entry, with result/color/clock
-- derived from the recorded rating delta so the history tab matches the cards above it.
with hist as (
  select
    category,
    room_id,
    rating,
    recorded_at,
    rating - coalesce(lag(rating) over (partition by category order by recorded_at), 1200) as delta,
    row_number() over (partition by category order by recorded_at) as rn
  from player_category_rating_history
  where player_key = 'u:3cdf6333-062c-493f-83bd-87ee60316ada'
),
built as (
  select
    room_id,
    recorded_at,
    delta,
    rn,
    case category
      when 'bullet' then 20000::int
      when 'blitz'  then 120000::int
      when 'rapid'  then 300000::int
      else 600000::int
    end as time_control_ms,
    case category
      when 'bullet' then 2000::int
      when 'blitz'  then 0::int
      when 'rapid'  then 3000::int
      else 0::int
    end as increment_ms,
    case category
      when 'bullet' then interval '90 seconds'
      when 'blitz'  then interval '4 minutes'
      when 'rapid'  then interval '8 minutes'
      else interval '30 minutes'
    end as duration
  from hist
),
shaped as (
  select
    room_id,
    recorded_at,
    duration,
    time_control_ms,
    increment_ms,
    delta,
    row_number,
    case when row_number % 2 = 1 then 'white' else 'black' end as player_color,
    case
      when delta > 0 then 'checkmate'
      when delta < 0 then 'checkmate'
      else 'draw'
    end as status,
    case
      when row_number % 2 = 1 then case when delta > 0 then 'white' when delta < 0 then 'black' end
      else case when delta > 0 then 'black' when delta < 0 then 'white' end
    end as winner,
    20 + (row_number * 7) % 45 as move_count,
    1150 + (row_number * 37) % 280 as opponent_rating
  from (
    select
      room_id,
      recorded_at,
      duration,
      time_control_ms,
      increment_ms,
      delta,
      cast(regexp_replace(room_id, '\D', '', 'g') as int) as row_number
    from built
  ) s
)
insert into games (
  room_id, fen, status, turn, winner, time_control_ms, increment_ms,
  white_time_ms, black_time_ms, white_player, black_player,
  white_player_id, black_player_id, rated_applied,
  rating_white_delta, rating_black_delta, created_at, updated_at, ended_at, move_count
)
select
  room_id,
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  status,
  'white',
  winner,
  time_control_ms,
  increment_ms,
  time_control_ms,
  time_control_ms,
  case when player_color = 'white'
    then jsonb_build_object('id', 'u:3cdf6333-062c-493f-83bd-87ee60316ada', 'name', 'farshad777')
    else jsonb_build_object('id', 'u:opp-' || room_id, 'name', 'Opp-' || lpad(row_number::text, 2, '0'))
  end,
  case when player_color = 'black'
    then jsonb_build_object('id', 'u:3cdf6333-062c-493f-83bd-87ee60316ada', 'name', 'farshad777')
    else jsonb_build_object('id', 'u:opp-' || room_id, 'name', 'Opp-' || lpad(row_number::text, 2, '0'))
  end,
  case when player_color = 'white' then 'u:3cdf6333-062c-493f-83bd-87ee60316ada'
    else 'u:opp-' || room_id end,
  case when player_color = 'black' then 'u:3cdf6333-062c-493f-83bd-87ee60316ada'
    else 'u:opp-' || room_id end,
  true,
  case when winner = 'white' then 8 when delta < 0 then -8 end,
  case when winner = 'black' then 8 when delta < 0 then -8 end,
  recorded_at - duration,
  recorded_at,
  recorded_at,
  move_count
from shaped
on conflict (room_id) do nothing;
