-- Deletes one player account and the rows that only exist because of it.
--
-- Called from /api/profile/delete-account after the session was verified. The
-- function runs as one transaction, so a failure halfway cannot leave the
-- profile deleted while its OAuth row survives. Game rows are not deleted: an
-- opponent's history is a record of their games too. The account's name is
-- replaced there with a tombstone instead.
--
-- service_role only: the API is the only caller, and it has already checked who
-- is asking.
create or replace function public.delete_player_account(
  p_profile_id uuid,
  p_username text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rating_key text;
  v_tombstone text := 'بازیکن حذف‌شده';
begin
  select rating_key into v_rating_key from profiles where id = p_profile_id;

  -- Sync links first: imported games reference them.
  delete from imported_games
   where link_id in (
     select id from account_links where lower(owner_username) = lower(p_username)
   );
  delete from account_links where lower(owner_username) = lower(p_username);
  delete from sync_link_history where lower(owner_username) = lower(p_username);

  -- Puzzle data tied to the profile or to its rating key.
  delete from puzzle_attempts where profile_id = p_profile_id;
  delete from puzzle_progress where profile_id = p_profile_id;
  delete from puzzle_player_stats where profile_id = p_profile_id;
  if v_rating_key is not null then
    delete from puzzle_ratings where player_key = v_rating_key;
    delete from puzzle_seen where player_key = v_rating_key;
  end if;

  -- Profile-owned rows.
  delete from profile_views
   where lower(profile_key) = lower(p_username) or lower(viewer_key) = lower(p_username);
  delete from profile_notifications where user_id = p_profile_id;
  delete from friendships
   where requester_id = p_profile_id or addressee_id = p_profile_id;
  delete from game_invites
   where from_id = p_profile_id or to_id = p_profile_id;
  delete from oauth_accounts where profile_id = p_profile_id;
  delete from profile_phones where profile_id = p_profile_id;

  -- Usage counters kept under the account identity.
  delete from daily_usage_events
   where identity in ('u:' || p_username, 'u:' || lower(p_username));

  -- Live seats: deleting them ends this account's sessions.
  delete from game_sessions where lower(player_name) = lower(p_username);

  -- Chat and game records stay, with the name replaced.
  update game_chat set sender_name = v_tombstone
   where lower(sender_name) = lower(p_username);

  update games set
    white_player = case
      when lower(coalesce(white_player->>'name', '')) = lower(p_username)
      then jsonb_set(white_player, '{name}', to_jsonb(v_tombstone))
      else white_player end,
    black_player = case
      when lower(coalesce(black_player->>'name', '')) = lower(p_username)
      then jsonb_set(black_player, '{name}', to_jsonb(v_tombstone))
      else black_player end,
    pgn = replace(replace(pgn, p_username, v_tombstone), lower(p_username), v_tombstone)
   where lower(coalesce(white_player->>'name', '')) = lower(p_username)
      or lower(coalesce(black_player->>'name', '')) = lower(p_username);

  delete from profiles where id = p_profile_id;
end
$$;

revoke all on function public.delete_player_account(uuid, text) from public, anon, authenticated;
grant execute on function public.delete_player_account(uuid, text) to service_role;

notify pgrst, 'reload schema';
