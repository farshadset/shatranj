-- Who may see an account's game history.
--
-- The same three stances presence uses, because the setting answers the same
-- question about a different surface: 'everyone' lets any reader see the games,
-- 'friends' limits them to the account's accepted friends, and 'nobody' keeps
-- them to the account itself. The default is 'everyone' because every account's
-- games were visible before the column existed.

alter table public.profiles
  add column if not exists game_history_visibility text not null default 'everyone';

alter table public.profiles
  drop constraint if exists profiles_game_history_visibility_check;

alter table public.profiles
  add constraint profiles_game_history_visibility_check
  check (game_history_visibility in ('everyone', 'friends', 'nobody'));

update public.profiles
set game_history_visibility = 'everyone'
where game_history_visibility not in ('everyone', 'friends', 'nobody');
