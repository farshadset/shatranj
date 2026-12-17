-- Personal puzzles cut from a player's own reviewed games.
--
-- Kept apart from public.puzzles: the catalog is shipped with the site and
-- shared by every solver, while these rows belong to one rating identity and
-- are generated after that player's game is analysed. puzzle_seen has no
-- foreign key to puzzles, so the existing first-attempt rating path already
-- accepts these ids.

create table if not exists public.player_puzzles (
  id text primary key,
  player_key text not null,
  source text not null check (source in ('site', 'lichess', 'chesscom')),
  source_game_id text not null,
  source_ply integer not null check (source_ply > 0),
  fen text not null,
  moves text[] not null check (array_length(moves, 1) = 2),
  solver_color text not null check (solver_color in ('w', 'b')),
  rating integer not null check (rating between 100 and 4000),
  rating_deviation integer not null default 150 check (rating_deviation between 1 and 350),
  themes text[] not null default '{}',
  setup_san text,
  solution_san text,
  game_url text,
  created_at timestamptz not null default now(),
  constraint player_puzzles_id_length check (char_length(id) between 2 and 32),
  constraint player_puzzles_player_key_length check (char_length(player_key) between 3 and 100),
  constraint player_puzzles_source_game_id_length check (char_length(source_game_id) between 1 and 120),
  unique (player_key, source, source_game_id, source_ply)
);

create index if not exists player_puzzles_player_created_idx
  on public.player_puzzles (player_key, created_at desc);

alter table public.player_puzzles enable row level security;

revoke all on table public.player_puzzles from anon, authenticated;
grant select, insert, update, delete on table public.player_puzzles to service_role;

notify pgrst, 'reload schema';
